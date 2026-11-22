import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    model_mode: str
    model_api_key: str | None
    model_base_url: str | None
    model_name: str | None
    runtime_dir: str | None = None
    registration_invite: str | None = None


def load_settings() -> Settings:
    api_key = os.getenv("LEARNFLOW_MODEL_API_KEY") or None
    return Settings(
        model_mode="live" if api_key else "mock",
        model_api_key=api_key,
        model_base_url=os.getenv("LEARNFLOW_MODEL_BASE_URL"),
        model_name=os.getenv("LEARNFLOW_MODEL_NAME"),
        runtime_dir=os.getenv("LEARNFLOW_DATA_DIR"),
        registration_invite=os.getenv("LEARNFLOW_REGISTRATION_INVITE") or None,
    )
