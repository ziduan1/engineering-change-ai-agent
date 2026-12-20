"""装配视角 API。"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..db import connection, utc_now
from ..services.rag_svc import AI_DISCLAIMER, answer_question, sync_assembly_alerts

router = APIRouter(prefix="/api/assembly", tags=["assembly"])


class QaRequest(BaseModel):
    project_id: int = 1
    question: str = Field(min_length=1, max_length=4000)
    top_k: int = Field(default=4, ge=1, le=20)
    scope: str = Field(default="sop", pattern="^(sop|all)$")


class DecisionRequest(BaseModel):
    decision: str = Field(pattern="^(approved|rejected|pending)$")
    reviewer_role: str = ""
    comment: str = ""


def _decode(value: Any) -> Any:
    try:
        return json.loads(value or "[]")
    except (TypeError, json.JSONDecodeError):
        return []


@router.post("/qa")
def ask_assembly_question(payload: QaRequest) -> dict[str, Any]:
    with connection() as conn:
        project = conn.execute("SELECT id FROM projects WHERE id=?", (payload.project_id,)).fetchone()
        if project is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        result = answer_question(conn, payload.project_id, payload.question, payload.top_k, payload.scope)
        now = utc_now()
        cur = conn.execute(
            """INSERT INTO rag_qa_records(project_id,question,answer,citations_json,excluded_archived_docs_json,active_docs_count,engine_mode,ai_disclaimer,decision_status,created_at)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            (
                payload.project_id,
                payload.question,
                result["answer"],
                json.dumps(result["citations"], ensure_ascii=False),
                json.dumps(result["excluded_archived_docs"], ensure_ascii=False),
                result["active_docs_count"],
                result["engine_mode"],
                AI_DISCLAIMER,
                "pending",
                now,
            ),
        )
        result["id"] = cur.lastrowid
        result["created_at"] = now
        return result


@router.get("/qa/history")
def qa_history(project_id: int | None = Query(None)) -> list[dict[str, Any]]:
    sql = "SELECT * FROM rag_qa_records WHERE 1=1"
    params: list[Any] = []
    if project_id is not None:
        sql += " AND project_id=?"
        params.append(project_id)
    sql += " ORDER BY id DESC"
    with connection() as conn:
        rows = [dict(row) for row in conn.execute(sql, params).fetchall()]
        for row in rows:
            row["citations"] = _decode(row.pop("citations_json", "[]"))
            row["excluded_archived_docs"] = _decode(row.pop("excluded_archived_docs_json", "[]"))
        return rows


@router.post("/qa/{qa_id}/decision")
def decide_qa(qa_id: int, payload: DecisionRequest) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM rag_qa_records WHERE id=?", (qa_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="问答记录不存在")
        now = utc_now()
        conn.execute(
            "UPDATE rag_qa_records SET decision_status=?,reviewer_role=?,review_comment=?,reviewed_at=? WHERE id=?",
            (payload.decision, payload.reviewer_role, payload.comment, now, qa_id),
        )
        conn.execute(
            "INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
            (row["project_id"], "rag_qa", qa_id, f"decision_{payload.decision}", payload.reviewer_role, payload.comment, json.dumps({"decision": payload.decision}, ensure_ascii=False), now),
        )
        result = dict(conn.execute("SELECT * FROM rag_qa_records WHERE id=?", (qa_id,)).fetchone())
        result["citations"] = _decode(result.pop("citations_json", "[]"))
        result["excluded_archived_docs"] = _decode(result.pop("excluded_archived_docs_json", "[]"))
        return result


@router.get("/alerts")
def list_assembly_alerts(project_id: int = Query(1)) -> list[dict[str, Any]]:
    with connection() as conn:
        rows = sync_assembly_alerts(conn, project_id)
        for row in rows:
            row["related_sop_citations"] = _decode(row.pop("related_sop_citations_json", "[]"))
        return rows


@router.post("/alerts/{alert_id}/decision")
def decide_alert(alert_id: int, payload: DecisionRequest) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM assembly_alerts WHERE id=?", (alert_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="装配变更提醒不存在")
        now = utc_now()
        conn.execute(
            "UPDATE assembly_alerts SET decision_status=?,reviewer_role=?,review_comment=?,reviewed_at=? WHERE id=?",
            (payload.decision, payload.reviewer_role, payload.comment, now, alert_id),
        )
        conn.execute(
            "INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
            (row["project_id"], "assembly_alert", alert_id, f"decision_{payload.decision}", payload.reviewer_role, payload.comment, json.dumps({"decision": payload.decision}, ensure_ascii=False), now),
        )
        result = dict(conn.execute("SELECT * FROM assembly_alerts WHERE id=?", (alert_id,)).fetchone())
        result["related_sop_citations"] = _decode(result.pop("related_sop_citations_json", "[]"))
        return result
