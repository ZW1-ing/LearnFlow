from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .api import build_router
from .config import load_settings
from .knowledge import KnowledgeBase
from .knowledge_api import build_knowledge_router
from .knowledge_store import KnowledgeStore
from .repository import Repository


def create_app(data_dir: Path | None = None) -> FastAPI:
    backend_root = Path(__file__).resolve().parents[1]
    settings = load_settings()
    runtime_dir = (
        data_dir
        or (Path(settings.runtime_dir) if settings.runtime_dir else backend_root / "data" / "runtime")
    )
    repository = Repository(runtime_dir / "learnflow.sqlite3")
    repository.initialize()
    knowledge_store = KnowledgeStore(
        runtime_dir / "learnflow.sqlite3",
        runtime_dir / "uploads",
        seed_dir=backend_root / "data" / "knowledge" / "ai_intro",
    )
    knowledge_store.initialize()

    app = FastAPI(title="LearnFlow API")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.repository = repository
    app.state.knowledge_store = knowledge_store
    app.include_router(build_knowledge_router(knowledge_store))
    app.include_router(
        build_router(
            repository=repository,
            knowledge_base=KnowledgeBase(
                backend_root / "data" / "knowledge" / "ai_intro"
            ),
            data_root=backend_root / "data",
            knowledge_store=knowledge_store,
        )
    )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "model_mode": load_settings().model_mode}

    return app


app = create_app()
