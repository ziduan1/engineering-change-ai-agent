import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  Clipboard,
  Edit3,
  Loader2,
  MessageCircle,
  PackageSearch,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import { apiClient } from '../api/client'
import type {
  CatalogProduct,
  PresalesMessage,
  PresalesSession,
  ProductMatch,
} from '../types'

type Props = {
  projectId: number
  refreshToken?: number
  onDataChanged?: () => void
  onOpenUpload?: () => void
  onImportData?: () => void
  onNavigate?: (view: 'sales' | 'design') => void
}

const CORE_KEYS = [
  'adapted_model',
  'charging_mode',
  'battery_slots',
  'protection_level',
  'operating_temperature',
  'battery_heating',
  'communication',
] as const

const SPEC_LABELS: Record<string, string> = {
  adapted_model: '适配机型 / 对象',
  charging_mode: '充换电方式',
  battery_slots: '备用电池槽位',
  protection_level: '防护等级',
  operating_temperature: '工作温度',
  battery_heating: '电池仓热管理',
  communication: '通信 / 图传',
  overall_dimensions: '安装尺寸',
  delivery_cycle: '期望交付周期',
  power_supply: '供电规格',
}

function displaySpecLabel(key: string): string {
  return SPEC_LABELS[key] ?? key.split('_').join(' ')
}

function getAssistantText(message: PresalesMessage): string {
  return message.content || ''
}

function matchOrEmpty(value: ProductMatch | undefined): ProductMatch {
  return value ?? {
    catalog_count: 0,
    best_match: null,
    covered_items: [],
    custom_gaps: [],
    candidates: [],
    ai_disclaimer: 'AI 仅作辅助提醒，不替代工程师决策',
  }
}

export function PresalesAgentWorkbench({ projectId, refreshToken = 0, onDataChanged, onOpenUpload, onImportData, onNavigate }: Props) {
  const [catalog, setCatalog] = useState<CatalogProduct[]>([])
  const [sessions, setSessions] = useState<PresalesSession[]>([])
  const [session, setSession] = useState<PresalesSession | null>(null)
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [savingSpec, setSavingSpec] = useState(false)
  const [notice, setNotice] = useState('')
  const [publishActions, setPublishActions] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')
  const messageEndRef = useRef<HTMLDivElement>(null)

  const loadSession = useCallback(async (sessionId: number) => {
    const detail = await apiClient.getPresalesSession(sessionId, projectId)
    setSession(detail)
    return detail
  }, [projectId])

  const load = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    try {
      const [catalogResult, sessionRows] = await Promise.all([
        apiClient.getCatalogProducts(projectId),
        apiClient.getPresalesSessions(projectId),
      ])
      const products = catalogResult.products ?? catalogResult.items ?? []
      setCatalog(products)
      setSessions(sessionRows)
      const currentId = session?.id && sessionRows.some((row) => row.id === session.id)
        ? session.id
        : sessionRows[0]?.id
      if (currentId) {
        await loadSession(currentId)
      } else {
        const created = await apiClient.createPresalesSession({ project_id: projectId })
        setSessions((rows) => [created, ...rows])
        setSession(created)
      }
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '售前工作台加载失败')
    } finally {
      setLoading(false)
    }
  }, [loadSession, projectId, session?.id])

  useEffect(() => { void load() }, [load, refreshToken])

  useEffect(() => {
    messageEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [session?.messages?.length])

  const currentMatch = matchOrEmpty(session?.product_match)
  const collected = session?.collected_specs ?? {}
  const filledCore = CORE_KEYS.filter((key) => Boolean(collected[key]?.trim())).length
  const missing = session?.missing_slots ?? CORE_KEYS.filter((key) => !collected[key])
  const lastAssistant = [...(session?.messages ?? [])].reverse().find((message) => message.role === 'assistant')
  const suggestions = lastAssistant?.suggested_replies ?? session?.suggested_replies ?? []

  const sendMessage = async (value?: string) => {
    const message = (value ?? draft).trim()
    if (!message || !session || sending) return
    setSending(true)
    setNotice('')
    setPublishActions(false)
    setDraft('')
    try {
      await apiClient.chatPresales(session.id, message)
      await loadSession(session.id)
      onDataChanged?.()
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '消息发送失败')
      setDraft(message)
    } finally {
      setSending(false)
    }
  }

  const createSession = async () => {
    try {
      const created = await apiClient.createPresalesSession({ project_id: projectId })
      setSessions((rows) => [created, ...rows])
      setSession(created)
      setNotice('已开启新的售前对接')
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '新建会话失败')
    }
  }

  const saveSpec = async (key: string, value: string) => {
    if (!session) return
    setSavingSpec(true)
    try {
      await apiClient.updatePresalesSpecs(session.id, { updates: { [key]: value.trim() || null } })
      await loadSession(session.id)
      setEditingKey(null)
      onDataChanged?.()
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '规格保存失败')
    } finally {
      setSavingSpec(false)
    }
  }

  const removeSpec = async (key: string) => {
    if (!session) return
    setSavingSpec(true)
    try {
      await apiClient.updatePresalesSpecs(session.id, { remove: [key] })
      await loadSession(session.id)
      onDataChanged?.()
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '规格删除失败')
    } finally {
      setSavingSpec(false)
    }
  }

  const publish = async () => {
    if (!session) return
    try {
      const result = await apiClient.publishPresalesSession(session.id, { reviewer_role: '销售工程师' })
      setNotice(`需求整理单已发布为 ${result.version.version_label}，可继续进入设计比对`) 
      setPublishActions(true)
      await loadSession(session.id)
      onDataChanged?.()
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '需求整理单发布失败')
    }
  }

  const copySummary = async () => {
    if (!session) return
    const lines = ['# 客户需求规格整理单', '']
    Object.entries(collected).forEach(([key, value]) => lines.push(`- ${displaySpecLabel(key)}：${value}`))
    if (currentMatch.best_match) {
      lines.push('', `## 推荐标准基型`, `- ${currentMatch.best_match.model_code} · ${currentMatch.best_match.name}`)
      lines.push(`- 匹配度：${currentMatch.best_match.match_score}%`)
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setNotice('整理单已复制到剪贴板')
    } catch {
      setNotice('浏览器未授权剪贴板，请手动复制')
    }
  }

  if (loading) {
    return <section className="flex min-h-[620px] items-center justify-center"><Loader2 className="animate-spin text-cyan-600" /><span className="ml-2 text-sm text-slate-500">正在加载企业产品库与售前会话…</span></section>
  }

  return <section className="space-y-4">
    {!catalog.length && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-900"><div><b>先接入企业产品资料</b><span className="ml-2 text-cyan-700">上传企业产品 PPT、Word 或 Excel 后，售前对接台会自动刷新。</span></div><div className="flex gap-2">{onOpenUpload && <button className="btn-primary" onClick={onOpenUpload}>上传产品资料</button>}{onImportData && <button className="btn-secondary" onClick={onImportData}>导入 data 演示资料</button>}</div></div>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="eyebrow text-cyan-600">AI presales desk</p><h2 className="mt-1 text-2xl font-bold text-slate-900">AI 售前对接台</h2><p className="mt-1 text-sm text-slate-500">先聊清客户场景，再把现货与非标边界整理成可流转的工程输入。</p></div>
      <div className="flex flex-wrap items-center gap-2"><button className="btn-secondary" onClick={() => setCatalogOpen(true)}><PackageSearch size={16} />企业产品库 <span className="badge badge-cyan">{catalog.length} 款</span></button><button className="btn-primary" onClick={() => void createSession()}><Plus size={16} />新建对话</button></div>
    </div>
    {notice && <div className="notice flex flex-wrap items-center justify-between gap-2"><span>{notice}</span><div className="flex items-center gap-2">{publishActions && <><button className="rounded-md border border-cyan-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-cyan-800 hover:bg-cyan-50" onClick={() => onNavigate?.('design')}>去设计比对 →</button><button className="rounded-md border border-cyan-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-cyan-800 hover:bg-cyan-50" onClick={() => onNavigate?.('sales')}>去销售看 Diff →</button></>}<button className="btn-icon" onClick={() => { setNotice(''); setPublishActions(false) }} aria-label="关闭提示"><X size={15} /></button></div></div>}
    <div className="grid min-h-[680px] gap-4 xl:grid-cols-[1.12fr_.88fr]">
      <article className="panel flex min-h-[680px] flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3"><div className="flex items-center gap-2"><MessageCircle size={18} className="text-cyan-600" /><select className="control min-w-[200px]" value={session?.id ?? ''} onChange={(event) => { const id = Number(event.target.value); if (id) void loadSession(id) }}><option value="">选择售前会话</option>{sessions.map((item) => <option key={item.id} value={item.id}>{item.title || `售前会话 ${item.id}`} · {item.status === 'published' ? '已发布' : '进行中'}</option>)}</select></div><span className="badge badge-slate">{session?.engine_mode === 'llm' ? 'LLM 智能引擎' : '本地通用引擎'}</span></div>
        <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4">
          {(session?.messages ?? []).map((message) => <MessageCard key={message.id} message={message} />)}
          {sending && <div className="flex items-center gap-2 text-xs text-slate-500"><span className="flex gap-1"><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500" /><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500 [animation-delay:120ms]" /><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500 [animation-delay:240ms]" /></span>正在检索企业产品库并整理需求…</div>}
          <div ref={messageEndRef} />
        </div>
        {suggestions.length > 0 && <div className="border-t border-slate-200 bg-white px-4 py-3"><p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">快捷回复</p><div className="flex flex-wrap gap-2">{suggestions.map((suggestion) => <button key={suggestion} className="rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-left text-xs font-medium text-cyan-800 transition hover:border-cyan-400 hover:bg-cyan-100" onClick={() => void sendMessage(suggestion)}>{suggestion}</button>)}</div></div>}
        <div className="border-t border-slate-200 bg-white p-3"><div className="flex items-end gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 focus-within:border-cyan-400 focus-within:ring-2 focus-within:ring-cyan-100"><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage() } }} rows={2} placeholder="告诉我客户的适配对象、作业方式或环境要求…" className="min-h-[54px] flex-1 resize-none border-0 bg-transparent px-2 py-1 text-sm outline-none" /><button className="btn-primary h-10 w-10 shrink-0 justify-center rounded-full p-0" onClick={() => void sendMessage()} disabled={sending || !draft.trim()} aria-label="发送消息">{sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}</button></div><p className="mt-1 px-2 text-[11px] text-slate-400">Enter 发送 · Shift+Enter 换行</p></div>
      </article>
      <aside className="space-y-4">
        <article className="panel p-4"><div className="mb-3 flex items-center justify-between"><div><p className="eyebrow">Live requirement brief</p><h3 className="mt-1 font-bold text-slate-900">客户需求规格整理单</h3></div><span className="badge badge-cyan">{filledCore} / {CORE_KEYS.length}</span></div><div className="mb-4 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-cyan-500 transition-all" style={{ width: `${Math.round((filledCore / CORE_KEYS.length) * 100)}%` }} /></div><div className="space-y-2">{Object.entries(collected).map(([key, value]) => <SpecRow key={key} specKey={key} value={value} editing={editingKey === key} editValue={editingValue} onStartEdit={() => { setEditingKey(key); setEditingValue(value) }} onEditValue={setEditingValue} onSave={() => void saveSpec(key, editingValue)} onCancel={() => setEditingKey(null)} onRemove={() => void removeSpec(key)} busy={savingSpec} />)}{missing.map((key) => !collected[key] && <div key={key} className="flex items-center justify-between rounded-lg border border-dashed border-slate-200 px-3 py-2 text-xs text-slate-400"><span>{displaySpecLabel(key)}</span><span>待追问</span></div>)}</div><div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3"><button className="btn-secondary" onClick={() => void copySummary()}><Clipboard size={15} />复制整理单</button><button className="btn-primary" onClick={() => void publish()} disabled={!Object.keys(collected).length}><Check size={15} />确认整理单并流转</button></div></article>
        <MatchPanel match={currentMatch} />
      </aside>
    </div>
    {catalogOpen && <CatalogModal products={catalog} onClose={() => setCatalogOpen(false)} />}
  </section>
}

function MessageCard({ message }: { message: PresalesMessage }) {
  const isUser = message.role === 'user'
  const updates = Object.entries(message.extracted_updates ?? {})
  const changed = Object.entries(message.updated_specs ?? {})
  const changedKeys = new Set(changed.map(([key]) => key))
  return <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm ${isUser ? 'rounded-br-md bg-slate-900 text-white' : 'rounded-bl-md border border-slate-200 bg-white text-slate-700'}`}>
    {!isUser && (updates.length > 0 || changed.length > 0) && <div className="mb-2 flex flex-wrap gap-1.5">{changed.map(([key, value]) => <span key={`changed-${key}`} className="badge badge-amber">↻ {displaySpecLabel(key)}：{value.old_value} → {value.new_value}</span>)}{updates.filter(([key]) => !changedKeys.has(key)).map(([key, value]) => <span key={key} className="badge badge-emerald">+ {displaySpecLabel(key)}：{value}</span>)}</div>}
    <div className="whitespace-pre-wrap">{getAssistantText(message)}</div>
    {!isUser && (message.citations ?? []).length > 0 && <details className="mt-3 border-t border-slate-100 pt-2"><summary className="cursor-pointer text-xs font-semibold text-cyan-700">产品库出处引用</summary><div className="mt-2 space-y-1 text-xs text-slate-500">{(message.citations ?? []).map((citation, index) => <div key={`${citation.source_filename ?? 'source'}-${index}`}>[{citation.source_filename ?? '企业产品资料'}{citation.source_section ? ` · ${citation.source_section}` : ''}]</div>)}</div></details>}
  </div></div>
}

function SpecRow({ specKey, value, editing, editValue, onStartEdit, onEditValue, onSave, onCancel, onRemove, busy }: { specKey: string; value: string; editing: boolean; editValue: string; onStartEdit: () => void; onEditValue: (value: string) => void; onSave: () => void; onCancel: () => void; onRemove: () => void; busy: boolean }) {
  return <div className="group rounded-lg border border-slate-200 bg-white px-3 py-2.5"><div className="flex items-center justify-between gap-2"><span className="text-xs font-semibold text-slate-500">{displaySpecLabel(specKey)}</span><div className="flex items-center gap-1 opacity-70 transition group-hover:opacity-100">{editing ? <><button className="btn-icon h-6 w-6 text-emerald-600" onClick={onSave} disabled={busy}><Check size={14} /></button><button className="btn-icon h-6 w-6" onClick={onCancel}><X size={14} /></button></> : <button className="btn-icon h-6 w-6" onClick={onStartEdit} aria-label="编辑规格"><Edit3 size={13} /></button>}<button className="btn-icon h-6 w-6 text-rose-500" onClick={onRemove} aria-label="删除规格"><Trash2 size={13} /></button></div></div>{editing ? <input autoFocus value={editValue} onChange={(event) => onEditValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') onSave(); if (event.key === 'Escape') onCancel() }} className="mt-1 w-full rounded border border-cyan-300 px-2 py-1 text-sm outline-none" /> : <p className="mt-1 font-mono text-sm text-slate-800">{value}</p>}</div>
}

function MatchPanel({ match }: { match: ProductMatch }) {
  const [showCandidates, setShowCandidates] = useState(false)
  const best = match.best_match
  return <article className="panel p-4"><div className="mb-3 flex items-center justify-between"><div><p className="eyebrow">Catalog matching</p><h3 className="mt-1 font-bold text-slate-900">现有产品库匹配 & 非标分析</h3></div><span className="badge badge-slate">{match.catalog_count} 款生效型号</span></div>{!best ? <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">等待规格信息后，系统会自动给出最接近的标准基型。</div> : <><div className="rounded-xl border border-cyan-100 bg-cyan-50/50 p-3"><div className="flex items-start justify-between gap-3"><div><p className="text-lg font-bold text-slate-900">{best.model_code}</p><p className="text-sm text-slate-600">{best.name}</p></div><span className="badge badge-cyan">{best.match_level}</span></div><div className="mt-3 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-cyan-500" style={{ width: `${Math.max(0, Math.min(100, best.match_score))}%` }} /></div><span className="font-mono text-sm font-bold text-cyan-800">{best.match_score}%</span></div><p className="mt-2 text-xs text-slate-500">来源 · {best.source_filename}{best.source_section ? ` · ${best.source_section}` : ''}</p></div><div className="mt-4"><h4 className="mb-2 text-xs font-bold text-emerald-700">✅ 现有标准款已覆盖</h4>{match.covered_items.length ? <div className="space-y-1.5">{match.covered_items.map((item) => <div key={item.spec_key} className="rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-900"><b>{item.label}</b><span className="ml-2">{item.standard_value || item.customer_value}</span></div>)}</div> : <p className="text-xs text-slate-400">随着需求补充，覆盖项会实时显示。</p>}</div><div className="mt-4"><h4 className="mb-2 text-xs font-bold text-amber-700">🔧 需非标定制开发差额项</h4>{match.custom_gaps.length ? <div className="space-y-2">{match.custom_gaps.map((gap) => <div key={gap.spec_key} className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs"><div className="flex flex-wrap items-center justify-between gap-2"><b className="text-amber-900">{gap.label}</b><span className="rounded-full bg-amber-200/70 px-2 py-0.5 text-amber-900">建议介入 {gap.involved_departments.join('、')}</span></div><div className="mt-1 font-mono text-amber-900">{gap.standard_value || '未说明'} → {gap.customer_value}</div><p className="mt-1 text-amber-800">{gap.gap_summary}</p><p className="mt-1 text-amber-700/80">{gap.risk_note}</p></div>)}</div> : <p className="text-xs text-emerald-600">当前规格已由标准款覆盖。</p>}</div>{match.candidates.length > 1 && <div className="mt-4 border-t border-slate-100 pt-3"><button className="flex w-full items-center justify-between text-xs font-semibold text-slate-600" onClick={() => setShowCandidates((open) => !open)}>查看其他候选型号 <ChevronDown size={15} className={showCandidates ? 'rotate-180' : ''} /></button>{showCandidates && <div className="mt-2 space-y-1.5">{match.candidates.slice(1).map((candidate) => <div key={candidate.model_code} className="rounded-md bg-slate-50 px-3 py-2 text-xs"><b>{candidate.model_code}</b><span className="ml-2 text-slate-500">{candidate.match_score}% · {candidate.match_level}</span></div>)}</div>}</div>}</>}{match.ai_disclaimer && <p className="mt-4 text-[11px] text-slate-400">{match.ai_disclaimer}</p>}</article>
}

function CatalogModal({ products, onClose }: { products: CatalogProduct[]; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true"><div className="flex max-h-[86vh] w-full max-w-5xl flex-col rounded-2xl bg-white shadow-2xl"><div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><p className="eyebrow">Active catalog</p><h3 className="mt-1 text-lg font-bold text-slate-900">企业产品库速览</h3></div><button className="btn-icon" onClick={onClose} aria-label="关闭产品库速览"><X size={18} /></button></div><div className="grid gap-3 overflow-auto p-5 md:grid-cols-2">{products.map((product) => <article key={`${product.source_document_id ?? product.source_filename}-${product.model_code}`} className="rounded-xl border border-slate-200 p-4"><div className="flex items-start justify-between gap-2"><div><p className="text-lg font-bold text-slate-900">{product.model_code}</p><p className="text-sm text-slate-600">{product.name}</p></div><BookOpen size={17} className="text-cyan-600" /></div>{product.summary && <p className="mt-2 text-xs leading-5 text-slate-500">{product.summary}</p>}<div className="mt-3 grid grid-cols-2 gap-2">{Object.entries(product.specs ?? {}).filter(([, value]) => Boolean(value)).slice(0, 8).map(([key, value]) => <div key={key} className="rounded bg-slate-50 px-2 py-1.5 text-xs"><span className="block text-slate-400">{displaySpecLabel(key)}</span><span className="font-mono text-slate-700">{value}</span></div>)}</div><p className="mt-3 text-[11px] text-slate-400">{product.source_filename} · {product.source_section}</p></article>)}{products.length === 0 && <div className="empty md:col-span-2">当前项目还没有生效中的企业产品库文档。</div>}</div></div></div>
}

export default PresalesAgentWorkbench
