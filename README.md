# 端到端定制智能装备项目协同 AI Agent

![License](https://img.shields.io/badge/license-MIT-0f766e)
![Backend](https://img.shields.io/badge/backend-FastAPI-0f766e)
![Frontend](https://img.shields.io/badge/frontend-React%20%2B%20TypeScript-2563eb)
![Storage](https://img.shields.io/badge/storage-SQLite-334155)
![Offline](https://img.shields.io/badge/engine-offline%20ready-f59e0b)
![Hardcoding](https://img.shields.io/badge/hardcoding-audited%200-16a34a)

面向定制工业装备团队的端到端协同工作台。系统把销售需求、工程变更、设计评审、装配提醒和交付验收串成一条可追溯链路，让每个关键判断都保留原文证据、版本上下文和人工确认记录。

> `data/` 中的业务资料全部为合成模拟数据，仅用于技术演示、自动化测试和二次开发，不包含企业真实机密或客户隐私。

## 产品亮点

- **问题驱动的工程评审台**。围绕当前风险组织页面，左侧展示设计或工艺证据，右侧提供变更、冲突、遗漏和处理状态。
- **原文证据可重定位**。每条判断都能回到文档名、章节、行号和原文摘录，支持双栏对照阅读。
- **版本贯通**。需求版本、设计方案、装配工艺和交付清单共享同一套 SQLite 状态，确认后的变更可以直接驱动下游工作台。
- **Human-in-the-loop**。AI 只做辅助提醒，关键工程结论必须经过工程师确认、驳回或补充批注，并写入审计日志。
- **作废文档强制隔离**。RAG 检索在 SQL 查询层过滤 `status = 'active'`，已归档文档不会进入问答、设计比对或交付建议。
- **零案例硬编码**。规格抽取、文档解析、变更 Diff、设计审查和交付清单都从用户上传资料动态生成，替换业务资料无需修改代码。

## 实机截图画廊

| 视图 | 说明 |
| --- | --- |
| ![工程变更评审台](docs/screenshots/01_battery_1920.png) | 问题驱动首屏，设计证据与变更要求一屏联动 |
| ![证据与行号](docs/screenshots/03_full_source_1366.png) | 行号级原文重定位与证据标签 |
| ![低温与热管理](docs/screenshots/04_heater_1366.png) | 规格差异、风险提示与人工确认栏 |
| ![销售证据](docs/screenshots/05_sales_evidence_1366.png) | 需求版本与销售侧证据链 |
| ![陌生设备回退](docs/screenshots/06_unrelated_1366.png) | 陌生设备的诚实回退与双栏原文对照 |
| ![移动端](docs/screenshots/07_mobile.png) | 390px 移动端适配 |

更多截图位于 [`docs/screenshots/`](docs/screenshots/)。

## 架构概览

```text
┌──────────────┐   ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
│ 销售需求与变更 │ → │ 设计方案比对   │ → │ 装配问答与提醒 │ → │ 交付资料与验收 │
└──────┬───────┘   └──────┬───────┘   └──────┬───────┘   └──────┬───────┘
       └──────────────────┴──────────────────┴──────────────────┘
                          SQLite 实时状态与审计日志
```

- **后端**采用 FastAPI、Pydantic、SQLite 和通用多格式解析器。
- **前端**采用 React、TypeScript、Vite、Tailwind CSS 和 Lucide React。
- **文档管道**支持 TXT、Markdown、DOCX、PDF、PPTX 和 XLSX。
- **引用链路**保留文档、版本、章节、行号和原文摘录。

## 双轨 AI 引擎

系统默认启用本地通用解析引擎。配置 OpenAI 兼容接口后自动切换到 LLM 模式，调用失败会安全回退到本地引擎。

### LLM 模式

- 使用标准 Chat Completions 协议。
- 通过结构化 JSON 约束输出。
- 适合复杂语义理解、跨文档归纳和自然语言问答。

### 本地模式

- 使用规则抽取、字段 Diff、BM25 风格检索和模板化回答。
- 支持离线演示，离线模式不发起外网请求。
- 适合内网部署、自动化测试和敏感资料场景。

`.env.example` 提供配置项示例。请复制为 `.env` 后填写 `LLM_API_KEY`、`LLM_BASE_URL` 和 `LLM_MODEL`。`.env` 不应提交到 Git。

## 快速启动

### Windows 一键启动

双击仓库根目录的 `双击一键部署并启动.bat`，或在 PowerShell 中运行：

```powershell
.\start.ps1
```

脚本会准备 Python 环境、安装依赖、启动后端并提供前端页面。首次启动需要网络访问依赖源，后续可在内网环境使用已安装依赖运行。

### 手动启动

```powershell
# 后端
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 前端，另开终端
cd frontend
npm install
npm run dev
```

生产构建可执行：

```powershell
cd frontend
npm run typecheck
npm run build
```

## 替换为自己的业务资料

1. 将企业文档放入 `data/`，或通过页面上传。
2. 启动后调用数据导入接口，系统会走同一套解析管道。
3. 已作废、过期或明确标记为废止的资料会自动归档。
4. 在知识库面板中核对文档状态，再开始需求评审或问答。

支持的格式包括 `.txt`、`.md`、`.docx`、`.pdf`、`.pptx` 和 `.xlsx`。产品型号、规格字段、章节和表格都从实际文档动态解析。

## 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `V` | 切换设计与变更叠加视图 |
| `C` | 打开原文双栏对照 |
| `P` | 进入演示模式 |
| `Esc` | 关闭弹窗或退出当前叠加视图 |

## 实测成绩单

| 指标 | 结果 |
| --- | --- |
| 前端交互断言 | 89 / 89 |
| 后端全量测试 | 16 / 16 |
| 规格正文行号命中 | 20 / 20 |
| 硬编码审计 | 0 |
| 控制台报错 | 0 |
| 离线模式外网请求 | 0 |
| 分辨率适配 | 1920px、1366px、390px |

## 开源分支

- `main` 保留工程变更评审台最终版。
- `edition/presales-agent` 提供独立的 AI 售前对接台 V2.0，包含多轮需求采集、企业产品库问答和现货与非标定制匹配。

## 目录结构

```text
backend/       FastAPI 服务、SQLite 数据层与测试套件
frontend/      React + TypeScript 工程评审台
data/          合成模拟业务资料
docs/          文档、截图和演示材料
start.ps1      Windows PowerShell 启动脚本
```

## 许可证

本项目以 MIT License 开源。详见 [`LICENSE`](LICENSE)。

## GitHub About

### 中文简介

端到端定制智能装备项目协同 AI Agent。贯通需求变更、设计评审、装配提醒与交付验收，支持多格式文档解析、双轨 AI 引擎、RAG 证据链和 Human-in-the-loop 工程决策。

### English description

An end-to-end AI collaboration workbench for custom industrial equipment projects, connecting requirement changes, design review, assembly guidance, delivery acceptance, document-grounded RAG, dual-mode AI engines, and human-in-the-loop engineering decisions.

### 推荐 Topics

`industrial-ai` `engineering-change-management` `rag` `human-in-the-loop` `fastapi` `react` `manufacturing` `ai-agent`

