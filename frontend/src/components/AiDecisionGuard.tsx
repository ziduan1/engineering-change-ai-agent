import { useEffect, useId, useState } from 'react'
import { Check, RotateCcw, ShieldAlert, X } from 'lucide-react'
import type { DecisionStatus } from '../types'
import { DecisionChip } from './ui'
import { fmtTime } from '../lib/derive'

export const AI_DISCLAIMER = 'AI 仅作辅助提醒，不替代工程师决策'

interface DecisionItem {
  decision_status?: DecisionStatus
  ai_disclaimer?: string
  reviewer_role?: string
  review_comment?: string
  reviewed_at?: string | null
}

interface AiDecisionGuardProps {
  item?: DecisionItem
  role?: string
  onDecision: (decision: DecisionStatus, reviewerRole: string, comment: string) => Promise<void> | void
  /** Label of the approve button, e.g. 确认已知悉 for assembly alerts. */
  approveLabel?: string
}

/**
 * Engineer sign-off strip. Every AI judgement carries the fixed disclaimer, an approve/reject pair with a role
 * and comment, and the persisted decision record returned by the backend.
 */
export function AiDecisionGuard({ item, role = '工程师', onDecision, approveLabel = '工程师确认' }: AiDecisionGuardProps) {
  const status = item?.decision_status ?? 'pending'
  const [reviewer, setReviewer] = useState(item?.reviewer_role || role)
  const [comment, setComment] = useState(item?.review_comment ?? '')
  const [saving, setSaving] = useState<DecisionStatus | null>(null)
  const [error, setError] = useState('')
  const id = useId()

  useEffect(() => {
    setReviewer(item?.reviewer_role || role)
    setComment(item?.review_comment ?? '')
  }, [item?.reviewer_role, item?.review_comment, role])

  async function submit(decision: DecisionStatus) {
    setSaving(decision)
    setError('')
    try {
      await onDecision(decision, reviewer.trim() || role, comment.trim())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '审批状态保存失败')
    } finally {
      setSaving(null)
    }
  }

  return <div className="mt-3 rounded border border-paper-line bg-[#fafbfc]">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--line-2)] px-3 py-1.5">
      <span className="inline-flex items-center gap-1.5 font-semibold text-wait" style={{ fontSize: '0.82rem' }}><ShieldAlert className="h-3.5 w-3.5" />{item?.ai_disclaimer || AI_DISCLAIMER}</span>
      <span className="ml-auto flex flex-wrap items-center gap-2 text-txt-3" style={{ fontSize: '0.8rem' }}>
        <DecisionChip status={status} />
        {status !== 'pending' && item?.reviewer_role && <span>{item.reviewer_role}</span>}
        {status !== 'pending' && item?.reviewed_at && <span className="num">{fmtTime(item.reviewed_at)}</span>}
        {status !== 'pending' && item?.review_comment && <span className="max-w-[28rem] truncate text-txt-2" title={item.review_comment}>“{item.review_comment}”</span>}
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2">
      <label className="sr-only" htmlFor={`${id}-role`}>审批角色</label>
      <input id={`${id}-role`} value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="control w-36" style={{ height: '1.95rem' }} title="审批角色" />
      <label className="sr-only" htmlFor={`${id}-comment`}>工程师批注</label>
      <input id={`${id}-comment`} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="批注：核验依据或驳回理由" className="control min-w-[10rem] flex-1" style={{ height: '1.95rem' }} />
      <button disabled={saving !== null} onClick={() => void submit('approved')} className="btn-ok btn-sm"><Check className="h-4 w-4" />{saving === 'approved' ? '保存中' : approveLabel}</button>
      <button disabled={saving !== null} onClick={() => void submit('rejected')} className="btn-bad btn-sm"><X className="h-4 w-4" />{saving === 'rejected' ? '保存中' : '驳回'}</button>
      {status !== 'pending' && <button disabled={saving !== null} onClick={() => void submit('pending')} className="btn-ghost btn-sm" title="撤回决定，恢复为待确认"><RotateCcw className="h-4 w-4" />重置待审</button>}
    </div>
    {error && <p className="m-0 px-3 pb-2 font-semibold text-bad" style={{ fontSize: '0.82rem' }}>{error}</p>}
  </div>
}

export default AiDecisionGuard
