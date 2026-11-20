from typing import Protocol


class ModelProvider(Protocol):
    async def complete_json(self, task: str, payload: dict) -> dict:
        """Return structured content for an agent task."""


class MockProvider:
    """Deterministic provider used for offline demos and automated tests."""

    async def complete_json(self, task: str, payload: dict) -> dict:
        return {"task": task, **payload, "provider": "mock"}
