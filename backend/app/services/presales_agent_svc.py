"""售前多轮对话服务。

本模块保存每轮对话的增量信息，并把当前规格实时交给产品库匹配引擎。
本地模式只使用输入文本和数据库中的产品资料，不包含企业型号常量。
"""
from __future__ import annotations

import json
import re
from typing import Any, Mapping

from ..db import connection, utc_now
from ..services import requirement_svc
from .llm_client import get_engine_mode, get_llm_client

AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"
SLOT_LABELS = {
    "adapted_model": "适配机型/对象",
    "charging_mode": "充换电方式",
    "battery_slots": "备用电池槽数量",
    "protection_level": "防护等级",
    "operating_temperature": "工作温度范围",
    "battery_heating": "电池仓加热/热管理",
    "communication": "通信/图传方式",
    "overall_dimensions": "安装尺寸",
    "power_supply": "供电规格",
    "delivery_cycle": "期望交付周期",
}
CORE_SLOTS = [
    "adapted_model", "charging_mode", "battery_slots", "protection_level",
    "operating_temperature", "battery_heating", "communication",
]


def _engine_mode() -> str:
    """统一读取当前引擎模式，便于前端透明展示。"""
    try:
        return str(get_engine_mode())
    except Exception:
        return "local_engine"


def _json(value: Any, default: Any) -> Any:
    try:
        return json.loads(value) if isinstance(value, str) else (value if value is not None else default)
    except Exception:
        return default


def _row(row: Any) -> dict[str, Any]:
    return dict(row) if row is not None else {}


def _normalize_specs(specs: Mapping[str, Any] | None) -> dict[str, str]:
    result: dict[str, str] = {}
    for key, value in (specs or {}).items():
        if key not in SLOT_LABELS or value is None:
            continue
        text = str(value).strip()
        if text:
            result[key] = text
    return result


def _extract_incremental(text: str) -> dict[str, str]:
    """从自然语言中提取本轮规格，兼容口语化表达。"""
    text = text or ""
    items = requirement_svc.extract_requirement_items(text)
    updates = {str(item.get("spec_key")): str(item.get("value", "")) for item in items if item.get("value")}

    # “飞某型号”“用某型号”这类口语没有显式“适配”关键词。
    model_patterns = [
        r"(?:飞|用|适配|兼容|支持|针对|型号(?:是|为)?)[：:\s]*([A-Za-z][A-Za-z0-9_-]{1,30})",
        r"\b([A-Za-z]{1,8}[-_]?[A-Za-z]?\d{2,6})\b",
    ]
    for pattern in model_patterns:
        found = re.findall(pattern, text, re.I)
        if found:
            candidate = str(found[-1]).strip()
            if candidate.upper() not in {"IP", "VPN", "AC", "PTC"} and not re.fullmatch(r"IP\d{2}", candidate, re.I) and not re.fullmatch(r"\d+[GM]", candidate, re.I):
                # 需求抽取器有时会把问句尾部一起纳入值，需以显式型号模式为准。
                # 以显式型号模式得到的短值为准，避免把自然语言尾巴写入规格单。
                updates["adapted_model"] = candidate
                break

    mode = re.search(r"自动\s*(换电|充电)|(?:换电|充电)\s*(?:机巢|模式|方式)?", text)
    if mode:
        updates["charging_mode"] = "自动" + mode.group(1) if mode.group(1) else mode.group(0).strip()
    # “6块备用电池”或“6槽”统一成槽位数
    slot = re.search(
        r"(\d+)\s*(?:个|块)\s*(?:备用)?\s*电池|"
        r"(\d+)\s*(?:个|块)?\s*(?:备用)?\s*(?:电池)?\s*槽(?:位)?|"
        r"(?:备用)?电池\s*(\d+)\s*(?:块|个)",
        text,
        re.I,
    )
    if slot:
        updates["battery_slots"] = f"{next(x for x in slot.groups() if x)}槽"
    elif "battery_slots" in updates and not re.search(r"槽|电池", text, re.I):
        # 通用需求抽取器可能把温度中的数字误识别为槽位，售前层清除这类
        # 没有“槽/电池”语义的伪更新，保证口语变更不会污染规格整理单。
        updates.pop("battery_slots", None)
    ip = re.findall(r"\bIP\s*\d{2}\b", text, re.I)
    if ip:
        updates["protection_level"] = re.sub(r"\s+", "", ip[-1]).upper()
    temp = re.findall(r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)\s*(?:~|～|至|到|-|—)\s*([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)?", text, re.I)
    if temp:
        low, high = temp[-1]
        updates["operating_temperature"] = f"{low.replace(' ', '').replace('−', '-')}℃~{high.replace(' ', '').replace('−', '-')}℃"
    else:
        oral_negative = re.findall(r"(?:零下|负)\s*(\d+(?:\.\d+)?)\s*(?:℃|°C|度)?", text, re.I)
        if oral_negative:
            updates["operating_temperature"] = f"-{oral_negative[-1]}℃"
        else:
            single_temp = re.findall(r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)", text, re.I)
            if single_temp:
                # 变更语句常只给出新的最低温度，保留该增量值供匹配引擎识别定制差距。
                updates["operating_temperature"] = single_temp[-1].replace(" ", "").replace("−", "-") + "℃"
    if re.search(r"加热|恒温|防凝露|PTC|热管理", text, re.I) and not re.search(r"无加热|不配置加热|取消加热", text):
        updates["battery_heating"] = "电池仓恒温加热模块" if re.search(r"电池仓|恒温", text) else "低温加热/热管理"
    comm = re.findall(r"\b(?:4G|5G|VPN|Wi[- ]?Fi)\b|光纤|以太网|卫星", text, re.I)
    if comm:
        updates["communication"] = comm[-1].upper().replace(" ", "") if comm[-1].lower().replace(" ", "") in {"4g", "5g", "vpn", "wi-fi"} else comm[-1]
    dim = re.search(r"(\d+(?:\.\d+)?\s*[×xX*]\s*\d+(?:\.\d+)?(?:\s*[×xX*]\s*\d+(?:\.\d+)?)?\s*(?:mm|毫米|m|米)?)", text, re.I)
    if dim:
        updates["overall_dimensions"] = re.sub(r"\s+", "", dim.group(1)).replace("x", "×").replace("X", "×").replace("*", "×")
    delivery = re.search(r"(\d+)\s*(?:天|日|自然日)", text)
    if delivery and re.search(r"交付|周期|完成|发货", text):
        updates["delivery_cycle"] = f"{delivery.group(1)}天"
    return _normalize_specs(updates)


def missing_slots(specs: Mapping[str, Any]) -> list[str]:
    return [key for key in CORE_SLOTS if not str(specs.get(key, "")).strip()]


def _client_suggestions(missing: list[str]) -> list[str]:
    """生成客户可以直接点击发送的陈述句，避免把机器人问句当快捷回复。"""
    if not missing:
        return ["请详细对比现有型号与定制差额", "帮我补充交付周期与安装尺寸要求"]
    suggestions: list[str] = []
    for slot in missing:
        if slot == "adapted_model":
            suggestions.extend(["先看看你们目前有哪些标准型号", "我们需要适配大型工业巡检设备"])
        elif slot in {"charging_mode", "battery_slots"}:
            suggestions.extend(["需要自动换电模式，多槽备用电池", "普通自动充电模式就可以"])
        elif slot in {"protection_level", "operating_temperature", "battery_heating"}:
            suggestions.extend(["户外严苛雨雪环境，需要高防护和低温加热", "常规户外环境使用即可"])
        elif slot == "communication":
            suggestions.extend(["优先考虑稳定的公网通信方案", "需要兼容现有调度平台"])
        else:
            suggestions.extend(["先按常规工业装备方案整理", "我们再补充现场安装条件"])
        if len(suggestions) >= 3:
            break
    unique: list[str] = []
    for item in suggestions:
        value = item.rstrip("？?")
        if value and value not in unique:
            unique.append(value)
    return unique[:3]


def _catalog(project_id: int, conn: Any) -> list[dict[str, Any]]:
    try:
        from .product_catalog_svc import list_catalog_products
        return list_catalog_products(conn, project_id) or []
    except Exception:
        return []


def _match(project_id: int, specs: Mapping[str, Any], conn: Any) -> dict[str, Any]:
    try:
        from .product_catalog_svc import match_products
        return match_products(conn, project_id, dict(specs))
    except Exception:
        products = _catalog(project_id, conn)
        return {"catalog_count": len(products), "best_match": None, "covered_items": [], "custom_gaps": [], "candidates": products[:3], "ai_disclaimer": AI_DISCLAIMER}


def _product_answer(question: str, products: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """按用户提及的型号/对象筛选产品，答案只来自当前数据库。"""
    q = question.lower()
    matched = []
    query_tokens = re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,30}", question)
    query_digits = {digits for token in query_tokens for digits in re.findall(r"\d{2,}", token)}
    wants_exchange = bool(re.search(r"换电", question))
    for product in products:
        specs = product.get("specs", {}) or {}
        # 只用型号、名称和适配对象判定型号命中。raw_excerpt 可能在“限制说明”
        # 中提到其他型号，直接搜索会把不适配产品误报为命中。
        haystack = " ".join(str(product.get(k, "")) for k in ("model_code", "name")) + " " + str(specs.get("adapted_model", ""))
        haystack_lower = haystack.lower()
        direct = any(token.lower() in haystack_lower for token in query_tokens)
        digits = set(re.findall(r"\d{2,}", haystack))
        numeric_alias = bool(query_digits & digits)
        exchange_ok = not wants_exchange or bool(re.search(r"换电", str(specs.get("charging_mode", ""))))
        if (direct or numeric_alias) and exchange_ok:
            matched.append(product)
    is_catalog_query = bool(re.search(r"有哪些|产品|型号|有没有|参数", question))
    explicit_target = bool(query_tokens or re.search(r"机型|型号|适配|无人机|机器人|设备|机场|机巢|巡检", question))
    direct_match = bool(matched)
    if not matched:
        matched = products[:3] if is_catalog_query else []
    if not matched:
        if explicit_target:
            return "当前生效产品库中暂未检索到直接匹配的现货型号，当前没有可供参考的生效产品资料。如需适配，可进入非标定制评估。", []
        return "我会结合已生效的企业产品库继续为您匹配。您可以告诉我适配对象、充换电方式或环境要求。", []
    lines = []
    if explicit_target and not direct_match:
        lines.append("当前生效产品库中暂未检索到直接匹配的现货型号，以下为现有最接近参考型号，如需适配可进入非标定制评估：")
    else:
        lines.append("当前生效产品库中可参考：")
    citations = []
    for product in matched[:3]:
        specs = product.get("specs", {}) or {}
        first_line = "；".join(f"{SLOT_LABELS.get(k, k)} {specs[k]}" for k in ("adapted_model", "charging_mode", "protection_level", "operating_temperature") if specs.get(k))
        second_line = "；".join(f"{SLOT_LABELS.get(k, k)} {specs[k]}" for k in ("battery_slots", "communication", "overall_dimensions", "power_supply", "delivery_cycle") if specs.get(k))
        source = product.get("source_filename", "")
        section = product.get("source_section", "")
        citation = f"【{source}{' · ' + section if section else ''}】" if source else ""
        lines.append(f"- {product.get('model_code', '未命名型号')}｜{product.get('name', '')}")
        if first_line:
            lines.append(f"  {first_line}")
        if second_line:
            lines.append(f"  {second_line}")
        if citation:
            lines.append(f"  出处 {citation}")
        citations.append({"source_filename": product.get("source_filename", ""), "source_section": product.get("source_section", ""), "model_code": product.get("model_code", "")})
    lines.append("以上参数来自当前生效资料，具体选型和改制范围请由工程师复核。")
    return "\n".join(lines), citations


def _local_reply(message: str, updates: Mapping[str, str], specs: Mapping[str, str], match: Mapping[str, Any], products: list[dict[str, Any]], changed: Mapping[str, tuple[str, str]]) -> tuple[str, str, list[str], list[dict[str, Any]]]:
    # 产品咨询词优先于增量规格抽取，避免同时携带机型时误分类。
    intent = "product_inquiry" if re.search(r"有哪些|有没有|型号|产品|参数|适配", message, re.I) else ("requirement_change" if changed else "requirement_gathering")
    citations: list[dict[str, Any]] = []
    chunks: list[str] = []
    if intent == "product_inquiry":
        answer, citations = _product_answer(message, products)
        chunks.append(answer)
    if updates:
        summary = "，".join(f"{SLOT_LABELS.get(k, k)}：{v}" for k, v in updates.items())
        chunks.append(("已为您更新" if changed else "已为您记录") + "：" + summary + "。")
        if changed:
            changes = "，".join(f"{SLOT_LABELS.get(k, k)} {old}→{new}" for k, (old, new) in changed.items())
            chunks.append("本轮变更已同步到规格整理单：" + changes + "。")
    best = match.get("best_match") if isinstance(match, Mapping) else None
    if len(specs) >= 3 and best:
        score = best.get("match_score", 0)
        gaps = match.get("custom_gaps", []) or []
        chunks.append(f"阶段性判断：目前最接近标准型号 {best.get('model_code', '')}，匹配度约 {score}%，已有 {len(match.get('covered_items', []) or [])} 项可复用，另有 {len(gaps)} 项需要评估非标定制。")
    missing = missing_slots(specs)
    prompts = []
    examples = {
        "charging_mode": "自动充电还是自动换电？",
        "battery_slots": "需要几槽备用电池？",
        "protection_level": "户外防护等级有明确等级要求吗？",
        "operating_temperature": "现场最低和最高工作温度是多少？",
        "battery_heating": "低温环境是否需要电池仓恒温加热？",
        "communication": "调度或图传计划采用 4G、5G、光纤还是其他链路？",
        "overall_dimensions": "现场安装空间和供电条件如何？",
    }
    for slot in missing[:2]:
        prompts.append(examples.get(slot, f"请补充{SLOT_LABELS.get(slot, slot)}。"))
    if prompts:
        chunks.append("为了把现货与定制边界判断得更准确，接下来想先确认：" + "；".join(prompts))
    else:
        chunks.append("核心需求已整理完毕，您可以核对右侧规格整理单与匹配结果，确认后发布到设计与交付流程。")
    suggestions = _client_suggestions(missing)
    return "\n".join(chunks), intent, suggestions, citations


def _llm_reply(
    message: str,
    specs: Mapping[str, str],
    match: Mapping[str, Any],
    products: list[dict[str, Any]],
    history: list[Mapping[str, Any]],
) -> tuple[str, str, list[str]] | None:
    """在配置 OpenAI 兼容 Key 时尝试结构化生成，失败交回本地引擎。"""
    client = get_llm_client()
    if client.engine_mode != "llm":
        return None
    catalog = [
        {
            "model_code": item.get("model_code"),
            "name": item.get("name"),
            "specs": item.get("specs", {}),
        }
        for item in products
    ]
    context = json.dumps(
        {
            "message": message,
            "recent_history": list(history)[-10:],
            "collected_specs": dict(specs),
            "product_match": dict(match),
            "catalog": catalog,
        },
        ensure_ascii=False,
    )
    system = (
        "你是企业工业装备资深售前工程师。只依据提供的企业产品库和已收集规格回答，"
        "不得编造型号。每次最多自然追问2个缺失维度。严格输出 JSON，字段为 "
        "reply、intent、suggested_replies。intent 只能是 product_inquiry、"
        "requirement_gathering、requirement_change、match_evaluation、general。"
    )
    result = client.request_json(system, context)
    if not isinstance(result, Mapping) or not str(result.get("reply", "")).strip():
        return None
    intent = str(result.get("intent") or "general")
    if intent not in {"product_inquiry", "requirement_gathering", "requirement_change", "match_evaluation", "general"}:
        intent = "general"
    suggestions = result.get("suggested_replies")
    if not isinstance(suggestions, list):
        suggestions = []
    suggestions = [str(item).strip() for item in suggestions if str(item).strip()][:3]
    return str(result["reply"]).strip(), intent, suggestions


def get_session(conn: Any, session_id: int, project_id: int | None = None) -> dict[str, Any] | None:
    sql = "SELECT * FROM presales_sessions WHERE id=?"; params: list[Any] = [session_id]
    if project_id is not None:
        sql += " AND project_id=?"; params.append(project_id)
    session = conn.execute(sql, params).fetchone()
    if not session:
        return None
    result = _row(session)
    result["collected_specs"] = _json(result.pop("collected_specs_json", "{}"), {})
    result["product_match"] = _json(result.pop("product_match_json", "{}"), {})
    result["messages"] = []
    for row in conn.execute("SELECT * FROM presales_messages WHERE session_id=? ORDER BY id", (session_id,)).fetchall():
        item = _row(row)
        for field in ("extracted_updates_json", "citations_json", "suggested_replies_json"):
            key = field[:-5] if field.endswith("_json") else field
            decoded = _json(item.pop(field), [] if field != "extracted_updates_json" else {})
            if field == "extracted_updates_json" and isinstance(decoded, dict):
                updated = decoded.pop("_updated_specs", None)
                if isinstance(updated, dict):
                    item["updated_specs"] = updated
            item[key] = decoded
        result["messages"].append(item)
    result["missing_slots"] = missing_slots(result["collected_specs"])
    return result


def create_session(project_id: int, title: str | None = None) -> dict[str, Any]:
    with connection() as conn:
        if conn.execute("SELECT id FROM projects WHERE id=?", (project_id,)).fetchone() is None:
            raise ValueError("项目不存在")
        products = _catalog(project_id, conn)
        suggestions = ["先看看你们目前有哪些标准型号", "我们需要适配大型工业巡检设备"]
        if products:
            suggestions[0] = "先对比现有标准型号和核心参数"
        now = utc_now()
        cur = conn.execute("INSERT INTO presales_sessions(project_id,title,collected_specs_json,product_match_json,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)", (project_id, title or "售前需求咨询", "{}", json.dumps(_match(project_id, {}, conn), ensure_ascii=False), "active", now, now))
        sid = cur.lastrowid
        welcome = "您好，我会基于当前生效的企业产品库协助您梳理需求，并同步判断现货复用与非标定制边界。我们先从适配对象、作业方式和现场环境开始。"
        engine_mode = _engine_mode()
        conn.execute("INSERT INTO presales_messages(session_id,project_id,role,content,intent,extracted_updates_json,citations_json,suggested_replies_json,engine_mode,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)", (sid, project_id, "assistant", welcome, "general", "{}", "[]", json.dumps(suggestions, ensure_ascii=False), engine_mode, now))
        result = get_session(conn, sid, project_id)
        result["welcome"] = welcome; result["welcome_message"] = welcome; result["suggested_replies"] = suggestions
        result["engine_mode"] = engine_mode; result["ai_disclaimer"] = AI_DISCLAIMER
        return result


def handle_chat_turn(session_id: int, message: str) -> dict[str, Any]:
    with connection() as conn:
        session = conn.execute("SELECT * FROM presales_sessions WHERE id=?", (session_id,)).fetchone()
        if not session:
            raise ValueError("售前会话不存在")
        specs = _normalize_specs(_json(session["collected_specs_json"], {}))
        updates = _extract_incremental(message)
        changed: dict[str, tuple[str, str]] = {}
        for key, value in updates.items():
            if key in specs and specs[key] != value:
                changed[key] = (specs[key], value)
            specs[key] = value
        updated_specs = {
            key: {"old_value": old, "new_value": new}
            for key, (old, new) in changed.items()
        }
        match = _match(session["project_id"], specs, conn)
        products = _catalog(session["project_id"], conn)
        reply, intent, suggestions, citations = _local_reply(message, updates, specs, match, products, changed)
        engine_mode = _engine_mode()
        if engine_mode == "llm":
            history = [dict(row) for row in conn.execute("SELECT role,content,intent FROM presales_messages WHERE session_id=? ORDER BY id DESC LIMIT 10", (session_id,)).fetchall()]
            llm_result = _llm_reply(message, specs, match, products, history)
            if llm_result:
                reply, intent, llm_suggestions = llm_result
                if llm_suggestions:
                    suggestions = [item.rstrip("？?") for item in llm_suggestions]
            else:
                engine_mode = "local_engine"
        now = utc_now()
        conn.execute("UPDATE presales_sessions SET collected_specs_json=?,product_match_json=?,updated_at=? WHERE id=?", (json.dumps(specs, ensure_ascii=False), json.dumps(match, ensure_ascii=False), now, session_id))
        stored_updates = dict(updates)
        if updated_specs:
            stored_updates["_updated_specs"] = updated_specs
        user_cur = conn.execute("INSERT INTO presales_messages(session_id,project_id,role,content,intent,extracted_updates_json,citations_json,suggested_replies_json,engine_mode,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)", (session_id, session["project_id"], "user", message, intent, json.dumps(stored_updates, ensure_ascii=False), "[]", "[]", engine_mode, now))
        assistant_cur = conn.execute("INSERT INTO presales_messages(session_id,project_id,role,content,intent,extracted_updates_json,citations_json,suggested_replies_json,engine_mode,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)", (session_id, session["project_id"], "assistant", reply, intent, json.dumps(stored_updates, ensure_ascii=False), json.dumps(citations, ensure_ascii=False), json.dumps(suggestions, ensure_ascii=False), engine_mode, now))
        return {"user_message": {"id": user_cur.lastrowid, "content": message, "intent": intent, "extracted_updates": updates}, "assistant_message": {"id": assistant_cur.lastrowid, "content": reply, "intent": intent, "citations": citations, "suggested_replies": suggestions, "updated_specs": updated_specs, "ai_disclaimer": AI_DISCLAIMER}, "assistant_reply": reply, "reply": reply, "collected_specs": specs, "updated_specs": updated_specs, "missing_slots": missing_slots(specs), "product_match": match, "engine_mode": engine_mode, "ai_disclaimer": AI_DISCLAIMER}


def update_specs(session_id: int, updates: Mapping[str, Any], remove: list[str] | None = None) -> dict[str, Any]:
    with connection() as conn:
        session = conn.execute("SELECT * FROM presales_sessions WHERE id=?", (session_id,)).fetchone()
        if not session: raise ValueError("售前会话不存在")
        specs = _normalize_specs(_json(session["collected_specs_json"], {}))
        for key in remove or []: specs.pop(key, None)
        for key, value in (updates or {}).items():
            if key in SLOT_LABELS and (value is None or not str(value).strip()):
                specs.pop(key, None)
        specs.update(_normalize_specs(updates))
        match = _match(session["project_id"], specs, conn); now = utc_now()
        conn.execute("UPDATE presales_sessions SET collected_specs_json=?,product_match_json=?,updated_at=? WHERE id=?", (json.dumps(specs, ensure_ascii=False), json.dumps(match, ensure_ascii=False), now, session_id))
        return {"collected_specs": specs, "missing_slots": missing_slots(specs), "product_match": match, "ai_disclaimer": AI_DISCLAIMER}


def publish_session_to_requirements(session_id: int, reviewer_role: str = "", comment: str = "", version_label: str | None = None) -> dict[str, Any]:
    """把当前对话快照生成文档、需求版本和审计记录。"""
    with connection() as conn:
        session = conn.execute("SELECT * FROM presales_sessions WHERE id=?", (session_id,)).fetchone()
        if not session:
            raise ValueError("售前会话不存在")
        if session["status"] == "published" and session["published_version_id"]:
            existing_version = conn.execute("SELECT * FROM requirement_versions WHERE id=?", (session["published_version_id"],)).fetchone()
            if existing_version:
                document_id = existing_version["source_document_id"]
                existing_document = conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()
                items = [_row(row) for row in conn.execute("SELECT * FROM requirement_items WHERE version_id=?", (existing_version["id"],)).fetchall()]
                return {
                    "version": {**_row(existing_version), "items": items},
                    "diffs": [],
                    "document": _row(existing_document),
                    "product_match": _json(session["product_match_json"], {}),
                    "ai_disclaimer": AI_DISCLAIMER,
                }
        specs = _normalize_specs(_json(session["collected_specs_json"], {}))
        match = _json(session["product_match_json"], {})
        now = utc_now()
        project_id = session["project_id"]
        previous = conn.execute("SELECT * FROM requirement_versions WHERE project_id=? ORDER BY id DESC LIMIT 1", (project_id,)).fetchone()
        baseline: dict[str, str] = {}
        if previous:
            for row in conn.execute("SELECT spec_key,value FROM requirement_items WHERE version_id=?", (previous["id"],)).fetchall():
                baseline[str(row["spec_key"])] = str(row["value"])
        baseline.update(specs)
        count = conn.execute("SELECT COUNT(*) AS n FROM requirement_versions WHERE project_id=?", (project_id,)).fetchone()["n"]
        label = version_label or f"V{count + 1}"
        while conn.execute("SELECT 1 FROM requirement_versions WHERE project_id=? AND version_label=?", (project_id, label)).fetchone():
            label = f"V{int(label.lstrip('V') or 0) + 1}"
        lines = ["# AI 售前需求整理确认单", "", f"会话：{session['title']}", "", "## 已整理规格"]
        for key, value in baseline.items():
            lines.append(f"- {SLOT_LABELS.get(key, key)}：{value}")
        lines.extend(["", "## 现货与非标定制分析", json.dumps(match, ensure_ascii=False, indent=2), "", f"> {AI_DISCLAIMER}"])
        content = "\n".join(lines)
        import hashlib
        digest = hashlib.sha256(content.encode("utf-8")).hexdigest()
        filename = f"AI售前需求整理确认单_{label}.md"
        existing_document = conn.execute("SELECT * FROM documents WHERE project_id=? AND sha256=?", (project_id, digest)).fetchone()
        if existing_document:
            document_id = existing_document["id"]
        else:
            cur = conn.execute(
                "INSERT INTO documents(project_id,filename,stored_path,doc_type,version_label,status,content,char_count,outline_json,sha256,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                (project_id, filename, "", "sales_raw", label, "active", content, len(content), json.dumps([{"level": 1, "title": "AI 售前需求整理确认单", "line": 1}], ensure_ascii=False), digest, now, now),
            )
            document_id = cur.lastrowid
        cur = conn.execute(
            "INSERT INTO requirement_versions(project_id,version_label,source_document_id,engine_mode,summary,created_at) VALUES(?,?,?,?,?,?)",
            (project_id, label, document_id, _engine_mode(), f"售前会话整理，共 {len(baseline)} 项规格", now),
        )
        version_id = cur.lastrowid
        for key, value in baseline.items():
            conn.execute(
                "INSERT INTO requirement_items(version_id,spec_key,category,label,value,evidence,priority,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (version_id, key, "presales", SLOT_LABELS.get(key, key), value, "来自售前对话整理", "normal", now),
            )
        diffs: list[dict[str, Any]] = []
        if previous:
            old = {row["spec_key"]: dict(row) for row in conn.execute("SELECT * FROM requirement_items WHERE version_id=?", (previous["id"],)).fetchall()}
            from .requirement_svc import compute_diffs
            diffs = compute_diffs(list(old.values()), [{"spec_key": key, "label": SLOT_LABELS.get(key, key), "value": value} for key, value in baseline.items()])
            for diff in diffs:
                conn.execute(
                    "INSERT INTO change_diffs(project_id,from_version_id,to_version_id,spec_key,category,label,change_type,old_value,new_value,old_evidence,new_evidence,impact_scope,ai_disclaimer,decision_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (project_id, previous["id"], version_id, diff["spec_key"], diff.get("category", "presales"), diff.get("label", diff["spec_key"]), diff.get("change_type", "modified"), str(diff.get("old_value") or ""), str(diff.get("new_value") or ""), str(diff.get("old_evidence") or ""), str(diff.get("new_evidence") or ""), json.dumps(["设计", "装配", "交付"], ensure_ascii=False), AI_DISCLAIMER, "pending", now),
                )
        conn.execute("UPDATE presales_sessions SET status='published',published_version_id=?,updated_at=? WHERE id=?", (version_id, now, session_id))
        conn.execute("INSERT INTO audit_logs(project_id,entity_type,entity_id,action,actor_role,comment,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)", (project_id, "presales_session", session_id, "published", reviewer_role, comment, json.dumps({"version_id": version_id}, ensure_ascii=False), now))
        version = _row(conn.execute("SELECT * FROM requirement_versions WHERE id=?", (version_id,)).fetchone())
        version["items"] = [_row(row) for row in conn.execute("SELECT * FROM requirement_items WHERE version_id=?", (version_id,)).fetchall()]
        return {"version": version, "diffs": diffs, "document": _row(conn.execute("SELECT * FROM documents WHERE id=?", (document_id,)).fetchone()), "product_match": match, "ai_disclaimer": AI_DISCLAIMER}
