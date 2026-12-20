"""任务4收官验收的端到端答辩与真实数据切换演练。"""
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
    monkeypatch.setattr(db, "APP_DB_PATH", tmp_path / "e2e.db")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "STORAGE_DIR", tmp_path)
    monkeypatch.setattr(config, "DATA_DIR", DATA_DIR)
    with TestClient(main.app) as test_client:
        yield test_client


def document_rows(client: TestClient, project_id: int) -> list[dict]:
    response = client.get("/api/documents", params={"project_id": project_id})
    assert response.status_code == 200
    return response.json()


def document_by_prefix(client: TestClient, project_id: int, prefix: str) -> dict:
    return next(row for row in document_rows(client, project_id) if row["filename"].startswith(prefix))


def upload(client: TestClient, project_id: int, filename: str, payload: bytes | str, mime: str) -> dict:
    content = payload.encode("utf-8") if isinstance(payload, str) else payload
    response = client.post(
        "/api/documents/upload",
        data={"project_id": str(project_id)},
        files={"file": (filename, io.BytesIO(content), mime)},
    )
    assert response.status_code == 200, response.text
    return response.json()


def decision(client: TestClient, path: str, status: str, role: str, comment: str) -> dict:
    response = client.post(path, json={"decision": status, "reviewer_role": role, "comment": comment})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["decision_status"] == status
    assert body["reviewed_at"]
    assert body["review_comment"] == comment
    return body


def test_demo_script_five_acts(client: TestClient):
    """按答辩脚本走通导入、销售、设计、装配、交付五幕。"""
    imported = client.post("/api/documents/import-data-dir", json={"project_id": 1, "reset": True})
    assert imported.status_code == 200
    imported_docs = imported.json()["documents"]
    assert len(imported_docs) == 6
    assert sum(row["status"] == "active" for row in imported_docs) == 5
    assert sum(row["status"] == "archived" for row in imported_docs) == 1
    catalog = next(row for row in imported_docs if row["filename"].startswith("00_"))
    assert catalog["doc_type"] == "product_catalog"
    archived_v1 = next(row for row in imported_docs if "V1_已作废" in row["filename"])
    assert archived_v1["status"] == "archived"

    sales_doc = document_by_prefix(client, 1, "01_")
    change_doc = document_by_prefix(client, 1, "02_")
    design_doc = document_by_prefix(client, 1, "03_")
    v1_result = client.post("/api/sales/extract-requirements", json={"project_id": 1, "document_id": sales_doc["id"]})
    assert v1_result.status_code == 200
    assert v1_result.json()["version"]["version_label"] == "V1"
    v2_result = client.post("/api/sales/extract-requirements", json={"project_id": 1, "document_id": change_doc["id"]})
    assert v2_result.status_code == 200
    v2_body = v2_result.json()
    assert v2_body["version"]["version_label"] == "V2"
    assert len(v2_body["version"]["items"]) >= len(v1_result.json()["version"]["items"])
    diff_pairs = {(item["old_value"], item["new_value"]) for item in v2_body["diffs"]}
    assert ("IP54", "IP65") in diff_pairs
    assert ("4槽", "6槽") in diff_pairs
    assert ("-10℃~50℃", "-25℃~50℃") in diff_pairs
    assert all(item["ai_disclaimer"] == DISCLAIMER for item in v2_body["diffs"])
    for item in v2_body["diffs"]:
        decision(client, f"/api/changes/{item['id']}/decision", "approved", "销售项目经理", "已确认变更依据")

    versions = client.get("/api/requirements/versions", params={"project_id": 1}).json()
    assert [row["version_label"] for row in versions] == ["V1", "V2"]
    assert client.get(f"/api/requirements/versions/{versions[-1]['id']}").json()["items"]

    compare = client.post(
        "/api/design/compare",
        json={"project_id": 1, "design_document_id": design_doc["id"], "requirement_version_id": v2_body["version"]["id"]},
    )
    assert compare.status_code == 200
    findings = {row["spec_key"]: row for row in compare.json()["findings"]}
    assert findings["protection_level"]["finding_type"] == "conflict"
    assert findings["battery_slots"]["finding_type"] == "conflict"
    assert findings["battery_heating"]["finding_type"] == "omission"
    for row in findings.values():
        assert row["ai_disclaimer"] == DISCLAIMER
        assert row["design_section"] and row["design_excerpt"]
    decision(client, f"/api/design/findings/{findings['protection_level']['id']}/decision", "approved", "设计工程师", "确认密封整改")
    decision(client, f"/api/design/findings/{findings['battery_slots']['id']}/decision", "rejected", "设计工程师", "首次复核驳回")
    decision(client, f"/api/design/findings/{findings['battery_slots']['id']}/decision", "approved", "设计工程师", "复核后确认槽位整改")
    decision(client, f"/api/design/findings/{findings['battery_heating']['id']}/decision", "approved", "电气工程师", "确认补充热管理")

    alerts = client.get("/api/assembly/alerts", params={"project_id": 1})
    assert alerts.status_code == 200
    alert_rows = alerts.json()
    assert alert_rows
    assert all(row["ai_disclaimer"] == DISCLAIMER for row in alert_rows)
    assert any(row["related_sop_citations"] for row in alert_rows)
    for row in alert_rows:
        decision(client, f"/api/assembly/alerts/{row['id']}/decision", "approved", "装配工艺主管", "已知悉并切换工艺")

    questions = [
        ("IP65 硅胶密封圈安装扭矩是多少？有什么紧固要求？", ("2.8", "3.2")),
        ("6 槽换电机械臂定位精度要求多少？新增槽位标定要注意什么？", ("0.25", "4.2")),
        ("-25℃ 电池仓恒温加热模块怎么安装，接线防呆怎么做？", ("黑色", "5.2")),
        ("机巢双开舱门限位开关怎么校准？", ("2.0", "2.2")),
    ]
    v2_sop = "04_机巢装配工艺手册_V2.md"
    for question, (marker, section_marker) in questions:
        qa = client.post("/api/assembly/qa", json={"project_id": 1, "question": question, "top_k": 4})
        assert qa.status_code == 200
        body = qa.json()
        assert marker in body["answer"]
        assert any(section_marker in citation["section"] for citation in body["citations"])
        assert any(row["filename"] == v2_sop for row in body["citations"])
        assert any(row["filename"] == archived_v1["filename"] for row in body["excluded_archived_docs"])
        assert archived_v1["filename"] not in body["answer"]
        assert body["ai_disclaimer"] == DISCLAIMER
        decision(client, f"/api/assembly/qa/{body['id']}/decision", "approved", "装配工程师", "已按生效工艺核验")

    v2_doc = document_by_prefix(client, 1, "04_机巢装配工艺手册_V2")
    assert client.patch(f"/api/documents/{v2_doc['id']}/status", json={"status": "archived"}).status_code == 200
    blocked = client.post("/api/assembly/qa", json={"project_id": 1, "question": "6 槽换电机械臂定位精度"}).json()
    assert any(row["filename"] == v2_doc["filename"] for row in blocked["excluded_archived_docs"])
    assert all(row["filename"] != v2_doc["filename"] for row in blocked["citations"])
    assert client.patch(f"/api/documents/{v2_doc['id']}/status", json={"status": "active"}).status_code == 200
    restored = client.post("/api/assembly/qa", json={"project_id": 1, "question": "6 槽换电机械臂定位精度"}).json()
    assert any(row["filename"] == v2_doc["filename"] for row in restored["citations"])

    summary = client.get("/api/delivery/summary", params={"project_id": 1})
    assert summary.status_code == 200
    summary_body = summary.json()
    assert summary_body["latest_requirement_version"]["version_label"] == "V2"
    assert summary_body["assembly"]["active_sop_count"] == 1
    assert summary_body["assembly"]["archived_sop_count"] == 1
    assert summary_body["risks"]
    risk = summary_body["risks"][0]
    decision(client, f"/api/delivery/risks/{risk['id']}/decision", "approved", "交付项目经理", "已建立缓解措施")
    checklist = client.post("/api/delivery/checklist/generate", json={"project_id": 1}).json()["items"]
    assert checklist
    checklist_text = "\n".join(f"{row['title']} {row['criteria']}" for row in checklist)
    assert "IP65" in checklist_text and "6槽" in checklist_text and "-25℃" in checklist_text
    checked = client.patch(
        f"/api/delivery/checklist/{checklist[0]['id']}",
        json={"checked": True, "checked_by": "交付工程师", "note": "已完成答辩演练核验"},
    )
    assert checked.status_code == 200 and checked.json()["checked"] == 1
    markdown = client.get("/api/delivery/export", params={"project_id": 1, "format": "markdown"})
    assert markdown.status_code == 200 and "FAT/SAT" in markdown.text and "IP65" in markdown.text
    exported = client.get("/api/delivery/export", params={"project_id": 1, "format": "json"})
    assert exported.status_code == 200 and exported.json()["checklist"]


def test_real_data_switch_without_code_changes(client: TestClient):
    """使用陌生项目和 txt/md/docx 文件验证三分钟换数据路径。"""
    project = client.post("/api/projects", json={"name": "光伏电站巡检车真实数据切换演练"})
    assert project.status_code == 201
    project_id = project.json()["id"]

    v1 = upload(
        client,
        project_id,
        "光伏巡检车_客户需求_V1.txt",
        "适配对象：光伏电站巡检车，整机防护等级 IP66，工作温度 -15℃~45℃，备用电池 2 槽。",
        "text/plain",
    )
    change = upload(
        client,
        project_id,
        "光伏巡检车_变更纪要_V2.md",
        "# 评审变更\n\n适配对象保持不变。变更后整机防护等级升级为 IP67，工作温度调整为 -30℃~45℃，备用电池槽增至 4 槽，新增温控加热模块。",
        "text/markdown",
    )
    old_sop = upload(
        client,
        project_id,
        "光伏巡检车工艺_V1_已作废.md",
        "# 旧版作业\n\n旧版扭矩 1.2 N·m，文档已作废。",
        "text/markdown",
    )
    new_sop = upload(
        client,
        project_id,
        "光伏巡检车工艺_V2.md",
        "# 光伏巡检车工艺\n\n## 校准\n光伏巡检车激光雷达校准扭矩 5.5 N·m，IP67 外壳检验合格后放行。",
        "text/markdown",
    )

    from docx import Document

    docx = Document()
    docx.add_heading("光伏巡检车设计方案", level=1)
    docx.add_paragraph("整机防护等级 IP66，备用电池槽 2 槽。")
    docx.add_heading("热管理", level=2)
    docx.add_paragraph("未配置温控加热模块，功率预算不包含加热器。")
    buffer = io.BytesIO()
    docx.save(buffer)
    design = upload(
        client,
        project_id,
        "光伏巡检车_设计方案_V1.docx",
        buffer.getvalue(),
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )

    docs = document_rows(client, project_id)
    assert {row["doc_type"] for row in docs} == {"sales_raw", "change_minutes", "design_doc", "sop_manual"}
    assert next(row for row in docs if row["id"] == old_sop["id"])["status"] == "archived"
    assert next(row for row in docs if row["id"] == new_sop["id"])["status"] == "active"
    assert next(row for row in docs if row["id"] == design["id"])["version_label"] == "V1"

    first = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": v1["id"]})
    assert first.status_code == 200 and first.json()["version"]["version_label"] == "V1"
    second = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": change["id"]})
    assert second.status_code == 200
    pairs = {(row["old_value"], row["new_value"]) for row in second.json()["diffs"]}
    assert ("IP66", "IP67") in pairs
    assert ("2槽", "4槽") in pairs
    assert ("-15℃~45℃", "-30℃~45℃") in pairs
    assert any("加热" in str(row["new_value"]) or "加热" in str(row["label"]) for row in second.json()["diffs"])

    audit = client.post("/api/design/compare", json={"project_id": project_id, "design_document_id": design["id"]})
    assert audit.status_code == 200
    finding_map = {row["spec_key"]: row for row in audit.json()["findings"]}
    assert finding_map["protection_level"]["finding_type"] == "conflict"
    assert finding_map["battery_slots"]["finding_type"] == "conflict"
    assert finding_map["battery_heating"]["finding_type"] == "omission"

    qa = client.post("/api/assembly/qa", json={"project_id": project_id, "question": "光伏巡检车激光雷达校准扭矩是多少？"})
    assert qa.status_code == 200
    qa_body = qa.json()
    assert "5.5" in qa_body["answer"]
    assert any(row["filename"] == new_sop["filename"] for row in qa_body["citations"])
    assert any(row["filename"] == old_sop["filename"] for row in qa_body["excluded_archived_docs"])

    checklist = client.post("/api/delivery/checklist/generate", json={"project_id": project_id}).json()["items"]
    assert checklist
    assert any("IP67" in f"{row['title']} {row['criteria']}" for row in checklist)
    report = client.get("/api/delivery/export", params={"project_id": project_id, "format": "markdown"})
    assert report.status_code == 200 and "IP67" in report.text and "FAT/SAT" in report.text
