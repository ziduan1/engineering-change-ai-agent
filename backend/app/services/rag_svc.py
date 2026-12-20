"""装配工艺知识库检索。

检索不持有跨请求缓存，每次调用都会从 SQLite 重新读取文档状态。这样知识库
维护面板切换 active/archived 后，下一次问答即可得到最新检索池。
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from typing import Any, Iterable

from ..db import utc_now
from .llm_client import LLMClient, get_llm_client

AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"
NO_EVIDENCE = "未在当前生效知识库文档中检索到相关工艺依据"


def _tokens(text: str) -> list[str]:
    """提取中英文、规格数字与中文二元组。"""
    text = (text or "").lower()
    tokens = re.findall(r"[a-z][a-z0-9]*(?:[·./_+-][a-z0-9]+)*|\d+(?:\.\d+)?(?:[±~～/%·]|mm|nm|kg|kw|a|v|℃|°c|n)?|[\u4e00-\u9fff]", text)
    chinese = re.findall(r"[\u4e00-\u9fff]", text)
    tokens.extend(chinese[i] + chinese[i + 1] for i in range(len(chinese) - 1))
    # 规格字符串经常被空格和反斜线分开，补充紧凑形式帮助 IP65、6槽等命中。
    compact = re.sub(r"\s+", "", text)
    tokens.extend(re.findall(r"ip\d{2}|\d+(?:\.\d+)?(?:槽|a|v|w|mm|℃|°c)", compact))
    return tokens


def split_sections(content: str) -> list[dict[str, str]]:
    """按 Markdown 标题和段落切分，返回 section/content。"""
    chunks: list[dict[str, str]] = []
    section = "文档正文"
    buffer: list[str] = []

    def flush() -> None:
        nonlocal buffer
        text = "\n".join(buffer).strip()
        buffer = []
        if not text:
            return
        # 过长段落按句子切开，避免一个章节淹没其它证据。
        parts = re.split(r"(?<=[。！？；;])\s*", text)
        current = ""
        for part in parts:
            part = part.strip()
            if not part:
                continue
            if len(current) + len(part) > 900 and current:
                chunks.append({"section": section, "content": current.strip()})
                current = part
            else:
                current = f"{current} {part}".strip()
        if current:
            chunks.append({"section": section, "content": current.strip()})

    for line in (content or "").splitlines():
        match = re.match(r"^\s{0,3}#{1,6}\s+(.+?)\s*$", line)
        if match:
            flush()
            section = match.group(1).strip()
            continue
        if line.strip() == "":
            flush()
        else:
            buffer.append(line.rstrip())
    flush()
    return chunks


def _active_documents(conn: Any, project_id: int, scope: str = "sop") -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """SQL 层强制过滤 archived，并单独返回排除清单。"""
    archived_rows = conn.execute(
        "SELECT id,filename,version_label,doc_type,status FROM documents WHERE project_id=? AND status='archived' ORDER BY id",
        (project_id,),
    ).fetchall()
    excluded = [dict(row) for row in archived_rows]
    if scope == "all":
        rows = conn.execute(
            "SELECT id,filename,version_label,doc_type,status,content FROM documents WHERE project_id=? AND status='active' ORDER BY id",
            (project_id,),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT id,filename,version_label,doc_type,status,content FROM documents WHERE project_id=? AND status='active' AND doc_type='sop_manual' ORDER BY id",
            (project_id,),
        ).fetchall()
        # 没有生效工艺手册时允许降级到全部生效文档，避免知识库空转。
        if not rows:
            rows = conn.execute(
                "SELECT id,filename,version_label,doc_type,status,content FROM documents WHERE project_id=? AND status='active' ORDER BY id",
                (project_id,),
            ).fetchall()
    return [dict(row) for row in rows], excluded


def retrieve_chunks(conn: Any, project_id: int, question: str, top_k: int = 4, scope: str = "sop") -> dict[str, Any]:
    """实时读取文档并按 BM25 风格相关度召回。"""
    docs, excluded = _active_documents(conn, project_id, scope)
    chunks: list[dict[str, Any]] = []
    for doc in docs:
        for chunk in split_sections(doc.get("content", "")):
            chunks.append(
                {
                    "document_id": doc["id"],
                    "filename": doc["filename"],
                    "version_label": doc.get("version_label", ""),
                    "doc_type": doc.get("doc_type", "general"),
                    "section": chunk["section"],
                    "content": chunk["content"],
                }
            )
    # 无 Markdown 标题的短文档常把标题和正文用空行分开。合并同一文档/章节的
    # 邻近小块，避免标题单独占据 Top-K 而挤掉真正包含参数的正文证据。
    merged_chunks: list[dict[str, Any]] = []
    for chunk in chunks:
        if (
            merged_chunks
            and merged_chunks[-1]["document_id"] == chunk["document_id"]
            and merged_chunks[-1]["section"] == chunk["section"]
            and len(merged_chunks[-1]["content"]) + len(chunk["content"]) + 1 <= 1200
        ):
            merged_chunks[-1]["content"] += "\n" + chunk["content"]
        else:
            merged_chunks.append(chunk)
    chunks = merged_chunks
    query_tokens = _tokens(question)
    query_counts = Counter(query_tokens)
    if not chunks or not query_tokens:
        return {"chunks": [], "excluded_archived_docs": excluded, "active_docs_count": len(docs)}
    document_frequency: Counter[str] = Counter()
    token_cache: list[list[str]] = []
    for chunk in chunks:
        tokens = _tokens(f"{chunk['section']} {chunk['content']}")
        token_cache.append(tokens)
        document_frequency.update(set(tokens))
    avg_len = sum(len(tokens) for tokens in token_cache) / max(len(token_cache), 1)
    total = len(chunks)
    scored: list[tuple[float, dict[str, Any]]] = []
    for chunk, tokens in zip(chunks, token_cache):
        counts = Counter(tokens)
        length = len(tokens) or 1
        score = 0.0
        for term, qtf in query_counts.items():
            tf = counts.get(term, 0)
            if not tf:
                continue
            df = document_frequency.get(term, 0)
            idf = math.log(1 + (total - df + 0.5) / (df + 0.5))
            score += idf * (tf * 2.2 / (tf + 1.2 * (0.65 + 0.35 * length / max(avg_len, 1)))) * min(qtf, 2)
        # 标题命中提升，数值/型号命中提升。
        title_tokens = set(_tokens(chunk["section"]))
        score += 1.5 * len(title_tokens.intersection(query_counts))
        if re.search(r"\d|ip\d|pt100|gx\d|xh-", question, re.I) and re.search(r"\d|ip\d|pt100|gx\d|xh-", chunk["content"], re.I):
            score += 0.35
        if score > 0:
            row = dict(chunk)
            row["score"] = round(score, 6)
            scored.append((score, row))
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return {"chunks": [row for _, row in scored[: max(1, min(int(top_k or 4), 20))]], "excluded_archived_docs": excluded, "active_docs_count": len(docs)}


def _is_legacy_sentence(sentence: str, question: str) -> bool:
    """剔除文档中用于警示旧版的句子，避免把历史值当作当前依据。"""
    old = re.search(r"V1\.0|旧版|作废|废止|严禁沿用", sentence, re.I)
    if old:
        return True
    # 扭矩问答优先返回最终锁紧要求，跳过仅用于定位的预紧步骤，
    # 避免把阶段性参数误当作最终放行值。
    if re.search(r"扭矩|密封|压条", question) and re.search(r"预紧|定位步骤", sentence):
        return True
    return False


def _local_answer(question: str, chunks: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    if not chunks:
        return NO_EVIDENCE, []
    qtokens = set(_tokens(question))
    citations: list[dict[str, Any]] = []
    answer_parts: list[str] = []
    for chunk in chunks:
        sentences = [x.strip() for x in re.split(r"(?<=[。！？；;])\s*", chunk["content"]) if x.strip()]
        ranked: list[tuple[float, str]] = []
        for sentence in sentences:
            if _is_legacy_sentence(sentence, question):
                continue
            overlap = len(qtokens.intersection(_tokens(sentence)))
            numeric = 0.5 if re.search(r"\d|IP\d|PT100|扭矩|精度|颜色|接线", sentence, re.I) else 0
            ranked.append((overlap + numeric, sentence))
        ranked.sort(reverse=True)
        # 保留少量高相关句，确保校准类问题同时带出精度与验证步骤。
        selected = [sentence for score, sentence in ranked[:4] if score > 0]
        if selected:
            excerpt = " ".join(selected)[:1000]
            # 证据引用也经过同样的旧版内容过滤。
            citations.append(
                {
                    "document_id": chunk["document_id"],
                    "filename": chunk["filename"],
                    "version_label": chunk.get("version_label", ""),
                    "section": chunk["section"],
                    "excerpt": excerpt,
                    "score": chunk["score"],
                }
            )
            answer_parts.append(f"[{chunk['filename']} · {chunk['section']}] {excerpt}")
        if len(answer_parts) >= 3:
            break
    if not answer_parts:
        return NO_EVIDENCE, []
    # 同一文档同一章节只保留一次引用，回答保持短而可核验。
    unique: list[dict[str, Any]] = []
    seen: set[tuple[Any, Any]] = set()
    for citation in citations:
        key = (citation["document_id"], citation["section"])
        if key not in seen:
            seen.add(key)
            unique.append(citation)
    return "\n".join(answer_parts), unique


def _llm_answer(client: LLMClient, question: str, chunks: list[dict[str, Any]]) -> str | None:
    if client.engine_mode != "llm" or not chunks:
        return None
    context = "\n\n".join(f"[{x['filename']} · {x['section']}] {x['content']}" for x in chunks)
    result = client.request_json(
        "你是工业装配工艺助手。仅依据给定生效文档回答，必须保留文档名和章节引用。找不到依据时明确说明，不得推测。输出 JSON {answer:string}。",
        f"问题：{question}\n生效文档片段：\n{context}",
    )
    if isinstance(result, dict) and str(result.get("answer", "")).strip():
        return str(result["answer"]).strip()
    if isinstance(result, list) and result and isinstance(result[0], str):
        return str(result[0])
    return None


def answer_question(conn: Any, project_id: int, question: str, top_k: int = 4, scope: str = "sop", client: LLMClient | None = None) -> dict[str, Any]:
    result = retrieve_chunks(conn, project_id, question, top_k, scope)
    local_answer, citations = _local_answer(question, result["chunks"])
    client = client or get_llm_client()
    llm_answer = _llm_answer(client, question, result["chunks"])
    answer = llm_answer or local_answer
    mode = "llm" if llm_answer else "local_engine"
    return {
        "question": question,
        "answer": answer,
        "citations": citations,
        "excluded_archived_docs": result["excluded_archived_docs"],
        "active_docs_count": result["active_docs_count"],
        "engine_mode": mode,
        "ai_disclaimer": AI_DISCLAIMER,
        "decision_status": "pending",
    }


def related_sop_citations(conn: Any, project_id: int, query: str, top_k: int = 3) -> list[dict[str, Any]]:
    return retrieve_chunks(conn, project_id, query, top_k=top_k, scope="sop")["chunks"]


def sync_assembly_alerts(conn: Any, project_id: int) -> list[dict[str, Any]]:
    """将未驳回的销售变更幂等同步为装配提醒。"""
    rows = conn.execute(
        "SELECT * FROM change_diffs WHERE project_id=? AND decision_status!='rejected' ORDER BY id",
        (project_id,),
    ).fetchall()
    for row in rows:
        diff = dict(row)
        exists = conn.execute("SELECT id FROM assembly_alerts WHERE change_diff_id=?", (diff["id"],)).fetchone()
        if exists:
            # 关联章节随知识库状态实时刷新，但保留装配人员已做出的审批状态。
            query = " ".join(str(diff.get(key, "")) for key in ("label", "spec_key", "new_value"))
            chunks = related_sop_citations(conn, project_id, query, top_k=3)
            citations = [
                {
                    "document_id": chunk["document_id"],
                    "filename": chunk["filename"],
                    "version_label": chunk.get("version_label", ""),
                    "section": chunk["section"],
                    "excerpt": chunk["content"][:800],
                    "score": chunk.get("score", 0),
                }
                for chunk in chunks
            ]
            conn.execute(
                "UPDATE assembly_alerts SET related_sop_citations_json=? WHERE id=?",
                (json_dumps(citations), exists["id"]),
            )
            continue
        query = " ".join(str(diff.get(key, "")) for key in ("label", "spec_key", "new_value"))
        chunks = related_sop_citations(conn, project_id, query, top_k=3)
        citations = [
            {
                "document_id": chunk["document_id"],
                "filename": chunk["filename"],
                "version_label": chunk.get("version_label", ""),
                "section": chunk["section"],
                "excerpt": chunk["content"][:800],
                "score": chunk.get("score", 0),
            }
            for chunk in chunks
        ]
        conn.execute(
            """INSERT INTO assembly_alerts(project_id,change_diff_id,spec_key,title,summary,change_detail,related_sop_citations_json,created_at)
               VALUES(?,?,?,?,?,?,?,?)""",
            (
                project_id,
                diff["id"],
                diff.get("spec_key", ""),
                f"装配变更提醒：{diff.get('label', diff.get('spec_key', '需求'))}",
                f"需求变更 {diff.get('old_value', '')} → {diff.get('new_value', '')}，请按生效工艺复核装配影响。",
                f"{diff.get('old_value', '')} → {diff.get('new_value', '')}",
                json_dumps(citations),
                utc_now(),
            ),
        )
    return [
        dict(row)
        for row in conn.execute(
            "SELECT a.* FROM assembly_alerts a JOIN change_diffs d ON d.id=a.change_diff_id "
            "WHERE a.project_id=? AND d.decision_status!='rejected' ORDER BY a.id",
            (project_id,),
        ).fetchall()
    ]


def json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


# 便于路由或后续服务使用直观名称。
rag_query = answer_question
query_knowledge_base = answer_question
