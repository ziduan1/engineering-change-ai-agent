import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../api/client'
import type {
  AssemblyAlert, ChangeDiff, ChecklistItem, DeliverySummary, DesignAudit, DocumentRecord, HealthResponse, QaRecord, RequirementVersion,
} from '../types'

/** Everything the four stations share, read from the live backend for one project. */
export interface ProjectSnapshot {
  health: HealthResponse | null
  documents: DocumentRecord[]
  versions: RequirementVersion[]
  changes: ChangeDiff[]
  audits: DesignAudit[]
  alerts: AssemblyAlert[]
  summary: DeliverySummary | null
  checklist: ChecklistItem[]
  qa: QaRecord[]
}

const EMPTY: ProjectSnapshot = { health: null, documents: [], versions: [], changes: [], audits: [], alerts: [], summary: null, checklist: [], qa: [] }

interface ProjectDataValue {
  projectId: number
  data: ProjectSnapshot
  loading: boolean
  /** True once the first snapshot for the current project arrived. */
  ready: boolean
  error: string
  updatedAt: Date | null
  refresh: () => Promise<void>
}

const Ctx = createContext<ProjectDataValue | null>(null)

export function ProjectDataProvider({ projectId, children }: { projectId: number; children: ReactNode }) {
  const [data, setData] = useState<ProjectSnapshot>(EMPTY)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    if (!projectId) return
    const mine = ++seq.current
    setLoading(true)
    try {
      // Alerts and the delivery summary are read first: the backend synchronises alerts and risks on read,
      // so the remaining lists observe the same state.
      const [alerts, summary] = await Promise.all([api.listAssemblyAlerts(projectId), api.getDeliverySummary(projectId)])
      const [health, documents, versions, changes, audits, checklist, qa] = await Promise.all([
        api.health(), api.listDocuments(projectId), api.listRequirementVersions(projectId), api.listChanges(projectId),
        api.listDesignAudits(projectId), api.listChecklist(projectId), api.listQaHistory(projectId),
      ])
      if (mine !== seq.current) return
      setData({ health, documents, versions, changes, audits, alerts, summary, checklist, qa })
      setError('')
      setUpdatedAt(new Date())
      setReady(true)
    } catch (reason) {
      if (mine === seq.current) setError(reason instanceof Error ? reason.message : '项目状态读取失败')
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    setData(EMPTY)
    setReady(false)
    setError('')
    void refresh()
  }, [refresh])

  return <Ctx.Provider value={{ projectId, data, loading, ready, error, updatedAt, refresh }}>{children}</Ctx.Provider>
}

export function useProjectData(): ProjectDataValue {
  const value = useContext(Ctx)
  if (!value) throw new Error('useProjectData must be used inside ProjectDataProvider')
  return value
}
