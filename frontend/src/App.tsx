import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import { api } from './api/client'
import type { DeliverySummary, DocumentRecord, EngineMode, HealthResponse, Project } from './types'
import TopNav, { type WorkbenchKey } from './components/TopNav'
import KnowledgeVersionDrawer from './components/KnowledgeVersionDrawer'
import UploadDocModal from './components/UploadDocModal'
import { SalesWorkbench } from './pages/SalesWorkbench'
import { DesignWorkbench } from './pages/DesignWorkbench'
import { AssemblyWorkbench } from './pages/AssemblyWorkbench'
import { DeliveryWorkbench } from './pages/DeliveryWorkbench'
import PresalesAgentWorkbench from './pages/PresalesAgentWorkbench'

const DEFAULT_ENGINE: EngineMode = 'local_engine'

export default function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState(0)
  const [engineMode, setEngineMode] = useState<EngineMode>(DEFAULT_ENGINE)
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [catalogCount, setCatalogCount] = useState(0)
  const [summary, setSummary] = useState<DeliverySummary | null>(null)
  const [activeView, setActiveView] = useState<WorkbenchKey>('presales')
  const [refreshToken, setRefreshToken] = useState(0)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [projectDialogOpen, setProjectDialogOpen] = useState(false)
  const [projectName, setProjectName] = useState('')
  const [projectDescription, setProjectDescription] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(() => setRefreshToken((value) => value + 1), [])

  useEffect(() => {
    let cancelled = false
    async function loadInitial() {
      setLoading(true)
      try {
        const [projectRows, health] = await Promise.all([api.listProjects(), api.health()])
        if (cancelled) return
        setProjects(projectRows)
        setEngineMode(health.engine_mode)
        setProjectId((current) => current || projectRows[0]?.id || 0)
      } catch (reason) {
        if (!cancelled) setMessage(reason instanceof Error ? reason.message : '无法连接后端服务')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void loadInitial()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!projectId) return
    let cancelled = false
    async function loadProjectState() {
      try {
        const [health, docs, nextSummary, catalog] = await Promise.all([
          api.health(),
          api.listDocuments(projectId),
          api.getDeliverySummary(projectId),
          api.listPresalesProducts(projectId),
        ])
        if (cancelled) return
        setEngineMode(health.engine_mode)
        setDocuments(docs)
        setSummary(nextSummary)
        setCatalogCount(catalog.catalog_count)
      } catch (reason) {
        if (!cancelled) setMessage(reason instanceof Error ? reason.message : '项目状态刷新失败')
      }
    }
    void loadProjectState()
    return () => { cancelled = true }
  }, [projectId, refreshToken])

  const createProject = async () => {
    const name = projectName.trim()
    if (!name) return
    const description = projectDescription.trim() || undefined
    try {
      const created = await api.createProject({ name, description })
      setProjects((current) => [...current, created])
      setProjectId(created.id)
      setProjectName('')
      setProjectDescription('')
      setProjectDialogOpen(false)
      setMessage('项目已创建')
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '项目创建失败')
    }
  }

  const importData = async (reset: boolean) => {
    if (!projectId) return
    try {
      const result = await api.importDataDir(projectId, reset)
      setMessage(`已导入 ${result.count} 份文档`)
      refresh()
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '目录导入失败')
    }
  }

  const uploadDocument = async (file: File, options: Parameters<typeof api.uploadDocument>[1]) => {
    await api.uploadDocument(file, options)
    setMessage('文档已上传并解析')
    refresh()
  }

  const badges = useMemo(() => ({
    presales: {
      label: '产品库已加载',
      value: `${catalogCount} 款型号`,
      tone: catalogCount ? 'emerald' as const : 'amber' as const,
    },
    sales: {
      label: summary?.latest_requirement_version?.version_label || '暂无版本',
      value: summary?.sales?.pending_change_count ? `待确认 ${summary.sales.pending_change_count}` : undefined,
      tone: summary?.sales?.pending_change_count ? 'amber' as const : 'cyan' as const,
    },
    design: {
      label: '待闭环',
      value: summary?.design?.open_finding_count ?? 0,
      tone: summary?.design?.open_finding_count ? 'rose' as const : 'emerald' as const,
    },
    assembly: {
      label: '待签收',
      value: summary?.assembly?.alert_count ? `${summary.assembly.alert_count - summary.assembly.signed_alert_count}/${summary.assembly.alert_count}` : 0,
      tone: summary?.assembly?.alert_count && summary.assembly.alert_count > summary.assembly.signed_alert_count ? 'amber' as const : 'emerald' as const,
    },
    delivery: {
      label: '风险 / 验收',
      value: `${summary?.delivery?.risk_count ?? 0} / ${summary?.delivery?.checklist_checked ?? 0}/${summary?.delivery?.checklist_total ?? 0}`,
      tone: summary?.delivery?.risk_count ? 'rose' as const : 'cyan' as const,
    },
  }), [catalogCount, summary])

  const body = !projectId ? (
    <div className="panel flex min-h-64 items-center justify-center p-8 text-center">
      <div><p className="text-lg font-semibold text-slate-800">暂无可用项目</p><p className="mt-2 text-sm text-slate-500">请先新建项目或检查后端初始化状态。</p></div>
    </div>
  ) : activeView === 'presales' ? <PresalesAgentWorkbench projectId={projectId} refreshToken={refreshToken} onDataChanged={refresh} onOpenUpload={() => setUploadOpen(true)} onImportData={() => void importData(false)} onNavigate={(view) => setActiveView(view)} />
    : activeView === 'sales' ? <SalesWorkbench projectId={projectId} refreshToken={refreshToken} onDataChanged={refresh} />
    : activeView === 'design' ? <DesignWorkbench projectId={projectId} refreshToken={refreshToken} onDataChanged={refresh} />
      : activeView === 'assembly' ? <AssemblyWorkbench projectId={projectId} refreshToken={refreshToken} onOpenKnowledge={() => setDrawerOpen(true)} onDataChanged={refresh} />
        : <DeliveryWorkbench projectId={projectId} refreshToken={refreshToken} onDataChanged={refresh} />

  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-600"><Loader2 className="mr-2 h-5 w-5 animate-spin" />正在连接协同中台…</div>
  }

  return <div className="min-h-screen bg-slate-50">
    <TopNav
      projects={projects}
      projectId={projectId}
      onProjectChange={setProjectId}
      onCreateProject={() => setProjectDialogOpen(true)}
      activeView={activeView}
      onViewChange={setActiveView}
      engineMode={engineMode}
      badges={badges}
      onUpload={() => setUploadOpen(true)}
      onImport={(reset) => void importData(reset)}
      onOpenKnowledge={() => setDrawerOpen(true)}
      documentCounts={{ active: documents.filter((document) => document.status === 'active').length, archived: documents.filter((document) => document.status === 'archived').length }}
    />
    <main className="mx-auto max-w-[1800px] px-5 py-6">
      {message && <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-cyan-100 bg-cyan-50 px-3 py-2 text-sm text-cyan-900"><span className="flex items-center gap-2"><AlertCircle className="h-4 w-4" />{message}</span><button className="text-xs font-semibold" onClick={() => setMessage('')}>关闭</button></div>}
      {body}
    </main>
    {projectId > 0 && <UploadDocModal open={uploadOpen} projectId={projectId} onClose={() => setUploadOpen(false)} onSubmit={uploadDocument} />}
    {projectId > 0 && <KnowledgeVersionDrawer open={drawerOpen} projectId={projectId} refreshToken={refreshToken} onClose={() => setDrawerOpen(false)} onOpenUpload={() => { setDrawerOpen(false); setUploadOpen(true) }} onChanged={refresh} />}
    {projectDialogOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true"><div className="w-full max-w-md rounded-2xl bg-white shadow-2xl"><div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><p className="eyebrow">Project setup</p><h2 className="mt-1 text-lg font-bold text-slate-900">新建项目</h2></div><button className="btn-icon" onClick={() => setProjectDialogOpen(false)} aria-label="关闭">×</button></div><div className="space-y-4 p-5"><label className="block"><span className="mb-1 block text-xs font-medium text-slate-500">项目名称</span><input autoFocus value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="输入项目名称" className="control w-full" /></label><label className="block"><span className="mb-1 block text-xs font-medium text-slate-500">项目描述</span><textarea value={projectDescription} onChange={(event) => setProjectDescription(event.target.value)} placeholder="补充客户、产品或交付背景" rows={4} className="control w-full resize-none" /></label></div><div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><button className="btn-secondary" onClick={() => setProjectDialogOpen(false)}>取消</button><button className="btn-primary" disabled={!projectName.trim()} onClick={() => void createProject()}>创建项目</button></div></div></div>}
  </div>
}
