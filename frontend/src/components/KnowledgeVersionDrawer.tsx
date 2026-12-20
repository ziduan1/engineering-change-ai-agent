import { useEffect, useRef, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, Eye, EyeOff, FileText, Loader2, RotateCcw, Upload, X } from 'lucide-react'
import { api } from '../api/client'
import { useProjectData } from '../lib/projectData'
import { docTypeLabel, fmtTime } from '../lib/derive'
import { formatEnumLabel, formatPriorityLabel, type DocumentRecord, type RequirementItem } from '../types'
import { Empty } from './ui'

interface KnowledgeVersionDrawerProps {
  open: boolean
  onClose: () => void
  onOpenUpload: () => void
  notify: (text: string, tone?: 'ok' | 'bad') => void
}

type Tab = 'versions' | 'documents'
type StatusFilter = 'all' | 'active' | 'archived'

/** 版本管理 + 知识库维护: requirement version timeline and document lifecycle for the selected project. */
export default function KnowledgeVersionDrawer({ open, onClose, onOpenUpload, notify }: KnowledgeVersionDrawerProps) {
  const { data, refresh, loading } = useProjectData()
  const { versions, documents, changes, alerts, qa, checklist, audits } = data
  const [tab, setTab] = useState<Tab>('documents')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [expandedVersion, setExpandedVersion] = useState<number | null>(null)
  const [items, setItems] = useState<Record<number, RequirementItem[]>>({})
  const [previewId, setPreviewId] = useState<number | null>(null)
  const [preview, setPreview] = useState<DocumentRecord | null>(null)
  const [savingId, setSavingId] = useState(0)
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open, onClose])

  async function toggleVersion(id: number) {
    if (expandedVersion === id) { setExpandedVersion(null); return }
    setExpandedVersion(id)
    if (!items[id]) {
      try { const detail = await api.getRequirementVersion(id); setItems((cur) => ({ ...cur, [id]: detail.items ?? [] })) } catch (e) { notify(e instanceof Error ? e.message : '版本详情读取失败', 'bad') }
    }
  }
  async function togglePreview(doc: DocumentRecord) {
    if (previewId === doc.id) { setPreviewId(null); setPreview(null); return }
    setPreviewId(doc.id); setPreview(null)
    try { setPreview(await api.getDocument(doc.id)) } catch (e) { notify(e instanceof Error ? e.message : '原文读取失败', 'bad') }
  }
  async function changeStatus(doc: DocumentRecord) {
    const next = doc.status === 'active' ? 'archived' : 'active'
    setSavingId(doc.id)
    try {
      await api.updateDocumentStatus(doc.id, next)
      notify(next === 'archived' ? `已归档「${doc.filename}」，工艺问答将不再检索它` : `已恢复「${doc.filename}」为生效文档`)
      await refresh()
    } catch (e) { notify(e instanceof Error ? e.message : '文档状态更新失败', 'bad') } finally { setSavingId(0) }
  }

  if (!open) return null
  const active = documents.filter((d) => d.status === 'active').length
  const archived = documents.length - active
  const shownDocs = statusFilter === 'all' ? documents : documents.filter((d) => d.status === statusFilter)

  const usage = (doc: DocumentRecord): string[] => {
    const out: string[] = []
    const v = versions.filter((x) => x.source_document_id === doc.id)
    if (v.length) out.push(`生成需求 ${v.map((x) => x.version_label).join('、')}`)
    const a = audits.filter((x) => x.design_document_id === doc.id).length
    if (a) out.push(`设计比对 ${a} 次`)
    const al = alerts.filter((x) => x.related_sop_citations.some((c) => c.document_id === doc.id)).length
    if (al) out.push(`装配提醒引用 ${al} 条`)
    const q = qa.filter((x) => x.citations.some((c) => c.document_id === doc.id)).length
    if (q) out.push(`问答引用 ${q} 次`)
    const ck = checklist.filter((x) => x.source_ref.startsWith(doc.filename)).length
    if (ck) out.push(`验收项 ${ck} 条`)
    return out
  }

  return <div className="fixed inset-0 z-40 bg-ink/40" onClick={onClose}>
    <aside role="dialog" aria-modal="true" aria-labelledby="kb-title" className="absolute right-0 top-0 flex h-full w-full max-w-[44rem] flex-col bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <header className="flex items-center justify-between gap-3 bg-ink px-5 py-3.5 text-white">
        <div>
          <h2 id="kb-title" className="m-0 font-bold" style={{ fontSize: '1.15rem' }}>版本管理 + 知识库维护</h2>
          <p className="m-0 text-[#8fa6bf]" style={{ fontSize: '0.8rem' }}>生效 <span className="num text-[#7fe0a6]">{active}</span>，归档 <span className="num text-white">{archived}</span>，需求版本 <span className="num text-white">{versions.length}</span>{loading && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}</p>
        </div>
        <button ref={closeRef} onClick={onClose} className="rounded p-2 text-[#9fb3c8] hover:bg-white/10 hover:text-white" aria-label="关闭"><X className="h-5 w-5" /></button>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-paper-line bg-white px-5 py-2.5">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === 'documents'} aria-pressed={tab === 'documents'} onClick={() => setTab('documents')}>知识库文档<span className="num opacity-70">{documents.length}</span></button>
          <button role="tab" aria-selected={tab === 'versions'} aria-pressed={tab === 'versions'} onClick={() => setTab('versions')}>需求版本演进<span className="num opacity-70">{versions.length}</span></button>
        </div>
        {tab === 'documents' && <div className="flex items-center gap-2">
          <select className="control" style={{ height: '2rem' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} aria-label="按状态筛选">
            <option value="all">全部状态</option><option value="active">仅生效中</option><option value="archived">仅已归档</option>
          </select>
          <button className="btn-primary btn-sm" onClick={onOpenUpload}><Upload className="h-4 w-4" />上传新文档</button>
        </div>}
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'documents' ? <div className="space-y-2.5">
          <p className="m-0 text-txt-2" style={{ fontSize: '0.84rem' }}>归档作废的文档在检索层被过滤，工艺问答和验收清单只使用生效中的文档。状态修改立即生效。</p>
          {shownDocs.length === 0 && <Empty title={documents.length ? '没有符合筛选条件的文档' : '知识库还没有文档'}>{documents.length ? undefined : '上传文档，或从顶栏「导入 data」导入示例资料。'}</Empty>}
          {shownDocs.map((doc) => {
            const used = usage(doc)
            const isArchived = doc.status === 'archived'
            return <article key={doc.id} className={`rounded border bg-white ${isArchived ? 'border-dashed border-[#c3ccd6]' : 'border-paper-line'}`}>
              <div className="flex items-start gap-3 px-4 py-3">
                <FileText className={`mt-0.5 h-5 w-5 shrink-0 ${isArchived ? 'text-txt-3' : 'text-agent-deep'}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`break-all font-bold ${isArchived ? 'text-txt-3 line-through decoration-txt-3/50' : 'text-txt'}`} style={{ fontSize: '0.95rem' }}>{doc.filename}</span>
                    {isArchived ? <span className="chip-mute"><EyeOff className="h-3.5 w-3.5" />已归档作废，检索已屏蔽</span> : <span className="chip-ok">生效中</span>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-txt-3" style={{ fontSize: '0.8rem' }}>
                    <span>#{doc.id}</span><span>{docTypeLabel(doc.doc_type)}</span><span>{doc.version_label || '未标版本'}</span><span className="num">{(doc.char_count ?? 0).toLocaleString()} 字</span><span className="num">{fmtTime(doc.created_at)}</span>
                  </div>
                  {used.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{used.map((u) => <span key={u} className="chip-mute">{u}</span>)}</div>}
                </div>
              </div>
              <div className="flex items-center gap-2 border-t border-[var(--line-2)] px-4 py-1.5">
                <button className="btn-ghost btn-sm" onClick={() => void togglePreview(doc)} aria-expanded={previewId === doc.id}><Eye className="h-4 w-4" />{previewId === doc.id ? '收起原文' : '预览原文'}</button>
                <button className={`${isArchived ? 'btn-secondary' : 'btn-bad'} btn-sm ml-auto`} disabled={savingId === doc.id} onClick={() => void changeStatus(doc)}>
                  {savingId === doc.id ? <Loader2 className="h-4 w-4 animate-spin" /> : isArchived ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}{isArchived ? '恢复生效' : '归档作废'}
                </button>
              </div>
              {previewId === doc.id && <div className="border-t border-[var(--line-2)] bg-[#f7f9fb]">
                {!preview ? <p className="m-0 p-4 text-txt-3"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />读取原文</p> : <>
                  {(preview.outline?.length ?? 0) > 0 && <div className="flex flex-wrap gap-1 border-b border-[var(--line-2)] px-4 py-2">{preview.outline!.filter((o) => o.level <= 2).slice(0, 12).map((o, i) => <span key={i} className="chip-mute">{o.title}</span>)}</div>}
                  <pre className="m-0 max-h-72 overflow-auto whitespace-pre-wrap p-4 text-txt-2" style={{ fontSize: '0.82rem', lineHeight: 1.65, fontFamily: 'inherit' }}>{preview.content || '文档没有可预览的正文'}</pre>
                </>}
              </div>}
            </article>
          })}
        </div> : <div>
          {versions.length === 0 && <Empty title="还没有需求版本">在需求工作台从销售沟通记录提取需求基线。</Empty>}
          <ol className="m-0 list-none p-0">
            {[...versions].reverse().map((v, i, arr) => {
              const source = documents.find((d) => d.id === v.source_document_id)
              const vc = changes.filter((c) => c.to_version_id === v.id)
              return <li key={v.id} className="relative pb-3 pl-8">
                <span className={`absolute left-[7px] top-3 h-3.5 w-3.5 rounded-sm border-2 ${i === 0 ? 'border-st-req bg-st-req' : 'border-[#9fb0c2] bg-white'}`} />
                {i < arr.length - 1 && <span className="absolute bottom-0 left-[13px] top-7 w-px bg-paper-line" />}
                <div className="rounded border border-paper-line bg-white">
                  <button onClick={() => void toggleVersion(v.id)} aria-expanded={expandedVersion === v.id} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#f8fafb]">
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="num font-bold" style={{ fontSize: '1.2rem' }}>{v.version_label}</span>
                        {i === 0 && <span className="chip-agent">当前生效基准</span>}
                        <span className="text-txt-3" style={{ fontSize: '0.78rem' }}>{formatEnumLabel(v.engine_mode)}</span>
                        <span className="num ml-auto text-txt-3" style={{ fontSize: '0.78rem' }}>{fmtTime(v.created_at)}</span>
                      </span>
                      <span className="mt-0.5 block text-txt-2" style={{ fontSize: '0.88rem' }}>{v.summary || '需求版本已创建'}</span>
                      <span className="mt-0.5 block text-txt-3" style={{ fontSize: '0.8rem' }}>来源文档：{source?.filename ?? (v.source_document_id ? `#${v.source_document_id}（已不在列表）` : '未关联')}</span>
                      {vc.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{vc.map((c) => <span key={c.id} className={c.decision_status === 'approved' ? 'chip-ok' : c.decision_status === 'rejected' ? 'chip-bad' : 'chip-wait'} title={`${c.old_value || '无'} → ${c.new_value || '移除'}`}>{c.label}</span>)}</span>}
                    </span>
                    {expandedVersion === v.id ? <ChevronDown className="mt-1 h-4 w-4 text-txt-3" /> : <ChevronRight className="mt-1 h-4 w-4 text-txt-3" />}
                  </button>
                  {expandedVersion === v.id && <div className="border-t border-[var(--line-2)]">
                    {!items[v.id] ? <p className="m-0 p-4 text-txt-3"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />读取需求项</p> :
                      <table className="data-table"><thead><tr><th>规格维度</th><th>要求值</th><th>优先级</th></tr></thead>
                        <tbody>{items[v.id].map((it) => <tr key={it.id ?? it.spec_key}><td className="text-txt-2">{it.label}</td><td className="font-semibold">{it.value}</td><td className="text-txt-3">{formatPriorityLabel(it.priority)}</td></tr>)}</tbody></table>}
                  </div>}
                </div>
              </li>
            })}
          </ol>
        </div>}
      </div>
    </aside>
  </div>
}
