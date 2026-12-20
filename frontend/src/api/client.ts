import type {
  AssemblyAlert,
  ChangeDiff,
  ChecklistItem,
  ChecklistResult,
  DeliverySummary,
  DeliveryRisk,
  DesignAudit,
  DesignCompareResult,
  DesignFinding,
  DocumentRecord,
  HealthResponse,
  ImportResult,
  Project,
  QaRecord,
  RequirementExtractResult,
  RequirementVersion,
  DecisionStatus,
  CatalogProduct,
  ProductMatch,
  PresalesSession,
  PresalesChatResult,
  PresalesPublishResult,
} from '../types'

export interface UploadOptions {
  projectId: number
  docType?: string
  versionLabel?: string
  status?: '' | 'active' | 'archived'
}

export interface DecisionPayload {
  decision: DecisionStatus
  reviewer_role: string
  comment: string
}

export interface ApiClient {
  health(): Promise<HealthResponse>
  listProjects(): Promise<Project[]>
  createProject(payload: { name: string; description?: string }): Promise<Project>
  listDocuments(projectId?: number, status?: 'active' | 'archived'): Promise<DocumentRecord[]>
  getDocument(documentId: number): Promise<DocumentRecord>
  uploadDocument(file: File, options: UploadOptions): Promise<DocumentRecord>
  importDataDir(projectId: number, reset?: boolean): Promise<ImportResult>
  updateDocumentStatus(documentId: number, status: 'active' | 'archived'): Promise<DocumentRecord>
  extractRequirements(projectId: number, documentId: number, versionLabel?: string): Promise<RequirementExtractResult>
  listRequirementVersions(projectId?: number): Promise<RequirementVersion[]>
  getRequirementVersion(versionId: number): Promise<RequirementVersion>
  listChanges(projectId?: number, decisionStatus?: DecisionStatus): Promise<ChangeDiff[]>
  decideChange(changeId: number, payload: DecisionPayload): Promise<ChangeDiff>
  compareDesign(payload: { project_id: number; design_document_id: number; requirement_version_id?: number }): Promise<DesignCompareResult>
  listDesignAudits(projectId?: number): Promise<DesignAudit[]>
  getDesignAudit(auditId: number): Promise<DesignAudit>
  decideFinding(findingId: number, payload: DecisionPayload): Promise<DesignFinding>
  askAssembly(payload: { project_id: number; question: string; top_k?: number; scope?: 'sop' | 'all' }): Promise<QaRecord>
  listQaHistory(projectId?: number): Promise<QaRecord[]>
  decideQa(qaId: number, payload: DecisionPayload): Promise<QaRecord>
  listAssemblyAlerts(projectId: number): Promise<AssemblyAlert[]>
  decideAlert(alertId: number, payload: DecisionPayload): Promise<AssemblyAlert>
  getDeliverySummary(projectId: number): Promise<DeliverySummary>
  generateChecklist(projectId: number, regenerate?: boolean): Promise<ChecklistResult>
  listChecklist(projectId: number): Promise<ChecklistItem[]>
  updateChecklist(itemId: number, payload: { checked: boolean; checked_by?: string; note?: string }): Promise<ChecklistItem>
  decideRisk(riskId: number, payload: DecisionPayload): Promise<DeliveryRisk>
  exportDelivery(projectId: number, format: 'markdown' | 'json'): Promise<Blob>
  listCatalogProducts(projectId?: number): Promise<{ project_id: number; products: CatalogProduct[]; items?: CatalogProduct[]; catalog_count: number; excluded_archived_docs: Array<{ id: number; filename: string; doc_type: string; version_label?: string; status?: 'active' | 'archived' }>; ai_disclaimer: string }>
  listPresalesProducts(projectId?: number): Promise<{ project_id: number; products: CatalogProduct[]; items?: CatalogProduct[]; catalog_count: number; excluded_archived_docs: Array<{ id: number; filename: string; doc_type: string; version_label?: string; status?: 'active' | 'archived' }>; ai_disclaimer: string }>
  createPresalesSession(payload: { project_id: number; title?: string }): Promise<PresalesSession>
  listPresalesSessions(projectId?: number): Promise<PresalesSession[]>
  getPresalesSession(sessionId: number, projectId?: number): Promise<PresalesSession>
  chatPresales(sessionId: number, message: string): Promise<PresalesChatResult>
  updatePresalesSpecs(sessionId: number, payload: { specs?: Record<string, string | null>; updates?: Record<string, string | null>; remove?: string[] }): Promise<Pick<PresalesSession, 'collected_specs' | 'missing_slots' | 'product_match'> & { ai_disclaimer?: string }>
  publishPresalesSession(sessionId: number, payload?: { reviewer_role?: string; comment?: string; version_label?: string }): Promise<PresalesPublishResult>
}

async function parseError(response: Response): Promise<never> {
  let detail = `请求失败（${response.status}）`
  try {
    const body = await response.json() as { detail?: string }
    if (body.detail) detail = body.detail
  } catch {
    // 保留默认错误消息
  }
  throw new Error(detail)
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (!response.ok) return parseError(response)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const decision = <T>(path: string, payload: DecisionPayload): Promise<T> => request<T>(path, json(payload))

export const api: ApiClient = {
  health: () => request('/api/health'),
  listProjects: () => request('/api/projects'),
  createProject: (payload) => request('/api/projects', { ...json(payload), method: 'POST' }),
  listDocuments: (projectId, status) => {
    const query = new URLSearchParams()
    if (projectId !== undefined) query.set('project_id', String(projectId))
    if (status) query.set('status', status)
    return request(`/api/documents${query.size ? `?${query}` : ''}`)
  },
  getDocument: (documentId) => request(`/api/documents/${documentId}`),
  uploadDocument: async (file, options) => {
    const form = new FormData()
    form.append('file', file)
    form.append('project_id', String(options.projectId))
    if (options.docType) form.append('doc_type', options.docType)
    if (options.versionLabel) form.append('version_label', options.versionLabel)
    if (options.status) form.append('status', options.status)
    return request('/api/documents/upload', { method: 'POST', body: form })
  },
  importDataDir: (projectId, reset = false) => request('/api/documents/import-data-dir', json({ project_id: projectId, reset })),
  updateDocumentStatus: (documentId, status) => request(`/api/documents/${documentId}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }),
  extractRequirements: (projectId, documentId, versionLabel) => request('/api/sales/extract-requirements', json({ project_id: projectId, document_id: documentId, ...(versionLabel ? { version_label: versionLabel } : {}) })),
  listRequirementVersions: (projectId) => request(`/api/requirements/versions${projectId === undefined ? '' : `?project_id=${projectId}`}`),
  getRequirementVersion: (versionId) => request(`/api/requirements/versions/${versionId}`),
  listChanges: (projectId, decisionStatus) => {
    const query = new URLSearchParams()
    if (projectId !== undefined) query.set('project_id', String(projectId))
    if (decisionStatus) query.set('decision_status', decisionStatus)
    return request(`/api/changes${query.size ? `?${query}` : ''}`)
  },
  decideChange: (changeId, payload) => decision<ChangeDiff>(`/api/changes/${changeId}/decision`, payload),
  compareDesign: (payload) => request('/api/design/compare', json(payload)),
  listDesignAudits: (projectId) => request(`/api/design/audits${projectId === undefined ? '' : `?project_id=${projectId}`}`),
  getDesignAudit: (auditId) => request(`/api/design/audits/${auditId}`),
  decideFinding: (findingId, payload) => decision<DesignFinding>(`/api/design/findings/${findingId}/decision`, payload),
  askAssembly: (payload) => request('/api/assembly/qa', json(payload)),
  listQaHistory: (projectId) => request(`/api/assembly/qa/history${projectId === undefined ? '' : `?project_id=${projectId}`}`),
  decideQa: (qaId, payload) => decision<QaRecord>(`/api/assembly/qa/${qaId}/decision`, payload),
  listAssemblyAlerts: (projectId) => request(`/api/assembly/alerts?project_id=${projectId}`),
  decideAlert: (alertId, payload) => decision<AssemblyAlert>(`/api/assembly/alerts/${alertId}/decision`, payload),
  getDeliverySummary: (projectId) => request(`/api/delivery/summary?project_id=${projectId}`),
  generateChecklist: (projectId, regenerate = false) => request('/api/delivery/checklist/generate', json({ project_id: projectId, regenerate })),
  listChecklist: (projectId) => request(`/api/delivery/checklist?project_id=${projectId}`),
  updateChecklist: (itemId, payload) => request(`/api/delivery/checklist/${itemId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  decideRisk: (riskId, payload) => decision<DeliveryRisk>(`/api/delivery/risks/${riskId}/decision`, payload),
  exportDelivery: async (projectId, format) => {
    const response = await fetch(`/api/delivery/export?project_id=${projectId}&format=${format}`)
    if (!response.ok) return parseError(response)
    if (format === 'markdown') return response.blob()
    const body = await response.json()
    return new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' })
  },
  listCatalogProducts: (projectId = 1) => request(`/api/presales/products?project_id=${projectId}`),
  listPresalesProducts: (projectId = 1) => request(`/api/presales/products?project_id=${projectId}`),
  createPresalesSession: (payload) => request('/api/presales/sessions', json(payload)),
  listPresalesSessions: (projectId = 1) => request(`/api/presales/sessions?project_id=${projectId}`),
  getPresalesSession: (sessionId, projectId) => request(`/api/presales/sessions/${sessionId}${projectId === undefined ? '' : `?project_id=${projectId}`}`),
  chatPresales: (sessionId, message) => request(`/api/presales/sessions/${sessionId}/chat`, json({ message })),
  updatePresalesSpecs: (sessionId, payload) => request(`/api/presales/sessions/${sessionId}/specs`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
  publishPresalesSession: (sessionId, payload = {}) => request(`/api/presales/sessions/${sessionId}/publish`, json(payload)),
}

/**
 * 页面层使用的语义化别名。保留 API 客户端的领域方法名，同时兼容早期
 * 工作台组件使用的调用签名，避免页面把请求细节散落在各处。
 */
export const apiClient = {
  ...api,
  getDocuments: (projectId?: number) => api.listDocuments(projectId),
  getVersions: (projectId?: number) => api.listRequirementVersions(projectId),
  getChanges: (projectId?: number) => api.listChanges(projectId),
  extractRequirements: (payload: { project_id: number; document_id: number; version_label?: string }) =>
    api.extractRequirements(payload.project_id, payload.document_id, payload.version_label),
  getVersion: (versionId: number) => api.getRequirementVersion(versionId),
  getDesignAudits: (projectId?: number) => api.listDesignAudits(projectId),
  decideDesignFinding: (findingId: number, payload: DecisionPayload) => api.decideFinding(findingId, payload),
  getAlerts: (projectId: number) => api.listAssemblyAlerts(projectId),
  getQaHistory: (projectId?: number) => api.listQaHistory(projectId),
  askAssemblyQuestion: (payload: { project_id: number; question: string; top_k?: number; scope?: 'sop' | 'all' }) =>
    api.askAssembly(payload),
  getChecklist: (projectId: number) => api.listChecklist(projectId),
  generateChecklist: (payload: { project_id: number; regenerate?: boolean }) =>
    api.generateChecklist(payload.project_id, payload.regenerate),
  getCatalogProducts: (projectId?: number) => api.listCatalogProducts(projectId),
  listPresalesProducts: (projectId?: number) => api.listPresalesProducts(projectId),
  createPresalesSession: (payload: { project_id: number; title?: string }) => api.createPresalesSession(payload),
  getPresalesSessions: (projectId?: number) => api.listPresalesSessions(projectId),
  getPresalesSession: (sessionId: number, projectId?: number) => api.getPresalesSession(sessionId, projectId),
  chatPresales: (sessionId: number, message: string) => api.chatPresales(sessionId, message),
  updatePresalesSpecs: (sessionId: number, payload: { specs?: Record<string, string | null>; updates?: Record<string, string | null>; remove?: string[] }) => api.updatePresalesSpecs(sessionId, payload),
  publishPresalesSession: (sessionId: number, payload?: { reviewer_role?: string; comment?: string; version_label?: string }) => api.publishPresalesSession(sessionId, payload),
}

export { request }
