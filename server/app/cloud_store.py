"""Where the AWS Lambda version of the service keeps its jobs and files.

Jobs, rate limit counters and the month's reading time are items in one DynamoDB table, which deletes them after
`expires`. The uploaded PDF and the MusicXML result are objects in one private S3 bucket.
boto3 comes with Lambda and is imported only there, so the tests do not need it.
"""

from __future__ import annotations

import os
import time
from typing import Any

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
#: The longest Lambda lets a function run.
WORKER_TIMEOUT_SECONDS = 900
#: How long a job and its files are of use to anyone.
LIFETIME_SECONDS = 24 * 60 * 60
#: Reading time allowed each month unless set otherwise: 28 hours at 3008 MB stays within
#: Lambda's free allowance, with some room to spare.
MONTHLY_SECONDS = 28 * 60 * 60
MONTH_SPENT = "This month's limit has been reached. Try again next month."


def upload_key(job_id: str) -> str:
    return f"uploads/{job_id}.pdf"


def result_key(job_id: str) -> str:
    return f"results/{job_id}.musicxml"


def month_of(now: float) -> str:
    return time.strftime("%Y-%m", time.gmtime(now))


def monthly_seconds() -> int:
    return int(os.environ.get("MONTHLY_SECONDS", MONTHLY_SECONDS))


class Store:
    def __init__(self, table: Any, s3: Any, bucket: str) -> None:
        self._table = table
        self._s3 = s3
        self.bucket = bucket

    @classmethod
    def from_env(cls) -> Store:
        import boto3
        from botocore.config import Config

        region = os.environ["AWS_REGION"]
        # The regional address, so that the browser uploads straight to the bucket
        # without being redirected, and the page's security policy can name it.
        s3 = boto3.client(
            "s3",
            region_name=region,
            endpoint_url=f"https://s3.{region}.amazonaws.com",
            config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
        )
        table = boto3.resource("dynamodb", region_name=region).Table(
            os.environ["TABLE"]
        )
        return cls(table, s3, os.environ["BUCKET"])

    # Counters

    def count(self, key: str, limit: int, expires: int) -> bool:
        """Add one to a counter, unless it has reached the limit. Safe between functions."""
        return self._update_if(
            f"count#{key}",
            "ADD hits :one SET expires = :expires",
            "attribute_not_exists(hits) OR hits < :limit",
            {":one": 1, ":limit": limit, ":expires": expires},
        )

    # Reading time

    def used(self, month: str) -> int:
        found = self._table.get_item(Key={"id": f"time#{month}"}, ConsistentRead=True)
        return int(found.get("Item", {}).get("seconds_used", 0))

    def reserve(self, month: str, seconds: int, limit: int, expires: int) -> bool:
        """Set reading time aside, unless that would pass the limit. Safe between functions."""
        if seconds > limit:
            return False
        return self._update_if(
            f"time#{month}",
            "ADD seconds_used :seconds SET expires = :expires",
            "attribute_not_exists(seconds_used) OR seconds_used <= :room",
            {":seconds": seconds, ":room": limit - seconds, ":expires": expires},
        )

    def give_back(self, month: str, seconds: int) -> None:
        self._table.update_item(
            Key={"id": f"time#{month}"},
            UpdateExpression="ADD seconds_used :seconds",
            ExpressionAttributeValues={":seconds": -seconds},
        )

    # Jobs

    def create(self, job_id: str, now: int) -> None:
        self._table.put_item(
            Item={
                "id": f"job#{job_id}",
                "state": "queued",
                "expires": now + LIFETIME_SECONDS,
            }
        )

    def get(self, job_id: str) -> dict | None:
        found = self._table.get_item(Key={"id": f"job#{job_id}"}, ConsistentRead=True)
        return found.get("Item")

    def start(self, job_id: str, now: int) -> bool:
        """Claim a waiting job. False if it is unknown or already taken."""
        return self._update_if(
            f"job#{job_id}",
            "SET #s = :running, started = :now",
            "#s = :queued",
            {":running": "running", ":queued": "queued", ":now": now},
            {"#s": "state"},
        )

    def update(self, job_id: str, **values: Any) -> None:
        # Every name is aliased, because several are reserved words in DynamoDB.
        names = {f"#{i}": name for i, name in enumerate(values)}
        self._table.update_item(
            Key={"id": f"job#{job_id}"},
            UpdateExpression="SET "
            + ", ".join(f"#{i} = :{i}" for i in range(len(values))),
            ExpressionAttributeNames=names,
            ExpressionAttributeValues={
                f":{i}": value for i, value in enumerate(values.values())
            },
        )

    def _update_if(
        self,
        item: str,
        update: str,
        condition: str,
        values: dict,
        names: dict | None = None,
    ) -> bool:
        extra = {"ExpressionAttributeNames": names} if names else {}
        try:
            self._table.update_item(
                Key={"id": item},
                UpdateExpression=update,
                ConditionExpression=condition,
                ExpressionAttributeValues=values,
                **extra,
            )
        except self._table.meta.client.exceptions.ConditionalCheckFailedException:
            return False
        return True

    # Files

    def upload_form(self, job_id: str, seconds: int) -> dict:
        """A form that lets the browser put one PDF of limited size in the bucket."""
        return self._s3.generate_presigned_post(
            self.bucket,
            upload_key(job_id),
            Fields={"Content-Type": "application/pdf"},
            Conditions=[
                {"Content-Type": "application/pdf"},
                ["content-length-range", 1, MAX_UPLOAD_BYTES],
            ],
            ExpiresIn=seconds,
        )

    def read(self, key: str) -> bytes:
        return self._s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def write(self, key: str, data: bytes) -> None:
        self._s3.put_object(Bucket=self.bucket, Key=key, Body=data)

    def delete(self, key: str) -> None:
        self._s3.delete_object(Bucket=self.bucket, Key=key)
