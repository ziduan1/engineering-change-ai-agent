"""任务2后端集成验收。"""
from __future__ import annotations

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config, db, main


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"
DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(db, "APP_DB_PATH", tmp_path / "task2.db")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "STORAGE_DIR", tmp_path)
    monkeypatch.setattr(config, "DATA_DIR", DATA_DIR)
    with TestClient(main.app) as test_client:
        yield test_client


def bootstrap(client: TestClient, project_id: int = 1) -> tuple[list[dict], int, dict]:
    imported = client.post("/api/documents/import-data-dir", json={"project_id": project_id, "reset": True})
    assert imported.status_code == 200
    docs = client.get("/api/documents", params={"project_id": project_id}).json()
    sales = next(item for item in docs if item["filename"].startswith("01_"))
    change = next(item for item in docs if item["filename"].startswith("02_"))
    design = next(item for item in docs if item["filename"].startswith("03_"))
    assert client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": sales["id"]}).status_code == 200
    version = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": change["id"]}).json()["version"]
    return docs, version["id"], design


def test_design_compare_and_human_decisions(client: TestClient):
    _docs, version_id, design = bootstrap(client)
    response = client.post(
        "/api/design/compare",
        json={"project_id": 1, "design_document_id": design["id"], "requirement_version_id": version_id},
    )
    assert response.status_code == 200
    body = response.json()
    findings = {item["spec_key"]: item for item in body["findings"]}
    assert findings["protection_level"]["finding_type"] == "conflict"
    assert findings["battery_slots"]["finding_type"] == "conflict"
    assert findings["battery_heating"]["finding_type"] == "omission"
    assert findings["adapted_model"]["finding_type"] == "aligned"
    for finding in body["findings"]:
        assert finding["ai_disclaimer"] == DISCLAIMER
        assert finding["design_section"]
        assert finding["design_excerpt"]
        assert finding["decision_status"] == "pending"

    finding_id = findings["protection_level"]["id"]
    decided = client.post(
        f"/api/design/findings/{finding_id}/decision",
        json={"decision": "approved", "reviewer_role": "机械工程师", "comment": "冲突确认，纳入整改"},
    )
    assert decided.status_code == 200
    assert decided.json()["decision_status"] == "approved"
    assert decided.json()["reviewed_at"]
    assert decided.json()["review_comment"] == "冲突确认，纳入整改"


def test_rag_active_filter_and_realtime_refresh(client: TestClient):
    docs, _version_id, _design = bootstrap(client)
    v2_doc = next(item for item in docs if item["filename"].endswith("V2.md"))
    old_doc = next(item for item in docs if "V1_已作废" in item["filename"])
    questions = [
        ("IP65 硅胶密封圈安装扭矩是多少？有什么紧固要求？", ("2.8", "3.2")),
        ("6 槽换电机械臂定位精度要求多少？新增槽位标定要注意什么？", ("0.25", "4.2")),
        ("-25℃ 电池仓恒温加热模块怎么安装，接线防呆怎么做？", ("黑色", "5.2")),
        ("机巢双开舱门限位开关怎么校准？", ("2.0", "2.2")),
    ]
    for question, (marker, section_marker) in questions:
        response = client.post("/api/assembly/qa", json={"project_id": 1, "question": question, "top_k": 4})
        assert response.status_code == 200
        body = response.json()
        assert body["engine_mode"] == "local_engine"
        assert marker in body["answer"]
        assert any(section_marker in citation["section"] for citation in body["citations"])
        assert any(item["filename"] == old_doc["filename"] for item in body["excluded_archived_docs"])
        assert old_doc["filename"] not in body["answer"]
        assert all(item["filename"] == v2_doc["filename"] for item in body["citations"])
        assert "±0.50" not in body["answer"]
        assert "1.5 N·m" not in body["answer"]

    archived = client.patch(f"/api/documents/{v2_doc['id']}/status", json={"status": "archived"})
    assert archived.status_code == 200
    after_archive = client.post("/api/assembly/qa", json={"project_id": 1, "question": "6 槽换电机械臂定位精度"}).json()
    assert any(item["filename"] == v2_doc["filename"] for item in after_archive["excluded_archived_docs"])
    assert all(item["filename"] != v2_doc["filename"] for item in after_archive["citations"])

    assert client.patch(f"/api/documents/{v2_doc['id']}/status", json={"status": "active"}).status_code == 200
    restored = client.post("/api/assembly/qa", json={"project_id": 1, "question": "6 槽换电机械臂定位精度"}).json()
    assert any(item["filename"] == v2_doc["filename"] for item in restored["citations"])

    new_sop = "激光雷达校准工艺\n\n校准支架紧固扭矩为 5.5 N·m，完成后记录重复定位误差。"
    uploaded = client.post(
        "/api/documents/upload",
        data={"project_id": "1", "doc_type": "sop_manual", "version_label": "V3"},
        files={"file": ("激光雷达工艺_V3.md", io.BytesIO(new_sop.encode("utf-8")), "text/markdown")},
    )
    assert uploaded.status_code == 200
    new_answer = client.post("/api/assembly/qa", json={"project_id": 1, "question": "激光雷达校准扭矩是多少？"}).json()
    assert "5.5" in new_answer["answer"]
    assert any(item["filename"] == "激光雷达工艺_V3.md" for item in new_answer["citations"])


def test_assembly_alerts_and_delivery_outputs(client: TestClient):
    _docs, _version_id, _design = bootstrap(client)
    alerts = client.get("/api/assembly/alerts", params={"project_id": 1})
    assert alerts.status_code == 200
    alert_rows = alerts.json()
    assert alert_rows
    assert all(item["ai_disclaimer"] == DISCLAIMER for item in alert_rows)
    assert any(item["related_sop_citations"] for item in alert_rows)
    alert_decision = client.post(
        f"/api/assembly/alerts/{alert_rows[0]['id']}/decision",
        json={"decision": "approved", "reviewer_role": "装配工程师", "comment": "已知悉并切换工艺"},
    )
    assert alert_decision.status_code == 200
    assert alert_decision.json()["decision_status"] == "approved"

    summary = client.get("/api/delivery/summary", params={"project_id": 1})
    assert summary.status_code == 200
    data = summary.json()
    assert data["sales"]["change_count"] >= 1
    assert data["assembly"]["active_sop_count"] == 1
    assert data["assembly"]["archived_sop_count"] == 1
    assert data["risks"]
    assert all(item["ai_disclaimer"] == DISCLAIMER for item in data["risks"])

    generated = client.post("/api/delivery/checklist/generate", json={"project_id": 1})
    assert generated.status_code == 200
    checklist = generated.json()["items"]
    assert checklist
    joined = "\n".join(f"{item['title']} {item['criteria']}" for item in checklist)
    assert "IP65" in joined
    assert "6槽" in joined or "6 槽" in joined
    assert "-25℃" in joined
    item_id = checklist[0]["id"]
    updated = client.patch(
        f"/api/delivery/checklist/{item_id}",
        json={"checked": True, "checked_by": "交付工程师", "note": "已完成现场核验"},
    )
    assert updated.status_code == 200
    assert updated.json()["checked"] == 1

    risk = data["risks"][0]
    risk_decision = client.post(
        f"/api/delivery/risks/{risk['id']}/decision",
        json={"decision": "approved", "reviewer_role": "项目经理", "comment": "已建立缓解措施"},
    )
    assert risk_decision.status_code == 200
    assert risk_decision.json()["decision_status"] == "approved"

    markdown = client.get("/api/delivery/export", params={"project_id": 1, "format": "markdown"})
    assert markdown.status_code == 200
    assert "FAT/SAT" in markdown.text
    assert "IP65" in markdown.text
    exported_json = client.get("/api/delivery/export", params={"project_id": 1, "format": "json"})
    assert exported_json.status_code == 200
    assert "checklist" in exported_json.json()


def test_stranger_equipment_design_rag_and_checklist(client: TestClient):
    project = client.post("/api/projects", json={"name": "港口巡检机器人任务2泛化"}).json()
    project_id = project["id"]
    v1 = "港口巡检机器人需求：防护等级 IP66，工作温度 -15℃~55℃，备用电池 2 槽。"
    v2 = "港口巡检机器人需求：防护等级升级为 IP68，工作温度调整为 -30℃~55℃，备用电池增至 8 槽，新增防冻加热模块。"
    design = "# 设计方案\n\n防护等级 IP66，备用电池 2 槽。\n\n## 热管理\n无防冻加热模块。"
    sop = "# 激光雷达工艺\n\n激光雷达校准扭矩 5.5 N·m，IP68 外壳检验合格后放行。"

    def upload(name: str, content: str, doc_type: str) -> dict:
        result = client.post(
            "/api/documents/upload",
            data={"project_id": str(project_id), "doc_type": doc_type},
            files={"file": (name, io.BytesIO(content.encode("utf-8")), "text/markdown")},
        )
        assert result.status_code == 200
        return result.json()

    d1 = upload("robot_v1.md", v1, "sales_raw")
    d2 = upload("robot_v2.md", v2, "change_minutes")
    dd = upload("robot_design.md", design, "design_doc")
    upload("robot_sop.md", sop, "sop_manual")
    assert client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": d1["id"]}).status_code == 200
    v2_result = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": d2["id"]}).json()
    pairs = {(item["old_value"], item["new_value"]) for item in v2_result["diffs"]}
    assert ("IP66", "IP68") in pairs
    assert any("8槽" in str(item["new_value"]) for item in v2_result["diffs"])
    audit = client.post("/api/design/compare", json={"project_id": project_id, "design_document_id": dd["id"]}).json()
    finding_map = {item["spec_key"]: item for item in audit["findings"]}
    assert finding_map["protection_level"]["finding_type"] == "conflict"
    assert finding_map["battery_slots"]["finding_type"] == "conflict"
    qa = client.post("/api/assembly/qa", json={"project_id": project_id, "question": "激光雷达校准扭矩是多少？"}).json()
    assert "5.5" in qa["answer"]
    checklist = client.post("/api/delivery/checklist/generate", json={"project_id": project_id}).json()["items"]
    assert checklist
    assert any("IP68" in f"{item['title']} {item['criteria']}" for item in checklist)


def test_reset_clears_runtime_records_and_latest_audit_is_used(client: TestClient):
    docs, version_id, design = bootstrap(client)
    assert client.post("/api/design/compare", json={"project_id": 1, "design_document_id": design["id"], "requirement_version_id": version_id}).status_code == 200
    assert client.post("/api/design/compare", json={"project_id": 1, "design_document_id": design["id"], "requirement_version_id": version_id}).status_code == 200
    assert client.post("/api/assembly/qa", json={"project_id": 1, "question": "请说明当前工艺手册的关键装配要求"}).status_code == 200
    assert client.get("/api/assembly/alerts", params={"project_id": 1}).json()
    assert client.post("/api/delivery/checklist/generate", json={"project_id": 1}).status_code == 200

    summary = client.get("/api/delivery/summary", params={"project_id": 1}).json()
    latest_audit = summary["design"]["latest_audit"]["id"]
    with db.connection() as conn:
        total_findings = conn.execute("SELECT COUNT(*) AS n FROM design_findings WHERE project_id=?", (1,)).fetchone()["n"]
        latest_findings = conn.execute("SELECT COUNT(*) AS n FROM design_findings WHERE project_id=? AND audit_id=?", (1, latest_audit)).fetchone()["n"]
    assert total_findings > latest_findings
    assert summary["design"]["finding_count"] == latest_findings

    reset = client.post("/api/documents/import-data-dir", json={"project_id": 1, "reset": True})
    assert reset.status_code == 200
    assert client.get("/api/assembly/qa/history", params={"project_id": 1}).json() == []
    assert client.get("/api/delivery/checklist", params={"project_id": 1}).json() == []
    assert client.get("/api/delivery/summary", params={"project_id": 1}).json()["risks"] == []
    with db.connection() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM audit_logs WHERE project_id=?", (1,)).fetchone()["n"] == 0
