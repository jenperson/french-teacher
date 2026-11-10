"""Discover every workflow in `worker.workflows` and serve them."""

import asyncio

import mistralai.workflows as workflows


async def main() -> None:
    workflow_classes = workflows.discover_all_workflows_in_package("worker.workflows")
    task = workflows.run_worker(workflow_classes)
    if task is not None:
        await task


if __name__ == "__main__":
    asyncio.run(main())
