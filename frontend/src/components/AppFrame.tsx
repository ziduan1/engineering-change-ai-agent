import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Database, FilePlus2, FolderPlus, LayoutGrid, Library, Maximize2, Minimize2, RefreshCw, RotateCcw, Upload } from 'lucide-react'
import type { EngineMode, Project } from '../types'
import { href, type ViewKey } from '../lib/router'
import { STAGES, type StageState } from '../lib/derive'
import { EngineBadge } from './ui'

interface AppFrameProps {
  projects: Project[]
  projectId: number
  onProjectChange: (id: number) => void
  onCreateProject: () => void
  engineMode?: EngineMode
  view: ViewKey
  stages?: Record<string, StageState>
  docCounts: { active: number; archived: number }
  onUpload: () => void
  onImport: (reset: boolean) => void
  onOpenKnowledge: () => void
  present: boolean
  onTogglePresent: () => void
  loading: boolean
  onRefresh: () => void
}

export default function AppFrame(props: AppFrameProps) {
  const { projects, projectId, onProjectChange, onCreateProject, engineMode, view, stages, docCounts, onUpload, onImport, onOpenKnowledge, present, onTogglePresent, loading, onRefresh } = props
  const [importOpen, setImportOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!importOpen) return
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setImportOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setImportOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [importOpen])

  return <header className="sticky top-0 z-30 bg-ink text-white shadow-[0_1px_0_#24405f]">
    {/* Frame bar: identity, project scope, engine, knowledge actions */}
    <div className="mx-auto flex max-w-[1880px] flex-wrap items-center gap-x-3 gap-y-2 px-5 py-2">
      <a href={href('overview')} className="flex min-w-0 items-center gap-3 no-underline">
        <Mark />
        <span className="min-w-0">
          <span className="block max-w-[15rem] truncate font-bold tracking-wide text-white 2xl:max-w-none" style={{ fontSize: '1.02rem' }} title="端到端定制智能装备项目协同 AI Agent">端到端定制智能装备项目协同 AI Agent</span>
          <span className="hidden truncate text-[#8fa6bf] present-hide 2xl:block" style={{ fontSize: '0.76rem' }}>需求、设计、装配、交付四阶段协同，AI 建议须经工程师确认</span>
        </span>
      </a>

      <div className="flex items-center gap-1.5">
        <label htmlFor="project-switcher" className="text-[#8fa6bf]" style={{ fontSize: '0.8rem' }}>项目</label>
        <select id="project-switcher" value={projectId} onChange={(e) => onProjectChange(Number(e.target.value))}
          className="h-9 max-w-[13rem] rounded border 2xl:max-w-[17rem] border-ink-line bg-ink-2 px-2.5 text-[#e8f0f8] outline-none focus:border-agent" style={{ fontSize: '0.92rem' }}>
          <option value={0} disabled>选择项目</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button onClick={onCreateProject} className="btn-frame btn-sm" title="新建项目" aria-label="新建项目"><FolderPlus className="h-4 w-4" /><span className="hidden 2xl:inline">新建</span></button>
      </div>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <EngineBadge mode={engineMode} dark />
        <button onClick={onRefresh} className="btn-frame btn-sm" title="重新读取项目状态" aria-label="刷新"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
        <button onClick={onUpload} disabled={!projectId} className="btn btn-sm border-agent bg-agent font-bold text-ink hover:bg-[#3fc6da]"><Upload className="h-4 w-4" />上传文档</button>
        <div ref={menuRef} className="relative">
          <button aria-expanded={importOpen} aria-haspopup="menu" disabled={!projectId} onClick={() => setImportOpen((o) => !o)} className="btn-frame btn-sm"><Database className="h-4 w-4" />导入 data<ChevronDown className="h-3.5 w-3.5" /></button>
          {importOpen && <div role="menu" className="absolute right-0 top-full z-50 mt-1.5 w-60 rounded border border-ink-line bg-ink-2 p-1 shadow-xl">
            <button role="menuitem" onClick={() => { setImportOpen(false); onImport(false) }} className="flex w-full items-start gap-2 rounded-sm px-3 py-2 text-left text-[#dbe6f2] hover:bg-ink-3" style={{ fontSize: '0.86rem' }}><FilePlus2 className="mt-0.5 h-4 w-4" /><span>常规导入<span className="block text-[#8fa6bf]" style={{ fontSize: '0.76rem' }}>已存在的同内容文档跳过</span></span></button>
            <button role="menuitem" onClick={() => { setImportOpen(false); onImport(true) }} className="flex w-full items-start gap-2 rounded-sm px-3 py-2 text-left text-[#f1cd75] hover:bg-ink-3" style={{ fontSize: '0.86rem' }}><RotateCcw className="mt-0.5 h-4 w-4" /><span>清空重置并导入<span className="block text-[#8fa6bf]" style={{ fontSize: '0.76rem' }}>清除本项目的版本、问答、清单与风险</span></span></button>
          </div>}
        </div>
        <button onClick={onOpenKnowledge} disabled={!projectId} className="btn-frame btn-sm" title="版本管理 + 知识库维护（K）"><Library className="h-4 w-4" />版本与知识库<span className="num rounded-sm bg-ink-3 px-1.5 text-[#bfe9f0]">{docCounts.active}<span className="text-[#6f86a0]">/</span>{docCounts.archived}</span></button>
        <button onClick={onTogglePresent} aria-pressed={present} className={`btn-frame btn-sm ${present ? 'border-agent text-agent' : ''}`} title="演示模式（P）：放大字号、精简辅助说明">{present ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}演示</button>
      </div>
    </div>

    {/* Routing rail: the command center plus the four stations, each with its live state */}
    <nav aria-label="评审台与完整工作台" className="border-t border-ink-line bg-[#09121f]">
      <ol className="mx-auto flex max-w-[1880px] items-stretch overflow-x-auto px-3">
        <li className="flex shrink-0">
          <a href={href('overview')} aria-current={view === 'overview' ? 'page' : undefined}
            className={`relative flex items-center gap-2 px-4 py-2.5 no-underline transition-colors ${view === 'overview' ? 'text-white' : 'text-[#8fa6bf] hover:text-white'}`}>
            <LayoutGrid className="h-4 w-4" /><span className="font-bold" style={{ fontSize: '0.95rem' }}>变更评审台</span><kbd className="num hidden rounded-sm border border-ink-line px-1 text-[#6f86a0] xl:inline" style={{ fontSize: '0.7rem' }}>0</kbd>
            {view === 'overview' && <span className="absolute inset-x-3 bottom-0 h-[3px] bg-agent" />}
          </a>
        </li>
        {STAGES.map((s) => {
          const st = stages?.[s.key]
          const active = view === s.key
          return <li key={s.key} className="flex min-w-[13.5rem] flex-1 items-stretch">
            <span aria-hidden className="flex items-center px-1 text-[#35506f]">
              <svg width="22" height="10" viewBox="0 0 22 10"><path d="M0 5h18M14 1l5 4-5 4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
            </span>
            <a href={href(s.key)} aria-current={active ? 'page' : undefined}
              className={`relative flex flex-1 items-center gap-2.5 rounded-sm px-3 py-2 no-underline transition-colors ${active ? 'bg-white/[0.06] text-white' : 'text-[#9fb3c8] hover:bg-white/[0.03] hover:text-white'}`}>
              <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-sm font-bold text-ink" style={{ background: s.color, fontSize: '0.9rem' }}>{s.index}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="font-bold" style={{ fontSize: '0.95rem' }}>{s.name}</span>
                  {st && <RailState state={st} />}
                </span>
                <span className="block truncate text-[#6f86a0] present-hide" style={{ fontSize: '0.74rem' }}>{s.role.split('｜')[1]}</span>
              </span>
              {active && <span className="absolute inset-x-3 bottom-0 h-[3px]" style={{ background: s.color }} />}
            </a>
          </li>
        })}
      </ol>
    </nav>
  </header>
}

function RailState({ state }: { state: StageState }) {
  if (state.status === 'blocked') return <span className="text-[#6f86a0]" style={{ fontSize: '0.76rem' }}>等待上游</span>
  if (state.pending > 0) return <span className="num rounded-sm bg-[#e5b544]/15 px-1.5 font-semibold text-[#f1cd75]" style={{ fontSize: '0.8rem' }} title={`${state.pending} ${state.pendingLabel}`}>待办 {state.pending}</span>
  if (state.status === 'todo') return <span className="text-[#7fdcea]" style={{ fontSize: '0.76rem' }}>待处理</span>
  return <span className="text-[#7fe0a6]" style={{ fontSize: '0.76rem' }}>已就绪</span>
}

/** Product mark: four stations on one routed line. */
function Mark() {
  return <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden className="shrink-0">
    <rect x="0.5" y="0.5" width="33" height="33" rx="5" fill="#12223a" stroke="#24405f" />
    <path d="M6 22 L13 22 L13 12 L21 12 L21 22 L28 22" fill="none" stroke="#18b4cc" strokeWidth="1.6" />
    <rect x="4" y="20" width="4" height="4" fill="#3c6df0" />
    <rect x="11" y="10" width="4" height="4" fill="#8a5cf5" />
    <rect x="19" y="10" width="4" height="4" fill="#12a08a" />
    <rect x="26" y="20" width="4" height="4" fill="#e8820f" />
  </svg>
}
