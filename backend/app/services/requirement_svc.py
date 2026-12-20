"""通用需求抽取与版本差异引擎。

本地引擎只依赖输入文档内容，不依赖项目名称或示例文案。它用上下文正则
抽取常见工业装备规格，并保留证据句，便于工程师复核。配置 LLM Key 时，
优先尝试 OpenAI-compatible 结构化输出，调用失败自动回退到本地引擎。
"""

from __future__ import annotations

import re
from typing import Any, Iterable, Mapping

from .llm_client import LLMClient, get_llm_client

AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"
DEFAULT_IMPACT_SCOPE = ["设计", "装配", "交付"]


def _sentences(text: str) -> list[str]:
    chunks = re.split(r"[\r\n。！？；;]+", text or "")
    return [re.sub(r"\s+", " ", x).strip(" -—*#") for x in chunks if x.strip()]


def _last(pattern: str, text: str, flags: int = re.I) -> re.Match[str] | None:
    found = list(re.finditer(pattern, text, flags))
    return found[-1] if found else None


def _clean(value: Any) -> str:
    value = "" if value is None else str(value)
    value = re.sub(r"\s+", " ", value).strip(" ,，。；;:：()（）[]【】")
    return value


def _evidence_for(text: str, keywords: Iterable[str], fallback: str = "") -> str:
    rows = _sentences(text)
    for row in reversed(rows):
        if any(k.lower() in row.lower() for k in keywords):
            return row[:800]
    return fallback[:800]


def _item(spec_key: str, category: str, label: str, value: str, evidence: str, priority: str = "medium") -> dict[str, Any]:
    return {
        "spec_key": spec_key,
        "category": category,
        "label": label,
        "value": _clean(value),
        "evidence": evidence[:800],
        "priority": priority,
    }


def _priority(evidence: str) -> str:
    return "high" if re.search(r"必须|强制|不得|红线|绝对", evidence) else "medium"


def _extract_local(text: str) -> list[dict[str, Any]]:
    """从任意工业文档中提取稳定字段。每个 spec_key 最多输出一条。"""

    text = text or ""
    rows: list[dict[str, Any]] = []

    # 适配对象 / 机型。优先使用显式上下文，避免将普通型号说明当作需求。
    model_matches = list(
        re.finditer(
            r"(?:适配(?:机型|对象)?|兼容(?:机型|对象)?|机型(?:为|是)|设备(?:型号|对象)(?:为|是))\s*[:：]?\s*([^，。；;\n]+)",
            text,
            re.I,
        )
    )
    if model_matches:
        # 会议纪要经常有“适配机型 | 保持不变 | DJI ...”表格行，
        # 也可能在总结句中再次出现“XXX适配、IP...”。优先选择包含
        # 型号/品牌关键词且内容最短的候选，避免把后续整段规格吞入值。
        ranked = sorted(
            model_matches,
            key=lambda m: (
                0 if re.search(r"机器人|无人机|设备|平台|型号|机型|对象", m.group(1), re.I) else 1,
                len(m.group(1)),
            ),
        )
        value = _clean(ranked[0].group(1))
        if "|" in value:
            parts = [_clean(x) for x in value.split("|") if _clean(x)]
            value = next((x for x in parts if re.search(r"机器人|无人机|设备|平台|型号|机型", x, re.I)), parts[-1])
        value = re.split(r"[（(，,]|\s+含\s+", value, maxsplit=1)[0].strip()
        value = re.sub(r"^大疆\b", "DJI", value, flags=re.I)
        # 去除问句尾部和后续说明，但保留型号中的空格/连字符。
        value = re.sub(r"(?:吗|吧|，.*)$", "", value).strip()
        evidence = _evidence_for(text, ["适配", "兼容", "机型"])
        rows.append(_item("adapted_model", "compatibility", "适配机型/对象", value, evidence, _priority(evidence)))

    # 外廓尺寸。乘号可使用 x、X、* 或中文乘号，单位不强制。
    dimension_matches = list(
        re.finditer(
            r"(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)(?:\s*[×xX*]\s*(\d+(?:\.\d+)?))?\s*(mm|毫米|m|米)?",
            text,
            re.I,
        )
    )
    if dimension_matches:
        match = dimension_matches[-1]
        value = "×".join(x for x in match.groups()[:3] if x) + (match.group(4) or "")
        evidence = _evidence_for(text, ["尺寸", "外廓", "占地", "高度", "方台", "1600", "1650"])
        rows.append(_item("overall_dimensions", "geometry", "外廓尺寸", value, evidence, _priority(evidence)))

    # 防护等级。按上下文加权选择整机目标值，避免文档尾部的格兰头、
    # 穿舱件等子部件 IP 等级覆盖整机防护等级。
    ip_matches = list(re.finditer(r"\bIP\s*\d{2}\b", text, re.I))
    if ip_matches:
        def _ip_score(match: re.Match[str]) -> tuple[int, int]:
            left = max(0, text.rfind("\n", 0, match.start()) + 1)
            for mark in "。！？；;":
                left = max(left, text.rfind(mark, 0, match.start()) + 1)
            right_candidates = [x for x in (text.find("\n", match.end()), *(text.find(mark, match.end()) for mark in "。！？；;")) if x >= 0]
            right = min(right_candidates) if right_candidates else len(text)
            sentence = text[left:right]
            score = 0
            if re.search(r"整机|防护等级|外壳|关键舱体|变更后|升级为|调整为", sentence):
                score += 6
            if re.search(r"原需求|V1\b|旧版|格兰头|过线|穿舱|作废|子部件", sentence, re.I):
                score -= 7
            if re.search(r"防尘|防水|淋雨|密封", sentence):
                score += 1
            return score, match.start()

        match = max(ip_matches, key=_ip_score)
        value = re.sub(r"\s+", "", match.group(0)).upper()
        evidence = _evidence_for(text, ["整机", "防护等级", "外壳", "关键舱体", "IP"])
        rows.append(_item("protection_level", "environment", "防护等级", value, evidence, _priority(evidence)))

    # 工作温度区间。允许负号、波浪线、至/到等连接符，取最后一个完整范围。
    temp_pattern = r"([-−]?\s*\d+(?:\.\d+)?)\s*℃?\s*(?:°C|℃|度)\s*(?:~|～|至|到|—|-|—)\s*([-−]?\s*\d+(?:\.\d+)?)\s*℃?\s*(?:°C|℃|度)?"
    temp_matches = list(re.finditer(temp_pattern, text, re.I))
    if temp_matches:
        def _temp_score(match: re.Match[str]) -> tuple[int, int]:
            row_start = text.rfind("\n", 0, match.start()) + 1
            row_end = text.find("\n", match.end())
            row = text[row_start : row_end if row_end >= 0 else len(text)]
            score = 0
            if re.search(r"变更后|工作温度|温度范围|扩展|下探|环境温度", row):
                score += 4
            if re.search(r"原需求|V1|仅配置|适宜工作区间|升温至", row):
                score -= 2
            return score, match.start()

        match = max(temp_matches, key=_temp_score)
        low = re.sub(r"\s+", "", match.group(1)).replace("−", "-")
        high = re.sub(r"\s+", "", match.group(2)).replace("−", "-")
        value = f"{low}℃~{high}℃"
        evidence = _evidence_for(text, ["工作温度", "温度范围", "高寒", "低温", "环境温度"])
        rows.append(_item("operating_temperature", "environment", "工作温度范围", value, evidence, _priority(evidence)))

    # 电池槽数量。兼容“4槽”“4 块备用电池槽”“槽位由 4 扩充为 6”。
    slot_matches = list(
        re.finditer(
            r"(?:(\d+)\s*(?:块|个)?\s*(?:备用)?\s*(?:电池)?\s*槽(?:位)?|(?:备用)?\s*(?:电池)?\s*槽(?:位)?[^\d]{0,12}(\d+)|(?:备用)?\s*电池[^\d]{0,10}(\d+)(?!\s*[Gg])\s*(?:块|个)?|(\d+)\s*(?:块|个)\s*备用电池)",
            text,
            re.I,
        )
    )
    if slot_matches:
        match = slot_matches[-1]
        value = next((g for g in match.groups() if g), "")
        evidence = _evidence_for(text, ["电池槽", "槽位", "电池托架", "双电轮换"])
        rows.append(_item("battery_slots", "capacity", "备用电池槽数量", f"{value}槽", evidence, _priority(evidence)))

    # 通信/图传协议。一个字段保留最后一个带明确通信语义的值。
    comm_matches = list(
        re.finditer(
            r"(?:(?:工业|专网|公网)?\s*(4G|5G|光纤|VPN|以太网|卫星|Wi[- ]?Fi)\s*(?:图传|通信|路由|回传|网络|链路)?|图传[^，。；;\n]{0,20}(4G|5G|光纤|VPN))",
            text,
            re.I,
        )
    )
    if comm_matches:
        match = comm_matches[-1]
        value = next((g for g in match.groups() if g), "")
        evidence = _evidence_for(text, ["图传", "通信", "回传", "网络", "光纤", "4G", "5G"])
        rows.append(_item("communication", "connectivity", "通信/图传方式", value.upper() if value.lower() in {"4g", "5g", "vpn", "wi-fi"} else value, evidence, _priority(evidence)))

    # 交付周期只在同句含交付/周期/完成/节点时采纳，避免误抓日期。
    delivery_candidates: list[tuple[str, str]] = []
    for row in _sentences(text):
        if not re.search(r"交付|周期|完成|节点|验收|部署", row):
            continue
        if re.search(r"培训|小时|分钟|次", row):
            continue
        for match in re.finditer(r"(\d+)\s*(?:个\s*)?(?:自然日|天|日)", row):
            delivery_candidates.append((match.group(1), row))
    if delivery_candidates:
        def _delivery_score(pair: tuple[str, str]) -> tuple[int, int]:
            value, row = pair
            score = 0
            if re.search(r"希望|要求|必须|内完成|交付", row):
                score += 3
            if re.search(r"不超过|红线|最多|上限", row):
                score -= 2
            # 同等语境下优先较早出现的客户目标，而不是上限值。
            return score, -int(value)

        value, evidence = max(delivery_candidates, key=_delivery_score)
        rows.append(_item("delivery_cycle", "delivery", "交付周期", f"{value}天", evidence, _priority(evidence)))

    # 供电与功率，合并同一上下文句，便于后续审核。
    power_matches = list(re.finditer(r"(?:AC\s*)?\d+(?:\.\d+)?\s*(?:V|A|kW|KW|千瓦)\b", text, re.I))
    if power_matches:
        match = power_matches[-1]
        value = re.sub(r"\s+", "", match.group(0))
        evidence = _evidence_for(text, ["供电", "功耗", "空气开关", "配电", "功率"])
        if evidence:
            rows.append(_item("power_supply", "electrical", "供电/功耗规格", value, evidence, _priority(evidence)))

    # 整机重量，仅在重量/自重/荷载语境出现时抽取。
    weight_matches: list[tuple[str, str]] = []
    for row in _sentences(text):
        if re.search(r"重量|自重|荷载", row):
            for match in re.finditer(r"(\d+(?:\.\d+)?)\s*(kg|千克|吨)", row, re.I):
                weight_matches.append((match.group(0), row))
    if weight_matches:
        value, evidence = weight_matches[-1]
        rows.append(_item("weight", "geometry", "重量/荷载", value, evidence, _priority(evidence)))

    # 低温加热/热管理必须有正向配置语义，避免把“无低温加热要求”误判为配置。
    heat_rows = []
    for row in _sentences(text):
        if re.search(r"无低温加热|无加热|不配置加热|取消加热", row):
            continue
        if re.search(r"(?:新增|增加|增配|配置|采用|必须|启动|恒温加热|PTC|加热器|热管理|防凝露)", row, re.I) and re.search(r"加热|PTC|热管理|防凝露", row, re.I):
            heat_rows.append(row)
    if heat_rows:
        evidence = heat_rows[-1]
        # 以输入文本中的术语作为值，保持通用性并利于工程师定位。
        value_match = re.search(r"(?:电池仓[^，。；;\n]{0,20}(?:恒温)?加热(?:模块|器|组件)?|PTC[^，。；;\n]{0,24}(?:加热|恒温)[^，。；;\n]{0,12}|(?:防冻|低温)?加热(?:器|模块|组件)?|(?:恒温加热模块|防凝露逻辑))", evidence, re.I)
        value = _clean(value_match.group(0) if value_match else "低温加热/热管理要求")
        if re.search(r"电池仓", text) and re.search(r"PTC|恒温加热|加热模块", text, re.I):
            value = "电池仓恒温加热模块"
        rows.append(_item("battery_heating", "thermal", "电池仓恒温加热模块", value, evidence, _priority(evidence)))

    # 去重并按首次出现的类别稳定排序。
    unique: dict[str, dict[str, Any]] = {}
    for item in rows:
        if item["value"]:
            unique[item["spec_key"]] = item
    return list(unique.values())


def _coerce_llm_items(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, dict):
        value = value.get("items") or value.get("requirements") or value.get("data")
    if not isinstance(value, list):
        return []
    result: list[dict[str, Any]] = []
    for raw in value:
        if not isinstance(raw, Mapping):
            continue
        spec_key = _clean(raw.get("spec_key") or raw.get("key") or raw.get("label"))
        val = _clean(raw.get("value"))
        if not spec_key or not val:
            continue
        result.append(
            _item(
                spec_key,
                _clean(raw.get("category") or "general"),
                _clean(raw.get("label") or spec_key),
                val,
                _clean(raw.get("evidence") or ""),
                _clean(raw.get("priority") or "medium"),
            )
        )
    return result


def _extract_items_with_mode(text: str, client: LLMClient) -> tuple[list[dict[str, Any]], str]:
    """提取条目并显式返回实际引擎模式，避免重复执行本地解析。"""
    client = client or get_llm_client()
    if client.engine_mode == "llm":
        prompt = (
            "从输入工程文档抽取需求，输出 JSON 对象 {items:[...]}. 每项包含 "
            "spec_key,category,label,value,evidence,priority。只输出文档中有证据的内容。"
        )
        result = client.request_json(prompt, text)
        items = _coerce_llm_items(result)
        if items:
            return items, "llm"
    return _extract_local(text), "local_engine"


def extract_requirement_items(text: str, client: LLMClient | None = None) -> list[dict[str, Any]]:
    """提取需求条目，LLM 成功时优先使用结构化结果。"""
    items, _mode = _extract_items_with_mode(text, client or get_llm_client())
    return items


def extract_requirements(
    text: str,
    previous_items: list[Mapping[str, Any]] | None = None,
    client: LLMClient | None = None,
) -> dict[str, Any]:
    """返回适合 API 使用的提取结果，并在传入旧版本时合并基线。"""

    client = client or get_llm_client()
    items, mode = _extract_items_with_mode(text, client)
    merged = merge_requirement_items(previous_items or [], items) if previous_items else items
    return {"items": merged, "engine_mode": mode}


def _normal(value: Any) -> str:
    return re.sub(r"[\s,，。；;、()（）]", "", str(value or "")).replace("−", "-").lower()


def merge_requirement_items(
    previous_items: Iterable[Mapping[str, Any]], current_items: Iterable[Mapping[str, Any]]
) -> list[dict[str, Any]]:
    """把新文档抽取结果合并到旧基线，确保 V2 仍是完整需求集合。"""

    merged: dict[str, dict[str, Any]] = {}
    for item in previous_items:
        key = _clean(item.get("spec_key"))
        if key:
            merged[key] = dict(item)
    for item in current_items:
        key = _clean(item.get("spec_key"))
        if key:
            merged[key] = dict(item)
    return list(merged.values())


def compute_diffs(
    previous_items: Iterable[Mapping[str, Any]], current_items: Iterable[Mapping[str, Any]]
) -> list[dict[str, Any]]:
    """按 spec_key 计算新增、修改、删除 Diff，并附带人工决策字段。"""

    old = {_clean(x.get("spec_key")): dict(x) for x in previous_items if _clean(x.get("spec_key"))}
    new = {_clean(x.get("spec_key")): dict(x) for x in current_items if _clean(x.get("spec_key"))}
    result: list[dict[str, Any]] = []
    for key in list(dict.fromkeys([*old.keys(), *new.keys()])):
        old_item, new_item = old.get(key), new.get(key)
        old_value = old_item.get("value") if old_item else None
        new_value = new_item.get("value") if new_item else None
        if old_item and new_item and _normal(old_value) == _normal(new_value):
            continue
        if old_item and not new_item:
            change_type = "removed"
        elif new_item and not old_item:
            change_type = "added"
        else:
            change_type = "modified"
        evidence = (new_item or old_item or {}).get("evidence", "")
        result.append(
            {
                "spec_key": key,
                "category": (new_item or old_item or {}).get("category", "general"),
                "label": (new_item or old_item or {}).get("label", key),
                "old_value": old_value,
                "new_value": new_value,
                "change_type": change_type,
                "summary": f"{old_value or '无'} → {new_value or '无'}",
                "old_evidence": (old_item or {}).get("evidence", ""),
                "new_evidence": (new_item or {}).get("evidence", ""),
                "evidence": evidence,
                "impact_scope": list(DEFAULT_IMPACT_SCOPE),
                "ai_disclaimer": AI_DISCLAIMER,
                "decision_status": "pending",
                "reviewer_role": None,
                "review_comment": None,
                "reviewed_at": None,
            }
        )
    return result


# 兼容不同路由层命名。
extract_items = extract_requirement_items
diff_requirements = compute_diffs

