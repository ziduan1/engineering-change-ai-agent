"""交付视角 API。"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Query
from fastapi.responses import JSONResponse, PlainTextResponse
from pydantic import BaseModel, Field

from ..db import connection, utc_now
from ..services.delivery_svc import export_report, generate_delivery_checklist, get_checklist, get_delivery_summary

router = APIRouter(prefix="/api/delivery", tags=["delivery"])


class ChecklistRequest(BaseModel):
    project_id: int = 1
    regenerate: bool = False


class ChecklistUpdate(BaseModel):
    checked: bool
    checked_by: str = ""
    note: str = ""


class DecisionRequest(BaseModel):
    decision: str = Field(pattern="^(approved|rejected|pending)$")
    reviewer_role: str = ""
    comment: str = ""


@router.get("/summary")
def delivery_summary(project_id: int = Query(1)) -> dict[str, Any]:
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        return get_delivery_summary(conn, project_id)


@router.post("/checklist/generate")
def checklist_generate(payload: ChecklistRequest) -> dict[str, Any]:
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (payload.project_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        items = generate_delivery_checklist(conn, payload.project_id, payload.regenerate)
        return {"project_id": payload.project_id, "items": items, "count": len(items)}


@router.get("/checklist")
def checklist_list(project_id: int = Query(1)) -> list[dict[str, Any]]:
    with connection() as conn:
        return get_checklist(conn, project_id)


@router.patch("/checklist/{item_id}")
def checklist_update(item_id: int, payload: ChecklistUpdate) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM delivery_checklist_items WHERE id=?", (item_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="验收清单项不存在")
        now = utc_now()
        conn.execute(
            "UPDATE delivery_checklist_items SET checked=?,checked_by=?,checked_at=?,note=?,updated_at=? WHERE id=?",
            (1 if payload.checked else 0, payload.checked_by, now if payload.checked else None, payload.note, now, item_id),
        )
        return dict(conn.execute("SELECT * FROM delivery_checklist_items WHERE id=?", (item_id,)).fetchone())


@router.post("/risks/{risk_id}/decision")
def risk_decision(risk_id: int, payload: DecisionRequest) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM delivery_risks WHERE id=?", (risk_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="交付风险不存在")
        now = utc_now()
        conn.execute(
            "UPDATE delivery_risks SET decision_status=?,reviewer_role=?,review_comment=?,reviewed_at=? WHERE id=?",
            (payload.decision, payload.reviewer_role, payload.comment, now, risk_id),
        )
        conn.execute(
            "INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
            (row["project_id"], "delivery_risk", risk_id, f"decision_{payload.decision}", payload.reviewer_role, payload.comment, json.dumps({"decision": payload.decision}, ensure_ascii=False), now),
        )
        return dict(conn.execute("SELECT * FROM delivery_risks WHERE id=?", (risk_id,)).fetchone())


@router.get("/export")
def delivery_export(project_id: int = Query(1), format: str = Query("markdown", pattern="^(markdown|json)$")) -> Any:
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        report = export_report(conn, project_id, format)
    if format == "json":
        return JSONResponse(content=report)
    return PlainTextResponse(str(report), media_type="text/markdown; charset=utf-8", headers={"Content-Disposition": f"attachment; filename=delivery_report_{project_id}.md"})
