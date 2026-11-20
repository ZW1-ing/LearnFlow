from fastapi import FastAPI

from .config import load_settings


def create_app() -> FastAPI:
    app = FastAPI(title="LearnFlow API")

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "model_mode": load_settings().model_mode}

    return app


app = create_app()
