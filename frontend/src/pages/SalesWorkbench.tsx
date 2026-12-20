import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, FileText, GitCommitVertical, Loader2, Sparkles } from 'lucide-react'
import { api } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import { DecisionChip, Empty, EngineBadge, SourceRef, WorkbenchHeader } from '../components/ui'
import { useDocContents } from '../equipment/binding'
import { locateRequirementEvidence } from '../lib/requirementEvidence'
import { differingTokens } from '../lib/changeDesk'
import { EvidenceLocation, RequirementQuote } from '../components/desk/RequirementQuote'
import { useProjectData } from '../lib/projectData'
import { docTypeLabel, fmtTime } from '../lib/derive'
import { useFocusTarget } from '../lib/router'
import { formatEnumLabel, formatPriorityLabel, type ChangeDiff, type DecisionStatus, type RequirementItem, type RequirementVersion } from '../types'

interface Props { params: URLSearchParams; notify: (text: string, tone?: 'ok' | 'bad') => void }
type Filter = 'all' | DecisionStatus

export function SalesWorkbench({ params, notify }: Props) {
  const { projectId, data, ready, refresh } = useProjectData()
  const { documents, versions, changes } = data
  const sourceDocs = documents.filter((d) => d.status === 'active' && (d.doc_type === 'sales_raw' || d.doc_type === 'change_minutes' || d.doc_type === 'general'))
  const usedSources = new Set(versions.map((v) => v.source_document_id))
  const { contents } = useDocContents(projectId, documents.filter((doc) => usedSources.has(doc.id)))
  const paramDoc = Number(params.get('doc')) || 0
  const paramVersion = Number(params.get('version')) || 0
  const paramChange = Number(params.get('change')) || 0

  const [documentId, setDocumentId] = useState<number | ''>('')
  const [versionLabel, setVersionLabel] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [selectedVersionId, setSelectedVersionId] = useState<number>(0)
  const [pairTo, setPairTo] = useState<number>(0)
  const [filter, setFilter] = useState<Filter>('all')

  // Default extraction source: an explicit deep link, otherwise the first active source not yet turned into a version.
  useEffect(() => {
    if (paramDoc && sourceDocs.some((d) => d.id === paramDoc)) { setDocumentId(paramDoc); return }
    setDocumentId((current) => current && sourceDocs.some((d) => d.id === current) ? current : (sourceDocs.find((d) => !usedSources.has(d.id)) ?? sourceDocs[0])?.id ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramDoc, documents, versions])

  const latest = versions.at(-1)
  useEffect(() => {
    if (paramVersion && versions.some((v) => v.id === paramVersion)) setSelectedVersionId(paramVersion)
    else setSelectedVersionId((cur) => (cur && versions.some((v) => v.id === cur) ? cur : latest?.id ?? 0))
  }, [paramVersion, versions, latest?.id])

  const pairs = useMemo(() => versions.filter((v) => changes.some((c) => c.to_version_id === v.id)), [versions, changes])
  useEffect(() => {
    const focused = changes.find((c) => c.id === paramChange)
    if (focused) { setPairTo(focused.to_version_id); setFilter('all'); return }
    setPairTo((cur) => (cur && pairs.some((p) => p.id === cur) ? cur : pairs.at(-1)?.id ?? 0))
  }, [paramChange, pairs, changes])

  const pairChanges = changes.filter((c) => c.to_version_id === pairTo)
  const visible = filter === 'all' ? pairChanges : pairChanges.filter((c) => c.decision_status === filter)
  const toVersion = versions.find((v) => v.id === pairTo)
  const fromVersion = versions.find((v) => v.id === pairChanges[0]?.from_version_id)
  const docName = (id?: number) => documents.find((d) => d.id === id)?.filename ?? (id ? `文档 #${id}` : '未知来源')
  useFocusTarget(paramChange ? `change-${paramChange}` : null, ready && pairTo > 0)

  async function extract() {
    if (!documentId) return
    setExtracting(true)
    try {
      const result = await api.extractRequirements(projectId, Number(documentId), versionLabel.trim() || undefined)
      notify(result.diffs.length ? `已生成需求 ${result.version.version_label}，识别 ${result.diffs.length} 条变更，等待工程师确认` : `已生成需求 ${result.version.version_label}`)
      setVersionLabel('')
      // Move the picker to the next source that has not produced a version yet, so the chain advances naturally.
      const next = sourceDocs.find((d) => d.id !== Number(documentId) && !usedSources.has(d.id))
      if (next) setDocumentId(next.id)
      await refresh()
      setSelectedVersionId(result.version.id)
      if (result.diffs.length) setPairTo(result.version.id)
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '需求提取失败', 'bad')
    } finally { setExtracting(false) }
  }

  const counts = { all: pairChanges.length, pending: pairChanges.filter((c) => c.decision_status === 'pending').length, approved: pairChanges.filter((c) => c.decision_status === 'approved').length, rejected: pairChanges.filter((c) => c.decision_status === 'rejected').length }

  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    <WorkbenchHeader stage="sales" title="需求与变更"
      lede="从销售沟通记录提取结构化需求基线；解析变更纪要生成新版本，逐条比对差异。每条变更经工程师确认后，才作为下游设计、装配和交付的依据。"
      actions={<EngineBadge mode={data.health?.engine_mode} />} />

    <div className="grid gap-4 xl:grid-cols-[minmax(340px,0.78fr)_minmax(0,1.22fr)]">
      {/* Left: extraction and the version chain */}
      <div className="min-w-0 space-y-4">
        <section className="panel">
          <div className="panel-head"><div><h3>提取需求版本</h3><p>选择一份需求或变更文档，由后端引擎抽取规格并与上一版比对</p></div></div>
          <div className="space-y-3 p-4">
            {sourceDocs.length === 0 ? <Empty title="没有可提取的生效文档">上传销售沟通记录或变更纪要（文档类型选「销售需求」或「变更纪要」）。</Empty> : <>
              <div>
                <label className="field-label" htmlFor="sales-doc">来源文档</label>
                <select id="sales-doc" className="control w-full" value={documentId} onChange={(e) => setDocumentId(e.target.value ? Number(e.target.value) : '')}>
                  {sourceDocs.map((d) => <option key={d.id} value={d.id}>{d.filename}（{docTypeLabel(d.doc_type)}{usedSources.has(d.id) ? '，已提取过' : ''}）</option>)}
                </select>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[8rem] flex-1">
                  <label className="field-label" htmlFor="sales-label">版本号（可选）</label>
                  <input id="sales-label" className="control w-full" value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder={`留空自动编号为 V${versions.length + 1}`} />
                </div>
                <button className="btn-primary" onClick={() => void extract()} disabled={!documentId || extracting}>{extracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{extracting ? '提取中' : '提取需求'}</button>
              </div>
              {documentId && usedSources.has(Number(documentId)) && <p className="m-0 text-wait" style={{ fontSize: '0.82rem' }}>这份文档已经生成过需求版本，再次提取会新增一个版本。</p>}
            </>}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><div><h3>需求版本链</h3><p>{versions.length ? `共 ${versions.length} 个版本，最新 ${latest?.version_label} 为下游比对基准` : '尚未生成版本'}</p></div></div>
          {versions.length === 0 ? <div className="p-4"><Empty title="还没有需求版本">提取第一份销售需求文档后，这里显示版本演进。</Empty></div> :
            <ol className="m-0 list-none p-0">
              {[...versions].reverse().map((v) => <VersionNode key={v.id} version={v} isLatest={v.id === latest?.id} open={v.id === selectedVersionId}
                onToggle={() => setSelectedVersionId(v.id === selectedVersionId ? 0 : v.id)} sourceName={docName(v.source_document_id)} content={v.source_document_id ? contents?.[v.source_document_id] : undefined}
                changed={new Set(changes.filter((c) => c.to_version_id === v.id).map((c) => c.spec_key))}
                changeCount={changes.filter((c) => c.to_version_id === v.id).length} />)}
            </ol>}
        </section>
      </div>

      {/* Right: change review */}
      <section className="panel min-w-0 self-start">
        <div className="panel-head">
          <div>
            <h3>变更审核</h3>
            <p>{toVersion && fromVersion ? <>需求 <b>{fromVersion.version_label}</b> → <b>{toVersion.version_label}</b>：变更依据来自「{docName(toVersion.source_document_id)}」</> : '生成第二个需求版本后，逐条变更会出现在这里'}</p>
          </div>
          {pairs.length > 1 && <select className="control" value={pairTo} onChange={(e) => setPairTo(Number(e.target.value))} aria-label="版本对">
            {pairs.map((p) => { const from = versions.find((v) => v.id === changes.find((c) => c.to_version_id === p.id)?.from_version_id); return <option key={p.id} value={p.id}>{from?.version_label ?? '?'} → {p.version_label}</option> })}
          </select>}
        </div>
        {pairChanges.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-2)] px-4 py-2">
          <div className="seg" role="group" aria-label="按决策筛选">
            {([['all', '全部'], ['pending', '待确认'], ['approved', '已确认'], ['rejected', '已驳回']] as [Filter, string][]).map(([k, label]) =>
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}<span className="num opacity-70">{counts[k]}</span></button>)}
          </div>
          <span className="text-txt-3" style={{ fontSize: '0.8rem' }}>已确认的变更会推送装配提醒并生成交付验收项；驳回的变更不再向下游传递</span>
        </div>}
        <div className="space-y-3 p-4">
          {pairChanges.length === 0 ? <Empty title="暂无变更条目">{versions.length === 1 ? `当前只有基线 ${latest?.version_label}。解析变更纪要生成第二个版本后，系统逐项比对差异。` : '当前版本与上一版之间没有识别到差异。'}</Empty>
            : visible.length === 0 ? <Empty title="没有符合筛选条件的变更" />
              : visible.map((c) => <ChangeCard key={c.id} change={c} fromLabel={fromVersion?.version_label} toLabel={toVersion?.version_label}
                fromDoc={docName(fromVersion?.source_document_id)} toDoc={docName(toVersion?.source_document_id)}
                fromContent={fromVersion?.source_document_id ? contents?.[fromVersion.source_document_id] : undefined} toContent={toVersion?.source_document_id ? contents?.[toVersion.source_document_id] : undefined}
                onDecision={async (decision, role, comment) => { await api.decideChange(c.id, { decision, reviewer_role: role, comment }); notify(`「${c.label}」${decision === 'approved' ? '已确认' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`); await refresh() }} />)}
        </div>
      </section>
    </div>
  </div>
}

function VersionNode({ version, isLatest, open, onToggle, sourceName, content, changed, changeCount }: { version: RequirementVersion; isLatest: boolean; open: boolean; onToggle: () => void; sourceName: string; content?: string; changed: Set<string>; changeCount: number }) {
  return <li className="border-b border-[var(--line-2)] last:border-b-0" data-focus={`version-${version.id}`}>
    <button type="button" onClick={onToggle} aria-expanded={open} className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#f8fafb] ${open ? 'bg-[#f5f8fb]' : ''}`}>
      <span className="relative mt-0.5 flex flex-col items-center"><GitCommitVertical className={`h-5 w-5 ${isLatest ? 'text-st-req' : 'text-txt-3'}`} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="num font-bold text-txt" style={{ fontSize: '1.15rem' }}>{version.version_label}</span>
          {isLatest && <span className="chip-agent">当前基准</span>}
          {changeCount > 0 && <span className="chip-mute"><span className="num">{changeCount}</span> 条变更</span>}
          <span className="ml-auto text-txt-3" style={{ fontSize: '0.78rem' }}><span className="num">{fmtTime(version.created_at)}</span></span>
        </span>
        <span className="mt-0.5 block text-txt-2" style={{ fontSize: '0.86rem' }}>{version.summary || '暂无摘要'}</span>
        <span className="mt-1 flex flex-wrap items-center gap-2"><SourceRef filename={sourceName} /><span className="text-txt-3" style={{ fontSize: '0.76rem' }}>{formatEnumLabel(version.engine_mode)}</span></span>
      </span>
      {open ? <ChevronDown className="mt-1 h-4 w-4 text-txt-3" /> : <ChevronRight className="mt-1 h-4 w-4 text-txt-3" />}
    </button>
    {open && <VersionItems id={version.id} changed={changed} content={content} />}
  </li>
}

function VersionItems({ id, changed, content }: { id: number; changed: Set<string>; content?: string }) {
  const [items, setItems] = useState<RequirementItem[] | null>(null)
  const [error, setError] = useState('')
  const [openKey, setOpenKey] = useState('')
  useEffect(() => {
    let live = true
    setItems(null)
    api.getRequirementVersion(id).then((v) => { if (live) setItems(v.items ?? []) }).catch((e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [id])
  if (error) return <p className="m-0 px-4 pb-3 text-bad">{error}</p>
  if (!items) return <p className="m-0 px-4 pb-3 text-txt-3"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />读取需求项</p>
  return <div className="overflow-x-auto border-t border-[var(--line-2)] bg-white px-2 pb-2">
    <table className="data-table">
      <thead><tr><th>规格维度</th><th>要求值</th><th className="w-[5.5rem]">优先级</th></tr></thead>
      <tbody>{items.map((item) => {
        const key = item.spec_key
        const evidence = openKey === key ? locateRequirementEvidence(content, { value: item.value, label: item.label, stored: item.evidence, side: 'before' }) : undefined
        return <tr key={item.id ?? key} className={changed.has(key) ? 'bg-[#f1f5ff]' : ''}>
          <td className="whitespace-nowrap">
            <button type="button" className="inline-flex items-center gap-1 text-left font-semibold text-txt hover:text-agent-deep" onClick={() => setOpenKey(openKey === key ? '' : key)} title="查看原文依据">
              <FileText className="h-3.5 w-3.5 text-txt-3" />{item.label}
            </button>
            {changed.has(key) && <span className="ml-1.5 chip-agent">本版变更</span>}
            {evidence && <div className="mt-1.5 max-w-[34rem] whitespace-normal"><EvidenceLocation evidence={evidence} /><RequirementQuote evidence={evidence} tokens={[item.value]} /></div>}
          </td>
          <td className="font-semibold">{item.value}</td>
          <td className="text-txt-2">{formatPriorityLabel(item.priority)}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}

function ChangeCard({ change, fromLabel, toLabel, fromDoc, toDoc, fromContent, toContent, onDecision }: { change: ChangeDiff; fromLabel?: string; toLabel?: string; fromDoc: string; toDoc: string; fromContent?: string; toContent?: string; onDecision: (d: DecisionStatus, role: string, comment: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const before = open ? locateRequirementEvidence(fromContent, { value: change.old_value, otherValue: change.new_value, label: change.label, stored: change.old_evidence, side: 'before' }) : undefined
  const after = open ? locateRequirementEvidence(toContent, { value: change.new_value, otherValue: change.old_value, label: change.label, stored: change.new_evidence, side: 'after' }) : undefined
  const typeTone = change.change_type === 'added' ? 'chip-agent' : change.change_type === 'removed' ? 'chip-bad' : 'chip-mute'
  return <article data-focus={`change-${change.id}`} className="rounded border border-paper-line bg-white transition-shadow">
    <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
      <h4 className="m-0 font-bold text-txt" style={{ fontSize: '1.02rem' }}>{change.label}</h4>
      <span className={typeTone}>{formatEnumLabel(change.change_type)}</span>
      <DecisionChip status={change.decision_status} />
      <span className="ml-auto flex flex-wrap gap-1">{(change.impact_scope ?? []).map((s) => <span key={s} className="chip-mute">影响：{s}</span>)}</span>
    </div>
    <div className="grid gap-0 px-3.5 pt-2.5 md:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)]">
      <div className="rounded-l border border-paper-line bg-[#fafbfc] px-3 py-2">
        <div className="text-txt-3" style={{ fontSize: '0.76rem' }}>变更前{fromLabel ? `（${fromLabel}）` : ''}</div>
        <div className={`font-semibold ${change.old_value ? 'text-txt-2 line-through decoration-bad/60' : 'text-txt-3'}`} style={{ fontSize: '1rem' }}>{change.old_value || '无此项'}</div>
      </div>
      <div className="flex items-center justify-center text-txt-3"><ArrowRight className="h-5 w-5" /></div>
      <div className="rounded-r border border-st-req/40 bg-[#f3f6ff] px-3 py-2">
        <div className="text-txt-3" style={{ fontSize: '0.76rem' }}>变更后{toLabel ? `（${toLabel}）` : ''}</div>
        <div className="font-bold text-txt" style={{ fontSize: '1rem' }}>{change.new_value || '已移除'}</div>
      </div>
    </div>
    {(change.old_value || change.new_value || change.old_evidence || change.new_evidence) && <div className="px-3.5 pt-2">
      <button type="button" className="inline-flex items-center gap-1 font-semibold text-agent-deep hover:underline" style={{ fontSize: '0.84rem' }} onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{open ? '收起原文依据' : '查看原文依据'}
      </button>
      {open && before && after && <div className="mt-2 grid gap-2 md:grid-cols-2">
        <div><SourceRef filename={fromDoc} version={fromLabel} /><EvidenceLocation evidence={before} /><div className="mt-1"><RequirementQuote evidence={before} tokens={differingTokens(change.old_value, change.new_value)} /></div></div>
        <div><SourceRef filename={toDoc} version={toLabel} /><EvidenceLocation evidence={after} /><div className="mt-1"><RequirementQuote evidence={after} tokens={differingTokens(change.new_value, change.old_value)} /></div></div>
      </div>}
    </div>}
    <div className="px-3.5 pb-3"><AiDecisionGuard item={change} role="销售/项目经理" onDecision={onDecision} /></div>
  </article>
}
