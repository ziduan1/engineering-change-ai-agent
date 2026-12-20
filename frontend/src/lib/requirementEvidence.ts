import type { ChangeCase } from './changeDesk'

export interface RequirementEvidence {
  status: 'located' | 'unavailable' | 'missing' | 'absent'
  text?: string
  line?: number
  section?: string
}

interface EvidenceQuery {
  value: string
  otherValue?: string
  label: string
  stored?: string
  side: 'before' | 'after'
}

/** Formatting may vary between the extracted value and the original document. */
function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[−–—]/g, '-')
    .replace(/[～〜]/g, '~')
    .replace(/[\s*`]/g, '')
    .replace(/(?<=\d|°c)(?:至|到)(?=[-−]?\d)/g, '~')
}

function containsValue(text: string, value: string): boolean {
  if (!value) return false
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    const prev = text[at - 1] ?? ''
    const next = text[at + value.length] ?? ''
    // A code or numeric quantity must not match the interior of a different value.
    const leftOK = !/^[a-z0-9.]/.test(value) || !/[a-z0-9.]/.test(prev)
    const rightOK = !/[a-z0-9.]$/.test(value) || !/[a-z0-9.]/.test(next)
    if (leftOK && rightOK) return true
  }
  return false
}

function labelTerms(label: string): string[] {
  const cleaned = normalize(label)
  const parts = cleaned.split(/[\s/、()（）]+/).filter((part) => part.length >= 2)
  return [...new Set([cleaned, ...parts].filter(Boolean))]
}

/**
 * Locate a literal excerpt in the document linked to the requirement version.
 * The original extraction can point at an unrelated paragraph. Keep the
 * backend record intact and rank actual source lines by value and field context.
 */
export function locateRequirementEvidence(content: string | undefined, query: EvidenceQuery): RequirementEvidence {
  const value = normalize(query.value)
  if (!value) return { status: 'absent' }
  if (content === undefined) return { status: 'unavailable', text: query.stored?.trim() || undefined }

  const terms = labelTerms(query.label)
  const stored = normalize(query.stored ?? '')
  const other = normalize(query.otherValue ?? '')
  let heading: string | undefined
  let best: { evidence: RequirementEvidence; score: number } | undefined
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    const trimmed = line.trim()
    if (/^#{1,6}\s/.test(trimmed)) heading = trimmed.replace(/^#+\s*/, '')
    const comparable = normalize(trimmed)
    if (!containsValue(comparable, value)) continue

    const section = heading ? normalize(heading) : ''
    const fieldMatch = terms.reduce((score, term) => score + (comparable.includes(term) ? 8 : section.includes(term) ? 4 : 0), 0)
    const isCurrent = /变更后|新需求|变更生效|更新后|最新需求|修订后|现要求|调整后/.test(comparable)
    const isPrevious = /原需求|变更前|原基准|旧要求|调整前|原要求/.test(comparable)
    const directional = query.side === 'after' ? Number(isCurrent) * 12 - Number(isPrevious && !isCurrent) * 8 : Number(isPrevious) * 8
    const bothValues = other !== value && containsValue(comparable, other)
    const isHeading = /^#{1,6}\s/.test(trimmed)
    const score = 20 + fieldMatch + directional + (bothValues ? 2 : 0) + (stored && comparable === stored ? 1 : 0)
      - (isHeading ? 7 : 0) - Math.min(8, Math.max(0, trimmed.length - 80) / 70)
    if (!best || score > best.score) {
      best = { score, evidence: { status: 'located', text: trimmed, line: index + 1, section: heading } }
    }
  }
  return best?.evidence ?? { status: 'missing' }
}

export function requirementEvidence(c: ChangeCase, contents: Record<number, string> | null, side: 'before' | 'after'): RequirementEvidence {
  const before = side === 'before'
  const doc = before ? c.fromDoc : c.toDoc
  return locateRequirementEvidence(doc ? contents?.[doc.id] : undefined, {
    value: before ? c.change.old_value : c.change.new_value,
    otherValue: before ? c.change.new_value : c.change.old_value,
    label: c.change.label,
    stored: before ? c.change.old_evidence : c.change.new_evidence,
    side,
  })
}

/** An unchanged statement can be extracted as a replacement value by the backend. */
export function isUnchangedStatement(value: string): boolean {
  return /^(?:保持不变|维持不变|不变|无变化|维持原状|沿用原方案|unchanged|nochange)[。.!！]?$/.test(normalize(value))
}
