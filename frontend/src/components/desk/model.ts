/**
 * Presentation model for the review desk: states, questions and the next action for one change.
 * Templates are generic sentences; every value inside them comes from the change and its joined records.
 */
import type { ChangeCase, RoleKey } from '../../lib/changeDesk'
import { isChecked, parseCount, plainMd } from '../../lib/changeDesk'
import { isUnchangedStatement } from '../../lib/requirementEvidence'
import type { PartDef } from '../../equipment/profiles'
import type { PartState } from '../../equipment/DroneDockArt'

export function partState(c: ChangeCase): PartState {
  const d = c.design
  if (d.state === 'current') return d.finding.finding_type
  if (d.state === 'stale') return 'stale'
  return 'unknown'
}

export const STATE_WORD: Record<PartState, string> = {
  conflict: '设计冲突', omission: '方案缺失', aligned: '已满足', stale: '比对过期', unknown: '未比对',
}

/** What the existing design says for this change: the design record when present, else the previous requirement. */
export function designValue(c: ChangeCase): string {
  const d = c.design
  if ((d.state === 'current' || d.state === 'stale') && d.finding) {
    if (d.finding.finding_type === 'omission') return '未配置'
    return shorten(plainMd(d.finding.design_value))
  }
  return c.change.old_value || '无'
}

export function shorten(s: string, n = 26): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

function unitOf(value: string): string {
  return value.match(/\d+\s*([\u4e00-\u9fa5])/)?.[1] ?? '个'
}

/** The single question that opens the desk for this change. */
export function questionFor(c: ChangeCase, part?: PartDef): string {
  const { change } = c
  const name = part?.name ?? change.label
  if (change.change_type === 'modified' && isUnchangedStatement(change.new_value)) return `「${change.label}」原文表示不变，变更记录需要核对吗？`
  if (part?.kind === 'count') {
    const have = parseCount(designValue(c)) ?? parseCount(change.old_value)
    const want = parseCount(change.new_value)
    if (have !== undefined && want !== undefined && want > have) return `${name}要多出 ${want - have} 个${unitOf(change.new_value)}位，放在哪里？`
  }
  if (part?.kind === 'perimeter' && change.new_value) return `${name}要达到 ${change.new_value}，现有设计差在哪？`
  if (part?.kind === 'module' && partState(c) === 'omission') return `要求新增${change.label}，方案里有吗？`
  if (change.change_type === 'added') return `新增需求「${change.label}」，方案跟上了吗？`
  if (change.change_type === 'removed') return `需求移除了「${change.label}」，下游是否同步？`
  return `${change.label}改为 ${shorten(change.new_value || '无', 18)}，方案跟上了吗？`
}

export const ROLE_META: Record<RoleKey, { name: string; question: string; owner: string; color: string }> = {
  sales: { name: '需求', question: '改了什么，依据是什么？', owner: '销售/项目经理', color: 'var(--req)' },
  design: { name: '设计', question: '现有方案满足新要求吗？', owner: '机械/电气工程师', color: 'var(--des)' },
  assembly: { name: '装配', question: '按哪份生效工艺装？', owner: '装配工艺主管', color: 'var(--asm)' },
  delivery: { name: '交付', question: '哪些验收项与它有关？', owner: '交付项目经理', color: 'var(--dlv)' },
}

export interface NextAction {
  role: RoleKey
  owner: string
  title: string
  detail: string
  /** In-desk action (switch evidence or focus the decision strip), or a workbench route. */
  kind: 'decide' | 'workbench' | 'generate' | 'done'
  link?: string
}

/** One dominant next action, chosen in workflow order from the records' true states. */
export function nextAction(c: ChangeCase, opts: { hasDesignDoc: boolean; designHref?: string; checklistEmpty: boolean; deliveryHref?: string }): NextAction {
  const { change, design, alert, checks } = c
  if (change.decision_status === 'pending') return { role: 'sales', owner: ROLE_META.sales.owner, kind: 'decide', title: '确认或驳回这条需求变更', detail: '变更尚未经人工确认，下游提醒与验收仍以待确认状态流转。' }
  if (change.decision_status === 'rejected') return { role: 'sales', owner: ROLE_META.sales.owner, kind: 'done', title: '变更已驳回', detail: '已驳回的变更不再生成装配提醒；如需恢复，可在下方重置为待审。' }
  if (design.state === 'unavailable' || design.state === 'stale') {
    return {
      role: 'design', owner: ROLE_META.design.owner, kind: 'workbench', link: opts.designHref,
      title: design.state === 'stale' ? `用需求 ${c.toVersion?.version_label ?? ''} 重新比对设计方案` : '把设计方案与最新需求比对',
      detail: opts.hasDesignDoc ? '当前没有覆盖这一需求版本的设计比对记录。' : '项目中还没有生效的设计方案文档。',
    }
  }
  if (design.state === 'current' && design.finding.finding_type !== 'aligned' && design.finding.decision_status === 'pending') {
    return { role: 'design', owner: ROLE_META.design.owner, kind: 'decide', title: `确认这条${design.finding.finding_type === 'conflict' ? '设计冲突' : '设计遗漏'}`, detail: '确认只表示认可这一判断，整改和复验仍需在设计与交付环节完成。' }
  }
  if (alert && alert.decision_status === 'pending') return { role: 'assembly', owner: ROLE_META.assembly.owner, kind: 'decide', title: '签收装配变更提醒', detail: '提醒引用的是当前生效工艺，签收前请核对引用章节。' }
  if (opts.checklistEmpty) return { role: 'delivery', owner: ROLE_META.delivery.owner, kind: 'generate', title: '生成出厂验收清单', detail: '验收项由需求、变更、设计比对和生效工艺生成。' }
  const open = checks.filter((i) => !isChecked(i))
  if (open.length) return { role: 'delivery', owner: ROLE_META.delivery.owner, kind: 'workbench', link: opts.deliveryHref, title: `完成 ${open.length} 项相关验收`, detail: `与这条变更相关的验收项已勾选 ${checks.length - open.length}/${checks.length}。` }
  return { role: 'delivery', owner: '—', kind: 'done', title: '这条变更在四个环节均已处理', detail: '需求已确认，设计、装配与验收记录都没有待办。' }
}
