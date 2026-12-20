"""通用文档解析器，支持 txt/md/docx/pdf/pptx/xlsx 并输出统一元数据。"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any


_VERSION_RE = re.compile(r"(?<![A-Za-z0-9])V\s*(\d+(?:\.\d+)?)(?!\d)", re.I)
# 企业文档上传与 data/ 扫描共用的格式白名单。
SUPPORTED_SUFFIXES = {".txt", ".md", ".docx", ".pdf", ".pptx", ".xlsx"}


def infer_version_label(filename: str, content: str = "") -> str:
    """从文件名或正文前部提取规范化版本号，如 ``V2.0``。

    文件名通常是最明确的版本来源。正文没有文件名版本时取前 1000 字中
    最后出现的版本，适配“V1 → V2”变更纪要的最新生效版本。
    """
    name_matches = list(_VERSION_RE.finditer(Path(filename).name))
    if name_matches:
        value = name_matches[-1].group(1)
    else:
        body_matches = list(_VERSION_RE.finditer((content or "")[:1000]))
        if not body_matches:
            return ""
        value = body_matches[-1].group(1)
    return f"V{value}"


def _decode_text(data: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _outline(text: str, suffix: str) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    lines = text.splitlines()
    for index, line in enumerate(lines):
        stripped = line.strip()
        if not stripped:
            continue
        match = re.match(r"^\s*(#{1,6})\s+(.+?)\s*$", line)
        if match:
            result.append({"level": len(match.group(1)), "title": match.group(2).strip(), "line": index + 1})
        elif suffix not in (".md", ".markdown") and (not result or len(result) < 20) and len(stripped) <= 120:
            result.append({"level": 0, "title": stripped, "line": index + 1})
    return result[:100]


def infer_doc_type(filename: str, content: str) -> str:
    name = Path(filename).name.lower()
    head = content[:2000].lower()
    # 00 产品资料优先识别为企业产品库。任务1的 01~04 演示资料仍按
    # 原有文件名规则优先，避免正文里的“产品/型号”描述改变既有分类。
    legacy_demo_file = bool(re.match(r"^0[1-4](?:[_\-. ]|$)", name))
    product_tokens = ("产品库", "产品手册", "选型", "型号", "catalog", "product", "机场介绍", "参数表")
    if not legacy_demo_file and any(token in name or token in head for token in product_tokens):
        return "product_catalog"
    # 先处理文件名中的明确业务类别。工艺手册正文常会描述“变更/作废
    # 旧版”，不能因此被误判为会议纪要。
    if any(token in name for token in ("工艺", "作业指导", "sop", "manual", "装配")):
        return "sop_manual"
    if any(token in name for token in ("设计", "方案", "design")):
        return "design_doc"
    if any(token in name or token in head for token in ("变更", "会议纪要", "change", "minutes", "评审纪要")):
        return "change_minutes"
    if any(token in name or token in head for token in ("销售", "客户沟通", "需求", "sales", "requirement")):
        return "sales_raw"
    if any(token in head for token in ("设计方案", "初步设计", "design document")):
        return "design_doc"
    if any(token in head for token in ("工艺手册", "装配工艺", "作业指导")):
        return "sop_manual"
    return "general"


def detect_status(filename: str, content: str) -> str:
    # 文件名中的作废标记优先级最高。正文中可能在“替代说明”里提到
    # 旧版本作废，因此先尊重显式的“文档状态：生效中”声明，避免误归档。
    name_probe = Path(filename).name.upper()
    archive_tokens = ("已作废", "作废", "OBSOLETE", "DEPRECATED")
    if any(token in name_probe for token in archive_tokens):
        return "archived"
    head = content[:3000]
    if re.search(r"(?:文档状态|状态)[^\n]{0,40}(?:生效中|ACTIVE)", head, re.I):
        return "active"
    probe = head.upper()
    return "archived" if any(token in probe for token in archive_tokens) else "active"


def extract_content(path: str | Path) -> str:
    path = Path(path)
    suffix = path.suffix.lower()
    data = path.read_bytes()
    if suffix in (".txt", ".md", ".markdown", ".text"):
        return _decode_text(data)
    if suffix == ".docx":
        from docx import Document
        document = Document(str(path))
        parts = [paragraph.text for paragraph in document.paragraphs if paragraph.text.strip()]
        for table in document.tables:
            for row in table.rows:
                parts.append(" | ".join(cell.text.strip() for cell in row.cells))
        return "\n".join(parts)
    if suffix == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(str(path))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    if suffix == ".pptx":
        return _extract_pptx(path)
    if suffix == ".xlsx":
        return _extract_xlsx(path)
    raise ValueError(f"不支持的文档格式: {suffix}")


def _markdown_cell(value: Any) -> str:
    """将表格单元格转换为稳定的 Markdown 文本。"""
    if value is None:
        return ""
    text = str(value).strip().replace("|", "\\|").replace("\r", " ").replace("\n", " ")
    return text


def _markdown_table(rows: list[list[Any]]) -> list[str]:
    """把二维行数据转换为 Markdown 表格，自动补齐不齐的列。"""
    normalized = [[_markdown_cell(value) for value in row] for row in rows]
    normalized = [row for row in normalized if any(cell for cell in row)]
    if not normalized:
        return []
    width = max(len(row) for row in normalized)
    normalized = [row + [""] * (width - len(row)) for row in normalized]
    header = normalized[0]
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join("---" for _ in header) + " |"]
    lines.extend("| " + " | ".join(row) + " |" for row in normalized[1:])
    return lines


def _extract_pptx(path: Path) -> str:
    """按幻灯片顺序抽取标题、文本框和表格，并保留页面边界。"""
    from pptx import Presentation

    presentation = Presentation(str(path))
    pages: list[str] = []
    for index, slide in enumerate(presentation.slides, start=1):
        title_shape = getattr(slide.shapes, "title", None)
        title = (title_shape.text or "").strip() if title_shape is not None else ""
        if not title:
            for shape in slide.shapes:
                if getattr(shape, "has_text_frame", False):
                    candidate = (shape.text or "").strip()
                    if candidate:
                        title = candidate.splitlines()[0].strip()
                        break
        title = title or f"第 {index} 页"
        lines = [f"## 第 {index} 页：{title}"]
        for shape in slide.shapes:
            if shape is title_shape:
                continue
            if getattr(shape, "has_table", False):
                table_rows = [[cell.text for cell in row.cells] for row in shape.table.rows]
                lines.extend(_markdown_table(table_rows))
            elif getattr(shape, "has_text_frame", False):
                text = (shape.text or "").strip()
                if text:
                    lines.append(text)
        pages.append("\n".join(lines))
    return "\n\n".join(pages)


def _extract_xlsx(path: Path) -> str:
    """遍历工作表，输出带工作表标题和表头的 Markdown 表格。"""
    from openpyxl import load_workbook

    workbook = load_workbook(filename=str(path), read_only=True, data_only=True)
    sheets: list[str] = []
    try:
        for worksheet in workbook.worksheets:
            rows = [list(row) for row in worksheet.iter_rows(values_only=True)]
            non_empty = [row for row in rows if any(value is not None and str(value).strip() for value in row)]
            lines = [f"## 工作表：{worksheet.title}"]
            lines.extend(_markdown_table(non_empty))
            sheets.append("\n".join(lines))
    finally:
        workbook.close()
    return "\n\n".join(sheets)


def parse_document(path: str | Path, doc_type: str | None = None, status: str | None = None) -> dict[str, Any]:
    path = Path(path)
    content = extract_content(path)
    suffix = path.suffix.lower()
    inferred_type = doc_type if doc_type in {"sales_raw", "change_minutes", "design_doc", "sop_manual", "product_catalog", "general"} else infer_doc_type(path.name, content)
    final_status = status if status in {"active", "archived"} else detect_status(path.name, content)
    return {
        "filename": path.name,
        "suffix": suffix,
        "content": content,
        "char_count": len(content),
        "outline": _outline(content, suffix),
        "doc_type": inferred_type,
        "version_label": infer_version_label(path.name, content),
        "status": final_status,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }


def parse_bytes(data: bytes, filename: str, doc_type: str | None = None, status: str | None = None) -> dict[str, Any]:
    """上传文件的内存解析入口，临时文件方式复用各格式解析器。"""
    import tempfile
    suffix = Path(filename).suffix.lower()
    if suffix not in {".txt", ".md", ".markdown", ".docx", ".pdf", ".pptx", ".xlsx"}:
        raise ValueError("仅支持 .txt、.md、.docx、.pdf、.pptx、.xlsx 文件")
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as handle:
        handle.write(data)
        temp_name = handle.name
    try:
        result = parse_document(temp_name, doc_type=doc_type, status=status)
    finally:
        Path(temp_name).unlink(missing_ok=True)
    result["filename"] = Path(filename).name
    result["version_label"] = infer_version_label(filename, result.get("content", ""))
    result["doc_type"] = doc_type or infer_doc_type(filename, result.get("content", ""))
    result["status"] = status if status in {"active", "archived"} else detect_status(filename, result.get("content", ""))
    result["sha256"] = hashlib.sha256(data).hexdigest()
    return result
