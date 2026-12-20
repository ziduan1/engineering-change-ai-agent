import { useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { ArrowRight, CheckCircle2, Circle, ExternalLink, Loader2, Scale } from 'lucide-react'
import { api } from '../../api/client'
import type { DocumentRecord } from '../../types'
import { differingTokens, isChecked, plainMd, ROLE_KEYS, sentencesWith, type ChangeCase, type RoleKey } from '../../lib/changeDesk'
import { DECISION_TEXT, fmtTime } from '../../lib/derive'
import { href } from '../../lib/router'
import { AiDecisionGuard } from '../AiDecisionGuard'
import { DecisionChip } from '../ui'
import type { PartDef } from '../../equipment/profiles'
import { ROLE_META, STATE_WORD, partState, type NextAction } from './model'
import { isUnchangedStatement, requirementEvidence } from '../../lib/requirementEvidence'
import { EvidenceLocation, RequirementQuote } from './RequirementQuote'
import { ProvenanceTag, SourceLine, Verbatim, engineProvenance } from './Verbatim'

interface EvidencePanelProps {
  c: ChangeCase
  role: RoleKey
  onRole: (role: RoleKey) => void
  next: NextAction
  part?: PartDef
  designSection?: string
  documents: DocumentRecord[]
  contents: Record<number, string> | null
  onCompare: () => void
  onChanged: () => Promise<void>
  onGenerate: () => void
  generating: boolean
  notify: (text: string, tone?: 'ok' | 'bad') => void
}

export function EvidencePanel(props: EvidencePanelProps) {
  const { c, role, onRole, next } = props
  const guardRef = useRef<HTMLDivElement>(null)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = ROLE_KEYS.indexOf(role)
    const to = e.key === 'ArrowRight' ? Math.min(3, i + 1) : e.key === 'ArrowLeft' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? 3 : -1
    if (to < 0) return
    e.preventDefault()
    onRole(ROLE_KEYS[to])
    tabs.current[to]?.focus()
  }

  function runNext() {
    if (next.kind === 'generate') { props.onGenerate(); return }
    if (next.role !== role) { onRole(next.role); window.setTimeout(() => focusGuard(guardRef.current), 120); return }
    focusGuard(guardRef.current)
  }

  return <section aria-label="证据与角色视角" className="desk-evidence">
    <div className="desk-evidence-inner">
    <div role="tablist" aria-label="角色视角：切换右侧证据，不离开评审台" className="role-tabs" onKeyDown={onTabKey}>
      {ROLE_KEYS.map((key, i) => {
        const meta = ROLE_META[key]
        const active = key === role
        return <button key={key} ref={(el) => { tabs.current[i] = el }} role="tab" id={`role-tab-${key}`} aria-selected={active} aria-controls="role-panel" tabIndex={active ? 0 : -1}
          onClick={() => onRole(key)} className="role-tab" style={{ ['--rc' as string]: meta.color }}>
          <span className="role-dot" aria-hidden />{meta.name}
          {next.role === key && next.kind !== 'done' && <span className="role-flag" title="下一步在这个视角">待办</span>}
        </button>
      })}
    </div>

    <div id="role-panel" role="tabpanel" aria-labelledby={`role-tab-${role}`} className="role-scroll">
      <p className="m-0 font-bold text-txt" style={{ fontSize: '1.02rem' }}>{ROLE_META[role].question}</p>
      {c.change.change_type === 'modified' && isUnchangedStatement(c.change.new_value) && <Notice tone="wait">提取记录标记为变更，但要求值表达的是保持原状。请核对需求原文后再做人工决策。</Notice>}
      {role === 'sales' && <SalesView {...props} guardRef={guardRef} />}
      {role === 'design' && <DesignView {...props} guardRef={guardRef} />}
      {role === 'assembly' && <AssemblyView {...props} guardRef={guardRef} />}
      {role === 'delivery' && <DeliveryView {...props} />}
    </div>
    <NextBlock next={next} here={next.role === role} onRun={runNext} generating={props.generating} />
    </div>
  </section>
}

function focusGuard(el: HTMLElement | null) {
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  el.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true })
  el.classList.remove('is-focused'); void el.offsetWidth; el.classList.add('is-focused')
}

type ViewProps = EvidencePanelProps & { guardRef: RefObject<HTMLDivElement> }

function ValueRow({ before, after, beforeLabel, afterLabel }: { before: string; after: string; beforeLabel: string; afterLabel: string }) {
  return <div className="value-row">
    <div className="min-w-0"><span className="value-label">{beforeLabel}</span><span className="value-old">{before || '无'}</span></div>
    <ArrowRight className="h-4 w-4 shrink-0 text-txt-3" aria-hidden />
    <div className="min-w-0"><span className="value-label">{afterLabel}</span><span className="value-new">{after || '移除'}</span></div>
  </div>
}

function Links({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1" style={{ fontSize: '0.84rem' }}>{children}</div>
}

function WorkbenchLink({ to, children }: { to: string; children: ReactNode }) {
  return <a href={to} className="inline-flex items-center gap-1 font-semibold text-agent-deep hover:underline"><ExternalLink className="h-3.5 w-3.5" />{children}</a>
}

function SalesView({ c, contents, onCompare, onChanged, notify, guardRef }: ViewProps) {
  const { change, toVersion, fromVersion, toDoc } = c
  const evidence = requirementEvidence(c, contents, 'after')
  return <>
    <ValueRow beforeLabel={`需求 ${fromVersion?.version_label ?? '上一版'}`} afterLabel={`需求 ${toVersion?.version_label ?? ''}`} before={change.old_value} after={change.new_value} />
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-2"><ProvenanceTag kind={evidence.status === 'located' ? 'verbatim' : 'record'} /><SourceLine filename={toDoc?.filename} version={toDoc?.version_label} section={evidence.section} extra={<EvidenceLocation evidence={evidence} />} /></div>
      <RequirementQuote evidence={evidence} tokens={differingTokens(change.new_value, change.old_value)} clamp={4} />
    </div>
    <Links>
      <button className="inline-flex items-center gap-1 font-semibold text-agent-deep hover:underline" onClick={onCompare}><Scale className="h-3.5 w-3.5" />对照两版原文</button>
      <WorkbenchLink to={href('sales', { change: change.id })}>在需求工作台打开</WorkbenchLink>
    </Links>
    <div ref={guardRef} className="rounded">
      <AiDecisionGuard item={change} role="销售/项目经理" onDecision={async (decision, reviewer, comment) => {
        await api.decideChange(change.id, { decision, reviewer_role: reviewer, comment })
        notify(`「${change.label}」${decision === 'approved' ? '已确认' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`)
        await onChanged()
      }} />
    </div>
  </>
}

function DesignView({ c, part, designSection, onCompare, onChanged, notify, guardRef }: ViewProps) {
  const d = c.design
  if (d.state === 'unavailable') return <Notice>还没有设计比对记录。下一步需要把设计方案与需求 {c.toVersion?.version_label} 比对。</Notice>
  if (d.state === 'not-covered') return <Notice>比对 #{d.audit.id}（{d.designDoc?.filename ?? '设计方案'}）没有涉及这一规格，方案中未定位到对应内容。<WorkbenchLink to={href('design', { doc: d.audit.design_document_id })}>查看比对</WorkbenchLink></Notice>
  const f = d.finding
  const terms = part ? [...part.evidenceTerms, ...(part.neighbourTerms ?? []), ...(part.travelTerms ?? [])] : []
  const norm = (s: string) => plainMd(s).replace(/^[-*\s]+/, '').replace(/\s+/g, '')
  const extra = f ? sentencesWith(designSection, terms, 4).filter((s) => !norm(f.design_excerpt).includes(norm(s).slice(0, 24)) && !norm(s).includes(norm(f.design_excerpt).slice(0, 24))).slice(0, 3) : []
  return <>
    {d.state === 'stale' && <Notice tone="wait">最近一次比对 #{d.audit.id} 基于需求 {d.auditVersion?.version_label ?? `#${d.audit.requirement_version_id}`}，没有覆盖需求 {c.toVersion?.version_label}。下面的方案原文只作参考。</Notice>}
    {f ? <>
      <ValueRow beforeLabel={`方案 ${d.designDoc?.version_label ?? ''}`} afterLabel={`需求 ${c.toVersion?.version_label ?? ''}`} before={f.finding_type === 'omission' ? '未配置' : plainMd(f.design_value)} after={f.requirement_value} />
      <div className="flex flex-wrap items-center gap-2">
        <span className={`state-tag state-${partState(c)}`}>{STATE_WORD[partState(c)]}</span>
        <DecisionChip status={f.decision_status} />
      </div>
      <div>
        <div className="mb-1 flex flex-wrap items-center gap-2"><ProvenanceTag kind="verbatim" /><SourceLine filename={d.designDoc?.filename} version={d.designDoc?.version_label} section={f.design_section} /></div>
        <Verbatim text={f.design_excerpt} tokens={f.finding_type === 'omission' ? [] : differingTokens(f.design_value, f.requirement_value)} clamp={4} />
        {extra.length > 0 && <ul className="m-0 mt-1.5 list-none space-y-1 p-0">{extra.map((s, i) => <li key={i} className="verbatim-line">{plainMd(s)}</li>)}</ul>}
      </div>
      {f.recommendation && <p className="m-0 text-txt-2" style={{ fontSize: '0.86rem' }}><ProvenanceTag kind={engineProvenance(d.audit.engine_mode)} /> {f.recommendation}</p>}
      <Links>
        <button className="inline-flex items-center gap-1 font-semibold text-agent-deep hover:underline" onClick={onCompare}><Scale className="h-3.5 w-3.5" />需求与方案原文对照</button>
        <WorkbenchLink to={href('design', { finding: f.id })}>在设计工作台打开</WorkbenchLink>
      </Links>
      {d.state === 'current' && f.finding_type !== 'aligned' && <div ref={guardRef} className="rounded">
        <AiDecisionGuard item={f} role="机械/电气工程师" onDecision={async (decision, reviewer, comment) => {
          await api.decideFinding(f.id, { decision, reviewer_role: reviewer, comment })
          notify(`「${f.label}」${decision === 'approved' ? '已确认整改' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`)
          await onChanged()
        }} />
        <p className="m-0 mt-1 text-txt-3" style={{ fontSize: '0.78rem' }}>确认只表示工程师认可这条判断，不代表问题已整改或验收通过。</p>
      </div>}
    </> : <Notice>比对 #{d.audit.id} 中没有这一规格的记录。</Notice>}
  </>
}

function AssemblyView({ c, documents, onChanged, notify, guardRef }: ViewProps) {
  const { alert, citations, change } = c
  const archived = documents.filter((d) => d.status === 'archived' && d.doc_type === 'sop_manual')
  if (!alert) return <>
    <Notice>{change.decision_status === 'rejected' ? '需求变更已驳回，后端不会为它生成装配提醒。' : '还没有为这条变更生成装配提醒。'}</Notice>
    {archived.length > 0 && <Excluded docs={archived} />}
  </>
  const active = citations.filter((cv) => cv.doc?.status === 'active')
  const history = citations.filter((cv) => cv.archived)
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-semibold text-txt" style={{ fontSize: '0.92rem' }}>装配提醒 #{alert.id}</span>
      <DecisionChip status={alert.decision_status} />
      {change.decision_status !== 'approved' && <span className="chip-mute" title="后端为所有未驳回的变更生成提醒">来源变更{DECISION_TEXT[change.decision_status]}</span>}
    </div>
    <p className="m-0 text-txt-2" style={{ fontSize: '0.86rem' }}><ProvenanceTag kind="summary" /> {alert.summary}</p>
    {active.length ? <ol className="m-0 list-none space-y-2 p-0">{active.slice(0, 2).map((cv, i) => <li key={i}>
      <div className="mb-1 flex flex-wrap items-center gap-2"><ProvenanceTag kind="verbatim" /><SourceLine filename={cv.citation.filename} version={cv.citation.version_label} section={cv.citation.section} /></div>
      <Verbatim text={cv.citation.excerpt} tokens={differingTokens(change.new_value, change.old_value)} clamp={3} />
    </li>)}{active.length > 2 && <li className="text-txt-3" style={{ fontSize: '0.8rem' }}>另有 {active.length - 2} 处引用，见装配工作台</li>}</ol>
      : <Notice>提醒没有引用可核实的生效资料。</Notice>}
    {history.length > 0 && <Notice tone="bad">提醒引用了 {history.length} 处已归档文档，这些内容不能作为当前装配依据。</Notice>}
    {archived.length > 0 && <Excluded docs={archived} />}
    <Links><WorkbenchLink to={href('assembly', { alert: alert.id })}>在装配工作台打开</WorkbenchLink></Links>
    <div ref={guardRef} className="rounded">
      <AiDecisionGuard item={alert} role="装配工艺主管" onDecision={async (decision, reviewer, comment) => {
        await api.decideAlert(alert.id, { decision, reviewer_role: reviewer, comment })
        notify(`${change.label}：${decision === 'approved' ? '提醒已签收' : decision === 'rejected' ? '提醒已驳回' : '已恢复为待确认'}`)
        await onChanged()
      }} />
    </div>
  </>
}

function Excluded({ docs }: { docs: DocumentRecord[] }) {
  return <p className="m-0 flex flex-wrap items-center gap-1.5 text-txt-3" style={{ fontSize: '0.8rem' }}>
    <ProvenanceTag kind="history" />检索已排除：{docs.map((d) => <span key={d.id} className="line-through decoration-txt-3/50">{d.filename}</span>)}
  </p>
}

function DeliveryView({ c }: EvidencePanelProps) {
  const { checks, risks } = c
  const done = checks.filter(isChecked).length
  return <>
    {checks.length ? <>
      <p className="m-0 text-txt-2" style={{ fontSize: '0.88rem' }}>与这条变更关联的验收项 <b className="num text-txt">{done}/{checks.length}</b> 已勾选</p>
      <ul className="m-0 list-none divide-y divide-[var(--line-2)] rounded border border-paper-line p-0">
        {checks.map((i) => <li key={i.id} className="flex items-start gap-2 px-3 py-2" style={{ fontSize: '0.88rem' }}>
          {isChecked(i) ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="已勾选" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-txt-3" aria-label="未勾选" />}
          <span className="min-w-0 flex-1">
            <a href={href('delivery', { item: i.id })} className="font-semibold text-txt hover:text-agent-deep">{i.title}</a>
            <span className="block text-txt-3" style={{ fontSize: '0.78rem' }}>{i.source_ref}{isChecked(i) && i.checked_by ? ` · ${i.checked_by} ${fmtTime(i.checked_at)}` : ''}</span>
          </span>
        </li>)}
      </ul>
    </> : <Notice>验收清单中还没有与这一规格关联的项目。</Notice>}
    {risks.length > 0 && <div>
      <p className="m-0 mb-1 font-semibold text-txt-2" style={{ fontSize: '0.84rem' }}>引用这一规格的交付风险</p>
      <ul className="m-0 list-none space-y-1 p-0">{risks.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-2" style={{ fontSize: '0.86rem' }}>
        <DecisionChip status={r.decision_status} /><a href={href('delivery', { risk: r.id })} className="text-txt hover:text-agent-deep">{r.title}</a>
      </li>)}</ul>
    </div>}
    <p className="m-0 text-txt-3" style={{ fontSize: '0.78rem' }}>设计发现或装配提醒被确认，并不等于验收通过；只有勾选验收项才计入完成。</p>
  </>
}

function Notice({ children, tone = 'mute' }: { children: ReactNode; tone?: 'mute' | 'wait' | 'bad' }) {
  const cls = tone === 'wait' ? 'border-wait/30 bg-wait-soft text-wait' : tone === 'bad' ? 'border-bad/30 bg-bad-soft text-bad' : 'border-dashed border-paper-line bg-[#f8fafb] text-txt-2'
  return <p className={`m-0 flex flex-wrap items-center gap-x-2 rounded border px-3 py-2 ${cls}`} style={{ fontSize: '0.88rem' }}>{children}</p>
}

function NextBlock({ next, here, onRun, generating }: { next: NextAction; here: boolean; onRun: () => void; generating: boolean }) {
  const done = next.kind === 'done'
  return <div className={`next-block ${done ? 'is-done' : ''}`}>
    <div className="min-w-0 flex-1">
      <p className="m-0 text-txt-3" style={{ fontSize: '0.78rem' }}>下一步{next.owner !== '—' ? <> · 由 <b className="text-txt-2">{next.owner}</b> 处理</> : ''}</p>
      <p className="m-0 font-bold text-txt" style={{ fontSize: '0.98rem' }}>{next.title}</p>
      <p className="m-0 text-txt-2 present-hide" style={{ fontSize: '0.82rem' }}>{next.detail}</p>
    </div>
    {!done && (next.kind === 'workbench' && next.link
      ? <a className="btn-agent shrink-0 no-underline" href={next.link}>{next.role === 'design' ? '去设计工作台' : '去交付工作台'}<ArrowRight className="h-4 w-4" /></a>
      : <button className="btn-agent shrink-0" onClick={onRun} disabled={generating}>{generating && <Loader2 className="h-4 w-4 animate-spin" />}{next.kind === 'generate' ? '立即生成' : here ? '定位到审批' : `去${ROLE_META[next.role].name}视角处理`}<ArrowRight className="h-4 w-4" /></button>)}
  </div>
}
