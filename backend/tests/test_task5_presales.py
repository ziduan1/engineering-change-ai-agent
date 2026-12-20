"""任务5售前与企业产品库升级验收。"""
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
    monkeypatch.setattr(db, "APP_DB_PATH", tmp_path / "task5.db")
    monkeypatch.setattr(config, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(config, "STORAGE_DIR", tmp_path)
    monkeypatch.setattr(config, "DATA_DIR", DATA_DIR)
    with TestClient(main.app) as test_client:
        yield test_client


def _upload(client: TestClient, filename: str, payload: bytes, project_id: int = 1):
    return client.post(
        "/api/documents/upload",
        data={"project_id": str(project_id)},
        files={"file": (filename, io.BytesIO(payload), "application/octet-stream")},
    )


def test_pptx_xlsx_upload_and_outline(client: TestClient):
    from openpyxl import Workbook
    from pptx import Presentation
    from pptx.util import Inches

    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[5])
    slide.shapes.title.text = "动态产品参数"
    box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(5), Inches(1))
    box.text_frame.text = "型号与环境参数"
    table = slide.shapes.add_table(2, 2, Inches(1), Inches(2), Inches(5), Inches(1)).table
    table.cell(0, 0).text = "型号"
    table.cell(0, 1).text = "防护等级"
    table.cell(1, 0).text = "ROVER-R100"
    table.cell(1, 1).text = "IP67"
    pptx_bytes = io.BytesIO()
    presentation.save(pptx_bytes)
    uploaded = _upload(client, "陌生产品参数.pptx", pptx_bytes.getvalue())
    assert uploaded.status_code == 200
    assert uploaded.json()["doc_type"] == "product_catalog"
    detail = client.get(f"/api/documents/{uploaded.json()['id']}").json()
    assert "## 第 1 页：动态产品参数" in detail["content"]
    assert any("第 1 页" in item["title"] for item in detail["outline"])

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "型号表"
    sheet.append(["型号", "适配对象", "防护等级"])
    sheet.append(["ROVER-R100", "工业巡检机器人", "IP67"])
    xlsx_bytes = io.BytesIO()
    workbook.save(xlsx_bytes)
    uploaded = _upload(client, "陌生产品参数.xlsx", xlsx_bytes.getvalue())
    assert uploaded.status_code == 200
    assert uploaded.json()["doc_type"] == "product_catalog"
    detail = client.get(f"/api/documents/{uploaded.json()['id']}").json()
    assert "## 工作表：型号表" in detail["content"]
    assert "ROVER-R100" in detail["content"]


def test_catalog_query_and_presales_multiturn(client: TestClient):
    imported = client.post("/api/documents/import-data-dir", json={"project_id": 1, "reset": True})
    assert imported.status_code == 200
    assert len(imported.json()["documents"]) == 6
    assert sum(row["status"] == "active" for row in imported.json()["documents"]) == 5
    products = client.get("/api/presales/products", params={"project_id": 1}).json()
    assert products["catalog_count"] == 4
    assert len({row["model_code"] for row in products["products"]}) == 4

    session = client.post("/api/presales/sessions", json={"project_id": 1}).json()
    sid = session["id"]
    first = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "我想做一套无人机机场，飞 M350"}).json()
    assert first["collected_specs"]["adapted_model"] == "M350"
    assert first["assistant_message"]["suggested_replies"]
    second = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "要自动换电，4槽，IP54，-10℃~50℃，4G图传"}).json()
    assert second["product_match"]["best_match"]["model_code"] == "LY-Nest-X400"
    assert second["product_match"]["best_match"]["match_score"] >= 90
    third = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "客户更新了需求，改成 IP65、6槽、-25℃ 并增加电池仓恒温加热模块"}).json()
    assert third["collected_specs"]["protection_level"] == "IP65"
    assert third["collected_specs"]["battery_slots"] == "6槽"
    assert "-25" in third["collected_specs"]["operating_temperature"]
    assert third["product_match"]["best_match"]["model_code"] == "LY-Nest-X400"
    assert len(third["product_match"]["custom_gaps"]) == 3
    assert any("加热" in row["gap_summary"] for row in third["product_match"]["custom_gaps"])


def test_presales_publish_drives_design_and_delivery(client: TestClient):
    client.post("/api/documents/import-data-dir", json={"project_id": 1, "reset": True})
    sid = client.post("/api/presales/sessions", json={"project_id": 1}).json()["id"]
    for message in ("飞 M350", "自动换电，4槽，IP54，-10℃~50℃，4G图传"):
        assert client.post(f"/api/presales/sessions/{sid}/chat", json={"message": message}).status_code == 200
    published = client.post(f"/api/presales/sessions/{sid}/publish", json={"reviewer_role": "销售工程师"})
    assert published.status_code == 200
    assert published.json()["version"]["version_label"] == "V1"
    design = next(row for row in client.get("/api/documents").json() if row["filename"].startswith("03_"))
    compared = client.post("/api/design/compare", json={"project_id": 1, "design_document_id": design["id"]})
    assert compared.status_code == 200
    checklist = client.post("/api/delivery/checklist/generate", json={"project_id": 1}).json()["items"]
    assert checklist


def test_unfamiliar_xlsx_catalog_is_dynamic(client: TestClient):
    project_id = client.post("/api/projects", json={"name": "陌生工业设备项目"}).json()["id"]
    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "清洗机器人"
    sheet.append(["型号", "产品定位", "适配对象", "充换电方式", "防护等级", "工作温度范围", "电池数量", "通信图传"])
    sheet.append(["CLEAN-R100", "工业光伏清洗机器人", "光伏清洗机器人", "自动充电", "IP65", "-10℃~45℃", "2块", "4G"])
    payload = io.BytesIO()
    workbook.save(payload)
    upload = _upload(client, "陌生产品库.xlsx", payload.getvalue(), project_id)
    assert upload.status_code == 200
    session = client.post("/api/presales/sessions", json={"project_id": project_id}).json()
    sid = session["id"]
    answer = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "有没有 CLEAN-R100？"}).json()
    assert "CLEAN-R100" in answer["assistant_message"]["content"]
    changed = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "要 IP68 / 4块电池 / -30℃加热"}).json()
    assert changed["product_match"]["best_match"]["model_code"] == "CLEAN-R100"
    gap_keys = {row["spec_key"] for row in changed["product_match"]["custom_gaps"]}
    assert {"protection_level", "battery_slots", "operating_temperature"}.issubset(gap_keys)


def test_task6_temperature_shortcuts_and_idempotent_publish(client: TestClient):
    from app.services.presales_agent_svc import _extract_incremental

    assert _extract_incremental("冬天零下25度用")["operating_temperature"] == "-25℃"
    assert _extract_incremental("零下5度用")["operating_temperature"] == "-5℃"

    client.post("/api/documents/import-data-dir", json={"project_id": 1, "reset": True})
    session = client.post("/api/presales/sessions", json={"project_id": 1}).json()
    sid = session["id"]
    chat = client.post(f"/api/presales/sessions/{sid}/chat", json={"message": "零下5度用"}).json()
    assert chat["collected_specs"]["operating_temperature"] == "-5℃"
    assert any(item["spec_key"] == "operating_temperature" for item in chat["product_match"]["covered_items"])
    assert all(not item.endswith(("?", "？")) for item in chat["assistant_message"]["suggested_replies"])

    first = client.post(f"/api/presales/sessions/{sid}/publish", json={})
    second = client.post(f"/api/presales/sessions/{sid}/publish", json={})
    assert first.status_code == 200 and second.status_code == 200
    assert first.json()["document"]["id"] == second.json()["document"]["id"]
    assert "_V1.md" in first.json()["document"]["filename"]
