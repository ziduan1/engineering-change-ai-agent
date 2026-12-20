import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, FolderPlus, Keyboard, Loader2, X } from 'lucide-react'
import { api, type UploadOptions } from './api/client'
import type { Project } from './types'
import AppFrame from './components/AppFrame'
import KnowledgeVersionDrawer from './components/KnowledgeVersionDrawer'
import UploadDocModal from './components/UploadDocModal'
import ReviewDesk, { DESK_RETURN_KEY } from './pages/ReviewDesk'
import { SalesWorkbench } from './pages/SalesWorkbench'
import { DesignWorkbench } from './pages/DesignWorkbench'
import { AssemblyWorkbench } from './pages/AssemblyWorkbench'
import { DeliveryWorkbench } from './pages/DeliveryWorkbench'
import { ProjectDataProvider, useProjectData } from './lib/projectData'
import { derive } from './lib/derive'
import { href, navigate, useRoute, VIEW_KEYS } from './lib/router'

const PROJECT_KEY = 'liangyi.projectId'
const PRESENT_KEY = 'liangyi.present'

interface Toast { id: number; text: string; tone: 'ok' | 'bad' }

export default function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState(0)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState('')
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastSeq = useRef(0)

  const notify = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    const id = ++toastSeq.current
    setToasts((cur) => [...cur.slice(-3), { id, text, tone }])
    window.setTimeout(() => setToasts((cur) => cur.filter((t) => t.id !== id)), tone === 'bad' ? 7000 : 4200)
  }, [])

  const boot = useCallback(async () => {
    setBooting(true); setBootError('')
    try {
      const rows = await api.listProjects()
      setProjects(rows)
      const saved = Number(window.localStorage.getItem(PROJECT_KEY))
      setProjectId((cur) => (cur && rows.some((p) => p.id === cur) ? cur : rows.some((p) => p.id === saved) ? saved : rows[0]?.id ?? 0))
    } catch (reason) {
      setBootError(reason instanceof Error ? reason.message : '无法连接后端服务')
    } finally { setBooting(false) }
  }, [])
  useEffect(() => { void boot() }, [boot])
  useEffect(() => { if (projectId) window.localStorage.setItem(PROJECT_KEY, String(projectId)) }, [projectId])

  if (booting) return <div className="flex min-h-screen items-center justify-center gap-2 bg-ink text-[#9fb3c8]"><Loader2 className="h-5 w-5 animate-spin" />正在连接协同后端</div>
  if (bootError) return <div className="flex min-h-screen items-center justify-center bg-ink p-6 text-[#dbe6f2]">
    <div className="max-w-lg rounded-md border border-ink-line bg-ink-2 p-6">
      <h1 className="m-0 flex items-center gap-2 font-bold text-white" style={{ fontSize: '1.2rem' }}><AlertTriangle className="h-5 w-5 text-[#f1cd75]" />无法连接后端服务</h1>
      <p className="mt-2 text-[#9fb3c8]">{bootError}。请确认 FastAPI 后端已在 127.0.0.1:8000 启动（README 中的 start.ps1 或 uvicorn 命令），然后重试。</p>
      <button className="btn border-agent bg-agent font-bold text-ink" onClick={() => void boot()}>重新连接</button>
    </div>
  </div>

  return <ProjectDataProvider projectId={projectId}>
    <Shell projects={projects} setProjects={setProjects} projectId={projectId} setProjectId={setProjectId} notify={notify} />
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => <div key={t.id} role="status" className={`pointer-events-auto flex items-start gap-2 rounded border px-3.5 py-2.5 shadow-lg ${t.tone === 'bad' ? 'border-bad/40 bg-white text-bad' : 'border-ink-line bg-ink text-white'}`} style={{ fontSize: '0.9rem' }}>
        {t.tone === 'bad' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#7fe0a6]" />}
        <span className="flex-1">{t.text}</span>
        <button className="opacity-60 hover:opacity-100" onClick={() => setToasts((cur) => cur.filter((x) => x.id !== t.id))} aria-label="关闭提示"><X className="h-4 w-4" /></button>
      </div>)}
    </div>
  </ProjectDataProvider>
}

interface ShellProps {
  projects: Project[]
  setProjects: (fn: (cur: Project[]) => Project[]) => void
  projectId: number
  setProjectId: (id: number) => void
  notify: (text: string, tone?: 'ok' | 'bad') => void
}

function Shell({ projects, setProjects, projectId, setProjectId, notify }: ShellProps) {
  const route = useRoute()
  const { data, loading, refresh } = useProjectData()
  const d = useMemo(() => derive(data), [data])
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [projectDialog, setProjectDialog] = useState(false)
  const [resetConfirm, setResetConfirm] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [present, setPresent] = useState(() => window.localStorage.getItem(PRESENT_KEY) === '1')
  const project = projects.find((p) => p.id === projectId)

  useEffect(() => {
    document.documentElement.classList.toggle('present', present)
    window.localStorage.setItem(PRESENT_KEY, present ? '1' : '0')
  }, [present])
  useEffect(() => { window.scrollTo({ top: 0 }) }, [route.view])

  // The desk keeps the project in its URL (p=…), so back/forward and shared links restore the project too.
  const routeProject = route.view === 'overview' ? Number(route.params.get('p')) || 0 : 0
  useEffect(() => {
    if (routeProject && routeProject !== projectId && projects.some((p) => p.id === routeProject)) setProjectId(routeProject)
  }, [routeProject, projectId, projects, setProjectId])
  // On the desk the URL is the single source of truth: switching pushes p and the effect above follows it.
  const switchProject = useCallback((id: number) => {
    if (route.view === 'overview') window.location.hash = href('overview', { p: id })
    else setProjectId(id)
  }, [route.view, setProjectId])

  const importData = useCallback(async (reset: boolean) => {
    if (!projectId) return
    if (reset && !resetConfirm) { setResetConfirm(true); return }
    setResetConfirm(false)
    try {
      const result = await api.importDataDir(projectId, reset)
      notify(reset ? `已清空本项目记录并重新导入 ${result.count} 份文档` : `已导入 ${result.count} 份文档（同内容文档自动跳过）`)
      await refresh()
    } catch (reason) { notify(reason instanceof Error ? reason.message : 'data 目录导入失败', 'bad') }
  }, [projectId, refresh, notify, resetConfirm])

  const upload = useCallback(async (file: File, options: UploadOptions) => {
    const doc = await api.uploadDocument(file, options)
    notify(`已上传「${doc.filename}」，识别为${doc.status === 'archived' ? '归档作废' : '生效'}文档`)
    await refresh()
  }, [notify, refresh])

  // Keyboard shortcuts: 0–4 views, K knowledge, U upload, P presentation, R refresh, ? help
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (document.querySelector('[aria-modal="true"]') && e.key !== 'Escape') return
      const n = Number(e.key)
      if (e.key.length === 1 && n >= 0 && n <= 4) { navigate(VIEW_KEYS[n]); return }
      const k = e.key.toLowerCase()
      if (k === 'k' && projectId) setDrawerOpen((o) => !o)
      else if (k === 'u' && projectId) setUploadOpen(true)
      else if (k === 'p') setPresent((p) => !p)
      else if (k === 'r') void refresh()
      else if (e.key === '?') setHelpOpen((o) => !o)
      else if (e.key === 'Escape') setHelpOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [projectId, refresh])

  const view = route.view
  const body = !projectId ? <NoProject onCreate={() => setProjectDialog(true)} />
    : view === 'overview' ? <ReviewDesk project={project} projects={projects} params={route.params} onImport={(r) => void importData(r)} onUpload={() => setUploadOpen(true)} onOpenKnowledge={() => setDrawerOpen(true)} onSwitchProject={switchProject} notify={notify} />
      : view === 'sales' ? <SalesWorkbench params={route.params} notify={notify} />
        : view === 'design' ? <DesignWorkbench params={route.params} notify={notify} />
          : view === 'assembly' ? <AssemblyWorkbench params={route.params} notify={notify} onOpenKnowledge={() => setDrawerOpen(true)} />
            : <DeliveryWorkbench params={route.params} notify={notify} />

  return <div className="min-h-screen">
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded focus:bg-white focus:px-3 focus:py-2">跳到主要内容</a>
    <AppFrame projects={projects} projectId={projectId} onProjectChange={switchProject} onCreateProject={() => setProjectDialog(true)}
      engineMode={data.health?.engine_mode} view={view} stages={projectId ? d.stages : undefined}
      docCounts={{ active: d.activeDocs.length, archived: d.archivedDocs.length }}
      onUpload={() => setUploadOpen(true)} onImport={(r) => void importData(r)} onOpenKnowledge={() => setDrawerOpen(true)}
      present={present} onTogglePresent={() => setPresent((p) => !p)} loading={loading} onRefresh={() => void refresh()} />
    {view !== 'overview' && projectId > 0 && <DeskReturn projectId={projectId} />}
    <main id="main">{body}</main>
    <footer className="present-hide mx-auto flex max-w-[1880px] flex-wrap items-center justify-between gap-2 px-5 pb-6 text-txt-3" style={{ fontSize: '0.78rem' }}>
      <span>所有统计均读取自当前项目的后端数据库；AI 输出须经工程师确认后才作为工程依据。</span>
      <button className="inline-flex items-center gap-1 hover:text-txt" onClick={() => setHelpOpen(true)}><Keyboard className="h-3.5 w-3.5" />快捷键 <kbd className="num rounded-sm border border-paper-line px-1">?</kbd></button>
    </footer>

    {projectId > 0 && <UploadDocModal open={uploadOpen} projectId={projectId} projectName={project?.name} onClose={() => setUploadOpen(false)} onSubmit={upload} />}
    {projectId > 0 && <KnowledgeVersionDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onOpenUpload={() => { setDrawerOpen(false); setUploadOpen(true) }} notify={notify} />}
    {projectDialog && <ProjectDialog onClose={() => setProjectDialog(false)} onCreated={(p) => { setProjects((cur) => [...cur, p]); setProjectId(p.id); setProjectDialog(false); navigate('overview'); notify(`已创建项目「${p.name}」`) }} />}
    {resetConfirm && <Confirm title="清空并重新导入？" confirmLabel="清空并导入" onCancel={() => setResetConfirm(false)} onConfirm={() => void importData(true)}>
      将删除「{project?.name}」的全部文档、需求版本、变更、设计比对、问答、提醒、验收清单和风险记录，然后重新导入 data/ 目录。其他项目不受影响。
    </Confirm>}
    {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
  </div>
}

/** Offers the way back to the desk state a reviewer left from, within the same project. */
function DeskReturn({ projectId }: { projectId: number }) {
  let saved: { hash: string; label: string; projectId: number } | null = null
  try { saved = JSON.parse(window.sessionStorage.getItem(DESK_RETURN_KEY) ?? 'null') } catch { saved = null }
  if (!saved || saved.projectId !== projectId || !saved.hash.startsWith('#/overview')) return null
  return <div className="present-hide border-b border-paper-line bg-white">
    <div className="mx-auto flex max-w-[1880px] items-center gap-2 px-5 py-1.5" style={{ fontSize: '0.86rem' }}>
      <a href={saved.hash} className="inline-flex items-center gap-1.5 font-semibold text-agent-deep no-underline hover:underline"><ArrowLeft className="h-4 w-4" />返回评审台</a>
      <span className="truncate text-txt-3">{saved.label}</span>
    </div>
  </div>
}

function NoProject({ onCreate }: { onCreate: () => void }) {
  return <div className="mx-auto max-w-xl px-5 py-16 text-center">
    <h1 className="m-0 font-bold" style={{ fontSize: '1.5rem' }}>还没有项目</h1>
    <p className="text-txt-2">每个项目拥有独立的文档、需求版本和审批记录。先创建一个项目。</p>
    <button className="btn-primary" onClick={onCreate}><FolderPlus className="h-4 w-4" />新建项目</button>
  </div>
}

function ProjectDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function create() {
    if (!name.trim()) return
    setSaving(true); setError('')
    try { onCreated(await api.createProject({ name: name.trim(), description: description.trim() || undefined })) } catch (e) { setError(e instanceof Error ? e.message : '项目创建失败') } finally { setSaving(false) }
  }
  return <Modal title="新建项目" onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>取消</button><button className="btn-primary" disabled={!name.trim() || saving} onClick={() => void create()}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}创建项目</button></>}>
    <label className="block"><span className="field-label">项目名称</span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void create() }} placeholder="例如客户名称加设备型号" className="control w-full" /></label>
    <label className="mt-3 block"><span className="field-label">项目描述（可选）</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="客户、产品或交付背景" rows={3} className="control w-full resize-none" /></label>
    {error && <p role="alert" className="m-0 mt-3 text-bad">{error}</p>}
  </Modal>
}

function Confirm({ title, children, confirmLabel, onCancel, onConfirm }: { title: string; children: ReactNode; confirmLabel: string; onCancel: () => void; onConfirm: () => void }) {
  return <Modal title={title} onClose={onCancel} footer={<><button className="btn-secondary" onClick={onCancel} autoFocus>取消</button><button className="btn btn-sm border-bad bg-bad text-white hover:bg-[#b93232]" style={{ height: '2.25rem' }} onClick={onConfirm}>{confirmLabel}</button></>}>
    <p className="m-0 text-txt-2">{children}</p>
  </Modal>
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [['0', '工程变更评审台'], ['1 – 4', '需求、设计、装配、交付完整工作台'], ['V', '评审台：切换现有设计 / 变更要求'], ['C', '评审台：打开原文对照'], ['[ ]', '评审台：上一条 / 下一条变更'], ['← →', '在角色视角、部件列表或流转图中切换'], ['K', '打开或关闭版本与知识库'], ['U', '上传文档'], ['P', '切换演示模式'], ['R', '重新读取项目状态'], ['Esc', '关闭弹窗']]
  return <Modal title="键盘快捷键" onClose={onClose} footer={<button className="btn-primary" onClick={onClose}>知道了</button>}>
    <dl className="m-0 grid grid-cols-[6rem_1fr] gap-y-2">{rows.map(([k, v]) => <div key={k} className="contents"><dt><kbd className="num rounded-sm border border-paper-line bg-paper px-1.5 py-0.5">{k}</kbd></dt><dd className="m-0 text-txt-2">{v}</dd></div>)}</dl>
  </Modal>
}

function Modal({ title, children, footer, onClose }: { title: string; children: ReactNode; footer: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onClose])
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
    <div className="w-full max-w-md overflow-hidden rounded-md bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between border-b border-paper-line px-5 py-3.5"><h2 className="m-0 font-bold" style={{ fontSize: '1.1rem' }}>{title}</h2><button className="btn-icon" onClick={onClose} aria-label="关闭"><X className="h-5 w-5" /></button></div>
      <div className="p-5">{children}</div>
      <div className="flex justify-end gap-2 border-t border-paper-line bg-[#fafbfc] px-5 py-3">{footer}</div>
    </div>
  </div>
}
