import { useEffect, useMemo, useState } from 'react'
import { MessageSquare, Send } from 'lucide-react'
import { apiClient } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import type { ArchivedDocumentRef, AssemblyAlert, Citation, DocumentOutlineItem, DocumentRecord, QaRecord } from '../types'
import { formatEnumLabel } from '../types'

type Props = { projectId: number; refreshToken?: number; onOpenKnowledge?: () => void; onDataChanged?: () => void }
export function AssemblyWorkbench({ projectId, refreshToken = 0, onOpenKnowledge, onDataChanged }: Props) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]); const [alerts, setAlerts] = useState<AssemblyAlert[]>([]); const [history, setHistory] = useState<QaRecord[]>([]); const [question, setQuestion] = useState(''); const [scope, setScope] = useState<'sop'|'all'>('sop'); const [answer, setAnswer] = useState<QaRecord | null>(null); const [busy, setBusy] = useState(false); const [message, setMessage] = useState('')
  const load = async () => { const [docs, alertRows, historyRows] = await Promise.all([apiClient.getDocuments(projectId), apiClient.getAlerts(projectId), apiClient.getQaHistory(projectId)]); setDocuments(docs); setAlerts(alertRows); setHistory(historyRows) }
  useEffect(() => { load().catch((e) => setMessage(e.message)) }, [projectId, refreshToken])
  const activeSopDocuments = useMemo(() => documents.filter((doc) => doc.status === 'active' && doc.doc_type === 'sop_manual'), [documents])
  const archivedDocuments = useMemo(() => documents.filter((doc) => doc.status === 'archived'), [documents])
  const capsules = useMemo(() => {
    const sources = activeSopDocuments.flatMap((doc) => {
      const outline = Array.isArray(doc.outline)
        ? doc.outline
        : (() => {
          try { return JSON.parse(doc.outline_json || '[]') as DocumentOutlineItem[] } catch { return [] }
        })()
      const detailedExists = outline.some((item) => item?.level === 3 && item?.title)
      const chapterGroups: string[][] = []
      let currentChapter = -1
      outline.forEach((item) => {
        if (item?.level === 2 && item.title) {
          chapterGroups.push([])
          currentChapter = chapterGroups.length - 1
        }
        const preferred = detailedExists ? item?.level === 3 : item?.level >= 2
        if (preferred && item?.title) {
          if (currentChapter < 0) {
            chapterGroups.push([])
            currentChapter = chapterGroups.length - 1
          }
          chapterGroups[currentChapter].push(String(item.title))
        }
      })
      return chapterGroups.filter((group) => group.length > 0)
    })
    const offsets = sources.map(() => 0)
    const selected: string[] = []
    while (selected.length < 6) {
      let progressed = false
      sources.forEach((source, index) => {
        if (selected.length < 6 && offsets[index] < source.length) {
          selected.push(source[offsets[index]])
          offsets[index] += 1
          progressed = true
        }
      })
      if (!progressed) break
    }
    return selected
  }, [activeSopDocuments])
  const ask = async () => { if (!question.trim()) return; setBusy(true); try { setAnswer(await apiClient.askAssemblyQuestion({ project_id: projectId, question, scope, top_k: 4 })); await load(); onDataChanged?.() } catch (e) { setMessage(e instanceof Error ? e.message : '问答请求失败') } finally { setBusy(false) } }
  return <section className="space-y-5"><div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-600">Assembly / process QA</p><h2 className="mt-1 text-2xl font-bold text-slate-900">工艺问答与变更提醒</h2></div><div className="grid gap-4 xl:grid-cols-[.85fr_1.15fr]"><article className="panel"><div className="panel-heading"><div><h3>上游变更提醒</h3><p>自动关联当前生效工艺章节</p></div><span className="badge badge-amber">{alerts.filter((x) => x.decision_status === 'pending').length} 待签收</span></div><div className="space-y-3">{alerts.length === 0 && <div className="empty">暂无上游变更提醒。</div>}{alerts.map((alert) => <div className="rounded-lg border border-slate-200 p-3" key={alert.id}><div className="flex justify-between gap-2"><b>{alert.title}</b><span className="badge badge-slate">{formatEnumLabel(alert.decision_status)}</span></div><p className="mt-2 text-sm text-slate-600">{alert.summary}</p><div className="mt-2 space-y-2">{(alert.related_sop_citations || []).slice(0, 2).map((cite: Citation) => <div className="quote text-xs" key={`${cite.document_id}-${cite.section}`}>{cite.filename} · {cite.section}<br />{cite.excerpt}</div>)}</div><AiDecisionGuard item={alert} role="装配工艺主管" onDecision={async (decision, role, comment) => { await apiClient.decideAlert(alert.id, { decision, reviewer_role: role, comment }); await load(); onDataChanged?.() }} /></div>)}</div></article><article className="panel"><div className="panel-heading"><div><h3>生效工艺知识问答</h3><p>每次查询实时读取当前知识库状态</p></div><button className="link-button" onClick={onOpenKnowledge}>知识库维护</button></div><div className="rounded-lg border border-cyan-100 bg-cyan-50 p-3 text-sm text-cyan-900">当前生效工艺文档 {activeSopDocuments.length} 份。已自动屏蔽 {archivedDocuments.length} 份已归档作废文档{archivedDocuments.length > 0 && <>：{archivedDocuments.map((doc) => doc.filename).join('、')}</>}。</div><div className="mt-3 flex flex-wrap gap-2">{capsules.map((title, index) => <button className="chip" key={`${title}-${index}`} onClick={() => setQuestion(`请说明「${title}」的关键装配要求与参数？`)}>{title}</button>)}</div><div className="mt-3 flex gap-2"><select className="control w-44" value={scope} onChange={(e) => setScope(e.target.value as 'sop'|'all')}><option value="sop">仅生效工艺手册</option><option value="all">全部生效文档</option></select><input className="control flex-1" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} placeholder="输入工艺问题…" /><button className="btn-primary" onClick={ask} disabled={busy}><Send size={16} />{busy ? '检索中…' : '提问'}</button></div>{answer && <div className="mt-4 rounded-lg border border-slate-200 p-4"><div className="flex items-center gap-2 text-sm font-semibold"><MessageSquare size={16} className="text-cyan-600" />回答 <span className="badge badge-cyan">{formatEnumLabel(answer.engine_mode)}</span></div><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{answer.answer}</p><div className="mt-3 space-y-2">{(answer.citations || []).map((cite: Citation) => <div className="quote text-xs" key={`${cite.document_id}-${cite.section}`}><b>{cite.filename} · {cite.version_label || '未标版本'} · {cite.section}</b><br />{cite.excerpt}</div>)}</div>{(answer.excluded_archived_docs || []).length > 0 && <div className="mt-3 rounded bg-slate-100 p-2 text-xs text-slate-600">已屏蔽作废文档 · {answer.excluded_archived_docs.map((doc: ArchivedDocumentRef) => doc.filename).join('、')}</div>}<AiDecisionGuard key={`qa-guard-${answer.id}-${answer.decision_status}-${answer.reviewed_at ?? ''}`} item={answer} role="装配工程师" onDecision={async (decision, role, comment) => { if (answer.id) await apiClient.decideQa(answer.id, { decision, reviewer_role: role, comment }); setAnswer({ ...answer, decision_status: decision, reviewer_role: role, review_comment: comment }); onDataChanged?.() }} /></div>}<div className="mt-5"><div className="eyebrow mb-2">历史问答</div>{history.slice(0, 5).map((row) => <button className="history-row" key={row.id} onClick={() => setAnswer(row)}>{row.question}<span>{formatEnumLabel(row.decision_status)}</span></button>)}</div></article></div>{message && <div className="notice">{message}</div>}</section>
}

