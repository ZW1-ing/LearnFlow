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


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("base_url", "model_name", "expected_mode"),
    [
        ("", "", "mock"),
        ("https://model.test/v1", "", "mock"),
        ("", "test-model", "mock"),
        ("https://model.test/v1", "test-model", "live"),
    ],
)
async def test_health_only_reports_live_with_complete_model_configuration(
    monkeypatch, tmp_path, base_url, model_name, expected_mode
):
    monkeypatch.setenv("LEARNFLOW_MODEL_API_KEY", "test-key")
    monkeypatch.setenv("LEARNFLOW_MODEL_BASE_URL", base_url)
    monkeypatch.setenv("LEARNFLOW_MODEL_NAME", model_name)
    transport = httpx.ASGITransport(app=create_app(data_dir=tmp_path))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.get("/api/health")
    assert response.json()["model_mode"] == expected_mode


def test_create_app_uses_configured_runtime_directory(monkeypatch, tmp_path):
    runtime_dir = tmp_path / "persistent-data"
    monkeypatch.setenv("LEARNFLOW_DATA_DIR", str(runtime_dir))

    app = create_app()

    assert app.state.repository.db_path == runtime_dir / "learnflow.sqlite3"
    assert runtime_dir.exists()


@pytest.mark.asyncio
async def test_liveness_readiness_and_request_id(tmp_path):
    transport = httpx.ASGITransport(app=create_app(data_dir=tmp_path))
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
    ) as client:
        live = await client.get("/api/health/live")
        ready = await client.get("/api/health/ready")

    assert live.status_code == 200
    assert live.json()["status"] == "ok"
    assert ready.status_code == 200
    assert ready.json()["checks"]["database"] == "ok"
    assert ready.json()["checks"]["uploads"] == "ok"
    assert ready.headers["x-request-id"]
