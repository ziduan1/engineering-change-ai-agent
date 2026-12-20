import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Database, Info, Layers, Loader2, Scale, Upload } from 'lucide-react'
import { api } from '../api/client'
import type { DocumentRecord, Project } from '../types'
import { useProjectData } from '../lib/projectData'
import { derive, type QueueItem, type StageKey } from '../lib/derive'
import { href } from '../lib/router'
import { buildCase, parseCount, plainMd, ROLE_KEYS, sectionText, type ChangeCase, type RoleKey } from '../lib/changeDesk'
import { resolveArt, useDocContents, type ArtResolution, type PartBinding } from '../equipment/binding'
import { ART_CHOICE_KEY, PROFILES, type ArtChoice, type PartDef } from '../equipment/profiles'
import DroneDockArt, { DOCK_ANCHORS, DOCK_VIEWBOX, type ArtMode, type BayFacts, type PartState } from '../equipment/DroneDockArt'
import { ErrorLine } from '../components/ui'
import { AgentQueue, ChangeRouting, EvidenceChain, RoutingBoard, StationDetail } from './CommandCenter'
import { requirementEvidence } from '../lib/requirementEvidence'
import { EvidencePanel } from '../components/desk/EvidencePanel'
import { SourceCompare } from '../components/desk/SourceCompare'
import { ROLE_META, STATE_WORD, designValue, nextAction, partState, questionFor } from '../components/desk/model'

export const DESK_RETURN_KEY = 'liangyi.deskReturn'
const OPEN_KEY = 'liangyi.desk.open'

interface ReviewDeskProps {
  project?: Project
  projects: Project[]
  params: URLSearchParams
  onImport: (reset: boolean) => void
  onUpload: () => void
  onOpenKnowledge: () => void
  onSwitchProject: (id: number) => void
  notify: (text: string, tone?: 'ok' | 'bad') => void
}

/** Writes desk state into the hash. Selections push history entries; the overlay toggle replaces the entry. */
function useDeskNav(projectId: number, params: URLSearchParams) {
  return useCallback((patch: Record<string, string | number | undefined>, replace = false) => {
    // The URL's project wins; App syncs projectId from it, so the desk never rewrites p to an older value.
    const next: Record<string, string | number | undefined> = { p: params.get('p') || projectId }
    params.forEach((v, k) => { if (k !== 'p') next[k] = v })
    Object.assign(next, patch)
    const target = href('overview', next)
    if (target === window.location.hash) return
    if (replace) { window.history.replaceState(null, '', target); window.dispatchEvent(new HashChangeEvent('hashchange')) } else window.location.hash = target
  }, [projectId, params])
}

export default function ReviewDesk({ project, projects, params, onImport, onUpload, onOpenKnowledge, onSwitchProject, notify }: ReviewDeskProps) {
  const { data, ready, loading, error, refresh, projectId } = useProjectData()
  const d = useMemo(() => derive(data), [data])
  const nav = useDeskNav(projectId, params)
  const [busy, setBusy] = useState('')
  const [artChoice, setArtChoice] = useState<ArtChoice>('auto')
  useEffect(() => { setArtChoice((window.localStorage.getItem(ART_CHOICE_KEY(projectId)) as ArtChoice | null) ?? 'auto') }, [projectId])

  // Keep the project in the URL so back/forward and shared links restore it. Only a missing or unknown p is filled in.
  useEffect(() => {
    const p = Number(params.get('p'))
    if (!projectId || (p && projects.some((x) => x.id === p))) return
    window.history.replaceState(null, '', href('overview', { ...Object.fromEntries(params), p: projectId }))
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }, [projectId, params, projects])

  const { contents, error: contentError } = useDocContents(projectId, ready ? data.documents : [])

  // Changes of the newest requirement version are featured; every change stays reachable.
  const allChanges = data.changes
  const requested = Number(params.get('change')) || 0
  const requestedChange = allChanges.find((c) => c.id === requested && c.project_id === projectId)
  const scopeVersionId = requestedChange?.to_version_id ?? d.latestVersion?.id
  const scopeChanges = allChanges.filter((c) => c.to_version_id === scopeVersionId)
  const art: ArtResolution = useMemo(() => ready ? resolveArt(artChoice, data.documents, contents, scopeChanges) : { state: 'loading' },
    [ready, artChoice, data.documents, contents, scopeVersionId, allChanges])
  const bindings: PartBinding[] = art.state === 'on' ? art.match.bindings : []
  const change = requestedChange ?? bindings[0]?.change ?? d.latestChanges[0] ?? allChanges.at(-1)
  const c: ChangeCase | undefined = useMemo(() => change ? buildCase(change, data) : undefined, [change, data])
  const binding = bindings.find((b) => b.change.id === change?.id)
  const role: RoleKey = (ROLE_KEYS as string[]).includes(params.get('role') ?? '') ? params.get('role') as RoleKey : 'design'
  const mode: ArtMode = params.get('view') === 'existing' ? 'existing' : 'proposed'
  const comparing = params.get('compare') === '1'

  // Remember where the desk was, so a workbench can offer the way back.
  useEffect(() => {
    if (!c) return
    window.sessionStorage.setItem(DESK_RETURN_KEY, JSON.stringify({ hash: window.location.hash, label: `${c.change.label} · ${ROLE_META[role].name}视角`, projectId }))
  }, [c, role, projectId, params])

  const boundCases = useMemo(() => new Map(bindings.map((b) => [b.change.id, b.change.id === c?.change.id && c ? c : buildCase(b.change, data)])), [bindings, c, data])
  const caseFor = useCallback((b: PartBinding) => boundCases.get(b.change.id) ?? buildCase(b.change, data), [boundCases, data])
  const sectionOf = useCallback((x: ChangeCase) => {
    const doc = x.design.state !== 'unavailable' ? x.design.designDoc : undefined
    const f = x.design.state === 'current' || x.design.state === 'stale' ? x.design.finding : undefined
    return f && doc ? sectionText(contents?.[doc.id], f.design_section) : undefined
  }, [contents])
  const designSection = c ? sectionOf(c) : undefined
  const designDocs = d.activeDocs.filter((x) => x.doc_type === 'design_doc')

  const next = c ? nextAction(c, {
    hasDesignDoc: designDocs.length > 0,
    designHref: designDocs.length ? href('design', { doc: designDocs[0].id }) : undefined,
    checklistEmpty: data.checklist.length === 0,
    deliveryHref: c.checks.find((i) => !Number(i.checked)) ? href('delivery', { item: c.checks.find((i) => !Number(i.checked))!.id }) : href('delivery'),
  }) : undefined

  const generate = useCallback(async () => {
    setBusy('gen')
    try { const r = await api.generateChecklist(projectId, false); notify(`已生成 ${r.count} 项出厂验收清单`); await refresh() } catch (e) { notify(e instanceof Error ? e.message : '验收清单生成失败', 'bad') } finally { setBusy('') }
  }, [projectId, notify, refresh])

  async function runCommand(item: QueueItem) {
    if (item.command === 'import') return onImport(false)
    if (item.command === 'upload') return onUpload()
    if (item.command === 'open-knowledge') return onOpenKnowledge()
    if (item.command === 'generate-checklist') { setBusy(item.id); await generate(); setBusy('') }
  }

  // Desk shortcuts: V toggles the overlay, C opens the comparison, [ and ] step through featured changes.
  const featured = bindings.length ? bindings.map((b) => b.change) : d.latestChanges
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !c) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (document.querySelector('[aria-modal="true"]')) return
      const k = e.key.toLowerCase()
      if (k === 'v' && art.state === 'on') nav({ view: mode === 'proposed' ? 'existing' : undefined }, true)
      else if (k === 'c') nav({ compare: 1 })
      else if (e.key === '[' || e.key === ']') {
        const i = featured.findIndex((x) => x.id === c.change.id)
        const to = featured[(i + (e.key === ']' ? 1 : -1) + featured.length) % featured.length]
        if (to) nav({ change: to.id })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [c, art.state, mode, featured, nav])

  if (!ready && error) return <div className="mx-auto max-w-[1880px] p-5"><ErrorLine message={`无法读取项目状态：${error}。请确认后端服务已启动。`} onRetry={() => void refresh()} /></div>
  if (!ready) return <div className="mx-auto flex max-w-[1880px] items-center gap-2 p-8 text-txt-2" role="status"><Loader2 className="h-5 w-5 animate-spin" />正在读取项目记录</div>

  if (!data.documents.length) return <EmptyDesk project={project} projects={projects} projectId={projectId} onImport={onImport} onUpload={onUpload} onSwitchProject={onSwitchProject} />

  return <div className="desk mx-auto max-w-[1880px] px-5 pb-10 pt-3">
    {error && <div className="mb-2"><ErrorLine message={`刷新失败，显示的是上次读取的状态：${error}`} onRetry={() => void refresh()} /></div>}

    {!c ? <NoChanges d={d} /> : <>
      <DeskHeading project={project} c={c} part={binding?.part} art={art} featured={featured} bindings={bindings} allChanges={allChanges} versions={data.versions} loading={loading}
        onPick={(id) => nav({ change: id })} />

      <div className="desk-main">
        <DrawingPanel c={c} art={art} mode={mode} bindings={bindings} selected={binding?.part.id} designSection={designSection} contentError={contentError} caseFor={caseFor} sectionOf={sectionOf}
          documents={data.documents} contents={contents} artChoice={artChoice}
          onMode={(m) => nav({ view: m === 'existing' ? 'existing' : undefined }, true)}
          onPart={(b) => nav({ change: b.change.id })}
          onCompare={() => nav({ compare: 1 })}
          onArtChoice={(choice) => { setArtChoice(choice); window.localStorage.setItem(ART_CHOICE_KEY(projectId), choice) }} />
        <EvidencePanel c={c} role={role} onRole={(r) => nav({ role: r })} next={next!} part={binding?.part} designSection={designSection}
          documents={data.documents} contents={contents} onCompare={() => nav({ compare: 1 })} onChanged={refresh} onGenerate={() => void generate()} generating={busy === 'gen'} notify={notify} />
      </div>
    </>}

    <Disclosures d={d} documents={data.documents} engineMode={data.health?.engine_mode} busy={busy} onCommand={runCommand} onOpenKnowledge={onOpenKnowledge}
      selectedChange={c?.change.id} onSelectChange={(id) => { nav({ change: id }); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />

    {comparing && c && <SourceCompare c={c} contents={contents} documents={data.documents} onClose={() => nav({ compare: undefined }, true)} />}
  </div>
}

/* ------------------------------------------------------------------------------------------------ */

function DeskHeading({ project, c, part, art, featured, bindings, allChanges, versions, loading, onPick }: {
  project?: Project; c: ChangeCase; part?: PartDef; art: ArtResolution; featured: ChangeCase['change'][]; bindings: PartBinding[]
  allChanges: ChangeCase['change'][]; versions: { id: number; version_label: string }[]; loading: boolean; onPick: (id: number) => void
}) {
  const others = allChanges.filter((x) => !featured.some((f) => f.id === x.id))
  const label = (id: number) => versions.find((v) => v.id === id)?.version_label ?? `#${id}`
  return <div className="desk-heading">
    <div className="min-w-0 flex-1">
      <p className="m-0 flex flex-wrap items-center gap-x-2 text-txt-2" style={{ fontSize: '0.86rem' }}>
        <span className="font-semibold text-txt">{project?.name ?? '项目'}</span>
        {art.state === 'on' && <span>{art.match.profile.name}</span>}
        <span>需求 {c.fromVersion?.version_label ?? '—'} → {c.toVersion?.version_label ?? '—'}</span>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="正在刷新" />}
      </p>
      <h1 className="desk-question">{questionFor(c, part)}</h1>
    </div>
    <div className="change-picker" role="group" aria-label="选择变更">
      {featured.map((x) => {
        const b = bindings.find((y) => y.change.id === x.id)
        const active = x.id === c.change.id
        return <button key={x.id} type="button" aria-pressed={active} onClick={() => onPick(x.id)} className="change-chip" title={`${x.label}：${x.old_value || '无'} → ${x.new_value || '移除'}`}>
          {b ? b.part.name : x.label}
        </button>
      })}
      <label className="sr-only" htmlFor="all-changes">全部变更</label>
      <select id="all-changes" className="change-select" value={featured.some((f) => f.id === c.change.id) ? '' : c.change.id} onChange={(e) => { if (e.target.value) onPick(Number(e.target.value)) }}>
        <option value="">全部变更（{allChanges.length}）</option>
        {[...new Set(allChanges.map((x) => x.to_version_id))].map((vid) => <optgroup key={vid} label={`需求 ${label(vid)}`}>
          {allChanges.filter((x) => x.to_version_id === vid).map((x) => <option key={x.id} value={x.id}>{x.label}：{x.old_value || '无'} → {x.new_value || '移除'}{others.includes(x) ? '' : '（已在上方）'}</option>)}
        </optgroup>)}
      </select>
    </div>
  </div>
}

/* ------------------------------------------------------------------------------------------------ */

interface DrawingPanelProps {
  c: ChangeCase
  art: ArtResolution
  mode: ArtMode
  bindings: PartBinding[]
  selected?: string
  designSection?: string
  contentError: string
  documents: DocumentRecord[]
  contents: Record<number, string> | null
  artChoice: ArtChoice
  caseFor: (b: PartBinding) => ChangeCase
  sectionOf: (c: ChangeCase) => string | undefined
  onMode: (mode: ArtMode) => void
  onPart: (b: PartBinding) => void
  onCompare: () => void
  onArtChoice: (choice: ArtChoice) => void
}

function DrawingPanel(props: DrawingPanelProps) {
  const { c, art, mode, bindings, selected, designSection, caseFor, sectionOf, onMode, onPart, onCompare } = props
  const listRef = useRef<(HTMLButtonElement | null)[]>([])
  const designDoc = c.design.state !== 'unavailable' ? c.design.designDoc : undefined

  if (art.state !== 'on') return <section aria-label="原文对照" className="desk-art">
    <div className="desk-art-bar">
      <span className="flex items-center gap-2 font-semibold text-white"><Scale className="h-4 w-4 text-agent" />原文对照</span>
      <ArtChooser {...props} />
    </div>
    <InlineCompare c={c} art={art} onCompare={onCompare} designSection={designSection} contents={props.contents} />
  </section>

  const states: { id: string; state: PartState }[] = bindings.map((b) => ({ id: b.part.id, state: partState(caseFor(b)) }))
  const bayBinding = bindings.find((b) => b.part.kind === 'count')
  const bay: BayFacts = bayFacts(bayBinding, bayBinding ? caseFor(bayBinding) : c, sectionOf)
  const sel = bindings.find((b) => b.part.id === selected)
  const caption = sel ? captionFor(sel.part, c, mode, bay, bindings) : '这条变更没有对应到示意图上的部件，请在右侧和原文对照中核对。'

  function onListKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = bindings.findIndex((b) => b.part.id === selected)
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? Math.min(bindings.length - 1, i + 1) : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? Math.max(0, i - 1) : -1
    if (to < 0) return
    e.preventDefault(); onPart(bindings[to]); listRef.current[to]?.focus()
  }

  return <section aria-label="设备示意图" className="desk-art">
    <div className="desk-art-bar">
      <div className="art-toggle" role="group" aria-label="示意图图层">
        <button type="button" aria-pressed={mode === 'existing'} onClick={() => onMode('existing')}>现有设计</button>
        <button type="button" aria-pressed={mode === 'proposed'} onClick={() => onMode('proposed')}>变更要求</button>
      </div>
      <span className="art-sources">
        <span><i className="src-swatch src-existing" />现有设计：{designDoc ? `${designDoc.filename}${designDoc.version_label ? ` ${designDoc.version_label}` : ''}` : '无比对记录'}</span>
        <span><i className="src-swatch src-proposed" />变更要求：需求 {c.toVersion?.version_label ?? '—'}{c.toDoc ? `（${c.toDoc.filename}）` : ''}</span>
      </span>
    </div>

    <div className="art-stage">
      <div className="art-canvas">
        <DroneDockArt mode={mode} parts={states} selected={selected} bay={bay}
          title={`${art.match.profile.name}示意图（${mode === 'existing' ? '现有设计' : '变更要求'}）`}
          description={`文档示意，非实测几何。${bindings.map((b) => `${b.part.name}：${STATE_WORD[partState(caseFor(b))]}`).join('；')}。`} />
        {bindings.map((b) => {
          const [x, y] = DOCK_ANCHORS[b.part.id] ?? [0, 0]
          const st = partState(caseFor(b))
          const active = b.part.id === selected
          return <button key={b.part.id} type="button" className={`art-pin pin-${st} ${active ? 'is-active' : ''}`} style={{ left: `${(x / DOCK_VIEWBOX.w) * 100}%`, top: `${(y / DOCK_VIEWBOX.h) * 100}%` }}
            aria-pressed={active} aria-label={`${b.part.name}，${STATE_WORD[st]}`} tabIndex={-1} onClick={() => onPart(b)}>
            <StateGlyph state={st} /><span className="pin-text">{b.part.name}</span>
          </button>
        })}
      </div>
      <p className="art-caption" aria-live="polite"><Info className="h-4 w-4 shrink-0 text-agent" aria-hidden /><span>{caption}<span className="art-disclaimer">文档示意，非实测几何，不代表 CAD 干涉校核或放行结论。</span></span></p>
    </div>

    <div className="art-parts" role="group" aria-label="示意图部件（方向键切换）" onKeyDown={onListKey}>
      {bindings.map((b, i) => {
        const st = partState(caseFor(b))
        const active = b.part.id === selected
        return <button key={b.part.id} ref={(el) => { listRef.current[i] = el }} type="button" aria-pressed={active} tabIndex={active || (!selected && i === 0) ? 0 : -1}
          onClick={() => onPart(b)} className="part-btn">
          <StateGlyph state={st} /><span className="font-semibold">{b.part.name}</span><span className="part-state">{STATE_WORD[st]}</span>
        </button>
      })}
    </div>

    <div className="art-foot">
      <Legend />
      <ArtChooser {...props} />
    </div>
  </section>
}

/** Bay facts always come from the bay's own change and its bound design section, whichever change is selected. */
function bayFacts(b: PartBinding | undefined, bc: ChangeCase, sectionOf: (c: ChangeCase) => string | undefined): BayFacts {
  if (!b) return { travel: false }
  const section = sectionOf(bc)
  const zoneTerm = section ? b.part.neighbourTerms?.find((t) => section.includes(t)) : undefined
  return {
    existing: parseCount(designValue(bc)) ?? parseCount(bc.change.old_value),
    proposed: parseCount(bc.change.new_value),
    zoneTerm,
    travel: Boolean(section && b.part.travelTerms?.some((t) => section.includes(t))),
  }
}

function captionFor(part: PartDef, c: ChangeCase, mode: ArtMode, bay: BayFacts, bindings: PartBinding[]): string {
  const want = c.change.new_value || '无'
  const have = designValue(c)
  const st = partState(c)
  if (part.kind === 'count') {
    if (bay.existing && bay.proposed) {
      const extra = bay.proposed - bay.existing
      if (mode === 'existing') return `现有设计画出 ${bay.existing} 个位置${bay.zoneTerm ? `，旁边是原方案中的“${bay.zoneTerm}”` : ''}。`
      if (extra > 0) return `要求 ${bay.proposed} 个、现有设计 ${bay.existing} 个：琥珀色虚线是新增的 ${extra} 个位置${bay.zoneTerm ? `，落在原方案“${bay.zoneTerm}”所在区域` : ''}${bay.travel ? '；导轨上的虚线表示原行程没有覆盖到的部分' : ''}。`
      return `要求 ${bay.proposed} 个，现有设计 ${bay.existing} 个。`
    }
    return `要求 ${want}，现有设计 ${have}。示意图没有从记录中读到可比较的数量。`
  }
  if (part.kind === 'perimeter') return mode === 'existing' ? `密封周界按现有设计：${have}。` : `琥珀色虚线是需要复核的密封周界：要求 ${want}，现有设计 ${have}。`
  if (part.kind === 'module') {
    if (st === 'omission') return mode === 'existing' ? '现有设计没有这个模块；选中时用细虚线标出它应在的位置。' : `空心虚线框表示要求新增、方案中缺失的“${c.change.label}”。`
    return `要求 ${want}，现有设计 ${have}。`
  }
  // A spec part that shares the drawing with a missing module states that they are separate records.
  const moduleBinding = bindings.find((b) => b.part.kind === 'module' && b.change.id !== c.change.id)
  return `${part.name}：要求 ${want}，现有设计 ${have}。${moduleBinding && st === 'conflict' && part.id === 'climate' ? `这是规格冲突，和“${moduleBinding.part.name}”缺失是两条独立记录。` : ''}`
}

function StateGlyph({ state }: { state: PartState }) {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="shrink-0">
    {state === 'conflict' && <><rect x="1" y="1" width="12" height="12" rx="2" fill="#ffb35e" fillOpacity="0.25" stroke="#ffb35e" strokeWidth="1.6" strokeDasharray="3 1.5" /><path d="M3 11 11 3M1.5 7 7 1.5M7 12.5 12.5 7" stroke="#ffb35e" strokeWidth="1.4" /></>}
    {state === 'omission' && <rect x="1.5" y="1.5" width="11" height="11" rx="2" fill="none" stroke="#ffb35e" strokeWidth="1.6" strokeDasharray="2.5 2" />}
    {state === 'aligned' && <><circle cx="7" cy="7" r="6" fill="#1f9d55" /><path d="M4 7.2 6.1 9.2 10 4.8" stroke="#fff" strokeWidth="1.6" fill="none" /></>}
    {(state === 'stale' || state === 'unknown') && <circle cx="7" cy="7" r="5.5" fill="none" stroke="#9fb3c8" strokeWidth="1.6" strokeDasharray="1.5 2" />}
  </svg>
}

function Legend() {
  return <ul className="art-legend" aria-label="图例">
    <li><StateGlyph state="conflict" />琥珀斜线：变更要求，与方案冲突</li>
    <li><StateGlyph state="omission" />空心虚线：要求新增，方案缺失</li>
    <li><StateGlyph state="aligned" />已满足</li>
    <li><StateGlyph state="unknown" />未比对或比对过期</li>
  </ul>
}

function ArtChooser({ art, artChoice, onArtChoice, contentError }: DrawingPanelProps) {
  const [open, setOpen] = useState(false)
  const matches = art.state === 'loading' ? [] : art.matches
  const why = art.state === 'on' ? (art.chosen ? '已为本项目手动选择' : '依据项目资料自动匹配') : art.state === 'off' ? ({ user: '已为本项目关闭示意图', 'no-match': '项目资料未匹配到可用示意图', 'no-changes': '当前没有可展示的变更', 'invalid-choice': '所选示意图无法绑定到本项目记录' } as const)[art.reason] : '正在读取文档正文'
  return <div className="art-chooser">
    <button type="button" className="art-chooser-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Layers className="h-3.5 w-3.5" />{why}<ChevronDown className="h-3.5 w-3.5" /></button>
    {open && <div className="art-chooser-pop">
      <label className="block text-[#9fb3c8]" style={{ fontSize: '0.78rem' }} htmlFor="art-choice">本项目的示意图</label>
      <select id="art-choice" className="change-select mt-1 w-full" value={artChoice} onChange={(e) => onArtChoice(e.target.value)}>
        <option value="auto">自动匹配（依据项目资料）</option>
        {PROFILES.map((p) => <option key={p.id} value={p.id} disabled={!matches.some((m) => m.profile.id === p.id && m.ok)}>{p.name}</option>)}
        <option value="none">不使用示意图，只看原文对照</option>
      </select>
      {matches.map((m) => <div key={m.profile.id} className="mt-2 text-[#c8d6e5]" style={{ fontSize: '0.78rem' }}>
        <p className="m-0 font-semibold text-white">{m.profile.name}：{m.ok ? '匹配' : '不匹配'}</p>
        <ul className="m-0 mt-0.5 list-disc pl-4">
          {m.profile.vocabulary.map((group, i) => <li key={i}>{m.groups[i] ? `资料中“${m.groups[i]!.term}”出现 ${m.groups[i]!.count} 次（${m.groups[i]!.docs.length} 份文档）` : `资料中未出现“${group.join('/')}”`}</li>)}
          <li>可绑定的变更 {m.bindings.length} 条{m.bindings.length ? `：${m.bindings.map((b) => b.part.name).join('、')}` : ''}（至少需要 {m.profile.minBoundParts} 条）</li>
        </ul>
      </div>)}
      {contentError && <p className="m-0 mt-2 text-[#f1cd75]" style={{ fontSize: '0.78rem' }}>{contentError}，匹配可能不完整。</p>}
    </div>}
  </div>
}

/** Fallback when no illustration applies: the requirement and the engineering source, side by side. */
function InlineCompare({ c, art, onCompare, designSection, contents }: { c: ChangeCase; art: ArtResolution; onCompare: () => void; designSection?: string; contents: Record<number, string> | null }) {
  const f = c.design.state === 'current' || c.design.state === 'stale' ? c.design.finding : undefined
  const designDoc = c.design.state !== 'unavailable' ? c.design.designDoc : undefined
  const after = requirementEvidence(c, contents, 'after')
  const before = requirementEvidence(c, contents, 'before')
  return <div className="flex flex-1 flex-col gap-3 p-4">
    {art.state === 'loading' ? <p className="m-0 flex items-center gap-2 text-[#9fb3c8]"><Loader2 className="h-4 w-4 animate-spin" />正在读取文档正文并核对示意图</p>
      : <p className="m-0 text-[#9fb3c8]" style={{ fontSize: '0.86rem' }}>这个项目没有可用的设备示意图，下面直接对照需求原文和工程原文。四个角色视角照常可用。</p>}
    <div className="grid flex-1 gap-3 md:grid-cols-2">
      <div className="inline-col">
        <p className="inline-col-h">客户需求 · 需求 {c.toVersion?.version_label ?? '—'}</p>
        <p className="m-0 font-bold text-white" style={{ fontSize: '1.15rem' }}>{c.change.new_value || '移除'}</p>
        <p className="m-0 text-[#8fa6bf]" style={{ fontSize: '0.78rem' }}>{c.toDoc?.filename}</p>
        <blockquote className="inline-quote">{after.status === 'located' && after.text ? plainMd(after.text) : '未定位到要求值的原文，请核对来源。'}</blockquote>
      </div>
      <div className="inline-col">
        <p className="inline-col-h">工程来源 · {designDoc ? `${designDoc.filename}${designDoc.version_label ? ` ${designDoc.version_label}` : ''}` : '尚无设计比对'}</p>
        <p className="m-0 font-bold text-white" style={{ fontSize: '1.15rem' }}>{f ? (f.finding_type === 'omission' ? '方案中未找到' : plainMd(f.design_value).slice(0, 40)) : c.change.old_value || '—'}</p>
        <p className="m-0 text-[#8fa6bf]" style={{ fontSize: '0.78rem' }}>{f ? `§ ${plainMd(f.design_section)}` : c.fromDoc ? `上一版需求：${c.fromDoc.filename}` : ''}</p>
        <blockquote className="inline-quote">{f ? plainMd(f.design_excerpt) : before.status === 'located' && before.text ? plainMd(before.text) : '没有可引用的工程原文'}</blockquote>
        {designSection && f && <p className="m-0 text-[#8fa6bf]" style={{ fontSize: '0.76rem' }}>同节全文可在原文对照中展开</p>}
      </div>
    </div>
    <button type="button" className="btn btn-sm self-start border-agent bg-agent font-bold text-ink hover:bg-[#3fc6da]" onClick={onCompare}><Scale className="h-4 w-4" />打开原文对照（高亮差异）</button>
  </div>
}

/* ------------------------------------------------------------------------------------------------ */

function NoChanges({ d }: { d: ReturnType<typeof derive> }) {
  const first = d.queue.find((q) => q.cta)
  return <section className="desk-heading">
    <div>
      <h1 className="desk-question">{d.latestVersion ? `需求 ${d.latestVersion.version_label} 相对上一版没有变更` : '还没有需求版本'}</h1>
      <p className="m-0 text-txt-2">{d.latestVersion ? '解析下一份变更纪要后，变更会出现在这里。' : '先从销售沟通记录提取需求基线，再解析变更纪要生成新版需求。'}</p>
      {first?.cta && <a className="btn-agent mt-2 no-underline" href={href(first.cta.view, first.cta.params)}>{first.title}</a>}
    </div>
  </section>
}

function EmptyDesk({ project, projects, projectId, onImport, onUpload, onSwitchProject }: { project?: Project; projects: Project[]; projectId: number; onImport: (reset: boolean) => void; onUpload: () => void; onSwitchProject: (id: number) => void }) {
  const [counts, setCounts] = useState<Record<number, number> | null>(null)
  useEffect(() => {
    let alive = true
    api.listDocuments().then((docs) => {
      if (!alive) return
      const map: Record<number, number> = {}
      docs.forEach((doc) => { map[doc.project_id] = (map[doc.project_id] ?? 0) + 1 })
      setCounts(map)
    }).catch(() => { if (alive) setCounts({}) })
    return () => { alive = false }
  }, [projectId])
  const withDocs = projects.filter((p) => p.id !== projectId && (counts?.[p.id] ?? 0) > 0)
  return <div className="mx-auto max-w-[1880px] px-5 pb-10 pt-4">
    <section className="board-grid overflow-hidden rounded-md border border-ink-line px-6 py-10 text-[#dbe6f2]">
      <div className="mx-auto max-w-3xl">
        <p className="m-0 text-[#8fa6bf]">{project?.name}</p>
        <h1 className="m-0 font-bold text-white" style={{ fontSize: '1.5rem' }}>这个项目还没有文档，评审台无从比对</h1>
        <p className="mt-2 text-[#9fb3c8]">上传客户需求、变更纪要、设计方案和工艺手册后，评审台会逐条展示变更，并在资料可以核实时配上设备示意图。不会自动往这个项目里写入任何示例数据。</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn border-agent bg-agent font-bold text-ink hover:bg-[#3fc6da]" onClick={onUpload}><Upload className="h-4 w-4" />上传文档</button>
          <button className="btn-frame" onClick={() => onImport(false)}><Database className="h-4 w-4" />把 data/ 目录导入这个项目</button>
        </div>
        <div className="mt-6 border-t border-ink-line pt-4">
          <p className="m-0 font-semibold text-white">或者查看已有资料的项目</p>
          {counts === null ? <p className="m-0 mt-1 text-[#8fa6bf]"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />读取项目列表</p>
            : withDocs.length ? <ul className="m-0 mt-2 list-none space-y-1.5 p-0">{withDocs.map((p) => <li key={p.id}>
              <button className="inline-flex items-center gap-1.5 text-[#7fdcea] hover:text-white" onClick={() => onSwitchProject(p.id)}><ChevronRight className="h-4 w-4" />{p.name}<span className="num text-[#8fa6bf]">（{counts[p.id]} 份文档）</span></button>
            </li>)}</ul> : <p className="m-0 mt-1 text-[#8fa6bf]">其他项目也还没有文档。</p>}
        </div>
      </div>
    </section>
  </div>
}

/* ------------------------------------------------------------------------------------------------ */

type PanelKey = 'matrix' | 'queue' | 'flow' | 'chain'

function Disclosures({ d, documents, engineMode, busy, onCommand, onOpenKnowledge, selectedChange, onSelectChange }: {
  d: ReturnType<typeof derive>; documents: DocumentRecord[]; engineMode?: 'llm' | 'local_engine'; busy: string; onCommand: (item: QueueItem) => void; onOpenKnowledge: () => void
  selectedChange?: number; onSelectChange: (id: number) => void
}) {
  const [open, setOpen] = useState<PanelKey[]>(() => { try { return JSON.parse(window.localStorage.getItem(OPEN_KEY) ?? '[]') as PanelKey[] } catch { return [] } })
  const [stage, setStage] = useState<StageKey>('sales')
  const toggle = (k: PanelKey) => setOpen((cur) => { const nextOpen = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]; window.localStorage.setItem(OPEN_KEY, JSON.stringify(nextOpen)); return nextOpen })
  const actionable = d.queue.filter((q) => q.kind !== 'info').length
  const rows: { key: PanelKey; title: string; meta: string; body: ReactNode }[] = [
    { key: 'matrix', title: '工程变更流转单', meta: `${d.threads.length} 条变更 × 五个环节`, body: <ChangeRouting d={d} onSelectChange={onSelectChange} selectedId={selectedChange} /> },
    { key: 'queue', title: 'Agent 下一步', meta: `${actionable} 项待办，规则建议`, body: <AgentQueue items={d.queue} engineMode={engineMode} onCommand={onCommand} busy={busy} /> },
    { key: 'flow', title: '四阶段流转与阶段详情', meta: `${(['sales', 'design', 'assembly', 'delivery'] as StageKey[]).filter((k) => d.stages[k].status === 'done').length}/4 个阶段已就绪`, body: <div className="space-y-4"><RoutingBoard d={d} selected={stage} onSelect={setStage} /><StationDetail state={d.stages[stage]} d={d} /></div> },
    { key: 'chain', title: '证据链', meta: `${documents.length} 份文档，生效 ${d.activeDocs.length}，归档 ${d.archivedDocs.length}`, body: <EvidenceChain d={d} documents={documents} onOpenKnowledge={onOpenKnowledge} /> },
  ]
  return <div className="mt-4 space-y-2">
    {rows.map((r) => {
      const isOpen = open.includes(r.key)
      return <section key={r.key} className="disclosure">
        <h2 className="m-0">
          <button type="button" aria-expanded={isOpen} aria-controls={`disc-${r.key}`} onClick={() => toggle(r.key)} className="disclosure-btn">
            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            <span className="font-bold text-txt">{r.title}</span><span className="text-txt-3" style={{ fontSize: '0.84rem' }}>{r.meta}</span>
          </button>
        </h2>
        {isOpen && <div id={`disc-${r.key}`} className="px-1 pb-2 pt-1">{r.body}</div>}
      </section>
    })}
  </div>
}
