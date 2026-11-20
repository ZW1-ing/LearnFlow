from datetime import UTC, datetime

from pydantic import BaseModel, Field


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


class ProfileDimension(BaseModel):
    value: str
    evidence: str
    confidence: float = Field(ge=0, le=1)
    updated_at: str = Field(default_factory=utc_now)


class LearnerProfile(BaseModel):
    dimensions: dict[str, ProfileDimension] = Field(default_factory=dict)
    mastery: dict[str, float] = Field(default_factory=dict)


class ProfileUpdate(BaseModel):
    profile: LearnerProfile
    assistant_message: str
    changed_dimensions: list[str] = Field(default_factory=list)
