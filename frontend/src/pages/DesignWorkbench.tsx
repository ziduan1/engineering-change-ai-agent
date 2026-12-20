import { useEffect, useMemo, useState } from 'react'
import { ClipboardCheck, Play } from 'lucide-react'
import { apiClient } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import type { DesignFinding, DocumentRecord, RequirementVersion } from '../types'
import { formatEnumLabel } from '../types'

type Props = { projectId: number; refreshToken?: number; onDataChanged?: () => void }

export function DesignWorkbench({ projectId, refreshToken = 0, onDataChanged }: Props) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [versions, setVersions] = useState<RequirementVersion[]>([])
  const [designId, setDesignId] = useState<number | ''>('')
  const [versionId, setVersionId] = useState<number | ''>('')
  const [findings, setFindings] = useState<DesignFinding[]>([])
  const [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const load = async () => {
    const [docs, vers, audits] = await Promise.all([apiClient.getDocuments(projectId), apiClient.getVersions(projectId), apiClient.getDesignAudits(projectId)])
    setDocuments(docs); setVersions(vers)
    const design = docs.find((doc) => doc.doc_type === 'design_doc') || docs[0]
    setDesignId((current) => current && docs.some((doc) => doc.id === current) ? current : design?.id || '')
    setVersionId((current) => current && vers.some((version) => version.id === current) ? current : (vers.length ? vers[vers.length - 1]?.id || '' : ''))
    setFindings(audits[0]?.findings || [])
  }
  useEffect(() => { load().catch((e) => setMessage(e.message)) }, [projectId, refreshToken])
  const compare = async () => {
    if (!designId) return
    setBusy(true); setMessage('')
    try { const result = await apiClient.compareDesign({ project_id: projectId, design_document_id: Number(designId), requirement_version_id: versionId ? Number(versionId) : undefined }); setFindings(result.findings || []); setMessage('设计方案比对完成'); onDataChanged?.() } catch (e) { setMessage(e instanceof Error ? e.message : '设计方案比对失败') } finally { setBusy(false) }
  }
  const visible = useMemo(() => filter === 'all' ? findings : findings.filter((x) => x.finding_type === filter), [findings, filter])
  const count = (type: string) => findings.filter((x) => x.finding_type === type).length
  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-violet-600">Design / audit</p><h2 className="mt-1 text-2xl font-bold text-slate-900">方案合规比对</h2></div><div className="flex flex-wrap gap-2"><select className="control" value={designId} onChange={(e) => setDesignId(e.target.value ? Number(e.target.value) : '')}>{documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.filename}</option>)}</select><select className="control" value={versionId} onChange={(e) => setVersionId(Number(e.target.value))}>{versions.map((v) => <option key={v.id} value={v.id}>{v.version_label}</option>)}</select><button className="btn-primary" onClick={compare} disabled={!designId || busy}><Play size={16} />{busy ? '比对中…' : '开始智能比对'}</button></div></div>
    {message && <div className="notice">{message}</div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="设计冲突" value={count('conflict')} tone="rose" /><Kpi label="设计遗漏" value={count('omission')} tone="amber" /><Kpi label="已满足" value={count('aligned')} tone="emerald" /><Kpi label="待确认" value={findings.filter((x) => x.decision_status === 'pending').length} tone="slate" /></div>
    <div className="panel"><div className="mb-4 flex flex-wrap items-center gap-2"><ClipboardCheck size={18} className="text-violet-600" />{[['all','全部'],['conflict','设计冲突'],['omission','设计遗漏'],['aligned','已满足']].map(([key,label]) => <button key={key} className={filter === key ? 'tab-active' : 'tab'} onClick={() => setFilter(key)}>{label}</button>)}</div><div className="space-y-3">{visible.length === 0 && <div className="empty">暂无比对结果，请选择设计文档并开始比对。</div>}{visible.map((finding) => <FindingCard key={finding.id ?? finding.spec_key} finding={finding} projectId={projectId} onRefresh={load} onDataChanged={onDataChanged} />)}</div></div>
  </section>
}
function Kpi({ label, value, tone }: { label: string; value: number; tone: string }) { return <div className={`kpi kpi-${tone}`}><span>{label}</span><strong>{value}</strong></div> }
function FindingCard({ finding, projectId: _projectId, onRefresh, onDataChanged }: { finding: DesignFinding; projectId: number; onRefresh: () => void; onDataChanged?: () => void }) { const tone = finding.finding_type === 'conflict' ? 'border-rose-200' : finding.finding_type === 'omission' ? 'border-amber-200' : 'border-emerald-200'; return <div className={`rounded-lg border p-4 ${tone}`}><div className="flex flex-wrap items-center justify-between gap-2"><div><span className="font-semibold text-slate-900">{finding.label}</span><span className="ml-2 badge badge-slate">{formatEnumLabel(finding.finding_type)}</span><span className="ml-2 badge badge-slate">{formatEnumLabel(finding.severity)}</span></div><span className="mono text-xs text-slate-500">{finding.spec_key}</span></div><div className="mt-3 grid gap-3 md:grid-cols-2"><div className="rounded bg-slate-50 p-3"><div className="eyebrow">最新需求要求</div><div className="mono mt-1 text-sm">{finding.requirement_value || '未提取'}</div></div><div className="rounded bg-white/70 p-3"><div className="eyebrow">设计方案现状</div><div className="mono mt-1 text-sm">{finding.design_value || '未定位'}</div></div></div><div className="mt-3 text-xs text-slate-500">章节 · {finding.design_section || '未定位'}</div><blockquote className="quote mt-2">{finding.design_excerpt || '暂无原文摘录'}</blockquote><div className="mt-2 rounded bg-violet-50 p-3 text-sm text-violet-900"><b>整改建议</b> · {finding.recommendation}</div><AiDecisionGuard item={finding} role="机械/电气工程师" onDecision={async (decision, role, comment) => { await apiClient.decideDesignFinding(finding.id, { decision, reviewer_role: role, comment }); onRefresh(); onDataChanged?.() }} /></div> }


