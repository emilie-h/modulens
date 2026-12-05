"""Cloudflare Turnstile: asks Cloudflare whether an upload comes with a passed robot check.

The web app puts the widget's token in its request (web/src/core/botCheck.ts). The secret that
goes with the widget is kept in AWS Systems Manager, so that it is in no file here.
"""

from __future__ import annotations

import json
import logging
import os
import urllib.parse
import urllib.request
from collections.abc import Callable

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
ACTION = "pdf-upload"
"""The name the web app gives its widget, so that no other widget's token will do."""
MAX_TOKEN_LENGTH = 2048
TIMEOUT_SECONDS = 5

log = logging.getLogger(__name__)


class CheckUnavailable(Exception):
    """Whether the token is good could not be found out."""


def _post(url: str, data: bytes) -> bytes:
    with urllib.request.urlopen(url, data=data, timeout=TIMEOUT_SECONDS) as response:
        return response.read()


class Turnstile:
    def __init__(
        self,
        read_secret: Callable[[], str],
        hostnames: frozenset[str],
        post: Callable[[str, bytes], bytes] = _post,
    ) -> None:
        self._read_secret = read_secret
        self._hostnames = hostnames
        self._post = post
        self._secret = ""

    def __call__(self, token: object) -> bool:
        """Whether this token was won on one of our pages. Each token works once."""
        if not isinstance(token, str) or not 0 < len(token) <= MAX_TOKEN_LENGTH:
            return False
        try:
            self._secret = self._secret or self._read_secret()
            form = urllib.parse.urlencode({"secret": self._secret, "response": token})
            answer = json.loads(self._post(VERIFY_URL, form.encode()))
            passed = answer["success"] is True
            codes = answer.get("error-codes", [])
        except Exception as problem:
            # Not the request or the answer: they hold the secret and the token.
            log.error("The robot check could not be made: %s", type(problem).__name__)
            raise CheckUnavailable from problem
        if not passed:
            if any(code.endswith("input-secret") for code in codes):
                self._secret = ""  # read it again next time: it may have been changed
                log.error("Cloudflare refused the secret: %s", codes)
                raise CheckUnavailable
            return False
        return (
            answer.get("hostname") in self._hostnames and answer.get("action") == ACTION
        )


def from_env() -> Turnstile | None:
    """The check, if the deployment names the parameter that holds the secret."""
    name = os.environ.get("TURNSTILE_PARAMETER", "")
    if not name:
        return None

    def read_secret() -> str:
        import boto3  # part of the Lambda runtime

        found = boto3.client("ssm").get_parameter(Name=name, WithDecryption=True)
        return found["Parameter"]["Value"].strip()

    hostnames = os.environ.get("TURNSTILE_HOSTNAMES", "")
    return Turnstile(read_secret, frozenset(filter(None, hostnames.split(","))))
