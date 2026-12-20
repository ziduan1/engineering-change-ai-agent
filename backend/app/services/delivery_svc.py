"""交付阶段的实时汇总、风险、验收清单和报告生成。"""
from __future__ import annotations

import json
import hashlib
import re
from typing import Any

from ..db import utc_now
from .llm_client import get_llm_client
from .rag_svc import AI_DISCLAIMER, split_sections


def _row(row: Any) -> dict[str, Any]:
    return dict(row) if row is not None else {}


def _rows(rows: Any) -> list[dict[str, Any]]:
    return [dict(row) for row in rows]


def _decode(value: Any, fallback: Any) -> Any:
    try:
        return json.loads(value or "")
    except (TypeError, json.JSONDecodeError):
        return fallback


def _latest_version(conn: Any, project_id: int) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM requirement_versions WHERE project_id=? ORDER BY id DESC LIMIT 1", (project_id,)).fetchone()
    return _row(row) if row else None


def _latest_audit_id(conn: Any, project_id: int) -> int | None:
    row = conn.execute(
        "SELECT id FROM design_audits WHERE project_id=? ORDER BY id DESC LIMIT 1",
        (project_id,),
    ).fetchone()
    return int(row["id"]) if row else None


def sync_delivery_risks(conn: Any, project_id: int) -> list[dict[str, Any]]:
    """基于实时上游状态同步风险，保留已有人工决策字段。"""
    risks: list[dict[str, str]] = []
    pending_changes = conn.execute(
        "SELECT COUNT(*) AS n FROM change_diffs WHERE project_id=? AND decision_status='pending'", (project_id,)
    ).fetchone()["n"]
    if pending_changes:
        risks.append({
            "risk_key": "pending_requirement_changes",
            "title": "存在未确认需求变更",
            "severity": "high",
            "description": f"当前有 {pending_changes} 条需求变更仍等待工程师确认。",
            "mitigation": "由项目经理逐项核对变更影响并完成确认或驳回。",
            "source_ref": "change_diffs",
        })
    latest_audit_id = _latest_audit_id(conn, project_id)
    if latest_audit_id is None:
        pending_findings = 0
    else:
        pending_findings = conn.execute(
            "SELECT COUNT(*) AS n FROM design_findings WHERE project_id=? AND audit_id=? AND finding_type IN ('conflict','omission') AND decision_status='pending'",
            (project_id, latest_audit_id),
        ).fetchone()["n"]
    if pending_findings:
        risks.append({
            "risk_key": "open_design_findings",
            "title": "存在未闭环设计冲突或遗漏",
            "severity": "high",
            "description": f"当前有 {pending_findings} 条设计审计问题尚未完成工程师决策。",
            "mitigation": "完成整改复核并在设计审计记录中确认闭环。",
            "source_ref": "design_findings",
        })
    power_change = conn.execute(
        "SELECT COUNT(*) AS n FROM change_diffs WHERE project_id=? AND spec_key IN ('power_supply','battery_heating') AND decision_status!='rejected'",
        (project_id,),
    ).fetchone()["n"]
    if power_change:
        risks.append({
            "risk_key": "power_or_thermal_change",
            "title": "供电或热管理规格发生变化",
            "severity": "high",
            "description": "变更涉及供电容量或热管理模块，现场配电和安全验证需要前置确认。",
            "mitigation": "核对功率清单、空开选型、绝缘与温控联锁测试记录。",
            "source_ref": "change_diffs.power_supply/battery_heating",
        })
    complex_change = conn.execute(
        "SELECT COUNT(*) AS n FROM change_diffs WHERE project_id=? AND decision_status!='rejected' AND spec_key IN ('protection_level','battery_slots','operating_temperature')",
        (project_id,),
    ).fetchone()["n"]
    if complex_change:
        risks.append({
            "risk_key": "complex_spec_change",
            "title": "关键环境或容量规格变更需专项验收",
            "severity": "medium",
            "description": "环境防护、温度范围或容量规格发生变化，交付测试范围需要同步更新。",
            "mitigation": "将防护、低温、容量和连续运行测试纳入 FAT/SAT 记录。",
            "source_ref": "change_diffs",
        })
    # 配置 LLM 时补充结构化风险候选，调用失败保持本地规则结果不变。
    llm_client = get_llm_client()
    if llm_client.engine_mode == "llm":
        finding_sql = "SELECT spec_key,label,finding_type,requirement_value,design_value FROM design_findings WHERE project_id=?"
        finding_params: tuple[Any, ...] = (project_id,)
        if latest_audit_id is not None:
            finding_sql += " AND audit_id=?"
            finding_params = (project_id, latest_audit_id)
        context = json.dumps({"changes": _rows(conn.execute("SELECT spec_key,label,old_value,new_value FROM change_diffs WHERE project_id=? AND decision_status!='rejected'", (project_id,)).fetchall()), "findings": _rows(conn.execute(finding_sql, finding_params).fetchall())}, ensure_ascii=False)
        result = llm_client.request_json(
            "根据工程变更上下文识别交付风险。仅输出 JSON {risks:[{risk_key,title,severity,description,mitigation,source_ref}]}，不要补造输入中不存在的事实。",
            context,
        )
        candidates = result.get("risks") if isinstance(result, dict) else None
        if isinstance(candidates, list):
            for candidate in candidates:
                if not isinstance(candidate, dict) or not candidate.get("title"):
                    continue
                stable = str(candidate.get("risk_key") or candidate["title"])
                key = "llm_" + hashlib.sha1(stable.encode("utf-8")).hexdigest()[:12]
                risks.append({
                    "risk_key": key,
                    "title": str(candidate["title"]),
                    "severity": str(candidate.get("severity") or "medium") if str(candidate.get("severity") or "medium") in {"high", "medium", "low", "info"} else "medium",
                    "description": str(candidate.get("description") or ""),
                    "mitigation": str(candidate.get("mitigation") or ""),
                    "source_ref": str(candidate.get("source_ref") or "LLM 风险建议"),
                })
    now = utc_now()
    for risk in risks:
        conn.execute(
            """INSERT INTO delivery_risks(project_id,risk_key,title,severity,description,mitigation,source_ref,created_at)
               VALUES(?,?,?,?,?,?,?,?)
               ON CONFLICT(project_id,risk_key) DO UPDATE SET title=excluded.title,severity=excluded.severity,
               description=excluded.description,mitigation=excluded.mitigation,source_ref=excluded.source_ref""",
            (project_id, risk["risk_key"], risk["title"], risk["severity"], risk["description"], risk["mitigation"], risk["source_ref"], now),
        )
    # 已不再触发的风险保留历史状态，但不再列入当前汇总。
    active_keys = {risk["risk_key"] for risk in risks}
    rows = _rows(conn.execute("SELECT * FROM delivery_risks WHERE project_id=? ORDER BY id", (project_id,)).fetchall())
    return [risk for risk in rows if risk.get("risk_key") in active_keys]


def _documents_bundle(conn: Any, project_id: int) -> dict[str, list[dict[str, Any]]]:
    active = _rows(conn.execute("SELECT id,filename,doc_type,version_label,status,created_at FROM documents WHERE project_id=? AND status='active' ORDER BY id", (project_id,)).fetchall())
    archived = _rows(conn.execute("SELECT id,filename,doc_type,version_label,status,created_at FROM documents WHERE project_id=? AND status='archived' ORDER BY id", (project_id,)).fetchall())
    return {"active": active, "archived": archived}


def get_delivery_summary(conn: Any, project_id: int) -> dict[str, Any]:
    latest = _latest_version(conn, project_id)
    changes = _rows(conn.execute("SELECT * FROM change_diffs WHERE project_id=? ORDER BY id", (project_id,)).fetchall())
    audits = _rows(conn.execute("SELECT * FROM design_audits WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall())
    latest_audit = audits[0] if audits else None
    if latest_audit is None:
        findings = []
    else:
        findings = _rows(conn.execute("SELECT * FROM design_findings WHERE project_id=? AND audit_id=? ORDER BY id", (project_id, latest_audit["id"])).fetchall())
    active_sop = conn.execute("SELECT COUNT(*) AS n FROM documents WHERE project_id=? AND status='active' AND doc_type='sop_manual'", (project_id,)).fetchone()["n"]
    archived_sop = conn.execute("SELECT COUNT(*) AS n FROM documents WHERE project_id=? AND status='archived' AND doc_type='sop_manual'", (project_id,)).fetchone()["n"]
    alerts = _rows(conn.execute("SELECT * FROM assembly_alerts WHERE project_id=? ORDER BY id", (project_id,)).fetchall())
    checklist = _rows(conn.execute("SELECT * FROM delivery_checklist_items WHERE project_id=? ORDER BY id", (project_id,)).fetchall())
    risks = sync_delivery_risks(conn, project_id)
    pending_changes = sum(1 for item in changes if item.get("decision_status") == "pending")
    approved_changes = sum(1 for item in changes if item.get("decision_status") == "approved")
    open_findings = sum(1 for item in findings if item.get("finding_type") in {"conflict", "omission"} and item.get("decision_status") == "pending")
    checked = sum(1 for item in checklist if int(item.get("checked", 0)) == 1)
    signed_alerts = sum(1 for item in alerts if item.get("decision_status") == "approved")
    return {
        "project_id": project_id,
        "latest_requirement_version": latest,
        "sales": {"version_count": len({_row(v).get("id") for v in conn.execute("SELECT id FROM requirement_versions WHERE project_id=?", (project_id,)).fetchall()}), "change_count": len(changes), "pending_change_count": pending_changes, "approved_change_count": approved_changes},
        "design": {"audit_count": len(audits), "latest_audit": latest_audit, "finding_count": len(findings), "open_finding_count": open_findings},
        "assembly": {"active_sop_count": active_sop, "archived_sop_count": archived_sop, "alert_count": len(alerts), "signed_alert_count": signed_alerts},
        "delivery": {"checklist_total": len(checklist), "checklist_checked": checked, "checklist_pending": len(checklist) - checked, "risk_count": len(risks)},
        "documents_bundle": _documents_bundle(conn, project_id),
        "risks": risks,
        "alerts": [{**alert, "related_sop_citations": _decode(alert.get("related_sop_citations_json"), [])} for alert in alerts],
        "checklist_progress": {"checked": checked, "total": len(checklist)},
    }


def _insert_checklist_item(conn: Any, project_id: int, category: str, title: str, criteria: str, source_ref: str, related_spec_key: str = "") -> None:
    existing = conn.execute(
        "SELECT id FROM delivery_checklist_items WHERE project_id=? AND title=? AND criteria=?",
        (project_id, title, criteria),
    ).fetchone()
    if existing:
        return
    now = utc_now()
    conn.execute(
        "INSERT INTO delivery_checklist_items(project_id,category,title,criteria,source_ref,related_spec_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        (project_id, category, title, criteria, source_ref, related_spec_key, now, now),
    )


def generate_delivery_checklist(conn: Any, project_id: int, regenerate: bool = False) -> list[dict[str, Any]]:
    latest = _latest_version(conn, project_id)
    if regenerate:
        # 保留已勾选项目，未勾选项目由当前数据重新生成。
        conn.execute("DELETE FROM delivery_checklist_items WHERE project_id=? AND checked=0", (project_id,))
    if latest:
        items = conn.execute("SELECT * FROM requirement_items WHERE version_id=? ORDER BY id", (latest["id"],)).fetchall()
        for item in items:
            item = _row(item)
            _insert_checklist_item(conn, project_id, "requirement", f"确认{item['label']}", str(item.get("value", "")), f"需求 {latest['version_label']}", item.get("spec_key", ""))
    diffs = conn.execute("SELECT * FROM change_diffs WHERE project_id=? AND decision_status!='rejected' ORDER BY id", (project_id,)).fetchall()
    for diff in diffs:
        diff = _row(diff)
        _insert_checklist_item(conn, project_id, "change", f"复核变更 {diff.get('label', diff.get('spec_key', ''))}", str(diff.get("new_value", "")), "需求变更 Diff", diff.get("spec_key", ""))
    latest_audit_id = _latest_audit_id(conn, project_id)
    if latest_audit_id is None:
        findings = []
    else:
        findings = conn.execute("SELECT * FROM design_findings WHERE project_id=? AND audit_id=? AND finding_type IN ('conflict','omission') AND decision_status!='rejected' ORDER BY id", (project_id, latest_audit_id)).fetchall()
    for finding in findings:
        finding = _row(finding)
        criteria = finding.get("recommendation") or finding.get("design_value") or finding.get("requirement_value", "")
        _insert_checklist_item(conn, project_id, "design_retest", f"复验设计整改 {finding.get('label', finding.get('spec_key', ''))}", criteria, f"设计审计 #{finding.get('audit_id')}", finding.get("spec_key", ""))
    # 从生效工艺手册的检验/放行句子动态生成工艺验收项。
    docs = conn.execute("SELECT id,filename,version_label,content FROM documents WHERE project_id=? AND status='active' AND doc_type='sop_manual' ORDER BY id", (project_id,)).fetchall()
    for doc in docs:
        for chunk in split_sections(doc["content"]):
            for sentence in re.split(r"(?<=[。！？；;])\s*", chunk["content"]):
                sentence = sentence.strip()
                if len(sentence) < 8 or not re.search(r"检验|测试|验证|要求|必须|放行|点检|核对", sentence):
                    continue
                title = f"工艺放行：{chunk['section']}"
                _insert_checklist_item(conn, project_id, "sop", title, sentence[:500], f"{doc['filename']} · {chunk['section']}")
                break
    return _rows(conn.execute("SELECT * FROM delivery_checklist_items WHERE project_id=? ORDER BY id", (project_id,)).fetchall())


def get_checklist(conn: Any, project_id: int) -> list[dict[str, Any]]:
    return _rows(conn.execute("SELECT * FROM delivery_checklist_items WHERE project_id=? ORDER BY id", (project_id,)).fetchall())


def export_report(conn: Any, project_id: int, fmt: str = "markdown") -> dict[str, Any] | str:
    summary = get_delivery_summary(conn, project_id)
    checklist = get_checklist(conn, project_id)
    changes = _rows(conn.execute("SELECT id,spec_key,label,old_value,new_value,decision_status,reviewer_role,review_comment FROM change_diffs WHERE project_id=? ORDER BY id", (project_id,)).fetchall())
    latest_audit_id = _latest_audit_id(conn, project_id)
    if latest_audit_id is None:
        findings = []
    else:
        findings = _rows(conn.execute("SELECT id,spec_key,label,finding_type,severity,decision_status,review_comment FROM design_findings WHERE project_id=? AND audit_id=? ORDER BY id", (project_id, latest_audit_id)).fetchall())
    risks = summary["risks"]
    if fmt.lower() == "json":
        return {"project_id": project_id, "summary": summary, "changes": changes, "design_findings": findings, "checklist": checklist, "risks": risks}
    lines = ["# 出厂验收与交付报告", "", f"- 项目 ID：{project_id}", f"- 最新需求版本：{(summary.get('latest_requirement_version') or {}).get('version_label', '未生成')}", "", "## 变更记录"]
    lines.extend(f"- {item['label']}：{item['old_value']} → {item['new_value']}（{item['decision_status']}）" for item in changes)
    lines.append("\n## 设计审计")
    lines.extend(f"- {item['label']}：{item['finding_type']} / {item['severity']} / {item['decision_status']}" for item in findings)
    lines.append("\n## 交付风险")
    lines.extend(f"- {risk['title']}：{risk['description']}（{risk['decision_status']}）" for risk in risks)
    lines.append("\n## 知识库文档状态")
    bundle = summary.get("documents_bundle", {})
    lines.append("### 生效中")
    lines.extend(
        f"- {item['filename']}（{item.get('version_label') or '未标版本'} · {item.get('doc_type', 'general')}）"
        for item in bundle.get("active", [])
    )
    lines.append("### 已归档作废")
    lines.extend(
        f"- {item['filename']}（{item.get('version_label') or '未标版本'} · 已屏蔽检索）"
        for item in bundle.get("archived", [])
    )
    lines.append("\n## FAT/SAT 验收清单")
    lines.extend(f"- [{'x' if int(item.get('checked', 0)) else ' '}] {item['title']}：{item['criteria']}（来源：{item['source_ref']}）" for item in checklist)
    return "\n".join(lines) + "\n"
