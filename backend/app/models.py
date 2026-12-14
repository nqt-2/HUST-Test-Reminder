from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, Field

SourceType = Literal["lms", "fami"]
CategoryType = Literal["exam", "practice"]


class SyncItemInput(BaseModel):
    external_id: str = Field(min_length=1, max_length=255)
    source: SourceType
    course_name: str = Field(min_length=1, max_length=255)
    title: str = Field(min_length=1, max_length=500)
    category: CategoryType
    url: str = Field(min_length=1, max_length=1000)
    opens_at: datetime | None = None
    due_at: datetime
    is_completed: bool = False


class SyncRequest(BaseModel):
    items: list[SyncItemInput]


class SyncResponse(BaseModel):
    added: int
    updated: int
    unchanged: int
    total: int
    upcoming: int = 0


@dataclass(frozen=True)
class UserRecord:
    id: int
    telegram_chat_id: int
    sync_token: str
    created_at: datetime


@dataclass(frozen=True)
class DeadlineRecord:
    id: int
    user_id: int
    source: SourceType
    external_id: str
    course_name: str
    title: str
    category: CategoryType
    url: str
    opens_at: datetime | None
    due_at: datetime
    is_completed: bool
    completed_at: datetime | None
    updated_at: datetime
