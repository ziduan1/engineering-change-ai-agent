"""通用设计方案审查引擎。

设计审查只依赖需求条目和设计文档正文。配置 LLM 时优先请求结构化结果，
网络或 JSON 校验失败后自动使用本地规则引擎。规则引擎保留章节和原文摘录，
便于工程师复核，未包含任何项目案例常量。
"""
from __future__ import annotations

import json
import re
from typing import Any, Iterable, Mapping

from .llm_client import LLMClient, get_llm_client

AI_DISCLAIMER = "AI 仅作辅助提醒，不替代工程师决策"


def split_sections(text: str) -> list[dict[str, str]]:
    """按 Markdown 标题和段落切分，保留可读章节名。"""
    sections: list[dict[str, str]] = []
    current = "文档开头"
    buffer: list[str] = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        heading = re.match(r"^\s*#{1,6}\s+(.+?)\s*$", line)
        if heading:
            if buffer:
                content = "\n".join(buffer).strip()
                if content:
                    sections.append({"section": current, "content": content})
            current = heading.group(1).strip()
            buffer = []
        elif line:
            buffer.append(line)
    if buffer:
        content = "\n".join(buffer).strip()
        if content:
            sections.append({"section": current, "content": content})
    return sections or [{"section": "文档正文", "content": text or ""}]


def _sentences(text: str) -> list[str]:
    return [
        re.sub(r"\s+", " ", item).strip(" -*#")
        for item in re.split(r"[\r\n。！？；;]+", text or "")
        if item.strip()
    ]


def _norm(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "")).replace("−", "-").lower()


def _number(value: Any) -> float | None:
    match = re.search(r"[-−]?\d+(?:\.\d+)?", str(value or ""))
    if not match:
        return None
    try:
        return float(match.group(0).replace("−", "-"))
    except ValueError:
        return None


def _range(value: Any) -> tuple[float, float] | None:
    match = re.search(
        r"([-−]?\s*\d+(?:\.\d+)?)\s*(?:℃|°C|度)?\s*(?:~|～|至|到|-|—)\s*"
        r"([-−]?\s*\d+(?:\.\d+)?)",
        str(value or ""),
        re.I,
    )
    if not match:
        return None
    return (
        float(re.sub(r"\s+", "", match.group(1)).replace("−", "-")),
        float(re.sub(r"\s+", "", match.group(2)).replace("−", "-")),
    )


def _key_terms(item: Mapping[str, Any]) -> list[str]:
    key = str(item.get("spec_key", ""))
    label = str(item.get("label", ""))
    terms: dict[str, list[str]] = {
        "adapted_model": ["适配", "兼容", "机型", "型号"],
        "overall_dimensions": ["外廓", "尺寸", "占地", "长度", "宽度", "高度"],
        "weight": ["重量", "自重", "荷载"],
        "protection_level": ["整机", "防护等级", "外壳", "密封", "IP"],
        "operating_temperature": ["工作温度", "温度范围", "温区", "低温", "高温"],
        "battery_slots": ["电池槽", "槽位", "备用电池", "托架"],
        "communication": ["通信", "图传", "路由", "回传", "网络"],
        "power_supply": ["供电", "功耗", "配电", "空开", "电流", "功率"],
        "delivery_cycle": ["交付", "周期", "自然日", "完成"],
        "battery_heating": ["加热", "恒温", "PTC", "防凝露", "热管理"],
    }
    return list(dict.fromkeys(terms.get(key, []) + [label]))


def _sentence_candidates(text: str, item: Mapping[str, Any]) -> list[tuple[int, str]]:
    terms = _key_terms(item)
    key = str(item.get("spec_key", ""))
    output: list[tuple[int, str]] = []
    for sentence in _sentences(text):
        score = sum(1 for term in terms if term and term.lower() in sentence.lower())
        if key == "protection_level":
            # 整机/外壳/防护等级语境优先，部件格兰头等语境降权。
            if re.search(r"整机|外壳|防护等级|外壳|密封", sentence):
                score += 5
            if re.search(r"格兰头|过线|穿舱|部件|线缆|进出风", sentence):
                score -= 4
        if score > 0:
            output.append((score, sentence))
    output.sort(key=lambda pair: pair[0], reverse=True)
    return output


def _design_value(item: Mapping[str, Any], text: str) -> tuple[str, str, str]:
    """返回设计值、章节、摘录。值来自设计文本的上下文，而非需求值。"""
    key = str(item.get("spec_key", ""))
    sections = split_sections(text)
    section_candidates: list[tuple[int, str, str]] = []
    for section in sections:
        for score, sentence in _sentence_candidates(section["content"], item):
            section_candidates.append((score, section["section"], sentence))
    section_candidates.sort(key=lambda x: x[0], reverse=True)
    all_text = text or ""

    def pick(pattern: str, flags: int = re.I) -> str:
        matches = list(re.finditer(pattern, all_text, flags))
        if not matches:
            return ""
        # 选择包含该规格语义的句子中的最后一个数值，适配表格和段落。
        match = matches[-1]
        return match.group(0).strip()

    if key == "protection_level":
        scored: list[tuple[int, str]] = []
        for sentence in _sentences(all_text):
            ips = re.findall(r"\bIP\s*\d{2}\b", sentence, re.I)
            if not ips:
                continue
            score = 1
            if re.search(r"整机|防护等级|外壳|密封", sentence):
                score += 6
            if re.search(r"普通|EPDM|橡胶|背胶|淋雨|防雨|发泡", sentence, re.I):
                score += 2
            if re.search(r"EPDM|橡胶|背胶|发泡|密封条", sentence, re.I):
                score += 3
            if re.search(r"格兰头|过线|穿舱|线缆|防水", sentence):
                score -= 3
            scored.append((score, re.sub(r"\s+", "", ips[-1]).upper() + "||" + sentence))
        if scored:
            _, payload = max(scored, key=lambda x: x[0])
            value, excerpt = payload.split("||", 1)
            for section in sections:
                if excerpt in section["content"]:
                    return value, section["section"], excerpt[:800]
            return value, section_candidates[0][1] if section_candidates else "文档正文", excerpt[:800]
    elif key == "operating_temperature":
        matches = list(
            re.finditer(
                r"[-−]?\s*\d+(?:\.\d+)?\s*(?:℃|°C|度)\s*(?:~|～|至|到|-|—)\s*"
                r"[-−]?\s*\d+(?:\.\d+)?\s*(?:℃|°C|度)?",
                all_text,
                re.I,
            )
        )
        if matches:
            for match in reversed(matches):
                sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
                if re.search(r"工作温度|温度|温区|低温|高温", sentence):
                    value = re.sub(r"\s+", "", match.group(0)).replace("°C", "℃")
                    return value, _section_for(sections, sentence), sentence[:800]
    elif key == "battery_slots":
        matches = list(re.finditer(r"(\d+)\s*(?:块|个)?\s*(?:备用)?\s*(?:电池)?\s*槽", all_text, re.I))
        if matches:
            scored: list[tuple[int, Any, str]] = []
            for match in matches:
                line_candidates = [line.strip() for line in all_text.splitlines() if match.group(0) in line]
                def _slot_line_score(line: str) -> tuple[int, int]:
                    score = 1
                    if re.search(r"备用|电池|托架|机械臂|Slot", line, re.I):
                        score += 4
                    if re.search(r"机械臂|托架总宽|仅覆盖|周转仓", line, re.I):
                        score += 2
                    return score, len(line)
                sentence = max(line_candidates or [match.group(0)], key=_slot_line_score)
                score = 1
                if re.search(r"备用|电池|托架|机械臂|Slot", sentence, re.I):
                    score += 4
                if re.search(r"机械臂|托架总宽|仅覆盖|周转仓", sentence, re.I):
                    score += 2
                scored.append((score, match, sentence))
            _, match, sentence = max(scored, key=lambda x: x[0])
            return f"{match.group(1)}槽", _section_for(sections, sentence), sentence[:800]
    elif key == "overall_dimensions":
        matches = list(re.finditer(r"\d+(?:\.\d+)?\s*[×xX*]\s*\d+(?:\.\d+)?(?:\s*[×xX*]\s*\d+(?:\.\d+)?)?\s*(?:mm|毫米|m|米)?", all_text, re.I))
        if matches:
            for match in reversed(matches):
                sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
                if re.search(r"外廓|尺寸|占地|长|宽|高", sentence):
                    return re.sub(r"\s+", "", match.group(0)), _section_for(sections, sentence), sentence[:800]
    elif key == "weight":
        matches = list(re.finditer(r"\d+(?:\.\d+)?\s*(?:kg|千克|吨)", all_text, re.I))
        if matches:
            for match in reversed(matches):
                sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
                if re.search(r"重量|自重|荷载", sentence):
                    return re.sub(r"\s+", "", match.group(0)), _section_for(sections, sentence), sentence[:800]
    elif key == "power_supply":
        matches = list(re.finditer(r"(?:AC\s*)?\d+(?:\.\d+)?\s*(?:V|A|kW|KW|千瓦)\b", all_text, re.I))
        if matches:
            scored = []
            required_unit = "a" if re.search(r"\d\s*a\b|安培", str(item.get("value", "")), re.I) else ""
            for match in matches:
                sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
                score = 2 if re.search(r"供电|配电|空开|功耗|电流|功率", sentence) else 0
                if required_unit and re.search(r"\d\s*a\b", match.group(0), re.I):
                    score += 5
                scored.append((score, match, sentence))
            _, match, sentence = max(scored, key=lambda x: x[0])
            return re.sub(r"\s+", "", match.group(0)), _section_for(sections, sentence), sentence[:800]
    elif key == "delivery_cycle":
        matches = list(re.finditer(r"\d+\s*(?:个\s*)?(?:自然日|天|日)", all_text))
        if matches:
            scored: list[tuple[int, Any, str]] = []
            for match in matches:
                sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
                score = 5 if re.search(r"交付|周期|完成|部署", sentence) else 0
                scored.append((score, match, sentence))
            _, match, sentence = max(scored, key=lambda x: x[0])
            return re.sub(r"\s+", "", match.group(0)), _section_for(sections, sentence), sentence[:800]
    elif key == "communication":
        matches = list(re.finditer(r"\b(?:4G|5G|VPN|Wi[- ]?Fi|光纤|以太网|卫星)\b", all_text, re.I))
        if matches:
            match = matches[-1]
            sentence = next((s for s in _sentences(all_text) if match.group(0) in s), match.group(0))
            return match.group(0).upper(), _section_for(sections, sentence), sentence[:800]
    elif key == "adapted_model":
        candidates = _sentence_candidates(all_text, item)
        if candidates:
            sentence = candidates[0][1]
            match = re.search(r"(?:适配|兼容)(?:无人机|机型|对象)?\s*[:：]?\s*([^，。；;]+)", sentence, re.I)
            return (match.group(1).strip() if match else sentence[:200]), _section_for(sections, sentence), sentence[:800]

    if section_candidates:
        _, section, excerpt = section_candidates[0]
        # 对未知字段保留最相关句子中的规格 token。
        return excerpt[:200], section, excerpt[:800]
    return "", "", ""


def _section_for(sections: list[dict[str, str]], sentence: str) -> str:
    for section in sections:
        if sentence in section["content"] or section["content"] in sentence:
            return section["section"]
    return sections[0]["section"] if sections else ""


def _aligned(item: Mapping[str, Any], design_value: str) -> bool:
    required = str(item.get("value", ""))
    key = str(item.get("spec_key", ""))
    req_norm, des_norm = _norm(required), _norm(design_value)
    if not design_value:
        return False
    if key == "protection_level":
        req = _number(required)
        des = _number(design_value)
        return req is not None and des is not None and des >= req
    if key == "battery_slots":
        req, des = _number(required), _number(design_value)
        return req is not None and des is not None and des >= req
    if key == "operating_temperature":
        req_range, des_range = _range(required), _range(design_value)
        return bool(req_range and des_range and des_range[0] <= req_range[0] and des_range[1] >= req_range[1])
    if key == "overall_dimensions":
        req_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", required)]
        des_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", design_value)]
        return bool(len(req_nums) >= 2 and len(des_nums) >= 2 and des_nums[0] <= req_nums[0] and des_nums[1] <= req_nums[1])
    if key == "power_supply":
        req, des = _number(required), _number(design_value)
        return bool(req is not None and des is not None and des >= req)
    if key == "weight":
        req, des = _number(required), _number(design_value)
        return bool(req is not None and des is not None and des <= req)
    if key == "delivery_cycle":
        req, des = _number(required), _number(design_value)
        return bool(req is not None and des is not None and des <= req)
    if key == "communication":
        return req_norm in des_norm or des_norm in req_norm
    if key == "adapted_model":
        return req_norm in des_norm or des_norm in req_norm or any(part in des_norm for part in re.findall(r"[a-z0-9]+", req_norm) if len(part) >= 3)
    return req_norm == des_norm or req_norm in des_norm


def _is_function_item(item: Mapping[str, Any]) -> bool:
    key = str(item.get("spec_key", ""))
    label = str(item.get("label", ""))
    return key in {"battery_heating"} or bool(re.search(r"加热|温控|防凝露|模块|功能|策略", label))


def _local_compare(requirements: Iterable[Mapping[str, Any]], design_text: str) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    sections = split_sections(design_text)
    for raw in requirements:
        item = dict(raw)
        key = str(item.get("spec_key", "general"))
        design_value, section, excerpt = _design_value(item, design_text)
        positive_function = bool(re.search(r"加热|恒温|PTC|防凝露|热管理", design_text or "", re.I)) if _is_function_item(item) else False
        negative_function = bool(re.search(r"未配置|不配置|无[^。；\n]{0,20}(?:加热|防凝露|温控)|仅含高温散热|无加热", design_text or "", re.I)) if _is_function_item(item) else False
        if _is_function_item(item):
            if negative_function or not positive_function:
                finding_type, severity = "omission", "high"
                if not excerpt:
                    for section in sections:
                        if re.search(r"热管理|温控|功率|配电|电气", section["section"] + section["content"], re.I):
                            excerpt, section = section["content"][:800], section["section"]
                            break
                recommendation = "补充该功能模块的结构、电气接口、控制策略与验证项"
            else:
                finding_type, severity = "aligned", "info"
                recommendation = "保留现有设计并按需求版本完成工程师复核"
        elif not design_value:
            finding_type, severity = "omission", "medium"
            recommendation = "在设计方案中补充该需求的明确规格、章节依据和验证方法"
        elif _aligned(item, design_value):
            finding_type, severity = "aligned", "info"
            recommendation = "设计值满足当前需求，保留并在评审记录中确认"
        else:
            finding_type, severity = "conflict", "high"
            recommendation = f"将设计值调整为满足当前需求的 {item.get('value', '')}，并更新相关图纸与验证项"
        findings.append(
            {
                "spec_key": key,
                "category": item.get("category", "general"),
                "label": item.get("label", key),
                "finding_type": finding_type,
                "severity": severity,
                "requirement_value": str(item.get("value", "")),
                "design_value": design_value,
                "design_section": section or "未定位章节",
                "design_excerpt": excerpt[:800],
                "recommendation": recommendation,
                "ai_disclaimer": AI_DISCLAIMER,
                "decision_status": "pending",
                "reviewer_role": None,
                "review_comment": None,
                "reviewed_at": None,
            }
        )
    return findings


def _coerce_findings(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, dict):
        value = value.get("findings") or value.get("items") or value.get("data")
    if not isinstance(value, list):
        return []
    output = []
    for raw in value:
        if isinstance(raw, Mapping) and raw.get("spec_key") and raw.get("finding_type") in {"conflict", "omission", "aligned"}:
            item = dict(raw)
            item.setdefault("severity", "high" if item["finding_type"] != "aligned" else "info")
            item.setdefault("design_value", "")
            item.setdefault("design_section", "")
            item.setdefault("design_excerpt", "")
            item.setdefault("recommendation", "请由工程师复核设计方案")
            item["ai_disclaimer"] = AI_DISCLAIMER
            item["decision_status"] = "pending"
            output.append(item)
    return output


def compare_design(
    requirements: Iterable[Mapping[str, Any]],
    design_text: str,
    client: LLMClient | None = None,
) -> dict[str, Any]:
    client = client or get_llm_client()
    requirements_list = [dict(item) for item in requirements]
    if client.engine_mode == "llm":
        prompt = (
            "根据需求条目和设计方案章节逐条输出 JSON 对象 {findings:[...]}. "
            "finding_type 只能为 conflict/omission/aligned，必须保留章节和原文摘录。"
        )
        context = json.dumps({"requirements": requirements_list, "design_sections": split_sections(design_text)}, ensure_ascii=False)
        llm_result = client.request_json(prompt, context)
        findings = _coerce_findings(llm_result)
        if findings and len(findings) >= len(requirements_list):
            mode = "llm"
        else:
            findings = _local_compare(requirements_list, design_text)
            mode = "local_engine"
    else:
        findings = _local_compare(requirements_list, design_text)
        mode = "local_engine"
    counts = {
        "conflict_count": sum(item["finding_type"] == "conflict" for item in findings),
        "omission_count": sum(item["finding_type"] == "omission" for item in findings),
        "aligned_count": sum(item["finding_type"] == "aligned" for item in findings),
    }
    return {
        "findings": findings,
        "engine_mode": mode,
        **counts,
        "summary": f"设计审查共 {len(findings)} 项，冲突 {counts['conflict_count']} 项，遗漏 {counts['omission_count']} 项，满足 {counts['aligned_count']} 项",
    }


# 兼容路由层和后续测试的函数命名
compare_requirements = compare_design
audit_design = compare_design

