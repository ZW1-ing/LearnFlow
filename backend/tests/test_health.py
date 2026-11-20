import httpx
import pytest

from app.main import create_app


@pytest.mark.asyncio
async def test_health_reports_mock_mode(monkeypatch):
    monkeypatch.delenv("LEARNFLOW_MODEL_API_KEY", raising=False)

    transport = httpx.ASGITransport(app=create_app())
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "model_mode": "mock"}
