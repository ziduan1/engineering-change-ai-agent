import type { RequirementEvidence } from '../../lib/requirementEvidence'
import { ProvenanceTag, Verbatim } from './Verbatim'

export function EvidenceLocation({ evidence }: { evidence: RequirementEvidence }) {
  if (evidence.status !== 'located') return null
  return <span className="evidence-location">正文第 {evidence.line} 行</span>
}

/** Show the strength of the source match without changing the extracted requirement. */
export function RequirementQuote({ evidence, tokens, clamp }: { evidence: RequirementEvidence; tokens?: string[]; clamp?: number }) {
  if (evidence.status === 'located') return <Verbatim text={evidence.text} tokens={tokens} clamp={clamp} />
  if (evidence.status === 'absent') return <p className="m-0 text-txt-3 text-sm">该版本没有对应要求值。</p>
  if (evidence.status === 'unavailable') return <div className="space-y-1">
    <p className="m-0 text-wait text-sm">正文尚未读取，原记录摘录待核对。</p>
    {evidence.text && <><ProvenanceTag kind="record" /><Verbatim text={evidence.text} clamp={clamp} /></>}
  </div>
  return <p className="m-0 rounded border border-dashed border-wait/30 bg-wait-soft px-3 py-2 text-wait text-sm">
    未在对应来源正文中定位到该要求值，请查看全文并由工程师核对。
  </p>
}
