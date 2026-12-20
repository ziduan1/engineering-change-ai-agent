import { useEffect, useMemo, useState } from 'react'
import { Check, RotateCcw, ShieldAlert, X } from 'lucide-react'
import type { DecisionStatus } from '../types'

interface AiDecisionGuardProps {
  item?: {
    decision_status?: DecisionStatus
    ai_disclaimer?: string
    reviewer_role?: string
    review_comment?: string
    reviewed_at?: string | null
  }
  role?: string
  status?: DecisionStatus
  disclaimer?: string
  reviewerRole?: string
  reviewerComment?: string
  reviewedAt?: string | null
  defaultRole?: string
  onDecision: (decision: DecisionStatus, reviewerRole: string, comment: string) => Promise<void> | void
  compact?: boolean
}

const statusLabel: Record<DecisionStatus, string> = {
  pending: '待工程师确认',
  approved: '已确认',
  rejected: '已驳回',
}

export function AiDecisionGuard({
  item,
  role,
  status = 'pending',
  disclaimer = 'AI 仅作辅助提醒，不替代工程师决策',
  reviewerRole = '',
  reviewerComment = '',
  reviewedAt,
  defaultRole = '工程师',
  onDecision,
  compact = true,
}: AiDecisionGuardProps) {
  const resolvedStatus = item?.decision_status ?? status
  const resolvedDisclaimer = item?.ai_disclaimer ?? disclaimer
  const resolvedReviewerRole = item?.reviewer_role ?? reviewerRole
  const resolvedReviewerComment = item?.review_comment ?? reviewerComment
  const [reviewerRoleInput, setReviewerRoleInput] = useState(resolvedReviewerRole || role || defaultRole)
  const [comment, setComment] = useState(resolvedReviewerComment)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const effectiveStatus = resolvedStatus || 'pending'
  const formattedTime = useMemo(() => (item?.reviewed_at ?? reviewedAt) ? new Date(item?.reviewed_at ?? reviewedAt ?? '').toLocaleString('zh-CN', { hour12: false }) : '', [item?.reviewed_at, reviewedAt])

  useEffect(() => {
    setReviewerRoleInput(resolvedReviewerRole || role || defaultRole)
    setComment(resolvedReviewerComment)
  }, [defaultRole, resolvedReviewerComment, resolvedReviewerRole, role])

  async function submit(decision: DecisionStatus) {
    setSaving(true)
    setError('')
    try {
      await onDecision(decision, reviewerRoleInput.trim() || role || defaultRole, comment.trim())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存审批状态失败')
    } finally {
      setSaving(false)
    }
  }

  if (compact) {
    return <div className="mt-3 border-t border-slate-100 pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-amber-900">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
        <span className="min-w-0 flex-1 leading-5">{resolvedDisclaimer}</span>
        <span className={`rounded-full px-2 py-1 font-semibold ${effectiveStatus === 'approved' ? 'bg-emerald-100 text-emerald-700' : effectiveStatus === 'rejected' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>{statusLabel[effectiveStatus]}</span>
        <button type="button" disabled={saving} onClick={() => void submit('approved')} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><Check className="h-3.5 w-3.5" />确认</button>
        <button type="button" disabled={saving} onClick={() => void submit('rejected')} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"><X className="h-3.5 w-3.5" />驳回</button>
        <button type="button" onClick={() => setDetailsOpen((open) => !open)} className="rounded-md border border-amber-300 bg-white/70 px-2.5 py-1.5 font-semibold text-amber-900 hover:bg-white">{detailsOpen ? '收起批注' : '批注/角色'}</button>
        {effectiveStatus !== 'pending' && <button type="button" disabled={saving} onClick={() => void submit('pending')} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-3.5 w-3.5" />重置</button>}
      </div>
      {(detailsOpen || resolvedReviewerRole || resolvedReviewerComment || formattedTime) && <div className="mt-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="grid gap-2 sm:grid-cols-[150px_1fr]"><label><span className="mb-1 block font-medium text-slate-500">审批角色</span><input value={reviewerRoleInput} onChange={(event) => setReviewerRoleInput(event.target.value)} className="control w-full text-xs" /></label><label><span className="mb-1 block font-medium text-slate-500">工程师批注</span><input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="补充核验依据或驳回理由" className="control w-full text-xs" /></label></div>
        {(resolvedReviewerRole || formattedTime || resolvedReviewerComment) && <p className="mt-2 text-slate-500">{resolvedReviewerRole && `操作人 ${resolvedReviewerRole} `}{formattedTime && `· ${formattedTime} `}{resolvedReviewerComment && `· ${resolvedReviewerComment}`}</p>}
      </div>}
      {error && <p className="mt-2 font-medium text-rose-600">{error}</p>}
    </div>
  }

  return (
    <div className={`mt-4 border-t border-slate-100 pt-3 ${compact ? 'text-xs' : ''}`}>
      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="leading-5">{resolvedDisclaimer}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-[150px] flex-1">
          <span className="mb-1 block text-[11px] font-medium text-slate-500">审批角色</span>
          <input value={reviewerRoleInput} onChange={(event) => setReviewerRoleInput(event.target.value)} className="w-full rounded-md border border-slate-200 px-2.5 py-2 text-sm outline-none ring-cyan-100 focus:ring-2" />
        </label>
        <label className="min-w-[220px] flex-[2]">
          <span className="mb-1 block text-[11px] font-medium text-slate-500">工程师批注</span>
          <input value={comment} onChange={(event) => setComment(event.target.value)} placeholder="补充核验依据或驳回理由" className="w-full rounded-md border border-slate-200 px-2.5 py-2 text-sm outline-none ring-cyan-100 focus:ring-2" />
        </label>
        <div className="flex gap-2">
          <button disabled={saving} onClick={() => void submit('approved')} className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><Check className="h-4 w-4" />工程师确认</button>
          <button disabled={saving} onClick={() => void submit('rejected')} className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-3 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"><X className="h-4 w-4" />驳回</button>
          {effectiveStatus !== 'pending' && <button disabled={saving} onClick={() => void submit('pending')} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><RotateCcw className="h-4 w-4" />重置待审</button>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className={`rounded-full px-2 py-1 font-semibold ${effectiveStatus === 'approved' ? 'bg-emerald-100 text-emerald-700' : effectiveStatus === 'rejected' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>{statusLabel[effectiveStatus]}</span>
        {resolvedReviewerRole && <span>操作人 {resolvedReviewerRole}</span>}
        {formattedTime && <span>时间 {formattedTime}</span>}
        {resolvedReviewerComment && <span>批注 {resolvedReviewerComment}</span>}
      </div>
      {error && <p className="mt-2 text-xs font-medium text-rose-600">{error}</p>}
    </div>
  )
}

export default AiDecisionGuard
