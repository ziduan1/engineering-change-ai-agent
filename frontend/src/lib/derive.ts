/**
 * Derivations from the live project snapshot. Nothing here invents a metric: every state, count and
 * suggestion is computed from records the backend returned, and suggestions are deterministic UI rules.
 */
import type { AssemblyAlert, ChangeDiff, ChecklistItem, DecisionStatus, DeliveryRisk, DesignAudit, DesignFinding, DocumentRecord, RequirementVersion } from '../types'
import type { ProjectSnapshot } from './projectData'
import type { ViewKey } from './router'

export type StageKey = 'sales' | 'design' | 'assembly' | 'delivery'
export type StageStatus = 'blocked' | 'todo' | 'review' | 'done'

export const STAGES: { key: StageKey; index: number; name: string; role: string; color: string }[] = [
  { key: 'sales', index: 1, name: '需求', role: '销售｜需求与变更', color: 'var(--req)' },
  { key: 'design', index: 2, name: '设计', role: '设计｜方案比对', color: 'var(--des)' },
  { key: 'assembly', index: 3, name: '装配', role: '装配｜工艺问答 + 变更提醒', color: 'var(--asm)' },
  { key: 'delivery', index: 4, name: '交付', role: '交付｜资料汇总 + 验收清单', color: 'var(--dlv)' },
]

export const DOC_TYPE_LABEL: Record<string, string> = {
  general: '通用资料', sales_raw: '销售需求', change_minutes: '变更纪要', design_doc: '设计方案', sop_manual: '工艺手册',
}
export const docTypeLabel = (type: string) => DOC_TYPE_LABEL[type] ?? type

export const STATUS_TEXT: Record<StageStatus, string> = { blocked: '等待上游', todo: '待处理', review: '待人工确认', done: '已就绪' }

export interface StageFact { label: string; value: string }
export interface StageState {
  key: StageKey
  status: StageStatus
  /** One line describing what this station currently holds. */
  headline: string
  /** Why the station cannot proceed, when blocked. */
  reason?: string
  input: StageFact
  output: StageFact
  pending: number
  pendingLabel: string
  facts: StageFact[]
}

export interface Handoff { from: StageKey; to: StageKey; label: string; value: string; live: boolean }

export interface Derived {
  latestVersion?: RequirementVersion
  previousVersion?: RequirementVersion
  latestChanges: ChangeDiff[]
  latestAudit?: DesignAudit
  auditStale: boolean
  auditVersionLabel?: string
  activeDocs: DocumentRecord[]
  archivedDocs: DocumentRecord[]
  pendingRisks: DeliveryRisk[]
  stages: Record<StageKey, StageState>
  handoffs: Handoff[]
  threads: ChangeThread[]
  queue: QueueItem[]
}

export interface ChangeThread {
  change: ChangeDiff
  finding?: DesignFinding
  alert?: AssemblyAlert
  checks: ChecklistItem[]
  risks: DeliveryRisk[]
}

export interface QueueItem {
  id: string
  stage: StageKey | 'knowledge'
  kind: 'action' | 'review' | 'info'
  title: string
  detail: string
  cta?: { label: string; view: ViewKey; params?: Record<string, string | number> }
  command?: 'import' | 'upload' | 'generate-checklist' | 'open-knowledge'
}

const isChecked = (item: ChecklistItem) => Boolean(Number(item.checked))

export function derive(data: ProjectSnapshot): Derived {
  const { documents, versions, changes, audits, alerts, summary, checklist, qa } = data
  const latestVersion = versions.at(-1)
  const previousVersion = versions.length > 1 ? versions.at(-2) : undefined
  const latestChanges = latestVersion ? changes.filter((c) => c.to_version_id === latestVersion.id) : []
  const latestAudit = audits[0]
  const auditStale = Boolean(latestAudit && latestVersion && latestAudit.requirement_version_id !== latestVersion.id)
  const auditVersionLabel = latestAudit ? versions.find((v) => v.id === latestAudit.requirement_version_id)?.version_label : undefined
  const activeDocs = documents.filter((d) => d.status === 'active')
  const archivedDocs = documents.filter((d) => d.status === 'archived')
  const salesDocs = activeDocs.filter((d) => d.doc_type === 'sales_raw' || d.doc_type === 'change_minutes')
  const designDocs = activeDocs.filter((d) => d.doc_type === 'design_doc')
  const activeSops = activeDocs.filter((d) => d.doc_type === 'sop_manual')
  const archivedSops = archivedDocs.filter((d) => d.doc_type === 'sop_manual')
  const risks = summary?.risks ?? []
  const pendingRisks = risks.filter((r) => r.decision_status === 'pending')
  const findings = latestAudit?.findings ?? []
  const issues = findings.filter((f) => f.finding_type !== 'aligned')
  const openIssues = issues.filter((f) => f.decision_status === 'pending')
  const pendingChanges = changes.filter((c) => c.decision_status === 'pending')
  const pendingAlerts = alerts.filter((a) => a.decision_status === 'pending')
  const checkedCount = checklist.filter(isChecked).length
  const versionSources = new Set(versions.map((v) => v.source_document_id))

  // ---- Stations -----------------------------------------------------------------------------------
  const sales: StageState = {
    key: 'sales',
    status: !salesDocs.length && !versions.length ? 'blocked' : !versions.length ? 'todo' : pendingChanges.length ? 'review' : 'done',
    headline: latestVersion ? `需求 ${latestVersion.version_label}，${latestVersion.summary ?? ''}` : salesDocs.length ? '尚未提取需求基线' : '尚无需求或变更文档',
    reason: !salesDocs.length && !versions.length ? '上传销售沟通记录或变更纪要后开始' : undefined,
    input: { label: '输入文档', value: salesDocs.length ? `${salesDocs.length} 份需求/变更文档` : '无' },
    output: { label: '生效需求', value: latestVersion ? latestVersion.version_label : '未生成' },
    pending: pendingChanges.length,
    pendingLabel: '条变更待确认',
    facts: [
      { label: '需求版本', value: versions.length ? versions.map((v) => v.version_label).join(' → ') : '无' },
      { label: '变更条目', value: `${changes.length} 条，已确认 ${changes.filter((c) => c.decision_status === 'approved').length}` },
    ],
  }

  const design: StageState = {
    key: 'design',
    status: !latestVersion ? 'blocked' : !designDocs.length ? 'blocked' : !latestAudit || auditStale ? 'todo' : openIssues.length ? 'review' : 'done',
    headline: !latestAudit ? (designDocs.length ? '设计方案尚未与需求比对' : '尚无设计方案文档') : latestAudit.summary,
    reason: !latestVersion ? '需要先生成需求版本' : !designDocs.length ? '上传设计方案文档后开始' : undefined,
    input: { label: '比对基准', value: latestAudit ? `需求 ${auditVersionLabel ?? `#${latestAudit.requirement_version_id}`}` : latestVersion ? `需求 ${latestVersion.version_label}` : '无' },
    output: { label: '比对结果', value: latestAudit ? `冲突 ${latestAudit.conflict_count}，遗漏 ${latestAudit.omission_count}，满足 ${latestAudit.aligned_count}` : '未比对' },
    pending: openIssues.length,
    pendingLabel: '条冲突/遗漏待确认',
    facts: [
      { label: '设计方案', value: designDocs.length ? designDocs.map((d) => d.filename).join('、') : '无' },
      { label: '比对记录', value: `${audits.length} 次${auditStale ? `，最近一次基于 ${auditVersionLabel}，已落后于 ${latestVersion?.version_label}` : ''}` },
    ],
  }

  const assembly: StageState = {
    key: 'assembly',
    status: !activeSops.length ? 'blocked' : pendingAlerts.length ? 'review' : alerts.length || qa.length ? 'done' : 'todo',
    headline: activeSops.length ? `检索范围：${activeSops.length} 份生效工艺手册${archivedSops.length ? `，已屏蔽 ${archivedSops.length} 份作废手册` : ''}` : '尚无生效的工艺手册',
    reason: !activeSops.length ? '上传或恢复一份生效工艺手册后可问答' : undefined,
    input: { label: '上游变更', value: `${changes.filter((c) => c.decision_status !== 'rejected').length} 条未驳回变更` },
    output: { label: '装配提醒', value: alerts.length ? `${alerts.length} 条，已签收 ${alerts.filter((a) => a.decision_status === 'approved').length}` : '无' },
    pending: pendingAlerts.length,
    pendingLabel: '条提醒待签收',
    facts: [
      { label: '工艺问答', value: `${qa.length} 次，已确认 ${qa.filter((q) => q.decision_status === 'approved').length}` },
      { label: '作废屏蔽', value: archivedDocs.length ? archivedDocs.map((d) => d.filename).join('、') : '无归档文档' },
    ],
  }

  const allChecked = checklist.length > 0 && checkedCount === checklist.length
  const delivery: StageState = {
    key: 'delivery',
    status: !latestVersion ? 'blocked' : !checklist.length ? 'todo' : pendingRisks.length || !allChecked ? 'review' : 'done',
    headline: checklist.length ? `验收清单 ${checkedCount}/${checklist.length} 项已勾选` : '尚未生成出厂验收清单',
    reason: !latestVersion ? '需要需求版本才能生成验收项' : undefined,
    input: { label: '风险识别', value: `${risks.length} 条，待评审 ${pendingRisks.length}` },
    output: { label: '验收清单', value: checklist.length ? `${checkedCount}/${checklist.length}` : '未生成' },
    pending: pendingRisks.length + (checklist.length - checkedCount),
    pendingLabel: '项风险或验收待处理',
    facts: [
      { label: '生效资料', value: `${activeDocs.length} 份` },
      { label: '归档资料', value: `${archivedDocs.length} 份` },
    ],
  }

  const stages = { sales, design, assembly, delivery }

  // ---- Handoffs between stations -----------------------------------------------------------------
  const sopChecks = checklist.filter((i) => i.category === 'sop').length
  const handoffs: Handoff[] = [
    { from: 'sales', to: 'design', label: '需求基准', value: latestVersion ? latestVersion.version_label : '未发布', live: Boolean(latestVersion) },
    { from: 'design', to: 'assembly', label: '变更提醒', value: alerts.length ? `${alerts.length} 条` : '无', live: alerts.length > 0 },
    { from: 'assembly', to: 'delivery', label: '工艺放行', value: sopChecks ? `${sopChecks} 项` : '未生成', live: sopChecks > 0 },
  ]

  // ---- Change threads: one engineering change followed through every station ------------------------
  const threads: ChangeThread[] = latestChanges.map((change) => ({
    change,
    finding: findings.find((f) => f.spec_key === change.spec_key),
    alert: alerts.find((a) => a.change_diff_id === change.id),
    checks: checklist.filter((i) => i.related_spec_key && i.related_spec_key === change.spec_key),
    risks: risks.filter((r) => r.source_ref.includes(change.spec_key)),
  }))

  // ---- Agent work queue (deterministic rules over the snapshot) --------------------------------------
  const queue: QueueItem[] = []
  if (!documents.length) {
    queue.push({ id: 'import', stage: 'knowledge', kind: 'action', title: '导入项目资料', detail: '当前项目还没有文档。可以导入 data/ 目录，或上传 TXT、MD、DOCX、PDF 文件。', command: 'import' })
  }
  const firstSales = salesDocs.find((d) => d.doc_type === 'sales_raw') ?? salesDocs[0]
  if (!versions.length && firstSales) {
    queue.push({ id: 'extract-baseline', stage: 'sales', kind: 'action', title: '提取需求基线', detail: `从「${firstSales.filename}」提取第一版结构化需求。`, cta: { label: '去提取', view: 'sales', params: { doc: firstSales.id } } })
  }
  const unusedMinutes = versions.length ? activeDocs.filter((d) => d.doc_type === 'change_minutes' && !versionSources.has(d.id)) : []
  if (unusedMinutes.length) {
    queue.push({ id: 'extract-next', stage: 'sales', kind: 'action', title: '解析变更纪要，生成下一版需求', detail: `「${unusedMinutes[0].filename}」尚未生成需求版本。`, cta: { label: '去解析', view: 'sales', params: { doc: unusedMinutes[0].id } } })
  }
  if (pendingChanges.length) {
    queue.push({ id: 'review-changes', stage: 'sales', kind: 'review', title: `审核 ${pendingChanges.length} 条需求变更`, detail: listLabels(pendingChanges.map((c) => c.label)), cta: { label: '去审核', view: 'sales', params: { change: pendingChanges[0].id } } })
  }
  if (latestVersion && designDocs.length && (!latestAudit || auditStale)) {
    queue.push({
      id: 'compare-design', stage: 'design', kind: 'action',
      title: auditStale ? `用 ${latestVersion.version_label} 重新比对设计方案` : `用 ${latestVersion.version_label} 比对设计方案`,
      detail: auditStale ? `最近一次比对基于 ${auditVersionLabel}，需求已更新到 ${latestVersion.version_label}。` : `「${designDocs[0].filename}」尚未与最新需求比对。`,
      cta: { label: '去比对', view: 'design', params: { doc: designDocs[0].id } },
    })
  }
  if (openIssues.length) {
    queue.push({ id: 'review-findings', stage: 'design', kind: 'review', title: `确认 ${openIssues.length} 条设计冲突或遗漏`, detail: listLabels(openIssues.map((f) => f.label)), cta: { label: '去确认', view: 'design', params: { finding: openIssues[0].id } } })
  }
  if (pendingAlerts.length) {
    queue.push({ id: 'sign-alerts', stage: 'assembly', kind: 'review', title: `签收 ${pendingAlerts.length} 条装配变更提醒`, detail: listLabels(pendingAlerts.map((a) => a.title.replace(/^装配变更提醒：/, ''))), cta: { label: '去签收', view: 'assembly', params: { alert: pendingAlerts[0].id } } })
  }
  if (pendingRisks.length) {
    queue.push({ id: 'review-risks', stage: 'delivery', kind: 'review', title: `评审 ${pendingRisks.length} 条交付风险`, detail: listLabels(pendingRisks.map((r) => r.title)), cta: { label: '去评审', view: 'delivery', params: { risk: pendingRisks[0].id } } })
  }
  if (latestVersion && !checklist.length) {
    queue.push({ id: 'gen-checklist', stage: 'delivery', kind: 'action', title: '生成出厂验收清单', detail: `根据需求 ${latestVersion.version_label}、变更、设计审计和生效工艺生成 FAT/SAT 验收项。`, command: 'generate-checklist', cta: { label: '查看交付', view: 'delivery' } })
  } else if (checklist.length && !allChecked) {
    const first = checklist.find((i) => !isChecked(i))
    queue.push({ id: 'finish-checklist', stage: 'delivery', kind: 'action', title: `完成剩余 ${checklist.length - checkedCount} 项验收`, detail: `已勾选 ${checkedCount}/${checklist.length}。`, cta: { label: '去验收', view: 'delivery', params: first ? { item: first.id } : undefined } })
  }
  if (archivedDocs.length) {
    queue.push({ id: 'archived-info', stage: 'knowledge', kind: 'info', title: `问答已屏蔽 ${archivedDocs.length} 份归档文档`, detail: listLabels(archivedDocs.map((d) => d.filename)), command: 'open-knowledge' })
  }
  if (documents.length && !queue.some((q) => q.kind !== 'info')) {
    queue.push({ id: 'all-clear', stage: 'delivery', kind: 'info', title: '四个阶段暂无待办', detail: '所有变更、设计发现、装配提醒和交付风险均已处理，验收清单已全部勾选。' })
  }

  return { latestVersion, previousVersion, latestChanges, latestAudit, auditStale, auditVersionLabel, activeDocs, archivedDocs, pendingRisks, stages, handoffs, threads, queue }
}


function listLabels(labels: string[]): string {
  const unique = [...new Set(labels)]
  return unique.length > 3 ? `${unique.slice(0, 3).join('、')} 等 ${unique.length} 项` : unique.join('、')
}

export function decisionTone(status: DecisionStatus | undefined): 'ok' | 'wait' | 'bad' {
  return status === 'approved' ? 'ok' : status === 'rejected' ? 'bad' : 'wait'
}

export const DECISION_TEXT: Record<DecisionStatus, string> = { pending: '待确认', approved: '已确认', rejected: '已驳回' }

export function fmtTime(value?: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
