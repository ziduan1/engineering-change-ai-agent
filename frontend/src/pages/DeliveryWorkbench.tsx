import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, CircleDashed, Copy, Download, Eye, FileText, Loader2, RefreshCw, ShieldAlert, X } from 'lucide-react'
import { api } from '../api/client'
import { AiDecisionGuard } from '../components/AiDecisionGuard'
import { DecisionChip, Empty, WorkbenchHeader, StageDot } from '../components/ui'
import { useProjectData } from '../lib/projectData'
import { derive, docTypeLabel, fmtTime, type StageKey } from '../lib/derive'
import { href, useFocusTarget } from '../lib/router'
import { formatEnumLabel, type ChecklistItem, type DecisionStatus, type DeliveryRisk } from '../types'

interface Props { params: URLSearchParams; notify: (text: string, tone?: 'ok' | 'bad') => void }

const CATEGORIES: { key: string; label: string; stage: StageKey }[] = [
  { key: 'requirement', label: '需求核验', stage: 'sales' },
  { key: 'change', label: '变更复核', stage: 'sales' },
  { key: 'design_retest', label: '设计整改复验', stage: 'design' },
  { key: 'sop', label: '工艺放行', stage: 'assembly' },
]
const isChecked = (i: ChecklistItem) => Boolean(Number(i.checked))

export function DeliveryWorkbench({ params, notify }: Props) {
  const { projectId, data, ready, refresh } = useProjectData()
  const d = useMemo(() => derive(data), [data])
  const { summary, checklist } = data
  const risks = summary?.risks ?? []
  const paramRisk = Number(params.get('risk')) || 0
  const paramItem = Number(params.get('item')) || 0

  const [filter, setFilter] = useState<string>('all')
  const [hideDone, setHideDone] = useState(false)
  const [inspector, setInspector] = useState('交付工程师')
  const [busy, setBusy] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [savingItem, setSavingItem] = useState(0)

  useEffect(() => { if (paramItem) { setFilter('all'); setHideDone(false) } }, [paramItem])
  useFocusTarget(paramRisk ? `risk-${paramRisk}` : paramItem ? `item-${paramItem}` : null, ready)

  const checked = checklist.filter(isChecked).length
  const visible = checklist.filter((i) => (filter === 'all' || i.category === filter) && (!hideDone || !isChecked(i)))
  const pendingRisks = risks.filter((r) => r.decision_status === 'pending').length

  // Release gates are read straight from stored state; nothing is passed unless the records say so.
  const s = summary
  const gates = [
    { stage: 'sales' as StageKey, label: '需求变更全部经工程师处理', ok: !!s && s.sales.change_count > 0 ? s.sales.pending_change_count === 0 : !!d.latestVersion, detail: s ? (s.sales.change_count ? `待确认 ${s.sales.pending_change_count} / 共 ${s.sales.change_count} 条` : d.latestVersion ? `需求 ${d.latestVersion.version_label}，无变更` : '尚无需求版本') : '', link: href('sales') },
    { stage: 'design' as StageKey, label: '设计方案已按最新需求比对且整改项已处理', ok: !!s?.design.latest_audit && !d.auditStale && s.design.open_finding_count === 0, detail: !s?.design.latest_audit ? '尚未比对' : d.auditStale ? `比对基于 ${d.auditVersionLabel}，需求已到 ${d.latestVersion?.version_label}` : `待处理 ${s.design.open_finding_count} 条`, link: href('design') },
    { stage: 'assembly' as StageKey, label: '装配变更提醒全部签收', ok: !!s && s.assembly.alert_count > 0 ? s.assembly.signed_alert_count === s.assembly.alert_count : !!s && s.sales.change_count === 0, detail: s ? `已签收 ${s.assembly.signed_alert_count} / ${s.assembly.alert_count}` : '', link: href('assembly') },
    { stage: 'delivery' as StageKey, label: '交付风险全部评审', ok: risks.length > 0 ? pendingRisks === 0 : !!d.latestVersion, detail: `待评审 ${pendingRisks} / 共 ${risks.length} 条`, link: '#risks' },
    { stage: 'delivery' as StageKey, label: '出厂验收清单全部勾选', ok: checklist.length > 0 && checked === checklist.length, detail: checklist.length ? `已勾选 ${checked} / ${checklist.length}` : '尚未生成', link: '#checklist' },
  ]
  const passed = gates.filter((g) => g.ok).length

  async function generate(regenerate: boolean) {
    setBusy('generate')
    try {
      const result = await api.generateChecklist(projectId, regenerate)
      notify(regenerate ? `已按当前数据重建清单，共 ${result.count} 项（已勾选项保留）` : `已生成 ${result.count} 项验收清单`)
      await refresh()
    } catch (reason) { notify(reason instanceof Error ? reason.message : '验收清单生成失败', 'bad') } finally { setBusy('') }
  }
  async function download(format: 'markdown' | 'json') {
    setBusy(format)
    try {
      const blob = await api.exportDelivery(projectId, format)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `delivery-report-project-${projectId}.${format === 'json' ? 'json' : 'md'}`
      a.click()
      URL.revokeObjectURL(url)
      notify(`已导出 ${format === 'json' ? 'JSON' : 'Markdown'} 交付报告`)
    } catch (reason) { notify(reason instanceof Error ? reason.message : '导出失败', 'bad') } finally { setBusy('') }
  }
  async function openPreview() {
    setBusy('preview')
    try { setPreview(await (await api.exportDelivery(projectId, 'markdown')).text()) } catch (reason) { notify(reason instanceof Error ? reason.message : '报告读取失败', 'bad') } finally { setBusy('') }
  }
  async function toggle(item: ChecklistItem, next: boolean) {
    setSavingItem(item.id)
    try {
      await api.updateChecklist(item.id, { checked: next, checked_by: inspector.trim() || '交付工程师' })
      await refresh()
    } catch (reason) { notify(reason instanceof Error ? reason.message : '勾选状态保存失败', 'bad') } finally { setSavingItem(0) }
  }

  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    <WorkbenchHeader stage="delivery" title="交付资料与验收清单"
      lede="汇总前三个阶段的处理状态作为出厂放行条件；风险由交付项目经理评审，验收清单从生效需求、变更、设计整改项和工艺手册动态生成。"
      actions={<>
        <button className="btn-secondary" onClick={() => void openPreview()} disabled={!!busy}>{busy === 'preview' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}预览报告</button>
        <button className="btn-secondary" onClick={() => void download('markdown')} disabled={!!busy}><Download className="h-4 w-4" />导出 Markdown</button>
        <button className="btn-secondary" onClick={() => void download('json')} disabled={!!busy}><Download className="h-4 w-4" />导出 JSON</button>
      </>} />

    {/* Release gates */}
    <section className="panel mb-4" aria-label="出厂放行条件">
      <div className="panel-head">
        <div><h3>出厂放行条件</h3><p>逐项读取四个阶段的存储状态，全部满足才可放行</p></div>
        <span className={passed === gates.length ? 'chip-ok' : 'chip-wait'} style={{ height: '1.8rem', fontSize: '0.9rem' }}><span className="num">{passed}/{gates.length}</span>{passed === gates.length ? '可放行' : '未满足'}</span>
      </div>
      <ol className="m-0 grid list-none p-0 md:grid-cols-2 2xl:grid-cols-5">
        {gates.map((g, i) => <li key={g.label} className="border-b border-[var(--line-2)] md:border-r 2xl:border-b-0 [&:last-child]:border-r-0">
          <a href={g.link} className="flex h-full items-start gap-2.5 px-4 py-3 no-underline hover:bg-[#f8fafb]">
            {g.ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-ok" /> : <CircleDashed className="mt-0.5 h-5 w-5 shrink-0 text-wait" />}
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-txt-3" style={{ fontSize: '0.76rem' }}><StageDot stage={g.stage} size={6} />条件 <span className="num">{i + 1}</span></span>
              <span className="block font-semibold text-txt" style={{ fontSize: '0.9rem' }}>{g.label}</span>
              <span className={`block ${g.ok ? 'text-txt-3' : 'text-wait'}`} style={{ fontSize: '0.8rem' }}>{g.detail}</span>
            </span>
          </a>
        </li>)}
      </ol>
    </section>

    <div className="grid gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      <div className="min-w-0 space-y-4">
        <section className="panel" id="risks">
          <div className="panel-head">
            <div><h3 className="flex items-center gap-2"><ShieldAlert className="h-5 w-5" style={{ color: 'var(--dlv)' }} />交付风险</h3><p>后端每次汇总时按当前变更与设计状态识别</p></div>
            <span className="text-txt-2" style={{ fontSize: '0.86rem' }}>待评审 <b className="num text-txt" style={{ fontSize: '1.05rem' }}>{pendingRisks}</b></span>
          </div>
          <div className="space-y-3 p-4">
            {!risks.length ? <Empty title="当前没有识别到交付风险">风险来自未确认的变更、未闭环的设计问题以及供电、热管理等关键规格变化。</Empty>
              : risks.map((r) => <RiskCard key={r.id} risk={r} onDecision={async (decision, role, comment) => { await api.decideRisk(r.id, { decision, reviewer_role: role, comment }); notify(`「${r.title}」${decision === 'approved' ? '已确认' : decision === 'rejected' ? '已驳回' : '已恢复为待确认'}`); await refresh() }} />)}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><div><h3>交付资料</h3><p>生效资料随设备交付，归档资料仅作历史留存</p></div></div>
          <div className="grid gap-0 sm:grid-cols-2">
            {([['active', '生效中', summary?.documents_bundle.active ?? []], ['archived', '已归档作废', summary?.documents_bundle.archived ?? []]] as const).map(([k, label, docs]) =>
              <div key={k} className="min-w-0 border-[var(--line-2)] p-4 first:border-b sm:first:border-b-0 sm:first:border-r">
                <h4 className="m-0 mb-2 flex items-center justify-between font-semibold text-txt-2" style={{ fontSize: '0.84rem' }}>{label}<span className="num">{docs.length}</span></h4>
                {docs.length === 0 ? <p className="m-0 text-txt-3" style={{ fontSize: '0.84rem' }}>无</p> :
                  <ul className="m-0 list-none space-y-1 p-0">{docs.map((doc) => <li key={doc.id} className={`flex items-center gap-1.5 truncate ${k === 'archived' ? 'text-txt-3 line-through decoration-txt-3/50' : 'text-txt'}`} style={{ fontSize: '0.86rem' }} title={doc.filename}><FileText className="h-3.5 w-3.5 shrink-0 text-txt-3" /><span className="truncate">{doc.filename}</span><span className="shrink-0 text-txt-3 no-underline" style={{ fontSize: '0.76rem' }}>{docTypeLabel(doc.doc_type)}</span></li>)}</ul>}
              </div>)}
          </div>
        </section>
      </div>

      {/* Checklist */}
      <section className="panel min-w-0 self-start" id="checklist">
        <div className="panel-head">
          <div><h3>FAT / SAT 出厂验收清单</h3><p>{checklist.length ? <>已勾选 <b className="num text-txt">{checked}/{checklist.length}</b>，勾选状态实时保存并记录验收人</> : '根据生效需求、变更、设计整改项和工艺手册生成'}</p></div>
          <div className="flex flex-wrap gap-2">
            {checklist.length ? <button className="btn-secondary" onClick={() => void generate(true)} disabled={!!busy} title="删除未勾选项并按当前数据重新生成，已勾选项保留">{busy === 'generate' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}按当前数据重建</button>
              : <button className="btn-primary" onClick={() => void generate(false)} disabled={!!busy || !d.latestVersion}>{busy === 'generate' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}生成验收清单</button>}
          </div>
        </div>
        {checklist.length > 0 && <>
          <div className="grid grid-cols-2 border-b border-[var(--line-2)] sm:grid-cols-4">
            {CATEGORIES.map((c) => {
              const all = checklist.filter((i) => i.category === c.key)
              const done = all.filter(isChecked).length
              const active = filter === c.key
              return <button key={c.key} onClick={() => setFilter(active ? 'all' : c.key)} aria-pressed={active} className={`border-r border-[var(--line-2)] px-3 py-2 text-left last:border-r-0 ${active ? 'bg-[#f3f6f9] shadow-[inset_0_-2px_0_var(--ink)]' : 'hover:bg-[#f8fafb]'}`}>
                <span className="flex items-center gap-1.5 font-semibold text-txt-2" style={{ fontSize: '0.8rem' }}><StageDot stage={c.stage} size={6} />{c.label}</span>
                <span className="num font-semibold text-txt" style={{ fontSize: '1.2rem' }}>{done}<span className="text-txt-3">/{all.length}</span></span>
                <span className="mt-1 block h-1 overflow-hidden rounded-sm bg-paper-2"><span className="block h-full" style={{ width: all.length ? `${(done / all.length) * 100}%` : 0, background: 'var(--ok)' }} /></span>
              </button>
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line-2)] px-4 py-2" style={{ fontSize: '0.86rem' }}>
            <span className="text-txt-2">{filter === 'all' ? '全部分类' : CATEGORIES.find((c) => c.key === filter)?.label}，显示 <span className="num">{visible.length}</span> 项</span>
            {filter !== 'all' && <button className="btn-ghost btn-sm" onClick={() => setFilter('all')}>显示全部</button>}
            <label className="inline-flex items-center gap-1.5 text-txt-2"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} className="h-4 w-4 accent-[var(--ink)]" />隐藏已勾选</label>
            <label className="ml-auto inline-flex items-center gap-1.5 text-txt-2">验收人<input className="control w-32" style={{ height: '1.95rem' }} value={inspector} onChange={(e) => setInspector(e.target.value)} /></label>
          </div>
        </>}
        <div className="max-h-[calc(100vh-14rem)] overflow-y-auto">
          {!checklist.length ? <div className="p-4"><Empty title="尚未生成验收清单">{d.latestVersion ? `将根据需求 ${d.latestVersion.version_label} 及其变更、最新设计比对和生效工艺手册生成。` : '需要先生成需求版本。'}</Empty></div>
            : visible.length === 0 ? <div className="p-4"><Empty title="这一组已全部勾选" /></div>
              : <ul className="m-0 list-none p-0">{visible.map((item) => <CheckRow key={item.id} item={item} saving={savingItem === item.id} onToggle={(next) => void toggle(item, next)} />)}</ul>}
        </div>
      </section>
    </div>

    {preview !== null && <ReportPreview text={preview} onClose={() => setPreview(null)} onDownload={() => void download('markdown')} />}
  </div>
}

function RiskCard({ risk, onDecision }: { risk: DeliveryRisk; onDecision: (d: DecisionStatus, role: string, comment: string) => Promise<void> }) {
  const sev = risk.severity === 'high' ? 'var(--bad)' : risk.severity === 'medium' ? 'var(--wait)' : 'var(--txt-3)'
  return <article data-focus={`risk-${risk.id}`} className="relative rounded border border-paper-line bg-white pl-1">
    <span className="absolute inset-y-0 left-0 w-1 rounded-l" style={{ background: sev }} />
    <div className="px-3.5 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="m-0 font-bold text-txt" style={{ fontSize: '1rem' }}>{risk.title}</h4>
        <span className="font-semibold" style={{ color: sev, fontSize: '0.8rem' }}>{formatEnumLabel(risk.severity)}</span>
        <span className="ml-auto"><DecisionChip status={risk.decision_status} /></span>
      </div>
      <p className="m-0 mt-1 text-txt" style={{ fontSize: '0.9rem' }}>{risk.description}</p>
      <p className="m-0 mt-1 text-txt-2" style={{ fontSize: '0.86rem' }}><b className="font-semibold text-txt-2">缓解措施：</b>{risk.mitigation}</p>
      <p className="m-0 mt-1 text-txt-3" style={{ fontSize: '0.78rem' }}>依据：{risk.source_ref}</p>
    </div>
    <div className="px-3.5 pb-3"><AiDecisionGuard item={risk} role="交付项目经理" onDecision={onDecision} /></div>
  </article>
}

function CheckRow({ item, saving, onToggle }: { item: ChecklistItem; saving: boolean; onToggle: (next: boolean) => void }) {
  const done = isChecked(item)
  const cat = CATEGORIES.find((c) => c.key === item.category)
  return <li data-focus={`item-${item.id}`} className={`border-b border-[var(--line-2)] last:border-b-0 ${done ? 'bg-[#fafcfb]' : ''}`}>
    <label className="grid cursor-pointer grid-cols-[1.4rem_minmax(0,1fr)] gap-2.5 px-4 py-2.5 hover:bg-[#f8fafb]">
      <span className="pt-0.5">{saving ? <Loader2 className="h-[18px] w-[18px] animate-spin text-txt-3" /> : <input type="checkbox" checked={done} onChange={(e) => onToggle(e.target.checked)} className="h-[18px] w-[18px] cursor-pointer accent-[var(--ok)]" />}</span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className={`font-semibold ${done ? 'text-txt-3' : 'text-txt'}`} style={{ fontSize: '0.92rem' }}>{item.title}</span>
          {cat && <span className="inline-flex items-center gap-1 text-txt-3" style={{ fontSize: '0.74rem' }}><StageDot stage={cat.stage} size={6} />{cat.label}</span>}
        </span>
        <span className={`mt-0.5 block break-words ${done ? 'text-txt-3' : 'text-txt-2'}`} style={{ fontSize: '0.84rem' }}>{item.criteria}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-txt-3" style={{ fontSize: '0.76rem' }}>
          <span>来源：{item.source_ref}</span>
          {done && item.checked_by && <span className="text-ok">{item.checked_by} 于 <span className="num">{fmtTime(item.checked_at)}</span> 勾选</span>}
        </span>
      </span>
    </label>
  </li>
}

function ReportPreview({ text, onClose, onDownload }: { text: string; onClose: () => void; onDownload: () => void }) {
  const [copied, setCopied] = useState('')
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4" role="dialog" aria-modal="true" aria-labelledby="report-title" onClick={onClose}>
    <div className="flex h-[min(86vh,800px)] w-full max-w-4xl flex-col overflow-hidden rounded-md bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between border-b border-paper-line px-5 py-3">
        <h3 id="report-title" className="m-0 font-bold" style={{ fontSize: '1.1rem' }}>交付验收报告预览</h3>
        <button className="btn-icon" onClick={onClose} aria-label="关闭预览"><X className="h-5 w-5" /></button>
      </div>
      <pre className="m-0 flex-1 overflow-auto whitespace-pre-wrap bg-[#f7f9fb] p-5 text-txt" style={{ fontSize: '0.86rem', lineHeight: 1.7, fontFamily: 'inherit' }}>{text}</pre>
      <div className="flex items-center justify-end gap-2 border-t border-paper-line px-5 py-3">
        <span className="mr-auto text-ok" style={{ fontSize: '0.84rem' }}>{copied}</span>
        <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied('已复制到剪贴板'), () => setCopied('复制失败，请手动选择文本'))}><Copy className="h-4 w-4" />复制</button>
        <button className="btn-secondary" onClick={onDownload}><Download className="h-4 w-4" />下载 Markdown</button>
        <button className="btn-primary" onClick={onClose}>关闭</button>
      </div>
    </div>
  </div>
}

