"""销售端售前多轮对话 API。"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..db import connection
from ..services import presales_agent_svc as service

router = APIRouter(prefix="/api/presales", tags=["售前智能引导"])


class SessionCreateRequest(BaseModel):
    project_id: int = 1
    title: str | None = Field(default=None, max_length=200)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=10000)


class SpecsPatchRequest(BaseModel):
    specs: dict[str, Any] = Field(default_factory=dict)
    remove: list[str] = Field(default_factory=list)

    # 兼容前端直接提交 {updates:{...}} 的形态
    updates: dict[str, Any] | None = None


class PublishRequest(BaseModel):
    reviewer_role: str = ""
    comment: str = ""
    version_label: str | None = None


def _error(exc: Exception) -> HTTPException:
    text = str(exc)
    return HTTPException(status_code=404 if "不存在" in text else 400, detail=text)


@router.get("/products")
def products(project_id: int = Query(1)) -> dict[str, Any]:
    with connection() as conn:
        rows = service._catalog(project_id, conn)
        archived = [dict(row) for row in conn.execute("SELECT id,filename,doc_type,status,version_label FROM documents WHERE project_id=? AND status='archived' AND doc_type='product_catalog' ORDER BY id", (project_id,)).fetchall()]
        # 透明列出所有被屏蔽的作废文档，便于维护面板说明筛选结果。
        return {"project_id": project_id, "products": rows, "items": rows, "catalog_count": len(rows), "excluded_archived_docs": archived, "ai_disclaimer": service.AI_DISCLAIMER}


@router.post("/sessions", status_code=201)
def create_session(payload: SessionCreateRequest) -> dict[str, Any]:
    try:
        return service.create_session(payload.project_id, payload.title)
    except Exception as exc:
        raise _error(exc)


@router.get("/sessions")
def list_sessions(project_id: int = Query(1)) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = []
        for row in conn.execute("SELECT * FROM presales_sessions WHERE project_id=? ORDER BY updated_at DESC,id DESC", (project_id,)).fetchall():
            item = dict(row)
            item["collected_specs"] = service._json(item.pop("collected_specs_json", "{}"), {})
            item["product_match"] = service._json(item.pop("product_match_json", "{}"), {})
            item["missing_slots"] = service.missing_slots(item["collected_specs"])
            rows.append(item)
        return rows


@router.get("/sessions/{session_id}")
def get_session(session_id: int, project_id: int | None = Query(None)) -> dict[str, Any]:
    with connection() as conn:
        result = service.get_session(conn, session_id, project_id)
    if result is None:
        raise HTTPException(status_code=404, detail="售前会话不存在")
    return result


@router.patch("/sessions/{session_id}/specs")
def patch_specs(session_id: int, payload: SpecsPatchRequest) -> dict[str, Any]:
    try:
        return service.update_specs(session_id, payload.updates if payload.updates is not None else payload.specs, payload.remove)
    except Exception as exc:
        raise _error(exc)


@router.post("/sessions/{session_id}/chat")
def chat(session_id: int, payload: ChatRequest) -> dict[str, Any]:
    try:
        return service.handle_chat_turn(session_id, payload.message)
    except Exception as exc:
        raise _error(exc)


@router.post("/sessions/{session_id}/publish")
def publish(session_id: int, payload: PublishRequest) -> dict[str, Any]:
    try:
        return service.publish_session_to_requirements(session_id, payload.reviewer_role, payload.comment, payload.version_label)
    except Exception as exc:
        raise _error(exc)
