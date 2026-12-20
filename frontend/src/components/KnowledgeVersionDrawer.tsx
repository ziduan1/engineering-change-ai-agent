import { useEffect, useMemo, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, Clock3, FileText, RefreshCw, RotateCcw, X } from 'lucide-react'
import { api } from '../api/client'
import type { DocumentRecord, RequirementItem, RequirementVersion } from '../types'
import { formatEnumLabel } from '../types'

interface KnowledgeVersionDrawerProps {
  open: boolean
  projectId: number
  refreshToken?: number
  onClose: () => void
  onOpenUpload: () => void
  onChanged?: () => void
}

const typeLabels: Record<string, string> = { general: '通用资料', sales_raw: '销售需求', change_minutes: '变更纪要', design_doc: '设计方案', sop_manual: '工艺手册', product_catalog: '企业产品库' }

export default function KnowledgeVersionDrawer({ open, projectId, refreshToken = 0, onClose, onOpenUpload, onChanged }: KnowledgeVersionDrawerProps) {
  const [tab, setTab] = useState<'versions' | 'documents'>('versions')
  const [versions, setVersions] = useState<RequirementVersion[]>([])
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [expandedVersion, setExpandedVersion] = useState<number | null>(null)
  const [versionItems, setVersionItems] = useState<Record<number, RequirementItem[]>>({})
  const [previewId, setPreviewId] = useState<number | null>(null)
  const [preview, setPreview] = useState<DocumentRecord | null>(null)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try { const [nextVersions, nextDocuments] = await Promise.all([api.listRequirementVersions(projectId), api.listDocuments(projectId)]); setVersions(nextVersions); setDocuments(nextDocuments) } finally { setLoading(false) }
  }
  useEffect(() => { if (open) void load() }, [open, projectId, refreshToken])

  async function toggleVersion(id: number) {
    if (expandedVersion === id) { setExpandedVersion(null); return }
    setExpandedVersion(id)
    if (!versionItems[id]) { const detail = await api.getRequirementVersion(id); setVersionItems((current) => ({ ...current, [id]: detail.items || [] })) }
  }

  async function toggleDocument(document: DocumentRecord) {
    if (previewId === document.id) { setPreviewId(null); setPreview(null); return }
    setPreviewId(document.id); setPreview(await api.getDocument(document.id))
  }

  async function changeStatus(document: DocumentRecord) {
    await api.updateDocumentStatus(document.id, document.status === 'active' ? 'archived' : 'active')
    await load(); onChanged?.()
  }

  const activeCount = useMemo(() => documents.filter((document) => document.status === 'active').length, [documents])
  const archivedCount = documents.length - activeCount
  if (!open) return null

  return <div className="fixed inset-0 z-40 bg-slate-950/30" onClick={onClose}>
    <aside className="absolute right-0 top-0 flex h-full w-full max-w-2xl flex-col bg-slate-50 shadow-2xl" onClick={(event) => event.stopPropagation()}>
      <header className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white"><div><p className="text-[10px] uppercase tracking-[0.2em] text-cyan-300">Control memory</p><h2 className="mt-1 text-lg font-bold">版本管理 + 知识库维护</h2></div><button onClick={onClose} className="rounded-lg p-2 text-slate-300 hover:bg-white/10"><X className="h-5 w-5" /></button></header>
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3"><div className="flex gap-1 rounded-lg bg-slate-100 p-1"><button onClick={() => setTab('versions')} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === 'versions' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>需求版本演进</button><button onClick={() => setTab('documents')} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${tab === 'documents' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>知识库文档</button></div><div className="flex items-center gap-2 text-xs text-slate-500"><span className="text-emerald-700">生效 {activeCount}</span><span className="text-slate-400">/</span><span>作废 {archivedCount}</span><button onClick={() => void load()} className="rounded-md p-1.5 hover:bg-slate-100" title="刷新"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button></div></div>
      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'versions' ? <div className="space-y-3">{versions.length === 0 && <Empty text="暂无需求版本，请先从销售工作台提取需求" />}{versions.map((version, index) => { const source = documents.find((document) => document.id === version.source_document_id); return <div key={version.id} className="relative pl-7"><span className="absolute left-1 top-4 h-3 w-3 rounded-full border-2 border-cyan-500 bg-white" />{index < versions.length - 1 && <span className="absolute bottom-0 left-[6px] top-7 w-px bg-slate-200" />}<button onClick={() => void toggleVersion(version.id)} className="panel w-full p-4 text-left hover:border-cyan-300"><div className="flex items-center justify-between"><div><span className="font-mono text-lg font-bold text-slate-900">{version.version_label}</span><span className="ml-2 rounded-full bg-cyan-50 px-2 py-1 text-xs font-semibold text-cyan-700">{formatEnumLabel(version.engine_mode)}</span></div>{expandedVersion === version.id ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}</div><p className="mt-2 text-sm text-slate-600">{version.summary || '需求版本已创建'}</p><p className="mt-2 text-xs text-slate-500">来源文档 · {source?.filename || '未关联文档'}</p><p className="mt-1 flex items-center gap-1 text-xs text-slate-400"><Clock3 className="h-3.5 w-3.5" />{new Date(version.created_at).toLocaleString('zh-CN', { hour12: false })}</p></button>{expandedVersion === version.id && <div className="panel mt-2 overflow-hidden"><div className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500">结构化需求项</div>{(versionItems[version.id] || []).map((item) => <div key={`${version.id}-${item.spec_key}`} className="grid grid-cols-[150px_1fr] gap-3 border-b border-slate-100 px-4 py-3 text-sm last:border-0"><span className="text-slate-500">{item.label}</span><span className="font-mono text-slate-800">{item.value}</span></div>)}</div>}</div> })}</div> : <div className="space-y-3"><div className="flex items-center justify-between"><div><p className="text-sm font-bold text-slate-900">项目知识库</p><p className="text-xs text-slate-500">每次检索都会读取最新状态</p></div><button onClick={onOpenUpload} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">上传新文档</button></div>{documents.length === 0 && <Empty text="暂无文档，请上传或从 data 目录导入" />}{documents.map((document) => <div key={document.id} className="panel overflow-hidden"><div className="flex items-start gap-3 p-4"><FileText className="mt-0.5 h-5 w-5 shrink-0 text-cyan-600" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="truncate text-sm font-bold text-slate-900">{document.filename}</p><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${document.status === 'active' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{document.status === 'active' ? '生效中' : '已归档作废 · 已屏蔽检索'}</span></div><p className="mt-1 text-xs text-slate-500">{typeLabels[document.doc_type] || document.doc_type} · {document.version_label || '未标版本'} · {document.char_count ?? 0} 字符</p></div></div><div className="flex items-center gap-2 border-t border-slate-100 px-4 py-2"><button onClick={() => void toggleDocument(document)} className="text-xs font-semibold text-slate-600 hover:text-cyan-700">{previewId === document.id ? '收起原文' : '预览原文'}</button><button onClick={() => void changeStatus(document)} className="ml-auto inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">{document.status === 'active' ? <Archive className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}{document.status === 'active' ? '归档作废' : '恢复生效'}</button></div>{previewId === document.id && preview && <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-slate-100 bg-slate-950 p-4 text-xs leading-5 text-slate-200">{preview.content || '文档暂无可预览正文'}</pre>}</div>)}</div>}
      </div>
    </aside>
  </div>
}

function Empty({ text }: { text: string }) { return <div className="panel flex min-h-32 items-center justify-center p-6 text-center text-sm text-slate-500">{text}</div> }
