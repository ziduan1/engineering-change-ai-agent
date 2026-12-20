"""任务1 FastAPI 应用入口。

本模块只负责文件、需求版本和审批状态的编排。业务规格由解析器和
requirement_svc 从用户输入动态计算，数据库是所有工作台共享的事实来源。
"""
from __future__ import annotations

import hashlib
import importlib
import json
import re
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import config
from .db import connection, init_db, utc_now
from .schemas import (
    ChangeDecisionRequest,
    DocumentStatusUpdate,
    ProjectCreate,
    RequirementExtractRequest,
)
from .routers import assembly, delivery, design, presales


SUPPORTED_SUFFIXES = {".txt", ".md", ".docx", ".pdf", ".pptx", ".xlsx"}
AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """应用生命周期初始化共享 SQLite 结构。"""
    init_db()
    yield


app = FastAPI(title="工业装备协同平台后端", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(design.router)
app.include_router(assembly.router)
app.include_router(delivery.router)
app.include_router(presales.router)

# 兼容直接使用 ``TestClient(app)``（未进入 lifespan）的调用方式，同时保证
# uvicorn 首个请求前数据库已经可用。lifespan 会再次幂等初始化。
init_db()


def _row_dict(row: Any) -> dict[str, Any]:
    return dict(row) if row is not None else {}


def _engine_mode() -> str:
    try:
        mod = importlib.import_module(".services.llm_client", package=__package__)
        fn = getattr(mod, "get_engine_mode", None)
        if fn:
            return str(fn())
        return "llm" if getattr(config, "LLM_API_KEY", "") else "local_engine"
    except Exception:
        return "local_engine"


def _parse_document(path: Path, explicit_type: str | None = None) -> dict[str, Any]:
    """调用通用解析器，并将不同实现的返回值规整成字典。"""
    mod = importlib.import_module(".services.parser", package=__package__)
    parsed: Any = None
    for name in ("parse_file", "parse_document", "parse_path"):
        fn = getattr(mod, name, None)
        if fn:
            try:
                parsed = fn(path, doc_type=explicit_type)
            except TypeError:
                try:
                    parsed = fn(path, explicit_type)
                except TypeError:
                    parsed = fn(path)
            break
    if parsed is None:
        raise RuntimeError("解析器未提供 parse_file/parse_document")
    if isinstance(parsed, dict):
        data = dict(parsed)
    else:
        data = {
            key: getattr(parsed, key)
            for key in ("content", "text", "char_count", "outline", "outline_json", "doc_type", "status")
            if hasattr(parsed, key)
        }
    content = str(data.get("content", data.get("text", "")) or "")
    outline = data.get("outline", data.get("outline_json", []))
    if isinstance(outline, str):
        try:
            outline = json.loads(outline)
        except Exception:
            outline = [outline]
    if not isinstance(outline, list):
        outline = []
    status = str(data.get("status") or "active")
    if status not in {"active", "archived"}:
        status = "active"
    return {
        "content": content,
        "char_count": int(data.get("char_count", len(content))),
        "outline": outline,
        "doc_type": explicit_type or str(data.get("doc_type") or "general"),
        "version_label": str(data.get("version_label") or ""),
        "status": status,
    }


def _infer_type(filename: str, content: str, explicit: str | None = None) -> str:
    if explicit:
        return explicit
    from .services.parser import infer_doc_type
    return infer_doc_type(filename, content)


def _default_status(filename: str, content: str) -> str:
    head = f"{filename}\n{content[:2000]}"
    # 文件名明确标注作废时优先归档，避免正文中的替代说明覆盖生命周期。
    if re.search(r"已作废|作废|OBSOLETE|DEPRECATED", filename, re.I):
        return "archived"
    # 文档头部若明确声明“生效中/Active”，优先相信该生命周期元数据。
    # 这样 V2 手册虽在替代说明中提到“作废 V1”，仍会保持生效状态。
    if re.search(r"文档状态.{0,20}(生效中|ACTIVE)", head, re.I):
        return "active"
    probe = head.upper()
    return "archived" if any(token in probe for token in ("已作废", "作废", "OBSOLETE", "DEPRECATED")) else "active"


def _save_document(project_id: int, filename: str, source_path: Path, *, doc_type: str | None = None,
                   version_label: str = "", status: str | None = None, reset_duplicate: bool = False) -> dict[str, Any]:
    suffix = source_path.suffix.lower()
    if suffix not in SUPPORTED_SUFFIXES:
        raise HTTPException(status_code=400, detail=f"不支持的文档类型: {suffix}")
    digest = hashlib.sha256(source_path.read_bytes()).hexdigest()
    parsed = _parse_document(source_path, doc_type)
    # 解析临时上传文件时文件名是内部随机名，类型推断必须使用用户原始文件名。
    inferred_type = _infer_type(filename, parsed["content"], doc_type)
    if not doc_type and inferred_type == "general" and parsed.get("doc_type") in {
        "sales_raw", "change_minutes", "design_doc", "sop_manual", "product_catalog"
    }:
        inferred_type = str(parsed["doc_type"])
    actual_status = status if status in {"active", "archived"} else _default_status(filename, parsed["content"])
    if version_label:
        actual_version = version_label
    else:
        from .services.parser import infer_version_label
        actual_version = infer_version_label(filename, parsed["content"]) or parsed.get("version_label", "")
    config.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    target = config.UPLOAD_DIR / f"{digest[:16]}_{Path(filename).name}"
    if source_path.resolve() != target.resolve():
        shutil.copyfile(source_path, target)
    now = utc_now()
    with connection() as conn:
        old = conn.execute("SELECT id FROM documents WHERE project_id=? AND sha256=?", (project_id, digest)).fetchone()
        if old and not reset_duplicate:
            return _row_dict(conn.execute("SELECT * FROM documents WHERE id=?", (old["id"],)).fetchone())
        if old:
            conn.execute("DELETE FROM documents WHERE id=?", (old["id"],))
        cur = conn.execute(
            """INSERT INTO documents
               (project_id,filename,stored_path,doc_type,version_label,status,content,char_count,outline_json,sha256,created_at,updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (project_id, filename, str(target), inferred_type, actual_version, actual_status,
             parsed["content"], parsed["char_count"], json.dumps(parsed["outline"], ensure_ascii=False), digest, now, now),
        )
        doc_id = cur.lastrowid
    result = _row_dict({"id": doc_id, "project_id": project_id, "filename": filename, "stored_path": str(target),
                        "doc_type": inferred_type, "version_label": actual_version, "status": actual_status,
                        "content": parsed["content"], "char_count": parsed["char_count"],
                        "outline_json": json.dumps(parsed["outline"], ensure_ascii=False), "sha256": digest,
                        "created_at": now, "updated_at": now})
    return result


def _extract_requirements(text: str, previous_items: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    mod = importlib.import_module(".services.requirement_svc", package=__package__)
    fn = getattr(mod, "extract_requirements", None)
    if fn:
        result = fn(text, previous_items=previous_items)
        if isinstance(result, dict):
            return result
    fn = getattr(mod, "extract_requirement_items", None)
    if fn:
        return {"items": fn(text), "engine_mode": _engine_mode()}
    return {"items": [], "engine_mode": "local_engine"}


def _compute_diffs(previous: list[dict[str, Any]], current: list[dict[str, Any]]) -> list[dict[str, Any]]:
    mod = importlib.import_module(".services.requirement_svc", package=__package__)
    fn = getattr(mod, "compute_diffs", None)
    if fn:
        return list(fn(previous, current))
    old = {str(x.get("spec_key")): x for x in previous}
    new = {str(x.get("spec_key")): x for x in current}
    out: list[dict[str, Any]] = []
    for key in sorted(set(old) | set(new)):
        ov, nv = old.get(key), new.get(key)
        if ov and nv and str(ov.get("value")) == str(nv.get("value")):
            continue
        out.append({"spec_key": key, "category": (nv or ov or {}).get("category", "general"),
                    "label": (nv or ov or {}).get("label", key), "change_type": "modified" if ov and nv else ("added" if nv else "removed"),
                    "old_value": (ov or {}).get("value", ""), "new_value": (nv or {}).get("value", ""),
                    "old_evidence": (ov or {}).get("evidence", ""), "new_evidence": (nv or {}).get("evidence", ""),
                    "ai_disclaimer": AI_DISCLAIMER, "decision_status": "pending", "impact_scope": ["设计", "装配", "交付"]})
    return out


def _version_items(conn: Any, version_id: int) -> list[dict[str, Any]]:
    return [_row_dict(r) for r in conn.execute("SELECT * FROM requirement_items WHERE version_id=? ORDER BY id", (version_id,)).fetchall()]


@app.get("/api/health")
def health() -> dict[str, Any]:
    init_db()
    with connection() as conn:
        docs = conn.execute("SELECT COUNT(*) AS n FROM documents").fetchone()["n"]
        versions = conn.execute("SELECT COUNT(*) AS n FROM requirement_versions").fetchone()["n"]
    # 同时保留简洁别名，便于顶栏或脚本直接读取统计值。
    return {"status": "ok", "service": "backend", "engine_mode": _engine_mode(),
            "document_count": docs, "version_count": versions, "documents": docs, "versions": versions}


@app.get("/api/projects")
def list_projects() -> list[dict[str, Any]]:
    with connection() as conn:
        return [_row_dict(r) for r in conn.execute("SELECT * FROM projects ORDER BY id").fetchall()]


@app.post("/api/projects", status_code=201)
def create_project(payload: ProjectCreate) -> dict[str, Any]:
    now = utc_now()
    with connection() as conn:
        cur = conn.execute("INSERT INTO projects(name,description,status,created_at,updated_at) VALUES(?,?, 'active', ?, ?)",
                           (payload.name, payload.description, now, now))
        return _row_dict(conn.execute("SELECT * FROM projects WHERE id=?", (cur.lastrowid,)).fetchone())


@app.post("/api/documents/upload")
async def upload_document(file: UploadFile = File(...), project_id: int = Form(1), doc_type: str | None = Form(None),
                          version_label: str = Form(""), status: str | None = Form(None)) -> dict[str, Any]:
    if Path(file.filename or "").suffix.lower() not in SUPPORTED_SUFFIXES:
        raise HTTPException(status_code=400, detail="仅支持 .txt/.md/.docx/.pdf/.pptx/.xlsx 文件")
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="项目不存在")
    # 测试环境与首次启动时上传目录可能尚未创建，先确保临时文件可落盘。
    config.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    temp = config.UPLOAD_DIR / f".uploading_{hashlib.sha256((file.filename or '').encode()).hexdigest()[:12]}{Path(file.filename).suffix.lower()}"
    temp.write_bytes(await file.read())
    try:
        return _save_document(project_id, file.filename or temp.name, temp, doc_type=doc_type, version_label=version_label, status=status)
    finally:
        temp.unlink(missing_ok=True)


@app.post("/api/documents/import-data-dir")
def import_data_dir(project_id: int = Query(1), reset: bool = Query(False), body: dict[str, Any] | None = Body(None)) -> dict[str, Any]:
    # 既支持 query 参数，也兼容控制台以 JSON 发送 {project_id, reset}。
    if body:
        project_id = int(body.get("project_id", project_id))
        reset = bool(body.get("reset", reset))
    if not config.DATA_DIR.exists():
        raise HTTPException(status_code=404, detail="data 目录不存在")
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        if reset:
            conn.execute("DELETE FROM requirement_versions WHERE project_id=?", (project_id,))
            conn.execute("DELETE FROM documents WHERE project_id=?", (project_id,))
            conn.execute("DELETE FROM presales_messages WHERE project_id=?", (project_id,))
            conn.execute("DELETE FROM presales_sessions WHERE project_id=?", (project_id,))
            # 这些表没有全部通过文档外键级联，重置演示项目时一并清理运行态数据。
            conn.execute("DELETE FROM rag_qa_records WHERE project_id=?", (project_id,))
            conn.execute("DELETE FROM delivery_checklist_items WHERE project_id=?", (project_id,))
            conn.execute("DELETE FROM delivery_risks WHERE project_id=?", (project_id,))
            # audit_logs 使用 SET NULL 保留项目删除后的审计历史，演示重置时需显式清理。
            conn.execute("DELETE FROM audit_logs WHERE project_id=?", (project_id,))
    imported: list[dict[str, Any]] = []
    for path in sorted(config.DATA_DIR.iterdir()):
        if path.is_file() and path.suffix.lower() in SUPPORTED_SUFFIXES:
            imported.append(_save_document(project_id, path.name, path, reset_duplicate=reset))
    return {"project_id": project_id, "count": len(imported), "documents": imported}


@app.get("/api/documents")
def list_documents(project_id: int | None = Query(None), status: str | None = Query(None)) -> list[dict[str, Any]]:
    sql = "SELECT id,project_id,filename,stored_path,doc_type,version_label,status,char_count,outline_json,sha256,created_at,updated_at FROM documents WHERE 1=1"
    params: list[Any] = []
    if project_id is not None:
        sql += " AND project_id=?"; params.append(project_id)
    if status in {"active", "archived"}:
        sql += " AND status=?"; params.append(status)
    sql += " ORDER BY id"
    with connection() as conn:
        return [_row_dict(r) for r in conn.execute(sql, params).fetchall()]


@app.get("/api/documents/{doc_id}")
def get_document(doc_id: int) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="文档不存在")
        result = _row_dict(row)
        try: result["outline"] = json.loads(result.pop("outline_json", "[]"))
        except Exception: result["outline"] = []
        return result


@app.patch("/api/documents/{doc_id}/status")
def update_document_status(doc_id: int, payload: DocumentStatusUpdate) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
        if row is None: raise HTTPException(status_code=404, detail="文档不存在")
        now = utc_now()
        conn.execute("UPDATE documents SET status=?, updated_at=? WHERE id=?", (payload.status, now, doc_id))
        conn.execute("INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,created_at) VALUES(?,?,?,?,?,?,?)",
                     (row["project_id"], "document", doc_id, "status_changed", "knowledge_admin", payload.status, now))
        return _row_dict(conn.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())


@app.post("/api/sales/extract-requirements")
def extract_requirements(payload: RequirementExtractRequest) -> dict[str, Any]:
    with connection() as conn:
        doc = conn.execute("SELECT * FROM documents WHERE id=? AND project_id=?", (payload.document_id, payload.project_id)).fetchone()
        if doc is None: raise HTTPException(status_code=404, detail="文档不存在或不属于该项目")
        prev_ver = conn.execute("SELECT * FROM requirement_versions WHERE project_id=? ORDER BY id DESC LIMIT 1", (payload.project_id,)).fetchone()
        previous = _version_items(conn, prev_ver["id"]) if prev_ver else []
    result = _extract_requirements(doc["content"], previous)
    current = list(result.get("items", []))
    # 若引擎只返回变更项，合并基线确保 V2 是完整集合。
    if previous:
        mod = importlib.import_module(".services.requirement_svc", package=__package__)
        merge = getattr(mod, "merge_requirement_items", None)
        if merge: current = list(merge(previous, current))
    with connection() as conn:
        count = conn.execute("SELECT COUNT(*) AS n FROM requirement_versions WHERE project_id=?", (payload.project_id,)).fetchone()["n"]
        label = payload.version_label or f"V{count + 1}"
        while conn.execute("SELECT id FROM requirement_versions WHERE project_id=? AND version_label=?", (payload.project_id, label)).fetchone():
            count += 1; label = f"V{count + 1}"
        diffs = _compute_diffs(previous, current) if previous else []
        if previous:
            previous_label = prev_ver["version_label"] if prev_ver else "上一版本"
            summary = f"相对{previous_label}变更 {len(diffs)} 项，当前完整需求 {len(current)} 项"
        else:
            summary = f"需求基线，共 {len(current)} 项"
        now = utc_now()
        cur = conn.execute("INSERT INTO requirement_versions(project_id,version_label,source_document_id,engine_mode,summary,created_at) VALUES(?,?,?,?,?,?)",
                           (payload.project_id, label, payload.document_id, result.get("engine_mode", _engine_mode()), summary, now))
        version_id = cur.lastrowid
        for item in current:
            conn.execute("INSERT INTO requirement_items(version_id,spec_key,category,label,value,evidence,priority,created_at) VALUES(?,?,?,?,?,?,?,?)",
                         (version_id, str(item.get("spec_key", "general")), item.get("category", "general"), item.get("label", item.get("spec_key", "需求")),
                          str(item.get("value", "")), item.get("evidence", ""), item.get("priority", "normal"), now))
        for diff in diffs:
            old_value = diff.get("old_value")
            new_value = diff.get("new_value")
            old_evidence = diff.get("old_evidence")
            new_evidence = diff.get("new_evidence")
            conn.execute("""INSERT INTO change_diffs
              (project_id,from_version_id,to_version_id,spec_key,category,label,change_type,old_value,new_value,old_evidence,new_evidence,impact_scope,ai_disclaimer,decision_status,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
              (payload.project_id, prev_ver["id"] if prev_ver else None, version_id, str(diff.get("spec_key", "general")), diff.get("category", "general"),
               diff.get("label", diff.get("spec_key", "需求")), diff.get("change_type", "modified"), "" if old_value is None else str(old_value), "" if new_value is None else str(new_value),
               "" if old_evidence is None else str(old_evidence), "" if new_evidence is None else str(new_evidence), json.dumps(diff.get("impact_scope", ["设计", "装配", "交付"]), ensure_ascii=False),
               diff.get("ai_disclaimer", AI_DISCLAIMER), diff.get("decision_status", "pending"), now))
        version = _row_dict(conn.execute("SELECT * FROM requirement_versions WHERE id=?", (version_id,)).fetchone())
        version["items"] = _version_items(conn, version_id)
        diffs = [_row_dict(r) for r in conn.execute("SELECT * FROM change_diffs WHERE to_version_id=? ORDER BY id", (version_id,)).fetchall()]
        for diff in diffs:
            try:
                diff["impact_scope"] = json.loads(diff.get("impact_scope", "[]"))
            except (TypeError, json.JSONDecodeError):
                diff["impact_scope"] = []
            diff.setdefault("summary", f"{diff.get('old_value', '')} → {diff.get('new_value', '')}")
        return {"version": version, "diffs": diffs, "engine_mode": result.get("engine_mode", _engine_mode())}


@app.get("/api/requirements/versions")
def list_requirement_versions(project_id: int | None = Query(None)) -> list[dict[str, Any]]:
    sql = "SELECT * FROM requirement_versions WHERE 1=1"; params: list[Any] = []
    if project_id is not None: sql += " AND project_id=?"; params.append(project_id)
    sql += " ORDER BY created_at, id"
    with connection() as conn: return [_row_dict(r) for r in conn.execute(sql, params).fetchall()]


@app.get("/api/requirements/versions/{version_id}")
def get_requirement_version(version_id: int) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM requirement_versions WHERE id=?", (version_id,)).fetchone()
        if row is None: raise HTTPException(status_code=404, detail="需求版本不存在")
        result = _row_dict(row); result["items"] = _version_items(conn, version_id); return result


@app.get("/api/changes")
def list_changes(project_id: int | None = Query(None), decision_status: str | None = Query(None)) -> list[dict[str, Any]]:
    sql = "SELECT * FROM change_diffs WHERE 1=1"; params: list[Any] = []
    if project_id is not None: sql += " AND project_id=?"; params.append(project_id)
    if decision_status in {"pending", "approved", "rejected"}: sql += " AND decision_status=?"; params.append(decision_status)
    sql += " ORDER BY id"
    with connection() as conn:
        rows = [_row_dict(r) for r in conn.execute(sql, params).fetchall()]
        for r in rows:
            try: r["impact_scope"] = json.loads(r.get("impact_scope", "[]"))
            except Exception: pass
            r.setdefault("summary", f"{r.get('old_value', '')} → {r.get('new_value', '')}")
        return rows


@app.post("/api/changes/{change_id}/decision")
def decide_change(change_id: int, payload: ChangeDecisionRequest) -> dict[str, Any]:
    with connection() as conn:
        row = conn.execute("SELECT * FROM change_diffs WHERE id=?", (change_id,)).fetchone()
        if row is None: raise HTTPException(status_code=404, detail="变更不存在")
        now = utc_now()
        conn.execute("UPDATE change_diffs SET decision_status=?, reviewer_role=?, review_comment=?, reviewed_at=? WHERE id=?",
                     (payload.decision, payload.reviewer_role, payload.comment, now, change_id))
        conn.execute("INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
                     (row["project_id"], "change_diff", change_id, f"decision_{payload.decision}", payload.reviewer_role, payload.comment,
                      json.dumps({"decision": payload.decision}, ensure_ascii=False), now))
        result = _row_dict(conn.execute("SELECT * FROM change_diffs WHERE id=?", (change_id,)).fetchone())
        try: result["impact_scope"] = json.loads(result.get("impact_scope", "[]"))
        except Exception: pass
        result["summary"] = f"{result.get('old_value', '')} → {result.get('new_value', '')}"
        return result


FRONTEND_DIST_DIR = config.PROJECT_ROOT / "frontend" / "dist"
if (FRONTEND_DIST_DIR / "index.html").is_file():
    _assets_dir = FRONTEND_DIST_DIR / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="frontend-assets")

    @app.get("/", include_in_schema=False)
    def serve_frontend_index() -> FileResponse:
        return FileResponse(FRONTEND_DIST_DIR / "index.html")


if __name__ == "__main__":  # pragma: no cover
    import uvicorn
    uvicorn.run("app.main:app", host="127.0.0.1", port=8000, reload=False)
