"""动态企业产品库解析与现货/非标定制匹配引擎。

本模块不包含任何企业型号常量。产品型号、参数和出处全部从 SQLite 文档内容实时解析，
因此替换企业 PPT/Excel/Markdown 后无需修改代码。
"""
from __future__ import annotations

import re
from typing import Any, Iterable, Mapping

AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"

_SPEC_KEYS = (
    "adapted_model", "charging_mode", "battery_slots", "protection_level",
    "operating_temperature", "battery_heating", "overall_dimensions",
    "communication", "power_supply", "delivery_cycle",
)
_LABELS = {
    "adapted_model": "适配机型/对象", "charging_mode": "充换电方式",
    "battery_slots": "备用电池槽数量", "protection_level": "防护等级",
    "operating_temperature": "工作温度范围", "battery_heating": "电池仓恒温加热",
    "overall_dimensions": "外廓尺寸", "communication": "通信/图传方式",
    "power_supply": "供电规格", "delivery_cycle": "标准交付周期",
}
_ALIASES = {
    "name": ("产品定位", "产品名称", "名称", "定位"),
    "adapted_model": ("适配机型", "适配对象", "兼容机型", "型号", "机型", "对象", "适用范围"),
    "charging_mode": ("充换电方式", "充电方式", "换电方式", "作业方式"),
    "battery_slots": ("电池槽", "槽位", "备用电池", "电池数量", "容量数量"),
    "protection_level": ("防护等级", "防护", "ip等级"),
    "operating_temperature": ("工作温度", "温度范围", "环境温度", "运行温度", "温区"),
    "battery_heating": ("加热", "热管理", "防凝露", "温控"),
    "overall_dimensions": ("外廓尺寸", "尺寸", "长×宽×高", "外形尺寸"),
    "communication": ("通信", "图传", "网络", "协议", "链路"),
    "power_supply": ("供电", "电源", "功耗", "功率"),
    "delivery_cycle": ("交付周期", "交期", "交付时间"),
}


def _text(value: Any) -> str:
    text = "" if value is None else str(value)
    # 产品库常用加粗与行内代码标记，清理后再呈现给售前对话和匹配报告。
    text = text.replace("**", "").replace("__", "").replace("`", "")
    return re.sub(r"\s+", " ", text).strip()


def _norm(value: Any) -> str:
    return re.sub(r"[\s,，。；;、()（）【】\[\]`*_]", "", _text(value)).lower()


def _split_md_row(line: str) -> list[str]:
    line = line.strip()
    if not (line.startswith("|") and line.endswith("|")):
        return []
    return [cell.strip().replace("\\|", "|") for cell in line[1:-1].split("|")]


def _is_separator(row: Iterable[str]) -> bool:
    return bool(row) and all(not cell or re.fullmatch(r":?-{2,}:?", cell) for cell in row)


def _canonical_header(header: str) -> str | None:
    probe = _norm(header)
    if any(token in probe for token in ("产品定位", "产品名称", "名称", "定位", "用途")):
        return "name"
    for key, aliases in _ALIASES.items():
        if any(_norm(alias) in probe for alias in aliases):
            return key
    return None


def _find_model(value: str) -> str:
    # 兼容带连接符的企业型号代码。
    match = re.search(r"(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+)(?![A-Za-z0-9])", value)
    if match:
        return match.group(1).strip("`*_ ")
    # 兼容没有连接符的型号代码，例如 X400、R100、ABC123。
    # 长行通常是规格/限制说明，避免把防护等级、温度传感器或文中提到的其他
    # 机型误当成新产品。短单元格与明确“型号”字段仍支持无连接符代码。
    if len(value) <= 80 or re.search(r"型号|产品型号", value, re.I):
        match = re.search(r"(?<![A-Za-z0-9])([A-Za-z]{1,12}[A-Za-z0-9]*\d{2,})(?![A-Za-z0-9])", value)
        if match:
            candidate = match.group(1).strip("`*_ ")
            if not re.fullmatch(r"(?:IP|PT)\d{2,}", candidate, re.I):
                return candidate
    match = re.search(r"型号\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9._/-]{2,})", value, re.I)
    return match.group(1).strip("`*_ ") if match else ""


def _extract_value(text: str, key: str) -> str:
    """从章节或行文本中抽取一个字段值。"""
    text = _text(text)
    if key == "protection_level":
        values = re.findall(r"\bIP\s*\d{2}\b", text, re.I)
        return re.sub(r"\s+", "", values[-1]).upper() if values else ""
    if key == "operating_temperature":
        m = re.search(r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)\s*(?:~|～|至|到|-|—)\s*([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)?", text, re.I)
        if m:
            return f"{m.group(1).replace('−','-').replace(' ','')}℃~{m.group(2).replace('−','-').replace(' ','')}℃"
        return ""
    if key == "battery_slots":
        if re.search(r"无(?:备用)?电池槽|不具备.*换电", text):
            return "无"
        m = re.search(r"(\d+)\s*(?:块|个)?\s*(?:备用)?\s*电池?\s*槽(?:位)?|(?:备用)?电池\s*槽(?:位)?\s*[:：]?\s*(\d+)|(\d+)\s*(?:块|个)\s*备用电池", text, re.I)
        if m:
            return f"{next((g for g in m.groups() if g), '')}槽"
        # 仅在值本身是“4块/4槽”这类短单元格时采用通用数量，避免把
        # “30个自然日”的交期数字误当成电池槽位。
        short_value = re.fullmatch(r"\s*(\d+)\s*(?:块|个|槽位?)\s*", text, re.I)
        if short_value:
            return f"{short_value.group(1)}槽"
        if re.search(r"电池|槽", text, re.I):
            generic = re.search(r"(\d+)\s*(?:块|个|槽位?)", text, re.I)
            return f"{generic.group(1)}槽" if generic else ""
        return ""
    if key == "overall_dimensions":
        m = re.search(r"\d+(?:\.\d+)?\s*[×xX*]\s*\d+(?:\.\d+)?(?:\s*[×xX*]\s*\d+(?:\.\d+)?)?(?:\s*(?:mm|毫米|m|米))?", text, re.I)
        return m.group(0).replace(" ", "") if m else ""
    if key == "delivery_cycle":
        m = re.search(r"\d+\s*(?:~|～|至|-)?\s*\d*\s*(?:个\s*)?(?:自然日|天|日)", text, re.I)
        return _text(m.group(0)) if m else ""
    if key == "communication":
        vals = re.findall(r"\b(?:4G|5G|VPN|Wi[- ]?Fi)\b|光纤|以太网|卫星", text, re.I)
        return " / ".join(dict.fromkeys(v.upper() if v.lower() in {"4g", "5g", "vpn", "wi-fi"} else v for v in vals))
    if key == "power_supply":
        m = re.search(r"(?:AC|DC)?\s*\d+(?:\.\d+)?\s*(?:V|A|kW|KW|千瓦)(?:\s*/\s*\d+(?:\.\d+)?\s*(?:V|A|kW|KW|千瓦))?", text, re.I)
        return re.sub(r"\s+", " ", m.group(0)).strip() if m else ""
    if key == "battery_heating":
        if re.search(r"无(?:低温)?(?:电池仓)?(?:恒温)?加热|未标配.*加热|不支持.*加热|无低温", text):
            return "无"
        m = re.search(r"(?:电池仓|低温)?[^，。；;\n]{0,12}(?:恒温)?加热(?:模块|器|组件)?|PTC[^，。；;\n]{0,16}", text, re.I)
        return _text(m.group(0)) if m else ""
    # 充换电和适配机型通常是整段自然语言，保留原始值。
    return text


def _empty_product(model: str, source: Mapping[str, Any], section: str, raw: str) -> dict[str, Any]:
    return {
        "model_code": model,
        "name": model,
        "summary": "",
        "specs": {key: "" for key in _SPEC_KEYS},
        "source_document_id": source.get("id"),
        "source_filename": source.get("filename", ""),
        "source_section": section,
        "raw_excerpt": raw[:1200],
    }


def _enrich_product(product: dict[str, Any], field_values: Mapping[str, str], raw: str) -> None:
    specs = product.setdefault("specs", {})
    for key in _SPEC_KEYS:
        value = _text(field_values.get(key, ""))
        if value and key in {"battery_slots", "protection_level", "operating_temperature", "overall_dimensions", "communication", "power_supply", "delivery_cycle", "battery_heating"}:
            parsed = _extract_value(value, key)
            if parsed:
                value = _text(parsed)
        if value:
            specs[key] = value
    # 章节的名称/卖点不依赖固定词汇，只按通用标记识别。
    if not product.get("name") or product["name"] == product.get("model_code"):
        title = product.get("source_section", "")
        if title:
            product["name"] = re.sub(r"[`*_]", "", title).strip()
    if not product.get("summary"):
        m = re.search(r"(?:核心卖点|卖点|用途|定位)\s*[:：]?\s*([^\n。]{8,240})", _text(raw), re.I)
        if m:
            product["summary"] = _text(m.group(1))
    if not product.get("summary"):
        product["summary"] = _text(field_values.get("name", "")) or product.get("name", "")
    product["raw_excerpt"] = (product.get("raw_excerpt", "") + "\n" + raw[:1200]).strip()[:1800]


def _products_from_document(source: Mapping[str, Any]) -> list[dict[str, Any]]:
    content = str(source.get("content") or "")
    lines = content.splitlines()
    products: dict[str, dict[str, Any]] = {}
    section = ""
    # Markdown 表格，支持 PPT/XLSX 解析后同样的统一格式。
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        if line.startswith("#"):
            section = re.sub(r"^#+\s*", "", line).strip()
        row = _split_md_row(line)
        if row and i + 1 < len(lines):
            next_row = _split_md_row(lines[i + 1].strip())
            if next_row and _is_separator(next_row):
                headers = [_canonical_header(cell) for cell in row]
                j = i + 2
                while j < len(lines):
                    values = _split_md_row(lines[j].strip())
                    if not values or _is_separator(values):
                        break
                    while len(values) < len(headers):
                        values.append("")
                    mapping: dict[str, str] = {}
                    model = ""
                    for idx, value in enumerate(values[: len(headers)]):
                        key = headers[idx]
                        if key:
                            mapping[key] = value
                        if idx == 0 or (key == "adapted_model"):
                            model = model or _find_model(value)
                    if not model:
                        model = _find_model(" ".join(values))
                    if model:
                        product = products.setdefault(model, _empty_product(model, source, section, " | ".join(values)))
                        if mapping.get("name"):
                            product["name"] = _text(mapping["name"])
                        # 首列产品定位在无明确“产品名称”表头时作为名称。
                        if len(values) > 1 and not product.get("name"):
                            product["name"] = values[1]
                        _enrich_product(product, mapping, " | ".join(values))
                    j += 1
                i = j - 1
        i += 1

    # Markdown 章节格式：### MODEL 名称，后续列表直到下一个同级标题。
    current: dict[str, Any] | None = None
    block: list[str] = []
    def flush() -> None:
        nonlocal current, block
        if current is None:
            return
        raw = "\n".join(block)
        values: dict[str, str] = {}
        for row in block:
            clean = re.sub(r"^\s*[-*+]\s*", "", row).strip()
            clean = re.sub(r"[`*_]", "", clean)
            if not clean:
                continue
            matched = False
            for key, aliases in _ALIASES.items():
                alias_re = "|".join(re.escape(a) for a in aliases)
                m = re.search(rf"(?:{alias_re})\s*[:：|]\s*([^|;；\n]+)", clean, re.I)
                if m:
                    values[key] = _extract_value(m.group(1), key) or _text(m.group(1))
                    matched = True
                    break
            if not matched:
                # 也处理“防护等级、工作温度 ...”等无字段名段落。
                for key in ("protection_level", "operating_temperature", "battery_slots", "communication", "power_supply", "delivery_cycle", "battery_heating"):
                    value = _extract_value(clean, key)
                    if value:
                        values[key] = value
        _enrich_product(current, values, raw)
        code = current["model_code"]
        if code not in products:
            products[code] = current
        else:
            target = products[code]
            for key, value in current.get("specs", {}).items():
                if value and not target.get("specs", {}).get(key):
                    target["specs"][key] = value
            if current.get("name") and target.get("name") == code:
                target["name"] = current["name"]
            if current.get("summary") and (not target.get("summary") or target.get("summary") == code):
                target["summary"] = current["summary"]
            if current.get("source_section"):
                target["source_section"] = current["source_section"]
            target["raw_excerpt"] = (target.get("raw_excerpt", "") + "\n" + current.get("raw_excerpt", ""))[:1800]
        current, block = None, []

    for line in lines:
        heading = re.match(r"^\s{0,3}#{2,4}\s+(.+)$", line)
        if heading:
            model = _find_model(heading.group(1))
            if model:
                flush()
                title = re.sub(r"[`*_]", "", heading.group(1)).strip()
                current = _empty_product(model, source, title, title)
                current["name"] = title
                continue
            if current:
                flush()
            continue
        if current:
            block.append(line)
    flush()
    return list(products.values())


def list_catalog_products(conn: Any, project_id: int) -> list[dict[str, Any]]:
    """列出项目当前生效产品库中的标准型号。"""
    rows = conn.execute(
        "SELECT * FROM documents WHERE project_id=? AND status='active' AND doc_type='product_catalog' ORDER BY id",
        (project_id,),
    ).fetchall()
    if not rows:
        rows = conn.execute("SELECT * FROM documents WHERE project_id=? AND status='active' ORDER BY id", (project_id,)).fetchall()
    products: dict[str, dict[str, Any]] = {}
    for row in rows:
        source = dict(row)
        for product in _products_from_document(source):
            code = product.get("model_code")
            if not code:
                continue
            if code not in products:
                products[code] = product
            else:
                # 同一型号的总览行和详细章节合并字段，避免章节文本覆盖表格参数。
                target = products[code]
                for key, value in product.get("specs", {}).items():
                    if value and not target.get("specs", {}).get(key):
                        target["specs"][key] = value
                if product.get("summary") and (not target.get("summary") or target.get("summary") == target.get("name")):
                    target["summary"] = product["summary"]
                if product.get("name") and target.get("name") == code:
                    target["name"] = product["name"]
                target["raw_excerpt"] = (target.get("raw_excerpt", "") + "\n" + product.get("raw_excerpt", ""))[:1800]
    return list(products.values())


def _number(value: str) -> float | None:
    m = re.search(r"-?\d+(?:\.\d+)?", _text(value).replace("−", "-"))
    return float(m.group(0)) if m else None


def _temperature(value: str) -> tuple[float, float] | None:
    m = re.search(r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)?\s*(?:~|～|至|到|—)\s*([-−]?\s*\d+(?:\.\d+)?)", _text(value))
    if not m:
        return None
    return float(m.group(1).replace("−", "-").replace(" ", "") or 0), float(m.group(2).replace("−", "-").replace(" ", "") or 0)


def _model_similarity(customer: str, standard: str) -> bool:
    a, b = _norm(customer), _norm(standard)
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    tokens_a = set(re.findall(r"[a-z0-9]+|[\u4e00-\u9fff]{2,}", a))
    tokens_b = set(re.findall(r"[a-z0-9]+|[\u4e00-\u9fff]{2,}", b))
    if tokens_a & tokens_b:
        return True
    # 企业资料可能使用全称，客户口语可能使用缩写，按数字型号段建立等价。
    # 仅在型号数字段达到两位时建立等价，降低普通年份/尺寸数字误命中。
    customer_numbers = set(re.findall(r"\d{2,}", a))
    standard_numbers = set(re.findall(r"\d{2,}", b))
    return bool(customer_numbers & standard_numbers)


def _compare(key: str, customer: str, standard: str) -> tuple[bool, str]:
    customer, standard = _text(customer), _text(standard)
    if not customer:
        return True, "未提出该项要求"
    if not standard:
        return False, "标准产品资料未说明该项能力"
    if key == "adapted_model":
        ok = _model_similarity(customer, standard)
    elif key == "charging_mode":
        want_exchange = bool(re.search(r"换电", customer))
        have_exchange = bool(re.search(r"换电", standard)) and not bool(re.search(r"无换电|不具备.{0,4}换电|非换电", standard))
        ok = want_exchange == have_exchange and (not want_exchange or re.search(r"自动", standard) is not None)
    elif key == "battery_slots":
        want = _number(customer)
        have = _number(standard)
        ok = (want is None and _norm(customer) in {"无", "0", "无槽"} and _norm(standard) in {"无", "0", "无槽"}) or (want is not None and have is not None and have >= want)
    elif key == "protection_level":
        want = _number(customer); have = _number(standard)
        ok = want is not None and have is not None and have >= want
    elif key == "operating_temperature":
        want = _temperature(customer); have = _temperature(standard)
        if want and have:
            ok = have[0] <= want[0] and have[1] >= want[1]
        else:
            single = re.fullmatch(r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)?", customer, re.I)
            if single and have:
                value = float(single.group(1).replace("−", "-").replace(" ", ""))
                # 单端负温表示最低工作温度，正温表示最高工作温度。
                ok = have[0] <= value if value <= 0 else have[1] >= value
            else:
                ok = False
    elif key == "battery_heating":
        if re.search(r"无|不需要|未配置", customer):
            ok = True
        else:
            ok = not bool(re.search(r"无|未标配|未配置|不支持", standard)) and bool(re.search(r"加热|PTC|热管理|防凝露", standard, re.I))
    elif key == "communication":
        want = set(re.findall(r"4g|5g|vpn|wi[- ]?fi|光纤|以太网|卫星", customer, re.I))
        have = set(re.findall(r"4g|5g|vpn|wi[- ]?fi|光纤|以太网|卫星", standard, re.I))
        ok = not want or bool(want & have)
    elif key == "delivery_cycle":
        want = _number(customer); have = _number(standard)
        ok = not want or not have or have <= want
    else:
        ok = _norm(customer) == _norm(standard) or _norm(customer) in _norm(standard)
    return ok, ("标准型号已覆盖" if ok else f"客户要求 {customer}，标准值 {standard}")


def _departments(key: str) -> list[str]:
    return {
        "protection_level": ["机械结构", "工艺质检"],
        "operating_temperature": ["电气与热管理", "嵌入式软件"],
        "battery_heating": ["电气与热管理", "嵌入式软件"],
        "battery_slots": ["机械结构", "电气与运动控制"],
        "adapted_model": ["机械结构", "飞控与调度软件"],
        "communication": ["通信软件", "电气"],
        "overall_dimensions": ["机械结构"],
        "power_supply": ["电气"],
        "delivery_cycle": ["项目管理", "供应链"],
        "charging_mode": ["机械结构", "电气与运动控制"],
    }.get(key, ["研发部门"])


def match_products(conn: Any, project_id: int, collected_specs: Mapping[str, Any] | None) -> dict[str, Any]:
    """把当前需求与所有生效标准型号逐维度比较。"""
    collected = {str(k): _text(v) for k, v in (collected_specs or {}).items() if _text(v)}
    products = list_catalog_products(conn, project_id)
    archived_rows = conn.execute("SELECT id,filename,doc_type FROM documents WHERE project_id=? AND status='archived' ORDER BY id", (project_id,)).fetchall()
    excluded = [{"id": row["id"], "filename": row["filename"], "doc_type": row["doc_type"]} for row in archived_rows]
    weights = {"adapted_model": 25, "charging_mode": 20, "protection_level": 12, "operating_temperature": 12, "battery_heating": 8, "battery_slots": 8, "communication": 5, "overall_dimensions": 4, "delivery_cycle": 3, "power_supply": 3}
    evaluated: list[dict[str, Any]] = []
    for product in products:
        covered: list[dict[str, Any]] = []
        gaps: list[dict[str, Any]] = []
        earned = 0.0; total = 0.0
        for key, customer_value in collected.items():
            if key not in _SPEC_KEYS:
                continue
            standard_value = _text(product.get("specs", {}).get(key, ""))
            ok, note = _compare(key, customer_value, standard_value)
            weight = weights.get(key, 3)
            total += weight
            label = _LABELS.get(key, key)
            if ok:
                earned += weight
                covered.append({"spec_key": key, "label": label, "customer_value": customer_value, "standard_value": standard_value, "note": note})
            else:
                gaps.append({"spec_key": key, "label": label, "customer_value": customer_value, "standard_value": standard_value, "gap_summary": note, "involved_departments": _departments(key), "risk_note": "需评估结构、电气或软件改造边界后再确认交期"})
        score = round(100 * earned / total, 1) if total else 0.0
        evaluated.append({"product": product, "score": score, "covered": covered, "gaps": gaps})
    evaluated.sort(key=lambda item: (-item["score"], item["product"].get("model_code", "")))
    best = evaluated[0] if evaluated else None
    if best:
        if best["score"] >= 90 and not best["gaps"]:
            level = "现货直接满足"
        elif best["score"] >= 50:
            level = "基于标准款局部非标定制"
        else:
            level = "需深度非标定制"
        bp = best["product"]
        best_match = {"model_code": bp["model_code"], "name": bp.get("name", bp["model_code"]), "match_score": best["score"], "match_level": level, "source_filename": bp.get("source_filename", ""), "source_section": bp.get("source_section", ""), "summary": bp.get("summary", "")}
        # 温区和加热通常是一组改造，合并可读性更强，保留未知设备的单项差距。
        gap_rows = list(best["gaps"])
        temp_gap = next((row for row in gap_rows if row["spec_key"] == "operating_temperature"), None)
        heat_gap = next((row for row in gap_rows if row["spec_key"] == "battery_heating"), None)
        if temp_gap and heat_gap:
            temp_gap["gap_summary"] += "；同时需要电池仓恒温加热模块"
            temp_gap["involved_departments"] = list(dict.fromkeys(temp_gap["involved_departments"] + heat_gap["involved_departments"]))
            temp_gap["risk_note"] = "低温性能与热管理需联合评审，需重新核算峰值功耗和联锁策略"
            gap_rows = [row for row in gap_rows if row is not heat_gap]
        candidates = []
        for item in evaluated[:3]:
            p = item["product"]
            candidates.append({"model_code": p["model_code"], "name": p.get("name", p["model_code"]), "match_score": item["score"], "match_level": "现货直接满足" if item["score"] >= 90 and not item["gaps"] else ("基于标准款局部非标定制" if item["score"] >= 50 else "需深度非标定制"), "summary": p.get("summary", ""), "source_filename": p.get("source_filename", ""), "source_section": p.get("source_section", "")})
        return {"catalog_count": len(products), "best_match": best_match, "covered_items": best["covered"], "custom_gaps": gap_rows, "candidates": candidates, "excluded_archived_docs": excluded, "ai_disclaimer": AI_DISCLAIMER}
    return {"catalog_count": 0, "best_match": None, "covered_items": [], "custom_gaps": [], "candidates": [], "excluded_archived_docs": excluded, "ai_disclaimer": AI_DISCLAIMER}


# 兼容潜在调用方的别名
parse_catalog_products = list_catalog_products

