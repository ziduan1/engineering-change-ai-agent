import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Play, Search } from 'lucide-react'
import { api } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import { DecisionChip, Empty, EngineBadge, SourceRef, WorkbenchHeader } from '../components/ui'
import { useProjectData } from '../lib/projectData'
import { fmtTime } from '../lib/derive'
import { useFocusTarget } from '../lib/router'
import { formatEnumLabel, type DecisionStatus, type DesignFinding } from '../types'

interface Props { params: URLSearchParams; notify: (text: string, tone?: 'ok' | 'bad') => void }
type TypeFilter = 'issues' | 'conflict' | 'omission' | 'aligned' | 'all'
type DecisionFilter = 'every' | 'pending' | 'decided'

const TYPE_STYLE: Record<DesignFinding['finding_type'], { bar: string; chip: string; label: string }> = {
  conflict: { bar: 'var(--bad)', chip: 'chip-bad', label: '设计冲突' },
  omission: { bar: 'var(--wait)', chip: 'chip-wait', label: '设计遗漏' },
  aligned: { bar: 'var(--ok)', chip: 'chip-ok', label: '已满足' },
}

export function DesignWorkbench({ params, notify }: Props) {
  const { projectId, data, ready, refresh } = useProjectData()
  const { documents, versions, audits } = data
  const designDocs = documents.filter((d) => d.status === 'active' && (d.doc_type === 'design_doc' || d.doc_type === 'general'))
  const paramDoc = Number(params.get('doc')) || 0
  const paramFinding = Number(params.get('finding')) || 0
  const latest = versions.at(-1)

  const [designId, setDesignId] = useState<number | ''>('')
  const [versionId, setVersionId] = useState<number | ''>('')
  const [auditId, setAuditId] = useState<number>(0)
  const [busy, setBusy] = useState(false)
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('issues')
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>('every')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (paramDoc && designDocs.some((d) => d.id === paramDoc)) { setDesignId(paramDoc); return }
    setDesignId((cur) => (cur && designDocs.some((d) => d.id === cur) ? cur : (designDocs.find((d) => d.doc_type === 'design_doc') ?? designDocs[0])?.id ?? ''))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramDoc, documents])
  useEffect(() => { setVersionId((cur) => (cur && versions.some((v) => v.id === cur) ? cur : latest?.id ?? '')) }, [versions, latest?.id])
  useEffect(() => {
    const owner = audits.find((a) => a.findings?.some((f) => f.id === paramFinding))
    setAuditId((cur) => owner ? owner.id : cur && audits.some((a) => a.id === cur) ? cur : audits[0]?.id ?? 0)
  }, [audits, paramFinding])
  useEffect(() => { if (paramFinding) { setTypeFilter('all'); setDecisionFilter('every'); setQuery('') } }, [paramFinding])

  const audit = audits.find((a) => a.id === auditId)
  const findings = audit?.findings ?? []
  const auditVersion = versions.find((v) => v.id === audit?.requirement_version_id)
  const auditDoc = documents.find((d) => d.id === audit?.design_document_id)
  const stale = Boolean(audit && latest && audit.requirement_version_id !== latest.id)
  const isLatestAudit = audit?.id === audits[0]?.id

  const visible = useMemo(() => findings.filter((f) => {
    if (typeFilter === 'issues' && f.finding_type === 'aligned') return false
    if (typeFilter !== 'issues' && typeFilter !== 'all' && f.finding_type !== typeFilter) return false
    if (decisionFilter === 'pending' && f.decision_status !== 'pending') return false
    if (decisionFilter === 'decided' && f.decision_status === 'pending') return false
    const q = query.trim().toLowerCase()
    return !q || [f.label, f.spec_key, f.requirement_value, f.design_value, f.design_section].some((v) => v?.toLowerCase().includes(q))
  }), [findings, typeFilter, decisionFilter, query])
  useFocusTarget(paramFinding ? `finding-${paramFinding}` : null, ready && Boolean(audit))

  async function compare() {
    if (!designId) return
    setBusy(true)
    try {
      const result = await api.compareDesign({ project_id: projectId, design_document_id: Number(designId), requirement_version_id: versionId ? Number(versionId) : undefined })
      notify(`比对完成：${result.audit.summary}`)
      await refresh()
      setAuditId(result.audit.id)
      setTypeFilter('issues')
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '设计方案比对失败', 'bad')
    } finally { setBusy(false) }
  }

  const n = { conflict: findings.filter((f) => f.finding_type === 'conflict').length, omission: findings.filter((f) => f.finding_type === 'omission').length, aligned: findings.filter((f) => f.finding_type === 'aligned').length }
  const issues = findings.filter((f) => f.finding_type !== 'aligned')
  const closed = issues.filter((f) => f.decision_status !== 'pending').length

  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    <WorkbenchHeader stage="design" title="方案比对"
      lede="将设计方案逐项对照生效需求，标出冲突、遗漏和已满足项，并定位到方案原文章节。冲突和遗漏须由工程师确认整改或驳回。"
      actions={<EngineBadge mode={data.health?.engine_mode} />} />

    <section className="panel mb-4">
      <div className="flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[16rem] flex-1">
          <label className="field-label" htmlFor="design-doc">设计方案</label>
          <select id="design-doc" className="control w-full" value={designId} onChange={(e) => setDesignId(e.target.value ? Number(e.target.value) : '')} disabled={!designDocs.length}>
            {!designDocs.length && <option value="">没有生效的设计方案文档</option>}
            {designDocs.map((d) => <option key={d.id} value={d.id}>{d.filename}{d.version_label ? `（${d.version_label}）` : ''}</option>)}
          </select>
        </div>
        <div className="w-44">
          <label className="field-label" htmlFor="design-ver">比对需求版本</label>
          <select id="design-ver" className="control w-full" value={versionId} onChange={(e) => setVersionId(Number(e.target.value))} disabled={!versions.length}>
            {!versions.length && <option value="">无需求版本</option>}
            {[...versions].reverse().map((v) => <option key={v.id} value={v.id}>{v.version_label}{v.id === latest?.id ? '（最新）' : ''}</option>)}
          </select>
        </div>
        <button className="btn-primary" onClick={() => void compare()} disabled={!designId || !versions.length || busy}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{busy ? '比对中' : '开始比对'}</button>
        {audits.length > 1 && <div className="ml-auto w-72">
          <label className="field-label" htmlFor="design-audit">比对记录</label>
          <select id="design-audit" className="control w-full" value={auditId} onChange={(e) => setAuditId(Number(e.target.value))}>
            {audits.map((a, i) => <option key={a.id} value={a.id}>#{a.id} 需求 {versions.find((v) => v.id === a.requirement_version_id)?.version_label ?? '?'}，{fmtTime(a.created_at)}{i === 0 ? '（最新）' : ''}</option>)}
          </select>
        </div>}
      </div>
      {!versions.length && <p className="m-0 border-t border-[var(--line-2)] px-4 py-2 text-wait" style={{ fontSize: '0.86rem' }}>需要先在需求工作台生成需求版本。</p>}
    </section>

    {!audit ? <Empty title="还没有比对结果">{designDocs.length ? `选择设计方案和需求版本后开始比对${latest ? `，默认使用最新需求 ${latest.version_label}` : ''}。` : '上传设计方案文档（类型选「设计方案」）后再比对。'}</Empty> : <>
      {/* Audit summary: a single proportional bar, not a row of tiles */}
      <section className="panel mb-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="m-0 font-bold" style={{ fontSize: '1.05rem' }}>比对 #{audit.id}</h3>
              {!isLatestAudit && <span className="chip-mute">历史记录</span>}
              <span className="text-txt-3" style={{ fontSize: '0.8rem' }}><span className="num">{fmtTime(audit.created_at)}</span>，{formatEnumLabel(audit.engine_mode)}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <SourceRef filename={auditDoc?.filename ?? `文档 #${audit.design_document_id}`} version={auditDoc?.version_label} />
              <span className="text-txt-3" style={{ fontSize: '0.8rem' }}>对照需求 <b className="num text-txt">{auditVersion?.version_label ?? `#${audit.requirement_version_id}`}</b></span>
            </div>
          </div>
          <div className="min-w-[18rem] flex-1">
            <div className="flex h-3 overflow-hidden rounded-sm bg-paper-2" role="img" aria-label={audit.summary}>
              {(['conflict', 'omission', 'aligned'] as const).map((k) => n[k] > 0 && <span key={k} style={{ width: `${(n[k] / findings.length) * 100}%`, background: TYPE_STYLE[k].bar }} className="border-r-2 border-white last:border-r-0" />)}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1" style={{ fontSize: '0.86rem' }}>
              {(['conflict', 'omission', 'aligned'] as const).map((k) => <span key={k} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: TYPE_STYLE[k].bar }} />{TYPE_STYLE[k].label}<b className="num" style={{ fontSize: '1.05rem' }}>{n[k]}</b></span>)}
              <span className="ml-auto text-txt-2">整改项已处理 <b className="num text-txt">{closed}/{issues.length}</b></span>
            </div>
          </div>
        </div>
        {stale && <div className="flex items-center gap-2 border-t border-[var(--line-2)] bg-wait-soft px-4 py-2 text-wait" style={{ fontSize: '0.86rem' }}>
          <AlertTriangle className="h-4 w-4 shrink-0" />这次比对基于需求 {auditVersion?.version_label}，当前最新需求是 {latest?.version_label}。重新比对后结论才对应最新需求。
          <button className="btn-secondary btn-sm ml-auto" onClick={() => { setVersionId(latest!.id); void compare() }} disabled={busy || !designId}>用 {latest?.version_label} 重新比对</button>
        </div>}
      </section>

      <section className="panel">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line-2)] px-4 py-2.5">
          <div className="seg" role="group" aria-label="按判定筛选">
            {([['issues', '待整改', n.conflict + n.omission], ['conflict', '冲突', n.conflict], ['omission', '遗漏', n.omission], ['aligned', '已满足', n.aligned], ['all', '全部', findings.length]] as [TypeFilter, string, number][]).map(([k, label, c]) =>
              <button key={k} aria-pressed={typeFilter === k} onClick={() => setTypeFilter(k)}>{label}<span className="num opacity-70">{c}</span></button>)}
          </div>
          <div className="seg" role="group" aria-label="按决策筛选">
            {([['every', '任意状态'], ['pending', '待确认'], ['decided', '已处理']] as [DecisionFilter, string][]).map(([k, label]) => <button key={k} aria-pressed={decisionFilter === k} onClick={() => setDecisionFilter(k)}>{label}</button>)}
          </div>
          <label className="relative ml-auto min-w-[12rem]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-txt-3" />
            <input className="control w-full pl-8" placeholder="搜索规格、数值或章节" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜索比对结果" />
          </label>
        </div>
        <div className="hidden grid-cols-[minmax(9rem,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_7rem_7rem_1.5rem] gap-3 border-b border-paper-line px-4 py-2 font-semibold text-txt-2 lg:grid" style={{ fontSize: '0.8rem' }}>
          <span>规格维度</span><span>需求要求（{auditVersion?.version_label}）</span><span>设计方案现状</span><span>判定</span><span>工程师决策</span><span />
        </div>
        {visible.length === 0 ? <div className="p-4"><Empty title="没有符合条件的比对项">{typeFilter === 'issues' && issues.length === 0 ? '本次比对没有发现冲突或遗漏。' : '调整上方筛选条件查看其他项。'}</Empty></div> :
          <ul className="m-0 list-none p-0">{visible.map((f) => <FindingRow key={f.id} finding={f} defaultOpen={f.finding_type !== 'aligned' && f.decision_status === 'pending' || f.id === paramFinding}
            onDecision={async (decision, role, comment) => { await api.decideFinding(f.id, { decision, reviewer_role: role, comment }); notify(`「${f.label}」${decision === 'approved' ? '已确认整改' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`); await refresh() }} />)}</ul>}
      </section>
    </>}
  </div>
}

function FindingRow({ finding, defaultOpen, onDecision }: { finding: DesignFinding; defaultOpen: boolean; onDecision: (d: DecisionStatus, role: string, comment: string) => Promise<void> }) {
  const [open, setOpen] = useState(defaultOpen)
  const style = TYPE_STYLE[finding.finding_type]
  return <li data-focus={`finding-${finding.id}`} className="relative border-b border-[var(--line-2)] last:border-b-0">
    <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: style.bar }} />
    <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="grid w-full grid-cols-1 gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-[#f8fafb] lg:grid-cols-[minmax(9rem,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_7rem_7rem_1.5rem] lg:items-center">
      <span className="font-bold text-txt">{finding.label}{finding.severity !== 'info' && <span className="ml-1.5 font-normal text-txt-3" style={{ fontSize: '0.78rem' }}>{formatEnumLabel(finding.severity)}</span>}</span>
      <span className="min-w-0 break-words text-txt" style={{ fontSize: '0.9rem' }}><span className="text-txt-3 lg:hidden">需求：</span>{finding.requirement_value || '未提取'}</span>
      <span className={`min-w-0 break-words ${finding.finding_type === 'aligned' ? 'text-txt' : 'font-semibold'} ${finding.finding_type === 'conflict' ? 'text-bad' : finding.finding_type === 'omission' ? 'text-wait' : ''}`} style={{ fontSize: '0.9rem' }}><span className="font-normal text-txt-3 lg:hidden">设计：</span>{finding.design_value || '方案未提及'}</span>
      <span><span className={style.chip}>{style.label}</span></span>
      <span>{finding.finding_type === 'aligned' && finding.decision_status === 'pending' ? <span className="text-txt-3" style={{ fontSize: '0.8rem' }}>无需整改</span> : <DecisionChip status={finding.decision_status} />}</span>
      <span className="hidden text-txt-3 lg:block">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</span>
    </button>
    {open && <div className="grid gap-3 px-4 pb-3 pl-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="text-txt-3" style={{ fontSize: '0.78rem' }}>方案原文 § {finding.design_section || '未定位章节'}</div>
        <div className="quote mt-1" style={{ borderLeftColor: style.bar }}>{finding.design_excerpt || '未定位到相关原文'}</div>
      </div>
      <div className="min-w-0">
        <div className="text-txt-3" style={{ fontSize: '0.78rem' }}>整改建议（AI 生成）</div>
        <p className="m-0 mt-1 text-txt" style={{ fontSize: '0.9rem' }}>{finding.recommendation || '无'}</p>
      </div>
      <div className="xl:col-span-2"><AiDecisionGuard item={finding} role="机械/电气工程师" onDecision={onDecision} /></div>
    </div>}
  </li>
}
