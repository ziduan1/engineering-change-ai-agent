"""任务1 REST API 的 Pydantic 模型。"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""


class DocumentStatusUpdate(BaseModel):
    status: Literal["active", "archived"]


class RequirementExtractRequest(BaseModel):
    project_id: int = 1
    document_id: int
    version_label: str | None = None


class ChangeDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected", "pending"]
    reviewer_role: str = ""
    comment: str = ""


class RequirementItem(BaseModel):
    id: int | None = None
    spec_key: str
    category: str = "general"
    label: str
    value: str
    evidence: str = ""
    priority: str = "normal"


class RequirementVersion(BaseModel):
    id: int
    project_id: int
    version_label: str
    source_document_id: int | None = None
    engine_mode: str = "local_engine"
    summary: str = ""
    created_at: str
    items: list[RequirementItem] = Field(default_factory=list)


class ApiMessage(BaseModel):
    message: str
    detail: Any | None = None
