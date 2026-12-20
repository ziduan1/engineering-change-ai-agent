"""SQLite 持久化层。所有写入均使用参数化 SQL，确保文档和审批状态可追溯。"""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import APP_DB_PATH


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    path = Path(db_path or APP_DB_PATH)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def connection(db_path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: str | Path | None = None) -> None:
    """创建任务1所需表，并确保存在可用默认项目。"""
    with connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                filename TEXT NOT NULL,
                stored_path TEXT NOT NULL,
                doc_type TEXT NOT NULL DEFAULT 'general',
                version_label TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
                content TEXT NOT NULL DEFAULT '',
                char_count INTEGER NOT NULL DEFAULT 0,
                outline_json TEXT NOT NULL DEFAULT '[]',
                sha256 TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                UNIQUE(project_id, sha256)
            );
            CREATE INDEX IF NOT EXISTS idx_documents_project_status ON documents(project_id, status);
            CREATE TABLE IF NOT EXISTS requirement_versions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                version_label TEXT NOT NULL,
                source_document_id INTEGER,
                engine_mode TEXT NOT NULL DEFAULT 'local_engine',
                summary TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY(source_document_id) REFERENCES documents(id) ON DELETE SET NULL,
                UNIQUE(project_id, version_label)
            );
            CREATE INDEX IF NOT EXISTS idx_requirement_versions_project ON requirement_versions(project_id, created_at);
            CREATE TABLE IF NOT EXISTS requirement_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                version_id INTEGER NOT NULL,
                spec_key TEXT NOT NULL,
                category TEXT DEFAULT 'general',
                label TEXT NOT NULL,
                value TEXT NOT NULL,
                evidence TEXT DEFAULT '',
                priority TEXT DEFAULT 'normal',
                created_at TEXT NOT NULL,
                FOREIGN KEY(version_id) REFERENCES requirement_versions(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_requirement_items_version ON requirement_items(version_id);
            CREATE TABLE IF NOT EXISTS change_diffs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                from_version_id INTEGER,
                to_version_id INTEGER NOT NULL,
                spec_key TEXT NOT NULL,
                category TEXT DEFAULT 'general',
                label TEXT NOT NULL,
                change_type TEXT NOT NULL,
                old_value TEXT DEFAULT '',
                new_value TEXT DEFAULT '',
                old_evidence TEXT DEFAULT '',
                new_evidence TEXT DEFAULT '',
                impact_scope TEXT NOT NULL DEFAULT '["设计", "装配", "交付"]',
                ai_disclaimer TEXT NOT NULL DEFAULT 'AI 仅作辅助提醒，不替代工程师决策',
                decision_status TEXT NOT NULL DEFAULT 'pending' CHECK(decision_status IN ('pending','approved','rejected')),
                reviewer_role TEXT DEFAULT '',
                review_comment TEXT DEFAULT '',
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY(from_version_id) REFERENCES requirement_versions(id) ON DELETE SET NULL,
                FOREIGN KEY(to_version_id) REFERENCES requirement_versions(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_change_diffs_project ON change_diffs(project_id, to_version_id);
            CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER,
                entity_type TEXT NOT NULL,
                entity_id INTEGER,
                action TEXT NOT NULL,
                actor_role TEXT DEFAULT '',
                comment TEXT DEFAULT '',
                metadata_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
            CREATE TABLE IF NOT EXISTS design_audits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                design_document_id INTEGER NOT NULL,
                requirement_version_id INTEGER NOT NULL,
                engine_mode TEXT NOT NULL DEFAULT 'local_engine',
                conflict_count INTEGER NOT NULL DEFAULT 0,
                omission_count INTEGER NOT NULL DEFAULT 0,
                aligned_count INTEGER NOT NULL DEFAULT 0,
                summary TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY(design_document_id) REFERENCES documents(id) ON DELETE CASCADE,
                FOREIGN KEY(requirement_version_id) REFERENCES requirement_versions(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_design_audits_project ON design_audits(project_id, created_at);
            CREATE TABLE IF NOT EXISTS design_findings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                audit_id INTEGER NOT NULL,
                project_id INTEGER NOT NULL,
                spec_key TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'general',
                label TEXT NOT NULL,
                finding_type TEXT NOT NULL CHECK(finding_type IN ('conflict','omission','aligned')),
                severity TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('high','medium','low','info')),
                requirement_value TEXT NOT NULL DEFAULT '',
                design_value TEXT NOT NULL DEFAULT '',
                design_section TEXT NOT NULL DEFAULT '',
                design_excerpt TEXT NOT NULL DEFAULT '',
                recommendation TEXT NOT NULL DEFAULT '',
                ai_disclaimer TEXT NOT NULL DEFAULT 'AI 仅作辅助提醒，不替代工程师决策',
                decision_status TEXT NOT NULL DEFAULT 'pending' CHECK(decision_status IN ('pending','approved','rejected')),
                reviewer_role TEXT NOT NULL DEFAULT '',
                review_comment TEXT NOT NULL DEFAULT '',
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(audit_id) REFERENCES design_audits(id) ON DELETE CASCADE,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_design_findings_audit ON design_findings(audit_id);
            CREATE INDEX IF NOT EXISTS idx_design_findings_project ON design_findings(project_id, decision_status);
            CREATE TABLE IF NOT EXISTS rag_qa_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                question TEXT NOT NULL,
                answer TEXT NOT NULL DEFAULT '',
                citations_json TEXT NOT NULL DEFAULT '[]',
                excluded_archived_docs_json TEXT NOT NULL DEFAULT '[]',
                active_docs_count INTEGER NOT NULL DEFAULT 0,
                engine_mode TEXT NOT NULL DEFAULT 'local_engine',
                ai_disclaimer TEXT NOT NULL DEFAULT 'AI 仅作辅助提醒，不替代工程师决策',
                decision_status TEXT NOT NULL DEFAULT 'pending' CHECK(decision_status IN ('pending','approved','rejected')),
                reviewer_role TEXT NOT NULL DEFAULT '',
                review_comment TEXT NOT NULL DEFAULT '',
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_rag_qa_project ON rag_qa_records(project_id, created_at);
            CREATE TABLE IF NOT EXISTS assembly_alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                change_diff_id INTEGER NOT NULL UNIQUE,
                spec_key TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT NOT NULL DEFAULT '',
                change_detail TEXT NOT NULL DEFAULT '',
                related_sop_citations_json TEXT NOT NULL DEFAULT '[]',
                ai_disclaimer TEXT NOT NULL DEFAULT 'AI 仅作辅助提醒，不替代工程师决策',
                decision_status TEXT NOT NULL DEFAULT 'pending' CHECK(decision_status IN ('pending','approved','rejected')),
                reviewer_role TEXT NOT NULL DEFAULT '',
                review_comment TEXT NOT NULL DEFAULT '',
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY(change_diff_id) REFERENCES change_diffs(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_assembly_alerts_project ON assembly_alerts(project_id, decision_status);
            CREATE TABLE IF NOT EXISTS delivery_checklist_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                category TEXT NOT NULL DEFAULT 'general',
                title TEXT NOT NULL,
                criteria TEXT NOT NULL DEFAULT '',
                source_ref TEXT NOT NULL DEFAULT '',
                related_spec_key TEXT NOT NULL DEFAULT '',
                checked INTEGER NOT NULL DEFAULT 0 CHECK(checked IN (0,1)),
                checked_by TEXT NOT NULL DEFAULT '',
                checked_at TEXT,
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_delivery_checklist_project ON delivery_checklist_items(project_id, checked);
            CREATE TABLE IF NOT EXISTS delivery_risks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                risk_key TEXT NOT NULL,
                title TEXT NOT NULL,
                severity TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('high','medium','low','info')),
                description TEXT NOT NULL DEFAULT '',
                mitigation TEXT NOT NULL DEFAULT '',
                source_ref TEXT NOT NULL DEFAULT '',
                ai_disclaimer TEXT NOT NULL DEFAULT 'AI 仅作辅助提醒，不替代工程师决策',
                decision_status TEXT NOT NULL DEFAULT 'pending' CHECK(decision_status IN ('pending','approved','rejected')),
                reviewer_role TEXT NOT NULL DEFAULT '',
                review_comment TEXT NOT NULL DEFAULT '',
                reviewed_at TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                UNIQUE(project_id, risk_key)
            );
            CREATE INDEX IF NOT EXISTS idx_delivery_risks_project ON delivery_risks(project_id, decision_status);
            CREATE TABLE IF NOT EXISTS presales_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                collected_specs_json TEXT NOT NULL DEFAULT '{}',
                product_match_json TEXT NOT NULL DEFAULT '{}',
                status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','published')),
                published_version_id INTEGER,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY(published_version_id) REFERENCES requirement_versions(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS idx_presales_sessions_project ON presales_sessions(project_id, updated_at);
            CREATE TABLE IF NOT EXISTS presales_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL,
                project_id INTEGER NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('user','assistant')),
                content TEXT NOT NULL DEFAULT '',
                intent TEXT NOT NULL DEFAULT 'general' CHECK(intent IN ('product_inquiry','requirement_gathering','requirement_change','match_evaluation','general')),
                extracted_updates_json TEXT NOT NULL DEFAULT '{}',
                citations_json TEXT NOT NULL DEFAULT '[]',
                suggested_replies_json TEXT NOT NULL DEFAULT '[]',
                engine_mode TEXT NOT NULL DEFAULT 'local_engine',
                created_at TEXT NOT NULL,
                FOREIGN KEY(session_id) REFERENCES presales_sessions(id) ON DELETE CASCADE,
                FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_presales_messages_session ON presales_messages(session_id, created_at);
            """
        )
        now = utc_now()
        conn.execute(
            "INSERT INTO projects(name, description, status, created_at, updated_at) "
            "SELECT ?, ?, 'active', ?, ? WHERE NOT EXISTS (SELECT 1 FROM projects)",
            ("默认项目", "通用工业装备需求协同项目", now, now),
        )


# 兼容直观调用名称
initialize_database = init_db
