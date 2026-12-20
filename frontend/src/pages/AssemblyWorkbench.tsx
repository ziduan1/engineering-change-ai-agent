import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Ban, BellRing, BookOpenCheck, CornerDownLeft, FileText, History, Library, Loader2, MessageSquareText, Send } from 'lucide-react'
import { api } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import { DecisionChip, Empty, EngineBadge, WorkbenchHeader } from '../components/ui'
import { useProjectData } from '../lib/projectData'
import { fmtTime } from '../lib/derive'
import { href, useFocusTarget } from '../lib/router'
import { formatEnumLabel, type AssemblyAlert, type Citation, type DecisionStatus, type DocumentOutlineItem, type DocumentRecord, type QaRecord } from '../types'

interface Props { params: URLSearchParams; notify: (text: string, tone?: 'ok' | 'bad') => void; onOpenKnowledge: () => void }

export function AssemblyWorkbench({ params, notify, onOpenKnowledge }: Props) {
  const { projectId, data, ready, refresh } = useProjectData()
  const { documents, alerts, qa, changes } = data
  const paramAlert = Number(params.get('alert')) || 0
  const activeSops = useMemo(() => documents.filter((d) => d.status === 'active' && d.doc_type === 'sop_manual'), [documents])
  const activeAll = documents.filter((d) => d.status === 'active')
  const archived = documents.filter((d) => d.status === 'archived')

  const [question, setQuestion] = useState('')
  const [scope, setScope] = useState<'sop' | 'all'>('sop')
  const [busy, setBusy] = useState(false)
  const [selectedQa, setSelectedQa] = useState<number>(0)
  const [pending, setPending] = useState<QaRecord | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { setSelectedQa((cur) => (cur && qa.some((q) => q.id === cur) ? cur : qa[0]?.id ?? 0)) }, [qa])
  const answer = qa.find((q) => q.id === selectedQa) ?? (pending && pending.id === selectedQa ? pending : undefined)
  const capsules = useMemo(() => outlineCapsules(activeSops), [activeSops])
  useFocusTarget(paramAlert ? `alert-${paramAlert}` : null, ready)

  async function ask() {
    const q = question.trim()
    if (!q || busy) return
    setBusy(true)
    try {
      const result = await api.askAssembly({ project_id: projectId, question: q, scope, top_k: 4 })
      setPending(result)
      setSelectedQa(result.id)
      setQuestion('')
      await refresh()
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '问答请求失败', 'bad')
    } finally { setBusy(false) }
  }

  const signed = alerts.filter((a) => a.decision_status === 'approved').length
  const scopeDocs = scope === 'sop' ? activeSops : activeAll

  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    <WorkbenchHeader stage="assembly" title="工艺问答与变更提醒"
      lede="问答只检索生效中的文档，已归档作废的手册在检索层被排除，并在每次回答中列明。上游未驳回的需求变更会生成装配提醒，由工艺主管签收。"
      actions={<EngineBadge mode={data.health?.engine_mode} />} />

    {/* Retrieval scope: what the engine reads and what it is forbidden to read */}
    <section className="mb-4 grid overflow-hidden rounded-md border border-paper-line bg-white md:grid-cols-2">
      <div className="min-w-0 border-b border-[var(--line-2)] p-3.5 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--asm)', fontSize: '0.88rem' }}><BookOpenCheck className="h-4 w-4" />检索范围：<span className="num">{scopeDocs.length}</span> 份生效{scope === 'sop' ? '工艺手册' : '文档'}</div>
        <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
          {scopeDocs.length ? scopeDocs.map((d) => <li key={d.id} className="chip-ok max-w-full truncate" title={d.filename}><FileText className="h-3.5 w-3.5" />{d.filename}{d.version_label ? ` ${d.version_label}` : ''}</li>) : <li className="text-txt-3" style={{ fontSize: '0.84rem' }}>没有生效文档，问答无法检索</li>}
        </ul>
      </div>
      <div className="min-w-0 bg-[#fafbfc] p-3.5" style={{ backgroundImage: archived.length ? 'repeating-linear-gradient(135deg, transparent 0 9px, rgba(123,136,153,0.06) 9px 18px)' : undefined }}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold text-txt-2" style={{ fontSize: '0.88rem' }}><Ban className="h-4 w-4" />已屏蔽：<span className="num">{archived.length}</span> 份归档作废文档</span>
          <button className="btn-ghost btn-sm" onClick={onOpenKnowledge}><Library className="h-4 w-4" />调整文档状态</button>
        </div>
        <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
          {archived.length ? archived.map((d) => <li key={d.id} className="chip-mute max-w-full truncate line-through decoration-txt-3/60" title={d.filename}>{d.filename}</li>) : <li className="text-txt-3" style={{ fontSize: '0.84rem' }}>当前没有归档文档</li>}
        </ul>
      </div>
    </section>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(380px,0.7fr)]">
      {/* QA workspace */}
      <section className="panel min-w-0 self-start">
        <div className="panel-head">
          <div><h3 className="flex items-center gap-2"><MessageSquareText className="h-5 w-5" style={{ color: 'var(--asm)' }} />工艺问答</h3><p>回答附文档名、版本、章节和原文摘录；采纳前须由装配工程师确认</p></div>
        </div>
        <div className="border-b border-[var(--line-2)] p-4">
          {capsules.length > 0 && <div className="mb-2.5 flex flex-wrap gap-1.5">
            <span className="self-center text-txt-3" style={{ fontSize: '0.78rem' }}>手册章节：</span>
            {capsules.map((title) => <button key={title} className="chip-mute hover:border-[var(--asm)] hover:text-txt" onClick={() => { setQuestion(`请说明「${title}」的关键装配要求与参数？`); inputRef.current?.focus() }}>{title}</button>)}
          </div>}
          <div className="flex flex-col gap-2 md:flex-row">
            <select className="control md:w-40" value={scope} onChange={(e) => setScope(e.target.value as 'sop' | 'all')} aria-label="检索范围">
              <option value="sop">仅生效工艺手册</option>
              <option value="all">全部生效文档</option>
            </select>
            <div className="relative flex-1">
              <textarea ref={inputRef} rows={1} className="control w-full resize-none pr-10" style={{ minHeight: '2.25rem' }} value={question} onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask() } }} placeholder="输入装配工艺问题，回车发送" aria-label="工艺问题" />
              <CornerDownLeft className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-txt-3" />
            </div>
            <button className="btn-primary" onClick={() => void ask()} disabled={busy || !question.trim() || !scopeDocs.length}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}{busy ? '检索中' : '提问'}</button>
          </div>
        </div>

        <div className="grid min-w-0 lg:grid-cols-[minmax(0,1fr)_15.5rem]">
          <div className="min-w-0 p-4">
            {busy && <p className="m-0 mb-3 flex items-center gap-2 text-txt-2"><Loader2 className="h-4 w-4 animate-spin" />正在检索 {scopeDocs.length} 份生效文档</p>}
            {answer ? <AnswerView answer={answer} onDecision={async (decision, role, comment) => { await api.decideQa(answer.id, { decision, reviewer_role: role, comment }); notify(decision === 'approved' ? '已确认采纳该回答' : decision === 'rejected' ? '已驳回该回答' : '已恢复为待确认'); await refresh() }} />
              : !busy && <Empty title="还没有问答记录">{activeSops.length ? '点击上方手册章节生成问题，或直接输入。' : '在知识库中上传或恢复一份生效工艺手册后再提问。'}</Empty>}
          </div>
          <aside className="border-t border-[var(--line-2)] bg-[#fafbfc] lg:border-l lg:border-t-0" aria-label="历史问答">
            <h4 className="m-0 flex items-center gap-1.5 px-3 pb-1 pt-3 font-semibold text-txt-2" style={{ fontSize: '0.82rem' }}><History className="h-4 w-4" />历史问答<span className="num text-txt-3">{qa.length}</span></h4>
            <ol className="m-0 max-h-[34rem] list-none overflow-y-auto p-1.5">
              {qa.length === 0 && <li className="px-2 py-1 text-txt-3" style={{ fontSize: '0.82rem' }}>暂无</li>}
              {qa.map((row) => <li key={row.id}>
                <button onClick={() => setSelectedQa(row.id)} aria-current={row.id === selectedQa} className={`w-full rounded-sm px-2 py-1.5 text-left ${row.id === selectedQa ? 'bg-white shadow-[inset_2px_0_0_var(--asm)]' : 'hover:bg-white'}`}>
                  <span className="line-clamp-2 block text-txt" style={{ fontSize: '0.84rem' }}>{row.question}</span>
                  <span className="mt-0.5 flex items-center gap-1.5" style={{ fontSize: '0.74rem' }}><DecisionChip status={row.decision_status} /><span className="num text-txt-3">{fmtTime(row.created_at)}</span></span>
                </button>
              </li>)}
            </ol>
          </aside>
        </div>
      </section>

      {/* Change alerts */}
      <section className="panel min-w-0 self-start">
        <div className="panel-head">
          <div><h3 className="flex items-center gap-2"><BellRing className="h-5 w-5" style={{ color: 'var(--asm)' }} />装配变更提醒</h3><p>由上游未驳回的需求变更生成，关联生效工艺章节</p></div>
          {alerts.length > 0 && <span className="text-txt-2" style={{ fontSize: '0.86rem' }}>已签收 <b className="num text-txt" style={{ fontSize: '1.05rem' }}>{signed}/{alerts.length}</b></span>}
        </div>
        {alerts.length > 0 && <div className="flex h-1.5 bg-paper-2">{alerts.map((a) => <span key={a.id} className="flex-1 border-r border-white last:border-r-0" style={{ background: a.decision_status === 'approved' ? 'var(--ok)' : a.decision_status === 'rejected' ? 'var(--bad)' : 'transparent' }} />)}</div>}
        <div className="space-y-3 p-4">
          {alerts.length === 0 ? <Empty title="暂无变更提醒">{changes.length ? '所有变更都已被驳回，没有需要装配签收的变更。' : '需求工作台识别到变更后，会在这里生成提醒。'}</Empty>
            : alerts.map((a) => <AlertCard key={a.id} alert={a} changeStatus={changes.find((c) => c.id === a.change_diff_id)?.decision_status}
              onDecision={async (decision, role, comment) => { await api.decideAlert(a.id, { decision, reviewer_role: role, comment }); notify(`${a.title.replace(/^装配变更提醒：/, '')}：${decision === 'approved' ? '已签收' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`); await refresh() }} />)}
        </div>
      </section>
    </div>
  </div>
}

function AnswerView({ answer, onDecision }: { answer: QaRecord; onDecision: (d: DecisionStatus, role: string, comment: string) => Promise<void> }) {
  return <article className="space-y-3">
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-md rounded-tr-sm bg-ink px-3.5 py-2 text-white" style={{ fontSize: '0.95rem' }}>{answer.question}</div>
    </div>
    <div className="rounded-md rounded-tl-sm border border-paper-line bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line-2)] px-3.5 py-2 text-txt-3" style={{ fontSize: '0.78rem' }}>
        <span className="font-semibold text-txt-2">回答</span>
        <span>{formatEnumLabel(answer.engine_mode)}</span>
        <span>检索 <span className="num">{answer.active_docs_count}</span> 份生效文档</span>
        <span className="num ml-auto">{fmtTime(answer.created_at)}</span>
      </div>
      <p className="m-0 whitespace-pre-wrap px-3.5 py-3 text-txt" style={{ fontSize: '0.95rem', lineHeight: 1.75 }}>{readable(answer.answer)}</p>
    </div>
    {answer.citations.length > 0 && <div>
      <h5 className="m-0 mb-1.5 font-semibold text-txt-2" style={{ fontSize: '0.82rem' }}>引用依据 <span className="num">{answer.citations.length}</span></h5>
      <ol className="m-0 grid list-none gap-2 p-0 2xl:grid-cols-2">
        {answer.citations.map((c, i) => <CitationCard key={`${c.document_id}-${c.section}-${i}`} cite={c} index={i + 1} />)}
      </ol>
    </div>}
    <div className="flex flex-wrap items-center gap-2 rounded border border-dashed border-paper-line bg-[#fafbfc] px-3 py-2 text-txt-2" style={{ fontSize: '0.84rem' }}>
      <Ban className="h-4 w-4 text-txt-3" />
      {answer.excluded_archived_docs.length ? <>本次检索排除了 <b className="num">{answer.excluded_archived_docs.length}</b> 份归档作废文档：{answer.excluded_archived_docs.map((d) => <span key={d.id} className="chip-mute line-through decoration-txt-3/60">{d.filename}</span>)}</> : '本次检索时没有归档文档需要排除'}
    </div>
    <AiDecisionGuard item={answer} role="装配工程师" onDecision={onDecision} />
  </article>
}

function CitationCard({ cite, index }: { cite: Citation; index: number }) {
  return <li className="min-w-0 rounded border border-paper-line bg-white p-2.5">
    <div className="flex items-start gap-2">
      <span className="num flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-white" style={{ background: 'var(--asm)', fontSize: '0.78rem' }}>{index}</span>
      <div className="min-w-0">
        <div className="truncate font-semibold text-txt" style={{ fontSize: '0.84rem' }} title={cite.filename}>{cite.filename}{cite.version_label && <span className="num ml-1 font-normal text-txt-3">{cite.version_label}</span>}</div>
        <div className="text-txt-2" style={{ fontSize: '0.8rem' }}>§ {cite.section}{typeof cite.score === 'number' && <span className="num ml-2 text-txt-3">匹配分 {cite.score.toFixed(1)}</span>}</div>
      </div>
    </div>
    <div className="quote mt-1.5 line-clamp-6" style={{ borderLeftColor: 'var(--asm)' }}>{cite.excerpt}</div>
  </li>
}

function AlertCard({ alert, changeStatus, onDecision }: { alert: AssemblyAlert; changeStatus?: DecisionStatus; onDecision: (d: DecisionStatus, role: string, comment: string) => Promise<void> }) {
  const [showAll, setShowAll] = useState(false)
  const cites = alert.related_sop_citations ?? []
  return <article data-focus={`alert-${alert.id}`} className={`rounded border bg-white ${alert.decision_status === 'approved' ? 'border-paper-line' : 'border-[#e2c77f]'}`}>
    <div className="flex flex-wrap items-start justify-between gap-2 px-3.5 pt-3">
      <h4 className="m-0 font-bold text-txt" style={{ fontSize: '1rem' }}>{alert.title.replace(/^装配变更提醒：/, '')}</h4>
      <DecisionChip status={alert.decision_status} />
    </div>
    <p className="m-0 mt-1 px-3.5 font-semibold text-txt" style={{ fontSize: '0.9rem' }}>{alert.change_detail}</p>
    <p className="m-0 mt-1 px-3.5 text-txt-2" style={{ fontSize: '0.86rem' }}>{alert.summary}</p>
    <div className="mt-1.5 flex flex-wrap items-center gap-2 px-3.5" style={{ fontSize: '0.78rem' }}>
      <a href={href('sales', { change: alert.change_diff_id })} className="inline-flex items-center gap-1 text-agent-deep hover:underline">来源：需求变更 #{alert.change_diff_id}<ArrowRight className="h-3 w-3" /></a>
      {changeStatus === 'pending' && <span className="text-wait">该变更尚未经销售/项目经理确认</span>}
      {changeStatus === 'approved' && <span className="text-ok">该变更已确认</span>}
    </div>
    {cites.length > 0 && <div className="mt-2 px-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-txt-3" style={{ fontSize: '0.78rem' }}>受影响的工艺章节 <span className="num">{cites.length}</span></span>
        <button className="font-semibold text-agent-deep hover:underline" style={{ fontSize: '0.8rem' }} onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>{showAll ? '收起原文摘录' : '查看原文摘录'}</button>
      </div>
      <ul className="m-0 mt-1 list-none space-y-1 p-0">
        {cites.map((c, i) => <li key={`${c.document_id}-${c.section}-${i}`}>
          <div className="flex items-start gap-1.5 text-txt-2" style={{ fontSize: '0.82rem' }}><FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-txt-3" /><span className="min-w-0"><span className="font-semibold">§ {c.section}</span><span className="ml-1.5 text-txt-3">{c.filename}{c.version_label ? ` ${c.version_label}` : ''}</span></span></div>
          {showAll && <div className="quote ml-5 mt-0.5 line-clamp-4" style={{ borderLeftColor: 'var(--asm)' }}>{c.excerpt}</div>}
        </li>)}
      </ul>
    </div>}
    <div className="px-3.5 pb-3"><AiDecisionGuard item={alert} role="装配工艺主管" onDecision={onDecision} /></div>
  </article>
}

/** Display-only cleanup: drop Markdown emphasis and code markers from the stored answer text. */
function readable(text: string): string {
  return text.replace(/\*\*/g, '').replace(/`/g, '')
}

/** Question shortcuts taken from the level-2/3 headings of the active SOP manuals, interleaved across documents. */
function outlineCapsules(docs: DocumentRecord[]): string[] {
  const sources = docs.flatMap((doc) => {
    let outline: DocumentOutlineItem[] = []
    if (Array.isArray(doc.outline)) outline = doc.outline
    else { try { outline = JSON.parse(doc.outline_json || '[]') as DocumentOutlineItem[] } catch { outline = [] } }
    const detailed = outline.some((item) => item?.level === 3 && item?.title)
    const groups: string[][] = []
    outline.forEach((item) => {
      if (item?.level === 2 && item.title) groups.push([])
      const preferred = detailed ? item?.level === 3 : item?.level >= 2
      if (preferred && item?.title) {
        if (!groups.length) groups.push([])
        groups[groups.length - 1].push(String(item.title))
      }
    })
    return groups.filter((g) => g.length > 0)
  })
  const offsets = sources.map(() => 0)
  const picked: string[] = []
  while (picked.length < 6) {
    let progressed = false
    sources.forEach((group, i) => {
      if (picked.length < 6 && offsets[i] < group.length) { picked.push(group[offsets[i]]); offsets[i] += 1; progressed = true }
    })
    if (!progressed) break
  }
  return [...new Set(picked)]
}
