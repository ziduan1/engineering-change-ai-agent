"""设计视角 REST API。"""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..db import connection, utc_now
from ..services.design_audit_svc import compare_design

router = APIRouter(prefix="/api/design", tags=["设计方案比对"])
AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"


class DesignCompareRequest(BaseModel):
    project_id: int = 1
    design_document_id: int
    requirement_version_id: int | None = None


class FindingDecisionRequest(BaseModel):
    decision: Literal["approved", "rejected", "pending"]
    reviewer_role: str = Field(default="", max_length=100)
    comment: str = Field(default="", max_length=2000)


def _row(row: Any) -> dict[str, Any]:
    return dict(row) if row is not None else {}


def _findings(conn: Any, audit_id: int) -> list[dict[str, Any]]:
    return [_row(item) for item in conn.execute("SELECT * FROM design_findings WHERE audit_id=? ORDER BY id", (audit_id,)).fetchall()]


@router.post("/compare")
def compare(payload: DesignCompareRequest) -> dict[str, Any]:
    with connection() as conn:
        design = conn.execute(
            "SELECT * FROM documents WHERE id=? AND project_id=?", (payload.design_document_id, payload.project_id)
        ).fetchone()
        if design is None:
            raise HTTPException(status_code=404, detail="设计文档不存在或不属于该项目")
        version = None
        if payload.requirement_version_id is not None:
            version = conn.execute(
                "SELECT * FROM requirement_versions WHERE id=? AND project_id=?",
                (payload.requirement_version_id, payload.project_id),
            ).fetchone()
        if version is None:
            version = conn.execute(
                "SELECT * FROM requirement_versions WHERE project_id=? ORDER BY id DESC LIMIT 1",
                (payload.project_id,),
            ).fetchone()
        if version is None:
            raise HTTPException(status_code=400, detail="项目尚未生成需求版本")
        requirements = [dict(item) for item in conn.execute("SELECT * FROM requirement_items WHERE version_id=? ORDER BY id", (version["id"],)).fetchall()]

    result = compare_design(requirements, design["content"])
    now = utc_now()
    with connection() as conn:
        cur = conn.execute(
            """INSERT INTO design_audits
               (project_id,design_document_id,requirement_version_id,engine_mode,conflict_count,omission_count,aligned_count,summary,created_at)
               VALUES(?,?,?,?,?,?,?,?,?)""",
            (
                payload.project_id,
                payload.design_document_id,
                version["id"],
                result["engine_mode"],
                result["conflict_count"],
                result["omission_count"],
                result["aligned_count"],
                result["summary"],
                now,
            ),
        )
        audit_id = cur.lastrowid
        for finding in result["findings"]:
            conn.execute(
                """INSERT INTO design_findings
                   (audit_id,project_id,spec_key,category,label,finding_type,severity,requirement_value,design_value,
                    design_section,design_excerpt,recommendation,ai_disclaimer,decision_status,created_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    audit_id,
                    payload.project_id,
                    finding.get("spec_key", "general"),
                    finding.get("category", "general"),
                    finding.get("label", finding.get("spec_key", "需求")),
                    finding.get("finding_type", "omission"),
                    finding.get("severity", "medium"),
                    finding.get("requirement_value", ""),
                    finding.get("design_value", ""),
                    finding.get("design_section", ""),
                    finding.get("design_excerpt", ""),
                    finding.get("recommendation", "请由工程师复核"),
                    finding.get("ai_disclaimer", AI_DISCLAIMER),
                    finding.get("decision_status", "pending"),
                    now,
                ),
            )
        audit = _row(conn.execute("SELECT * FROM design_audits WHERE id=?", (audit_id,)).fetchone())
        findings = _findings(conn, audit_id)
    return {"audit": audit, "findings": findings, "engine_mode": result["engine_mode"]}


@router.get("/audits")
def list_audits(project_id: int | None = Query(None)) -> list[dict[str, Any]]:
    sql = "SELECT * FROM design_audits WHERE 1=1"
    params: list[Any] = []
    if project_id is not None:
        sql += " AND project_id=?"
        params.append(project_id)
    sql += " ORDER BY id DESC"
    with connection() as conn:
        audits = []
        for audit in conn.execute(sql, params).fetchall():
            item = _row(audit)
            item["findings"] = _findings(conn, item["id"])
            audits.append(item)
        return audits


@router.get("/audits/{audit_id}")
def get_audit(audit_id: int) -> dict[str, Any]:
    with connection() as conn:
        audit = conn.execute("SELECT * FROM design_audits WHERE id=?", (audit_id,)).fetchone()
        if audit is None:
            raise HTTPException(status_code=404, detail="设计比对记录不存在")
        item = _row(audit)
        item["findings"] = _findings(conn, audit_id)
        return item


@router.post("/findings/{finding_id}/decision")
def decide_finding(finding_id: int, payload: FindingDecisionRequest) -> dict[str, Any]:
    with connection() as conn:
        finding = conn.execute("SELECT * FROM design_findings WHERE id=?", (finding_id,)).fetchone()
        if finding is None:
            raise HTTPException(status_code=404, detail="设计发现项不存在")
        now = utc_now()
        conn.execute(
            "UPDATE design_findings SET decision_status=?,reviewer_role=?,review_comment=?,reviewed_at=? WHERE id=?",
            (payload.decision, payload.reviewer_role, payload.comment, now, finding_id),
        )
        conn.execute(
            """INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at)
               VALUES(?,?,?,?,?,?,?,?)""",
            (
                finding["project_id"],
                "design_finding",
                finding_id,
                f"decision_{payload.decision}",
                payload.reviewer_role,
                payload.comment,
                "{}",
                now,
            ),
        )
        return _row(conn.execute("SELECT * FROM design_findings WHERE id=?", (finding_id,)).fetchone())

