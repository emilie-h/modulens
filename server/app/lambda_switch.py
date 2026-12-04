"""Turns the public side of the AWS Lambda service off when it is flooded with requests.

An alarm on the number of requests starts this function, which allows the API function no
copies at all. Everything stays off until someone turns it back on (infra/pdf-lambda/README.md).
"""

from __future__ import annotations

import logging
import os
from typing import Any

LOG = logging.getLogger("modulens")


def switch_off(client: Any, function: str) -> None:
    client.put_function_concurrency(
        FunctionName=function, ReservedConcurrentExecutions=0
    )
    LOG.warning("too many requests: %s is switched off", function)


def handler(event: dict, context: Any = None) -> None:
    import boto3  # comes with Lambda

    switch_off(boto3.client("lambda"), os.environ["TARGET"])
