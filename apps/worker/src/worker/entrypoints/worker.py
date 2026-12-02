"""Discover every workflow in `worker.workflows` and serve them."""

import asyncio
import os
from pathlib import Path

# `mistral dev` doesn't start this worker, so it is usually run by hand from the repo root:
#   uv run --all-packages python -m worker.entrypoints.worker
# Load the repo's .env (MISTRAL_API_KEY, DATABASE_URL) without overriding real environment variables.
try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parents[5] / ".env", override=False)
except ImportError:  # python-dotenv is optional; export the variables yourself instead
    pass

# The Workflows SDK requires DEPLOYMENT_NAME; it is the task queue this worker listens on.
# The API (apps/api/api/main.py) sends story executions to the same name.
os.environ.setdefault("DEPLOYMENT_NAME", "french-teacher")

import mistralai.workflows as workflows  # noqa: E402  (must read the env above)


async def main() -> None:
    workflow_classes = workflows.discover_all_workflows_in_package("worker.workflows")
    task = workflows.run_worker(workflow_classes)
    if task is not None:
        await task


if __name__ == "__main__":
    asyncio.run(main())
