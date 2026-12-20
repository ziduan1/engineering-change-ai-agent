import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, CircleDashed, Clock3, FileText, Loader2, XCircle } from 'lucide-react'
import type { DecisionStatus, EngineMode } from '../types'
import { DECISION_TEXT, STAGES, type StageKey, type StageStatus, STATUS_TEXT } from '../lib/derive'

export function DecisionChip({ status }: { status?: DecisionStatus }) {
  const s = status ?? 'pending'
  const Icon = s === 'approved' ? CheckCircle2 : s === 'rejected' ? XCircle : Clock3
  return <span className={s === 'approved' ? 'chip-ok' : s === 'rejected' ? 'chip-bad' : 'chip-wait'}><Icon className="h-3.5 w-3.5" />{DECISION_TEXT[s]}</span>
}

export function StageStatusChip({ status, dark = false }: { status: StageStatus; dark?: boolean }) {
  const Icon = status === 'done' ? CheckCircle2 : status === 'review' ? Clock3 : status === 'todo' ? CircleDashed : AlertTriangle
  const cls = dark
    ? `chip border-0 ${status === 'done' ? 'bg-[#1f9d55]/20 text-[#7fe0a6]' : status === 'review' ? 'bg-[#e5b544]/15 text-[#f1cd75]' : status === 'todo' ? 'bg-[#18b4cc]/15 text-[#7fdcea]' : 'bg-white/5 text-[#8fa3b8]'}`
    : status === 'done' ? 'chip-ok' : status === 'review' ? 'chip-wait' : status === 'todo' ? 'chip-agent' : 'chip-mute'
  return <span className={cls}><Icon className="h-3.5 w-3.5" />{STATUS_TEXT[status]}</span>
}

export function EngineBadge({ mode, dark = false }: { mode?: EngineMode; dark?: boolean }) {
  const llm = mode === 'llm'
  const label = llm ? 'LLM 智能引擎' : '本地通用解析引擎'
  const title = llm ? '后端已配置 LLM_API_KEY，AI 输出来自远程模型（失败时自动回退本地引擎）' : '后端未配置远程模型，所有 AI 输出由本地通用解析引擎（local_engine）从文档正文计算'
  return <span title={title} className={dark ? 'chip-dark' : 'chip-agent'}>
    <span className={`h-1.5 w-1.5 rounded-full ${llm ? 'bg-[#4ade80]' : 'bg-agent'}`} />{label}<span className={`num opacity-70 ${dark ? 'hidden 2xl:inline' : ''}`}>{mode ?? 'local_engine'}</span>
  </span>
}

export function StageDot({ stage, size = 8 }: { stage: StageKey; size?: number }) {
  const color = STAGES.find((s) => s.key === stage)?.color
  return <span aria-hidden className="inline-block shrink-0 rounded-[2px]" style={{ width: size, height: size, background: color }} />
}

export function StageTag({ stage }: { stage: StageKey }) {
  const s = STAGES.find((x) => x.key === stage)!
  return <span className="inline-flex items-center gap-1.5 font-semibold text-txt-2" style={{ fontSize: '0.8rem' }}><StageDot stage={stage} /><span className="num">{s.index}</span>{s.name}</span>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty">
    <p className="m-0 font-semibold text-txt">{title}</p>
    {children && <div className="mx-auto mt-1 max-w-md text-txt-2">{children}</div>}
    {action && <div className="mt-3 flex justify-center gap-2">{action}</div>}
  </div>
}

export function Spinner({ label }: { label?: string }) {
  return <span className="inline-flex items-center gap-2 text-txt-2"><Loader2 className="h-4 w-4 animate-spin" />{label}</span>
}

export function ErrorLine({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div role="alert" className="flex items-center gap-2 rounded border border-bad/30 bg-bad-soft px-3 py-2 text-bad" style={{ fontSize: '0.9rem' }}>
    <AlertTriangle className="h-4 w-4 shrink-0" /><span className="flex-1">{message}</span>
    {onRetry && <button className="btn-bad btn-sm" onClick={onRetry}>重试</button>}
  </div>
}

/** A labelled reference to a source document, version and section. */
export function SourceRef({ filename, version, section }: { filename: string; version?: string; section?: string }) {
  return <span className="src-ref"><FileText className="h-3.5 w-3.5" /><span className="font-semibold text-txt-2">{filename}</span>{version && <span className="num">{version}</span>}{section && <span>§ {section}</span>}</span>
}

export function WorkbenchHeader({ stage, title, lede, actions }: { stage: StageKey; title: string; lede: string; actions?: ReactNode }) {
  const s = STAGES.find((x) => x.key === stage)!
  return <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-paper-line pb-3">
    <div className="min-w-0">
      <div className="flex items-center gap-2"><StageTag stage={stage} /><span className="text-txt-3" style={{ fontSize: '0.8rem' }}>{s.role}</span></div>
      <h1 className="m-0 mt-1 font-bold text-txt" style={{ fontSize: '1.6rem', lineHeight: 1.25 }}>{title}</h1>
      <p className="m-0 mt-1 max-w-3xl text-txt-2 present-hide" style={{ fontSize: '0.92rem' }}>{lede}</p>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
}

export function Stamp({ tone, children, title }: { tone: 'ok' | 'wait' | 'bad' | 'none'; children: ReactNode; title?: string }) {
  return <span title={title} className={`stamp stamp-${tone}`}>{children}</span>
}
