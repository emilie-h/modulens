"""Builds the worker image, uploads it and applies the Terraform in this folder.

    python deploy.py            asks before changing anything
    python deploy.py --yes      does not ask

Needs Docker running, Terraform, and the AWS CLI signed in (aws login).
"""

from __future__ import annotations

import base64
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVER = HERE.parent.parent / "server"
LOCAL_IMAGE = "modulens-lambda:build"


def run(*command: str, capture: bool = False, **options) -> str:
    done = subprocess.run(
        command,
        check=True,
        text=True,
        cwd=HERE,
        stdout=subprocess.PIPE if capture else None,
        **options,
    )
    return (done.stdout or "").strip()


def terraform_apply(*extra: str) -> None:
    approve = ["-auto-approve"] if "--yes" in sys.argv else []
    run("terraform", "apply", *approve, *extra)


def push(repository: str, tag: str) -> None:
    """Logs in with a file that is deleted again: Windows cannot store the long AWS password."""
    registry = repository.split("/")[0]
    region = registry.split(".")[3]
    password = run("aws", "ecr", "get-login-password", "--region", region, capture=True)
    engine = run(
        "docker",
        "context",
        "inspect",
        "--format",
        "{{.Endpoints.docker.Host}}",
        capture=True,
    )
    with tempfile.TemporaryDirectory() as folder:
        auth = base64.b64encode(f"AWS:{password}".encode()).decode()
        Path(folder, "config.json").write_text(
            json.dumps({"auths": {registry: {"auth": auth}}})
        )
        run(
            "docker",
            "--config",
            folder,
            "--host",
            engine,
            "push",
            "--quiet",
            f"{repository}:{tag}",
        )


def main() -> None:
    run("terraform", "init", "-input=false")
    # The repository has to exist before an image can be uploaded to it.
    saved = HERE / "image.auto.tfvars.json"
    if not saved.exists():
        terraform_apply(
            "-target=aws_ecr_repository.worker",
            "-target=aws_ecr_lifecycle_policy.worker",
        )
    repository = run("terraform", "output", "-raw", "repository", capture=True)

    # Lambda accepts a plain image only, without the build attestations Docker adds.
    run(
        "docker",
        "build",
        "--provenance=false",
        "--platform=linux/amd64",
        "--target=lambda",
        f"--tag={LOCAL_IMAGE}",
        str(SERVER),
    )
    identity = run(
        "docker", "image", "inspect", "--format", "{{.Id}}", LOCAL_IMAGE, capture=True
    )
    tag = identity.split(":")[-1][:16]
    run("docker", "tag", LOCAL_IMAGE, f"{repository}:{tag}")
    push(repository, tag)

    # Kept, so that a later plain "terraform apply" uses the same image.
    saved.write_text(json.dumps({"image_tag": tag}) + "\n")
    terraform_apply()

    service = run("terraform", "output", "-raw", "service_url", capture=True)
    storage = run("terraform", "output", "-raw", "storage_url", capture=True)
    print(
        "\nTo try it from this computer, in the web folder (PowerShell):\n\n"
        f'  $env:VITE_PDF_SERVICE_URL = "{service}"\n'
        f'  $env:VITE_PDF_STORAGE_URL = "{storage}"\n'
        "  npm run dev -- --port 5180 --bypass-lock\n"
    )


if __name__ == "__main__":
    main()
