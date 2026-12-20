import { useEffect, useMemo, useState } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { apiClient } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import type { ChangeDiff, DocumentRecord, RequirementItem, RequirementVersion } from '../types'
import { formatEnumLabel, formatPriorityLabel } from '../types'

type Props = { projectId: number; refreshToken?: number; onDataChanged?: () => void }

export function SalesWorkbench({ projectId, refreshToken = 0, onDataChanged }: Props) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [versions, setVersions] = useState<RequirementVersion[]>([])
  const [changes, setChanges] = useState<ChangeDiff[]>([])
  const [documentId, setDocumentId] = useState<number | ''>('')
  const [selectedVersionId, setSelectedVersionId] = useState<number | ''>('')
  const [expandedDiffs, setExpandedDiffs] = useState<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  const load = async () => {
    const [docs, versionRows, changeRows] = await Promise.all([
      apiClient.getDocuments(projectId),
      apiClient.getVersions(projectId),
      apiClient.getChanges(projectId),
    ])
    setDocuments(docs)
    setVersions(versionRows)
    setChanges(changeRows)
    const preferredDocument = docs.find((doc) => doc.doc_type === 'sales_raw') ?? docs.find((doc) => doc.doc_type === 'change_minutes') ?? docs[0]
    setDocumentId((current) => current && docs.some((doc) => doc.id === current) ? current : preferredDocument?.id ?? '')
    const preferredVersion = versionRows[versionRows.length - 1]
    setSelectedVersionId((current) => current && versionRows.some((version) => version.id === current) ? current : preferredVersion?.id ?? '')
  }
  useEffect(() => { load().catch((e) => setMessage(e.message)) }, [projectId, refreshToken])

  const selectedVersion = useMemo(() => versions.find((version) => version.id === selectedVersionId) ?? versions[versions.length - 1], [selectedVersionId, versions])
  const extract = async () => {
    if (!documentId) return
    setLoading(true)
    try {
      await apiClient.extractRequirements({ project_id: projectId, document_id: Number(documentId) })
      await load()
      setMessage('需求版本已生成并刷新')
      onDataChanged?.()
    } catch (e) { setMessage(e instanceof Error ? e.message : '需求提取失败') } finally { setLoading(false) }
  }

  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-600">Sales / requirements</p><h2 className="mt-1 text-2xl font-bold text-slate-900">需求与变更</h2></div>
      <div className="flex items-center gap-2">
        <select className="control" value={documentId} onChange={(e) => setDocumentId(e.target.value ? Number(e.target.value) : '')}>
          <option value="">选择需求或变更文档</option>{documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.filename}</option>)}
        </select>
        <button className="btn-primary" onClick={extract} disabled={!documentId || loading}><Sparkles size={16} />{loading ? '提取中…' : 'AI 提取需求'}</button>
        <button className="btn-icon" onClick={() => load()} title="刷新"><RefreshCw size={16} /></button>
      </div>
    </div>
    {message && <div className="notice">{message}</div>}
    <div className="grid gap-4 lg:grid-cols-[1.05fr_.95fr]">
      <article className="panel">
        <div className="panel-heading"><div><h3>需求版本基线</h3><p>版本历史与结构化规格来自实时后端</p></div><span className="badge badge-cyan">{selectedVersion?.version_label ?? '暂无版本'}</span></div>
        <div className="space-y-3">
          {versions.length === 0 && <div className="empty">尚未生成需求版本，请先上传或导入文档。</div>}
          {versions.map((version) => <div key={version.id} className={`rounded-lg border p-3 ${version.id === selectedVersion?.id ? 'border-cyan-300 bg-cyan-50/30' : 'border-slate-200'}`}>
            <button type="button" onClick={() => setSelectedVersionId(version.id)} className="flex w-full justify-between text-left"><span className="font-semibold text-slate-800">{version.version_label}</span><span className="mono text-xs text-slate-500">{formatEnumLabel(version.engine_mode)}</span></button>
            <p className="mt-1 text-xs text-slate-500">{version.summary || '暂无摘要'} · {new Date(version.created_at).toLocaleString()}</p>
            {version.id === selectedVersion?.id && <VersionItems id={version.id} />}
          </div>)}
        </div>
      </article>
      <article className="panel">
        <div className="panel-heading"><div><h3>变更 Diff</h3><p>每条判断都需要工程师确认</p></div><span className="badge badge-amber">待确认 {changes.filter((x) => x.decision_status === 'pending').length}</span></div>
        <div className="space-y-3">
          {changes.length === 0 && <div className="empty">生成第二个需求版本后，这里会出现变更条目。</div>}
          {changes.map((change) => <div key={change.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2"><div><span className="font-semibold text-slate-800">{change.label}</span><span className="ml-2 badge badge-slate">{formatEnumLabel(change.change_type)}</span></div><span className="mono text-xs text-slate-500">{change.spec_key}</span></div>
            <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm"><div className="rounded bg-rose-50 px-2 py-2 text-rose-700 line-through">{change.old_value || '—'}</div><span className="text-slate-400">→</span><div className="rounded bg-emerald-50 px-2 py-2 font-semibold text-emerald-700">{change.new_value || '—'}</div></div>
            <div className="mt-2 flex flex-wrap gap-1">{(change.impact_scope || []).map((scope: string) => <span className="badge badge-slate" key={scope}>{scope}</span>)}</div>
            {(change.old_evidence || change.new_evidence) && <><button type="button" className="mt-3 text-xs font-semibold text-cyan-700 hover:text-cyan-900" onClick={() => setExpandedDiffs((current) => { const next = new Set(current); if (next.has(change.id)) next.delete(change.id); else next.add(change.id); return next })}>{expandedDiffs.has(change.id) ? '收起原文证据' : '展开原文证据'}</button>{expandedDiffs.has(change.id) && <div className="mt-2 grid gap-2 text-xs md:grid-cols-2"><div className="rounded bg-rose-50 p-2 text-rose-800"><b>变更前依据</b><p className="mt-1 whitespace-pre-wrap">{change.old_evidence || '无'}</p></div><div className="rounded bg-emerald-50 p-2 text-emerald-800"><b>变更后依据</b><p className="mt-1 whitespace-pre-wrap">{change.new_evidence || '无'}</p></div></div>}</>}
            <AiDecisionGuard item={change} role="销售/项目经理" onDecision={async (decision, role, comment) => { await apiClient.decideChange(change.id, { decision, reviewer_role: role, comment }); await load(); onDataChanged?.() }} />
          </div>)}
        </div>
      </article>
    </div>
  </section>
}

function VersionItems({ id }: { id: number }) {
  const [items, setItems] = useState<RequirementItem[]>([])
  useEffect(() => { apiClient.getVersion(id).then((v) => setItems(v.items || [])).catch(() => setItems([])) }, [id])
  return <div className="mt-3 overflow-x-auto"><table className="data-table"><thead><tr><th>维度</th><th>规格值</th><th>优先级</th></tr></thead><tbody>{items.map((item) => <tr key={item.id ?? item.spec_key}><td>{item.label}</td><td className="mono">{item.value}</td><td>{formatPriorityLabel(item.priority)}</td></tr>)}</tbody></table></div>
}

