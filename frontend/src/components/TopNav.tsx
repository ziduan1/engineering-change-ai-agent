import { useEffect, useRef, useState } from 'react'
import { Activity, Archive, ChevronDown, Database, FilePlus2, FolderPlus, Library, Sparkles, Upload, Workflow } from 'lucide-react'
import type { EngineMode, Project } from '../types'

export type WorkbenchKey = 'presales' | 'sales' | 'design' | 'assembly' | 'delivery'

interface NavBadge { label?: string; value?: string | number; tone?: 'cyan' | 'amber' | 'rose' | 'emerald' }
interface TopNavProps {
  projects: Project[]
  projectId: number
  onProjectChange: (projectId: number) => void
  onCreateProject: () => void
  activeView: WorkbenchKey
  onViewChange: (view: WorkbenchKey) => void
  engineMode: EngineMode
  badges?: Partial<Record<WorkbenchKey, NavBadge>>
  onUpload: () => void
  onImport: (reset: boolean) => void
  onOpenKnowledge: () => void
  documentCounts?: { active: number; archived: number }
}

const views: Array<{ key: WorkbenchKey; title: string; caption: string; icon: typeof Workflow }> = [
  { key: 'presales', title: 'AI 售前对接', caption: '产品选型与需求整理', icon: Sparkles },
  { key: 'sales', title: '销售', caption: '需求与变更', icon: Workflow },
  { key: 'design', title: '设计', caption: '方案比对', icon: Activity },
  { key: 'assembly', title: '装配', caption: '工艺问答 + 变更提醒', icon: Database },
  { key: 'delivery', title: '交付', caption: '资料汇总 + 验收清单', icon: Library },
]

export default function TopNav({ projects, projectId, onProjectChange, onCreateProject, activeView, onViewChange, engineMode, badges = {}, onUpload, onImport, onOpenKnowledge, documentCounts }: TopNavProps) {
  const [importOpen, setImportOpen] = useState(false)
  const importMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!importOpen) return
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!importMenuRef.current?.contains(event.target as Node)) setImportOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    return () => document.removeEventListener('mousedown', closeOnOutsideClick)
  }, [importOpen])

  return <header className="sticky top-0 z-30 shadow-lg shadow-slate-950/10">
    <div className="bg-slate-900 px-5 py-3 text-white"><div className="mx-auto flex max-w-[1800px] flex-wrap items-center gap-4"><div className="flex min-w-[260px] items-center gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-400/10"><Workflow className="h-5 w-5 text-cyan-300" /></div><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-300">Industrial control room</p><h1 className="text-sm font-bold tracking-wide">智能装备非标项目 AI 协同中台</h1></div></div><div className="flex items-center gap-2"><label className="sr-only" htmlFor="project-switcher">当前项目</label><select id="project-switcher" value={projectId} onChange={(event) => onProjectChange(Number(event.target.value))} className="max-w-[240px] rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 outline-none"><option value={0} disabled>选择项目</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select><button onClick={onCreateProject} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"><FolderPlus className="h-4 w-4" />新建项目</button></div><div className="ml-auto flex flex-wrap items-center justify-end gap-2"><span className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200"><span className={`h-2 w-2 rounded-full ${engineMode === 'llm' ? 'bg-emerald-400' : 'bg-cyan-400'}`} />{engineMode === 'llm' ? 'LLM 智能引擎' : '本地通用引擎'}</span><button onClick={onUpload} className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300"><Upload className="h-4 w-4" />上传文档</button><div ref={importMenuRef} className="relative"><button aria-expanded={importOpen} onClick={() => setImportOpen((open) => !open)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"><Database className="h-4 w-4" />导入 data <ChevronDown className="h-3.5 w-3.5" /></button><div className={`${importOpen ? 'visible opacity-100' : 'invisible opacity-0'} absolute right-0 top-full z-50 mt-2 w-44 rounded-lg border border-slate-700 bg-slate-800 p-1 shadow-xl transition`}><button onClick={() => { setImportOpen(false); onImport(false) }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-700"><FilePlus2 className="h-3.5 w-3.5" />常规导入</button><button onClick={() => { setImportOpen(false); onImport(true) }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs text-amber-200 hover:bg-slate-700"><Archive className="h-3.5 w-3.5" />清空重置并导入</button></div></div><button onClick={onOpenKnowledge} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"><Library className="h-4 w-4" />版本与知识库{documentCounts && <span className="rounded-full bg-slate-700 px-1.5 py-0.5 text-[10px]">{documentCounts.active}/{documentCounts.archived}</span>}</button></div></div></div>
    <nav className="border-t border-slate-800 bg-slate-950 px-5"><div className="mx-auto flex max-w-[1800px] items-stretch overflow-x-auto">{views.map((view, index) => { const Icon = view.icon; const badge = badges[view.key]; return <div key={view.key} className="flex min-w-[220px] flex-1 items-stretch"><button onClick={() => onViewChange(view.key)} className={`relative flex flex-1 items-center gap-3 px-4 py-3 text-left transition ${activeView === view.key ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'}`}><Icon className="h-5 w-5 shrink-0" /><span><span className="block text-sm font-bold">{view.title}<span className="mx-1 text-slate-500">｜</span>{view.caption}</span>{badge && <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.tone === 'rose' ? 'bg-rose-400/15 text-rose-300' : badge.tone === 'amber' ? 'bg-amber-400/15 text-amber-300' : badge.tone === 'emerald' ? 'bg-emerald-400/15 text-emerald-300' : 'bg-cyan-400/15 text-cyan-300'}`}>{badge.label}{badge.value !== undefined ? ` ${badge.value}` : ''}</span>}</span>{activeView === view.key && <span className="absolute inset-x-4 bottom-0 h-0.5 bg-cyan-300" />}</button>{index < views.length - 1 && <span className="flex items-center text-slate-700">→</span>}</div> })}</div></nav>
  </header>
}
