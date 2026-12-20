export type DecisionStatus = 'pending' | 'approved' | 'rejected'
export type DocumentStatus = 'active' | 'archived'
export type EngineMode = 'llm' | 'local_engine'
export type PresalesIntent = 'product_inquiry' | 'requirement_gathering' | 'requirement_change' | 'match_evaluation' | 'general'

export const enumLabels: Record<string, string> = {
  conflict: '设计冲突',
  omission: '设计遗漏',
  aligned: '已满足',
  high: '高风险',
  medium: '中风险',
  low: '低风险',
  info: '常规',
  modified: '规格变更',
  added: '新增项',
  removed: '移除项',
  pending: '待确认',
  approved: '已确认',
  rejected: '已驳回',
  local_engine: '本地通用引擎',
  llm: 'LLM 智能引擎',
  product_catalog: '企业产品库',
  product_inquiry: '产品咨询',
  requirement_gathering: '需求采集',
  requirement_change: '需求变更',
  match_evaluation: '匹配评估',
  general: '一般咨询',
}

export function formatEnumLabel(value: string | undefined): string {
  return value ? enumLabels[value] ?? value : ''
}

export const priorityLabels: Record<string, string> = {
  low: '低优先级',
  normal: '普通优先级',
  medium: '中优先级',
  high: '高优先级',
}

export function formatPriorityLabel(value: string | undefined): string {
  return value ? priorityLabels[value] ?? value : ''
}

export interface Project {
  id: number
  name: string
  description?: string
  status?: string
  created_at?: string
  updated_at?: string
}

export interface DocumentOutlineItem {
  level: number
  title: string
  line?: number
}

export interface DocumentRecord {
  id: number
  project_id: number
  filename: string
  stored_path?: string
  doc_type: string
  version_label?: string
  status: DocumentStatus
  content?: string
  char_count?: number
  outline_json?: string
  outline?: DocumentOutlineItem[]
  sha256?: string
  created_at?: string
  updated_at?: string
}

export interface RequirementItem {
  id?: number
  spec_key: string
  category: string
  label: string
  value: string
  evidence?: string
  priority?: string
}

export interface RequirementVersion {
  id: number
  project_id: number
  version_label: string
  source_document_id?: number
  engine_mode: EngineMode
  summary?: string
  created_at: string
  items?: RequirementItem[]
}

export interface ChangeDiff {
  id: number
  project_id: number
  from_version_id?: number
  to_version_id: number
  spec_key: string
  category: string
  label: string
  change_type: 'added' | 'modified' | 'removed' | string
  old_value: string
  new_value: string
  old_evidence?: string
  new_evidence?: string
  impact_scope: string[]
  ai_disclaimer: string
  decision_status: DecisionStatus
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
  created_at?: string
  summary?: string
}

export interface DesignFinding {
  id: number
  audit_id: number
  project_id: number
  spec_key: string
  category: string
  label: string
  finding_type: 'conflict' | 'omission' | 'aligned'
  severity: 'high' | 'medium' | 'low' | 'info'
  requirement_value: string
  design_value: string
  design_section: string
  design_excerpt: string
  recommendation: string
  ai_disclaimer: string
  decision_status: DecisionStatus
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
  created_at?: string
}

export interface DesignAudit {
  id: number
  project_id: number
  design_document_id: number
  requirement_version_id: number
  engine_mode: EngineMode
  conflict_count: number
  omission_count: number
  aligned_count: number
  summary: string
  created_at: string
  findings?: DesignFinding[]
}

export interface Citation {
  document_id: number
  filename: string
  version_label?: string
  section: string
  excerpt: string
  score?: number
}

export interface ArchivedDocumentRef {
  id: number
  filename: string
  version_label?: string
  doc_type: string
  status: DocumentStatus
}

export interface QaRecord {
  id: number
  project_id: number
  question: string
  answer: string
  citations: Citation[]
  excluded_archived_docs: ArchivedDocumentRef[]
  active_docs_count: number
  engine_mode: EngineMode
  ai_disclaimer: string
  decision_status: DecisionStatus
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
  created_at: string
}

export interface AssemblyAlert {
  id: number
  project_id: number
  change_diff_id: number
  spec_key: string
  title: string
  summary: string
  change_detail: string
  related_sop_citations: Citation[]
  ai_disclaimer: string
  decision_status: DecisionStatus
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
  created_at: string
}

export interface ChecklistItem {
  id: number
  project_id: number
  category: string
  title: string
  criteria: string
  source_ref: string
  related_spec_key?: string
  checked: number | boolean
  checked_by?: string
  checked_at?: string | null
  note?: string
  created_at?: string
  updated_at?: string
}

export interface DeliveryRisk {
  id: number
  project_id: number
  risk_key: string
  title: string
  severity: 'high' | 'medium' | 'low' | 'info'
  description: string
  mitigation: string
  source_ref: string
  ai_disclaimer: string
  decision_status: DecisionStatus
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
  created_at?: string
}

export interface DeliverySummary {
  project_id: number
  latest_requirement_version?: RequirementVersion | null
  sales: { version_count: number; change_count: number; pending_change_count: number; approved_change_count: number }
  design: { audit_count: number; latest_audit?: DesignAudit | null; finding_count: number; open_finding_count: number }
  assembly: { active_sop_count: number; archived_sop_count: number; alert_count: number; signed_alert_count: number }
  delivery: { checklist_total: number; checklist_checked: number; checklist_pending: number; risk_count: number }
  documents_bundle: { active: DocumentRecord[]; archived: DocumentRecord[] }
  risks: DeliveryRisk[]
  alerts: AssemblyAlert[]
  checklist_progress: { checked: number; total: number }
}

export interface HealthResponse {
  status: string
  service: string
  engine_mode: EngineMode
  document_count: number
  version_count: number
}

export interface ImportResult {
  project_id: number
  count: number
  documents: DocumentRecord[]
}

export interface RequirementExtractResult {
  version: RequirementVersion
  diffs: ChangeDiff[]
  engine_mode: EngineMode
}

export interface DesignCompareResult {
  audit: DesignAudit
  findings: DesignFinding[]
  engine_mode: EngineMode
}

export interface ChecklistResult {
  project_id: number
  count: number
  items: ChecklistItem[]
}

export interface CatalogProduct {
  model_code: string
  name: string
  summary: string
  specs: Record<string, string>
  source_document_id?: number
  source_filename: string
  source_section: string
  raw_excerpt?: string
}

export interface MatchCoveredItem {
  spec_key: string
  label: string
  customer_value: string
  standard_value: string
  note: string
}

export interface MatchCustomGap {
  spec_key: string
  label: string
  customer_value: string
  standard_value: string
  gap_summary: string
  involved_departments: string[]
  risk_note: string
}

export interface ProductMatchCandidate {
  model_code: string
  name: string
  match_score: number
  match_level: string
  summary: string
  source_filename: string
  source_section: string
}

export interface ProductMatchBest extends ProductMatchCandidate {}

export interface ProductMatch {
  catalog_count: number
  best_match: ProductMatchBest | null
  covered_items: MatchCoveredItem[]
  custom_gaps: MatchCustomGap[]
  candidates: ProductMatchCandidate[]
  excluded_archived_docs?: ProductCatalogArchivedDocument[]
  ai_disclaimer: string
}

export interface ProductCatalogArchivedDocument {
  id: number
  filename: string
  doc_type: string
  version_label?: string
  status?: DocumentStatus
}

export interface PresalesMessage {
  id: number
  session_id?: number
  project_id?: number
  role: 'user' | 'assistant'
  content: string
  intent: PresalesIntent
  extracted_updates?: Record<string, string>
  citations?: Array<Record<string, string>>
  suggested_replies?: string[]
  updated_specs?: Record<string, { old_value: string; new_value: string }>
  engine_mode: EngineMode
  created_at?: string
}

export interface PresalesSession {
  id: number
  project_id: number
  title: string
  collected_specs: Record<string, string>
  product_match: ProductMatch
  status: 'active' | 'published'
  published_version_id?: number | null
  created_at: string
  updated_at: string
  messages?: PresalesMessage[]
  missing_slots?: string[]
  welcome?: string
  welcome_message?: string
  suggested_replies?: string[]
  engine_mode?: EngineMode
  ai_disclaimer?: string
}

export interface PresalesChatMessage {
  id: number
  content: string
  intent: PresalesIntent
  extracted_updates?: Record<string, string>
  citations?: Array<Record<string, string>>
  suggested_replies?: string[]
  updated_specs?: Record<string, { old_value: string; new_value: string }>
  ai_disclaimer?: string
}

export interface PresalesChatResult {
  user_message: PresalesChatMessage
  assistant_message: PresalesChatMessage
  assistant_reply?: string
  reply?: string
  collected_specs: Record<string, string>
  updated_specs?: Record<string, { old_value: string; new_value: string }>
  missing_slots: string[]
  product_match: ProductMatch
  engine_mode: EngineMode
  ai_disclaimer: string
}

export interface PresalesPublishResult {
  version: RequirementVersion
  diffs: ChangeDiff[]
  document: DocumentRecord
  product_match: ProductMatch
  ai_disclaimer?: string
}
