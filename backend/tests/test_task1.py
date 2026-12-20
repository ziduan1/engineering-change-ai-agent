"""任务1后端集成验收。

测试使用临时 SQLite 与上传目录，避免污染开发环境数据库。所有需求断言
均通过真实文档内容得到，陌生设备用例用于验证本地解析器没有案例硬编码。
"""
from __future__ import annotations

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config, db, main


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data"


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(db, "APP_DB_PATH", tmp_path / "app.db")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "STORAGE_DIR", tmp_path)
    monkeypatch.setattr(config, "DATA_DIR", DATA_DIR)
    with TestClient(main.app) as test_client:
        yield test_client


def _doc_by_name(client: TestClient, prefix: str) -> dict:
    return next(x for x in client.get("/api/documents").json() if x["filename"].startswith(prefix))


def test_import_and_knowledge_status(client: TestClient):
    response = client.post("/api/documents/import-data-dir", params={"project_id": 1, "reset": "true"})
    assert response.status_code == 200
    imported = response.json()["documents"]
    assert len(imported) == 6
    by_name = {item["filename"]: item["status"] for item in imported}
    assert by_name["04_机巢装配工艺手册_V1_已作废.md"] == "archived"
    assert sum(value == "active" for value in by_name.values()) == 5
    catalog = next(item for item in imported if item["filename"].startswith("00_"))
    assert catalog["doc_type"] == "product_catalog"

    archived = _doc_by_name(client, "04_机巢装配工艺手册_V1")
    changed = client.patch(f"/api/documents/{archived['id']}/status", json={"status": "active"})
    assert changed.status_code == 200
    assert changed.json()["status"] == "active"
    assert client.get(f"/api/documents/{archived['id']}").json()["status"] == "active"
    changed = client.patch(f"/api/documents/{archived['id']}/status", json={"status": "archived"})
    assert changed.json()["status"] == "archived"


def test_sales_v1_v2_diff_and_decisions(client: TestClient):
    assert client.post("/api/documents/import-data-dir", params={"reset": "true"}).status_code == 200
    v1_doc = _doc_by_name(client, "01_")
    v1_response = client.post(
        "/api/sales/extract-requirements",
        json={"project_id": 1, "document_id": v1_doc["id"]},
    )
    assert v1_response.status_code == 200
    v1 = v1_response.json()["version"]
    assert v1["version_label"] == "V1"
    values = {item["spec_key"]: item["value"] for item in v1["items"]}
    assert values["protection_level"] == "IP54"
    assert values["battery_slots"] == "4槽"
    assert values["operating_temperature"] == "-10℃~50℃"
    assert "Matrice 350" in values["adapted_model"]
    assert "1600" in values["overall_dimensions"]
    assert values["communication"] == "4G"
    assert values["delivery_cycle"] == "30天"

    v2_doc = _doc_by_name(client, "02_")
    v2_response = client.post(
        "/api/sales/extract-requirements",
        json={"project_id": 1, "document_id": v2_doc["id"]},
    )
    assert v2_response.status_code == 200
    body = v2_response.json()
    assert body["version"]["version_label"] == "V2"
    # V2 必须保留未变更的适配机型等基线项。
    v2_values = {item["spec_key"]: item["value"] for item in body["version"]["items"]}
    assert "adapted_model" in v2_values
    assert v2_values["battery_slots"] == "6槽"
    diffs = body["diffs"]
    pairs = {(item["old_value"], item["new_value"]) for item in diffs}
    assert ("IP54", "IP65") in pairs
    assert ("4槽", "6槽") in pairs
    assert ("-10℃~50℃", "-25℃~50℃") in pairs
    assert any("加热" in str(item["new_value"]) or "加热" in str(item["label"]) for item in diffs)
    assert all(item["ai_disclaimer"] == "AI 仅作辅助提醒，不替代工程师决策" for item in diffs)
    assert all(item["decision_status"] == "pending" for item in diffs)

    change_id = diffs[0]["id"]
    approved = client.post(
        f"/api/changes/{change_id}/decision",
        json={"decision": "approved", "reviewer_role": "设计工程师", "comment": "已核对变更依据"},
    )
    assert approved.status_code == 200
    assert approved.json()["decision_status"] == "approved"
    assert approved.json()["review_comment"] == "已核对变更依据"
    assert approved.json()["reviewed_at"]
    queried = client.get("/api/changes", params={"decision_status": "approved"})
    assert queried.status_code == 200
    assert queried.json()[0]["id"] == change_id

    rejected = client.post(
        f"/api/changes/{change_id}/decision",
        json={"decision": "rejected", "reviewer_role": "总工", "comment": "需要补充评审"},
    )
    assert rejected.json()["decision_status"] == "rejected"


def test_unfamiliar_equipment_generalization(client: TestClient):
    project = client.post("/api/projects", json={"name": "港口机器人泛化测试"}).json()
    project_id = project["id"]
    v1_text = "港口巡检机器人适配海堤巡检平台，防护等级 IP66，工作温度 -15℃~55℃，配置 2 块备用电池，45 天交付。"
    v2_text = "港口巡检机器人适配海堤巡检平台，防护等级由 IP66 升级至 IP68，工作温度调整为 -30℃~55℃，增配防冻加热器，备用电池增至 8 块，45 天交付。"
    first = client.post(
        "/api/documents/upload",
        data={"project_id": str(project_id), "doc_type": "sales_raw"},
        files={"file": ("robot_v1.txt", io.BytesIO(v1_text.encode("utf-8")), "text/plain")},
    )
    assert first.status_code == 200
    v1 = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": first.json()["id"]})
    assert v1.status_code == 200
    v1_values = {item["spec_key"]: item["value"] for item in v1.json()["version"]["items"]}
    assert v1_values["protection_level"] == "IP66"
    assert v1_values["operating_temperature"] == "-15℃~55℃"
    assert v1_values["battery_slots"] == "2槽"

    second = client.post(
        "/api/documents/upload",
        data={"project_id": str(project_id), "doc_type": "change_minutes"},
        files={"file": ("robot_v2.md", io.BytesIO(v2_text.encode("utf-8")), "text/markdown")},
    )
    assert second.status_code == 200
    v2 = client.post("/api/sales/extract-requirements", json={"project_id": project_id, "document_id": second.json()["id"]})
    assert v2.status_code == 200
    pairs = {(item["old_value"], item["new_value"]) for item in v2.json()["diffs"]}
    assert ("IP66", "IP68") in pairs
    assert ("-15℃~55℃", "-30℃~55℃") in pairs
    assert any("8槽" in str(item["new_value"]) for item in v2.json()["diffs"])
    assert any("加热" in str(item["new_value"]) for item in v2.json()["diffs"])


def test_docx_upload_and_parser_metadata(client: TestClient):
    from docx import Document

    document = Document()
    document.add_heading("设备需求", level=1)
    document.add_paragraph("巡检机器人防护等级 IP67，工作温度 -20℃~45℃。")
    output = io.BytesIO()
    document.save(output)
    response = client.post(
        "/api/documents/upload",
        data={"project_id": "1", "doc_type": "general", "version_label": "V1"},
        files={"file": ("robot.docx", output.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")},
    )
    assert response.status_code == 200
    item = response.json()
    assert item["char_count"] > 0
    detail = client.get(f"/api/documents/{item['id']}").json()
    assert "IP67" in detail["content"]
    assert detail["outline"]
