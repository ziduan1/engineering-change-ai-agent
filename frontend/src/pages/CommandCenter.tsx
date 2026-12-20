import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowRight, Bot, CheckCircle2, ClipboardList, Database, FileText, GitBranch, Info, Library, ListChecks, Loader2, Route as RouteIcon, ShieldAlert, Wrench } from 'lucide-react'
import { api } from '../api/client'
import { useProjectData } from '../lib/projectData'
import { derive, docTypeLabel, fmtTime, STAGES, type ChangeThread, type Derived, type QueueItem, type StageKey, type StageState } from '../lib/derive'
import { href, navigate } from '../lib/router'
import { EngineBadge, Empty, ErrorLine, Stamp, StageDot, StageStatusChip, StageTag } from '../components/ui'
import type { DocumentRecord, Project } from '../types'

interface CommandCenterProps {
  project?: Project
  onImport: (reset: boolean) => void
  onUpload: () => void
  onOpenKnowledge: () => void
  notify: (text: string, tone?: 'ok' | 'bad') => void
}

export default function CommandCenter({ project, onImport, onUpload, onOpenKnowledge, notify }: CommandCenterProps) {
  const { data, ready, loading, error, refresh, updatedAt, projectId } = useProjectData()
  const d = useMemo(() => derive(data), [data])
  const [selected, setSelected] = useState<StageKey>('sales')
  const [busy, setBusy] = useState('')

  async function runCommand(item: QueueItem) {
    if (item.command === 'import') return onImport(false)
    if (item.command === 'upload') return onUpload()
    if (item.command === 'open-knowledge') return onOpenKnowledge()
    if (item.command === 'generate-checklist') {
      setBusy(item.id)
      try {
        const result = await api.generateChecklist(projectId, false)
        notify(`已生成 ${result.count} 项出厂验收清单`)
        await refresh()
      } catch (reason) {
        notify(reason instanceof Error ? reason.message : '验收清单生成失败', 'bad')
      } finally { setBusy('') }
    }
  }

  if (!ready && error) return <div className="mx-auto max-w-[1880px] p-5"><ErrorLine message={`无法读取项目状态：${error}。请确认后端已在 127.0.0.1:8000 运行。`} onRetry={() => void refresh()} /></div>
  if (!ready) return <div className="mx-auto flex max-w-[1880px] items-center gap-2 p-8 text-txt-2"><Loader2 className="h-5 w-5 animate-spin" />正在读取项目的四阶段状态</div>

  const empty = data.documents.length === 0

  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    {error && <div className="mb-3"><ErrorLine message={`刷新失败，显示的是上次读取的状态：${error}`} onRetry={() => void refresh()} /></div>}

    {/* Project line */}
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="m-0 font-bold text-txt" style={{ fontSize: '1.7rem', lineHeight: 1.2 }}>{project?.name ?? '项目'}</h1>
        <p className="m-0 mt-1 text-txt-2" style={{ fontSize: '0.9rem' }}>
          {project?.description ? `${project.description}。` : ''}{d.latestVersion ? `生效需求 ${d.latestVersion.version_label}` : '尚无生效需求'}，生效文档 <b className="num">{d.activeDocs.length}</b> 份，归档 <b className="num">{d.archivedDocs.length}</b> 份
        </p>
      </div>
      <div className="flex items-center gap-2 text-txt-3" style={{ fontSize: '0.8rem' }}>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {updatedAt && <span>状态读取于 <span className="num">{updatedAt.toLocaleTimeString('zh-CN', { hour12: false })}</span></span>}
      </div>
    </div>

    {empty ? <EmptyProject onImport={onImport} onUpload={onUpload} /> : <>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px] 2xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-4">
          <RoutingBoard d={d} selected={selected} onSelect={setSelected} />
          <StationDetail state={d.stages[selected]} d={d} />
          <ChangeRouting d={d} />
        </div>
        <div className="min-w-0 space-y-4">
          <AgentQueue items={d.queue} engineMode={data.health?.engine_mode} onCommand={runCommand} busy={busy} />
          <EvidenceChain d={d} documents={data.documents} onOpenKnowledge={onOpenKnowledge} />
        </div>
      </div>
    </>}
  </div>
}

/* ---------------------------------------------------------------------------------------------- */

export function EmptyProject({ onImport, onUpload }: { onImport: (reset: boolean) => void; onUpload: () => void }) {
  return <section className="board-grid overflow-hidden rounded-md border border-ink-line px-6 py-10 text-[#dbe6f2]">
    <div className="mx-auto max-w-3xl">
      <h2 className="m-0 font-bold text-white" style={{ fontSize: '1.4rem' }}>这个项目还没有任何文档</h2>
      <p className="mt-2 text-[#9fb3c8]">四个阶段都从文档开始：销售沟通记录生成需求基线，变更纪要生成新版需求，设计方案与最新需求比对，生效工艺手册支撑装配问答，交付阶段据此生成验收清单。</p>
      <ol className="my-6 grid gap-2 sm:grid-cols-4">
        {STAGES.map((s) => <li key={s.key} className="rounded border border-ink-line bg-ink-2/70 p-3">
          <span className="flex items-center gap-2 font-bold text-white"><span className="num flex h-5 w-5 items-center justify-center rounded-sm text-ink" style={{ background: s.color, fontSize: '0.8rem' }}>{s.index}</span>{s.name}</span>
          <span className="mt-1 block text-[#8fa6bf]" style={{ fontSize: '0.8rem' }}>{({ sales: '销售需求、变更纪要', design: '设计方案', assembly: '工艺手册', delivery: '由前三阶段生成' } as const)[s.key]}</span>
        </li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button className="btn border-agent bg-agent font-bold text-ink hover:bg-[#3fc6da]" onClick={() => onImport(false)}><Database className="h-4 w-4" />导入 data/ 目录</button>
        <button className="btn-frame" onClick={onUpload}>上传文档</button>
      </div>
    </div>
  </section>
}

/* ---------------------------------------------------------------------------------------------- */
/* Routing board: the four stations as an interactive schematic with live handoffs                 */

export function RoutingBoard({ d, selected, onSelect }: { d: Derived; selected: StageKey; onSelect: (key: StageKey) => void }) {
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const i = STAGES.findIndex((s) => s.key === selected)
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); onSelect(STAGES[Math.min(3, i + 1)].key); focusNode(Math.min(3, i + 1)) }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); onSelect(STAGES[Math.max(0, i - 1)].key); focusNode(Math.max(0, i - 1)) }
    if (event.key === 'Enter' && event.target instanceof HTMLElement && event.target.dataset.station) navigate(selected)
  }
  const doneCount = STAGES.filter((s) => d.stages[s.key].status === 'done').length

  return <section aria-label="四阶段协同流转图" className="board-grid relative overflow-hidden rounded-md border border-ink-line text-white">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-line/80 px-4 py-2.5">
      <h2 className="m-0 flex items-center gap-2 font-bold" style={{ fontSize: '1rem' }}><RouteIcon className="h-4 w-4 text-agent" />四阶段协同流转</h2>
      <span className="text-[#8fa6bf]" style={{ fontSize: '0.8rem' }}><span className="num text-white">{doneCount}</span>/4 个阶段已就绪<span className="present-hide">，方向键切换阶段，回车进入工作台</span></span>
    </div>

    <div role="listbox" aria-label="阶段" aria-orientation="horizontal" onKeyDown={onKey} className="grid grid-cols-1 gap-0 p-4 md:grid-cols-[repeat(4,minmax(0,1fr))] md:gap-0">
      {STAGES.map((s, i) => {
        const st = d.stages[s.key]
        const handoff = d.handoffs[i]
        return <div key={s.key} className="relative flex flex-col md:flex-row md:items-stretch">
          <StationNode state={st} active={selected === s.key} onSelect={() => onSelect(s.key)} />
          {handoff && <Handoff label={handoff.label} value={handoff.value} live={handoff.live} />}
        </div>
      })}
    </div>
  </section>
}

function focusNode(index: number) {
  window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-station-index="${index}"]`)?.focus())
}

function StationNode({ state, active, onSelect }: { state: StageState; active: boolean; onSelect: () => void }) {
  const s = STAGES.find((x) => x.key === state.key)!
  const blocked = state.status === 'blocked'
  return <div
    role="option" aria-selected={active} tabIndex={active ? 0 : -1} data-station={s.key} data-station-index={s.index - 1}
    onClick={onSelect} onDoubleClick={() => navigate(s.key)}
    className={`group relative z-[1] flex min-w-0 flex-1 cursor-pointer flex-col rounded border bg-ink-2/90 p-3.5 outline-none transition-[border-color,background-color] focus-visible:ring-2 focus-visible:ring-agent ${active ? 'border-[color:var(--sc)] bg-ink-3/95' : 'border-ink-line hover:border-[#36577c]'} ${blocked ? 'opacity-75' : ''}`}
    style={{ ['--sc' as string]: s.color }}>
    <span className="absolute inset-x-0 top-0 h-[3px] rounded-t" style={{ background: blocked ? '#35506f' : s.color }} />
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
      <span className="flex items-center gap-2">
        <span className="num flex h-7 w-7 items-center justify-center rounded-sm font-bold text-ink" style={{ background: blocked ? '#5a7290' : s.color, fontSize: '1.05rem' }}>{s.index}</span>
        <span className="whitespace-nowrap font-bold" style={{ fontSize: '1.12rem' }}>{s.name}</span>
      </span>
      <StageStatusChip status={state.status} dark />
    </div>
    <div className="mt-3 flex items-baseline gap-2">
      <span className={`num font-semibold leading-none ${state.pending ? 'text-[#f1cd75]' : 'text-[#7fe0a6]'}`} style={{ fontSize: '2.3rem' }}>{blocked ? '–' : state.pending}</span>
      <span className="text-[#9fb3c8]" style={{ fontSize: '0.82rem' }}>{blocked ? state.reason : state.pending ? state.pendingLabel : '无待办'}</span>
    </div>
    <dl className="mt-3 grid gap-1.5 border-t border-ink-line/80 pt-2.5" style={{ fontSize: '0.8rem' }}>
      {[state.input, state.output].map((f) => <div key={f.label} className="flex justify-between gap-2"><dt className="shrink-0 text-[#7891ab]">{f.label}</dt><dd className="m-0 truncate text-right text-[#dbe6f2]" title={f.value}>{f.value}</dd></div>)}
    </dl>
    <a href={href(s.key)} onClick={(e) => e.stopPropagation()} tabIndex={-1} className="mt-3 inline-flex items-center gap-1 self-start font-semibold text-[#7fdcea] no-underline hover:text-white" style={{ fontSize: '0.82rem' }}>进入{s.name}工作台<ArrowRight className="h-3.5 w-3.5" /></a>
  </div>
}

function Handoff({ label, value, live }: { label: string; value: string; live: boolean }) {
  return <div className="relative flex shrink-0 items-center justify-center py-2 md:w-[5.25rem] md:flex-col md:py-0" title={`${label}：${value}`}>
    <svg className="hidden md:block" width="80" height="16" viewBox="0 0 80 16" aria-hidden>
      <path d="M4 8 H72" stroke={live ? '#18b4cc' : '#35506f'} strokeWidth="1.6" fill="none" className={live ? 'handoff-live' : ''} strokeDasharray={live ? undefined : '2 4'} />
      <path d="M68 3 L75 8 L68 13" stroke={live ? '#18b4cc' : '#35506f'} strokeWidth="1.6" fill="none" />
    </svg>
    <svg className="md:hidden" width="16" height="28" viewBox="0 0 16 28" aria-hidden><path d="M8 2 V22 M3 18 L8 24 L13 18" stroke={live ? '#18b4cc' : '#35506f'} strokeWidth="1.6" fill="none" /></svg>
    <span className="mx-2 text-center leading-tight md:mx-0 md:mt-1" style={{ fontSize: '0.7rem' }}>
      <span className="block text-[#7891ab]">{label}</span>
      <span className={`block ${live ? 'text-[#bfe9f0]' : 'text-[#5a7290]'}`}>{value}</span>
    </span>
  </div>
}

/* ---------------------------------------------------------------------------------------------- */

export function StationDetail({ state, d }: { state: StageState; d: Derived }) {
  const s = STAGES.find((x) => x.key === state.key)!
  const items = d.queue.filter((q) => q.stage === state.key)
  return <section className="panel" aria-live="polite">
    <div className="panel-head">
      <div className="min-w-0">
        <StageTag stage={state.key} />
        <h3 className="mt-1">{state.headline}</h3>
      </div>
      <a href={href(state.key)} className="btn-primary no-underline">打开{s.name}工作台<ArrowRight className="h-4 w-4" /></a>
    </div>
    <div className="grid gap-4 p-4 md:grid-cols-3">
      <Fact title="输入证据" icon={<FileText className="h-4 w-4" />} rows={[state.input, ...state.facts.slice(0, 1)]} />
      <Fact title="输出与交接" icon={<GitBranch className="h-4 w-4" />} rows={[state.output, ...state.facts.slice(1)]} />
      <div>
        <h4 className="m-0 mb-2 flex items-center gap-1.5 font-semibold text-txt-2" style={{ fontSize: '0.84rem' }}><ShieldAlert className="h-4 w-4" />待人工处理</h4>
        {state.status === 'blocked' ? <p className="m-0 text-txt-2" style={{ fontSize: '0.88rem' }}>{state.reason}</p>
          : items.length ? <ul className="m-0 list-none space-y-1.5 p-0">{items.map((q) => <li key={q.id} style={{ fontSize: '0.88rem' }}>
            {q.cta ? <a className="font-semibold text-agent-deep hover:underline" href={href(q.cta.view, q.cta.params)}>{q.title}</a> : <span className="font-semibold">{q.title}</span>}
          </li>)}</ul>
            : <p className="m-0 inline-flex items-center gap-1.5 text-ok" style={{ fontSize: '0.88rem' }}><CheckCircle2 className="h-4 w-4" />本阶段没有待处理事项</p>}
      </div>
    </div>
  </section>
}

function Fact({ title, icon, rows }: { title: string; icon: ReactNode; rows: { label: string; value: string }[] }) {
  return <div className="min-w-0">
    <h4 className="m-0 mb-2 flex items-center gap-1.5 font-semibold text-txt-2" style={{ fontSize: '0.84rem' }}>{icon}{title}</h4>
    <dl className="m-0 space-y-1.5">{rows.map((r) => <div key={r.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2" style={{ fontSize: '0.88rem' }}><dt className="text-txt-3">{r.label}</dt><dd className="m-0 break-words text-txt">{r.value}</dd></div>)}</dl>
  </div>
}

/* ---------------------------------------------------------------------------------------------- */
/* Agent work queue                                                                                */

export function AgentQueue({ items, engineMode, onCommand, busy }: { items: QueueItem[]; engineMode?: 'llm' | 'local_engine'; onCommand: (item: QueueItem) => void; busy: string }) {
  const actionable = items.filter((i) => i.kind !== 'info').length
  return <aside aria-label="Agent 待办队列" className="panel flex min-w-0 flex-col">
    <div className="panel-head">
      <div>
        <h3 className="flex items-center gap-2"><Bot className="h-5 w-5 text-agent-deep" />Agent 下一步</h3>
        <p>按当前数据库状态排出的 <b className="num text-txt">{actionable}</b> 项待办</p>
      </div>
    </div>
    <div className="border-b border-[var(--line-2)] bg-[#f8fafb] px-4 py-2 text-txt-2" style={{ fontSize: '0.78rem' }}>
      <div className="flex flex-wrap items-center gap-1.5"><span className="chip-mute">规则建议</span>队列由界面规则根据真实记录计算，不调用模型。</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5"><span>需求提取、设计比对、工艺问答由后端引擎执行：</span><EngineBadge mode={engineMode} /></div>
    </div>
    <ol className="m-0 list-none p-0">
      {items.map((item, index) => <QueueRow key={item.id} item={item} index={index + 1} onCommand={onCommand} busy={busy === item.id} />)}
    </ol>
  </aside>
}

function QueueRow({ item, index, onCommand, busy }: { item: QueueItem; index: number; onCommand: (item: QueueItem) => void; busy: boolean }) {
  const Icon = item.kind === 'review' ? ShieldAlert : item.kind === 'info' ? Info : item.stage === 'delivery' ? ListChecks : item.stage === 'assembly' ? Wrench : item.stage === 'knowledge' ? Library : ClipboardList
  return <li className="grid grid-cols-[1.6rem_minmax(0,1fr)] gap-2 border-b border-[var(--line-2)] px-4 py-3 last:border-b-0">
    <span className="num pt-0.5 font-semibold text-txt-3" style={{ fontSize: '0.95rem' }}>{String(index).padStart(2, '0')}</span>
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        {item.stage === 'knowledge' ? <Library className="h-3.5 w-3.5 text-txt-3" /> : <StageDot stage={item.stage} />}
        <span className={`inline-flex items-center gap-1 font-semibold ${item.kind === 'review' ? 'text-wait' : item.kind === 'info' ? 'text-txt-3' : 'text-agent-deep'}`} style={{ fontSize: '0.74rem' }}>
          <Icon className="h-3.5 w-3.5" />{item.kind === 'review' ? '需工程师确认' : item.kind === 'info' ? '提示' : '可执行'}
        </span>
      </div>
      <p className="m-0 mt-0.5 font-bold text-txt" style={{ fontSize: '0.95rem' }}>{item.title}</p>
      <p className="m-0 text-txt-2" style={{ fontSize: '0.84rem' }}>{item.detail}</p>
      {(item.cta || item.command) && <div className="mt-2 flex flex-wrap gap-2">
        {item.command && item.command !== 'open-knowledge' && <button className="btn-agent btn-sm" disabled={busy} onClick={() => onCommand(item)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{item.command === 'import' ? '导入 data/ 目录' : item.command === 'upload' ? '上传文档' : '立即生成'}</button>}
        {item.command === 'open-knowledge' && <button className="btn-secondary btn-sm" onClick={() => onCommand(item)}>打开知识库</button>}
        {item.cta && <a className={`${item.command ? 'btn-secondary' : 'btn-agent'} btn-sm no-underline`} href={href(item.cta.view, item.cta.params)}>{item.cta.label}<ArrowRight className="h-3.5 w-3.5" /></a>}
      </div>}
    </div>
  </li>
}

/* ---------------------------------------------------------------------------------------------- */
/* Change routing card: each engineering change followed through all four stations                 */

export function ChangeRouting({ d, onSelectChange, selectedId }: { d: Derived; onSelectChange?: (changeId: number) => void; selectedId?: number }) {
  const { threads, latestVersion, previousVersion, latestAudit, auditStale, auditVersionLabel } = d
  return <section className="panel min-w-0">
    <div className="panel-head">
      <div>
        <h3>工程变更流转单</h3>
        <p>{latestVersion && previousVersion ? `需求 ${previousVersion.version_label} → ${latestVersion.version_label} 的每一条变更，在四个阶段各自的处理记录` : '生成第二版需求后，这里会逐条追踪变更在四个阶段的处理情况'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-txt-3" style={{ fontSize: '0.78rem' }}>
        <Stamp tone="ok">已确认</Stamp><Stamp tone="wait">待确认</Stamp><Stamp tone="bad">已驳回</Stamp><Stamp tone="none">无记录</Stamp>
      </div>
    </div>
    {auditStale && <div className="border-b border-[var(--line-2)] bg-wait-soft px-4 py-2 text-wait" style={{ fontSize: '0.84rem' }}>设计列来自基于 {auditVersionLabel} 的比对，需求已更新到 {latestVersion?.version_label}，请在设计工作台重新比对。</div>}
    {!threads.length ? <div className="p-4"><Empty title={latestVersion ? '当前生效需求没有相对上一版的变更' : '还没有需求版本'}>{latestVersion ? '提取变更纪要生成新版需求后，变更会在这里逐条流转。' : '先在需求工作台从销售沟通记录提取需求基线。'}</Empty></div> :
      <div className="overflow-x-auto">
        <table className="data-table min-w-[860px]">
          <thead><tr>
            <th className="w-[26%]">变更</th>
            <th><span className="inline-flex items-center gap-1.5"><StageDot stage="sales" />需求确认</span></th>
            <th><span className="inline-flex items-center gap-1.5"><StageDot stage="design" />设计比对{latestAudit && <span className="num font-normal text-txt-3">#{latestAudit.id}</span>}</span></th>
            <th><span className="inline-flex items-center gap-1.5"><StageDot stage="assembly" />装配提醒</span></th>
            <th><span className="inline-flex items-center gap-1.5"><StageDot stage="delivery" />验收项</span></th>
            <th>交付风险</th>
          </tr></thead>
          <tbody>{threads.map((t) => <ThreadRow key={t.change.id} t={t} hasAudit={Boolean(latestAudit)} onSelect={onSelectChange} selected={selectedId === t.change.id} />)}</tbody>
        </table>
      </div>}
  </section>
}

const decisionStamp = (s?: string) => s === 'approved' ? 'ok' : s === 'rejected' ? 'bad' : 'wait'
const stampText = (s?: string) => s === 'approved' ? '已确认' : s === 'rejected' ? '已驳回' : '待确认'

function ThreadRow({ t, hasAudit, onSelect, selected }: { t: ChangeThread; hasAudit: boolean; onSelect?: (changeId: number) => void; selected?: boolean }) {
  const { change, finding, alert, checks, risks } = t
  const checked = checks.filter((c) => Boolean(Number(c.checked))).length
  return <tr className={selected ? 'bg-agent-soft/60' : undefined}>
    <td>
      {onSelect
        ? <button type="button" onClick={() => onSelect(change.id)} aria-pressed={selected} className="text-left font-bold text-txt hover:text-agent-deep" title="在评审台查看这条变更">{change.label}</button>
        : <a href={href('sales', { change: change.id })} className="font-bold text-txt hover:text-agent-deep">{change.label}</a>}
      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-txt-2" style={{ fontSize: '0.8rem' }}>
        <span className="line-through decoration-txt-3/60">{change.old_value || '无'}</span><ArrowRight className="h-3 w-3 text-txt-3" /><span className="font-semibold text-txt">{change.new_value || '移除'}</span>
      </div>
    </td>
    <td><a href={href('sales', { change: change.id })} className="no-underline"><Stamp tone={decisionStamp(change.decision_status)} title={change.review_comment || undefined}>{stampText(change.decision_status)}</Stamp></a></td>
    <td>{finding ? <a href={href('design', { finding: finding.id })} className="inline-flex flex-col gap-1 no-underline">
      <Stamp tone={finding.finding_type === 'aligned' ? 'ok' : decisionStamp(finding.decision_status)}>{finding.finding_type === 'aligned' ? '已满足' : stampText(finding.decision_status)}</Stamp>
      <span className={`font-semibold ${finding.finding_type === 'conflict' ? 'text-bad' : finding.finding_type === 'omission' ? 'text-wait' : 'text-ok'}`} style={{ fontSize: '0.76rem' }}>{({ conflict: '设计冲突', omission: '设计遗漏', aligned: '与需求一致' } as const)[finding.finding_type]}</span>
    </a> : <Stamp tone="none">{hasAudit ? '未涉及' : '未比对'}</Stamp>}</td>
    <td>{alert ? <a href={href('assembly', { alert: alert.id })} className="inline-flex flex-col gap-1 no-underline"><Stamp tone={decisionStamp(alert.decision_status)}>{alert.decision_status === 'approved' ? '已签收' : stampText(alert.decision_status)}</Stamp><span className="text-txt-3" style={{ fontSize: '0.76rem' }}>引用 <span className="num">{alert.related_sop_citations.length}</span> 处工艺</span></a>
      : <Stamp tone="none">{change.decision_status === 'rejected' ? '已撤销' : '无提醒'}</Stamp>}</td>
    <td>{checks.length ? <a href={href('delivery', { item: checks[0].id })} className="inline-flex flex-col gap-1 no-underline"><Stamp tone={checked === checks.length ? 'ok' : 'wait'}><span className="num">{checked}/{checks.length}</span></Stamp><span className="text-txt-3" style={{ fontSize: '0.76rem' }}>已勾选</span></a> : <Stamp tone="none">未生成</Stamp>}</td>
    <td>{risks.length ? <a href={href('delivery', { risk: risks[0].id })} className="inline-flex flex-col gap-1 no-underline">{risks.map((r) => <span key={r.id} title={r.title}><Stamp tone={decisionStamp(r.decision_status)}>{stampText(r.decision_status)}</Stamp></span>)}<span className="max-w-[10rem] truncate text-txt-3" style={{ fontSize: '0.76rem' }}>{risks[0].title}</span></a> : <span className="text-txt-3" style={{ fontSize: '0.8rem' }}>无专项风险</span>}</td>
  </tr>
}

/* ---------------------------------------------------------------------------------------------- */
/* Evidence chain: which document produced which record, read from stored IDs                      */

export function EvidenceChain({ d, documents, onOpenKnowledge }: { d: Derived; documents: DocumentRecord[]; onOpenKnowledge: () => void }) {
  const { data } = useProjectData()
  const rows = documents.map((doc) => {
    const outputs: { stage: StageKey; text: string; link: string }[] = []
    data.versions.filter((v) => v.source_document_id === doc.id).forEach((v) => outputs.push({ stage: 'sales', text: `需求 ${v.version_label}（${v.summary ?? ''}）`, link: href('sales', { version: v.id }) }))
    data.audits.filter((a) => a.design_document_id === doc.id).forEach((a) => outputs.push({ stage: 'design', text: `设计审计 #${a.id}，冲突 ${a.conflict_count} / 遗漏 ${a.omission_count}`, link: href('design') }))
    const alertCites = data.alerts.filter((a) => a.related_sop_citations.some((c) => c.document_id === doc.id)).length
    if (alertCites) outputs.push({ stage: 'assembly', text: `被 ${alertCites} 条装配提醒引用`, link: href('assembly') })
    const qaCites = data.qa.filter((q) => q.citations.some((c) => c.document_id === doc.id)).length
    if (qaCites) outputs.push({ stage: 'assembly', text: `支撑 ${qaCites} 次工艺问答`, link: href('assembly') })
    const qaExcluded = data.qa.filter((q) => q.excluded_archived_docs.some((x) => x.id === doc.id)).length
    const checks = data.checklist.filter((c) => c.source_ref.startsWith(doc.filename)).length
    if (checks) outputs.push({ stage: 'delivery', text: `生成 ${checks} 项工艺放行验收`, link: href('delivery') })
    return { doc, outputs, qaExcluded }
  })
  return <section className="panel min-w-0">
    <div className="panel-head">
      <div><h3>证据链</h3><p>每份文档产生了哪些记录，按数据库中的来源 ID 关联</p></div>
      <button className="btn-secondary btn-sm" onClick={onOpenKnowledge}><Library className="h-4 w-4" />版本与知识库</button>
    </div>
    <ol className="m-0 list-none p-0">
      {rows.map(({ doc, outputs, qaExcluded }) => <li key={doc.id} className={`border-b border-[var(--line-2)] px-4 py-2.5 last:border-b-0 ${doc.status === 'archived' ? 'bg-[#f8f9fa]' : ''}`}>
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className={`block truncate font-semibold ${doc.status === 'archived' ? 'text-txt-3 line-through decoration-txt-3/50' : 'text-txt'}`} style={{ fontSize: '0.9rem' }} title={doc.filename}>{doc.filename}</span>
            <span className="text-txt-3" style={{ fontSize: '0.76rem' }}>#{doc.id} {docTypeLabel(doc.doc_type)}{doc.version_label ? ` ${doc.version_label}` : ''}，导入于 <span className="num">{fmtTime(doc.created_at)}</span></span>
          </span>
          {doc.status === 'archived' ? <span className="chip-mute">已归档</span> : <span className="chip-ok">生效中</span>}
        </div>
        {outputs.length > 0 && <ul className="m-0 mt-1.5 list-none space-y-0.5 border-l-2 border-paper-line pl-3">
          {outputs.map((o, i) => <li key={i} className="flex items-center gap-1.5" style={{ fontSize: '0.82rem' }}><StageDot stage={o.stage} size={6} /><a href={o.link} className="text-txt-2 hover:text-agent-deep">{o.text}</a></li>)}
        </ul>}
        {doc.status === 'archived' && <p className="m-0 mt-1 text-txt-3" style={{ fontSize: '0.8rem' }}>不参与检索{qaExcluded ? `，已在 ${qaExcluded} 次问答中被显式排除` : ''}</p>}
        {doc.status === 'active' && !outputs.length && <p className="m-0 mt-1 text-txt-3" style={{ fontSize: '0.8rem' }}>尚未产生下游记录</p>}
      </li>)}
    </ol>
  </section>
}
