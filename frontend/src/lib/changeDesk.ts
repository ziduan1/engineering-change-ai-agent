/**
 * Change desk joins: one engineering change followed through the four roles.
 *
 * Every join uses stored identifiers first (project, requirement version, audit, change_diff_id) and only then the
 * specification key inside that already-scoped set. Nothing here contains business values: all text, values and
 * counts come from the records the backend returned.
 */
import type { AssemblyAlert, ChangeDiff, ChecklistItem, Citation, DeliveryRisk, DesignAudit, DesignFinding, DocumentRecord, RequirementVersion } from '../types'
import type { ProjectSnapshot } from './projectData'

export type RoleKey = 'sales' | 'design' | 'assembly' | 'delivery'
export const ROLE_KEYS: RoleKey[] = ['sales', 'design', 'assembly', 'delivery']

/** Design side of a change: found in an audit of the same requirement version, in an older audit, or nowhere. */
export type DesignLink =
  | { state: 'current'; audit: DesignAudit; finding: DesignFinding; designDoc?: DocumentRecord }
  | { state: 'not-covered'; audit: DesignAudit; designDoc?: DocumentRecord }
  | { state: 'stale'; audit: DesignAudit; finding?: DesignFinding; auditVersion?: RequirementVersion; designDoc?: DocumentRecord }
  | { state: 'unavailable' }

export interface CitationView { citation: Citation; doc?: DocumentRecord; archived: boolean }

export interface ChangeCase {
  change: ChangeDiff
  toVersion?: RequirementVersion
  fromVersion?: RequirementVersion
  /** Source documents of the two requirement versions (by version.source_document_id). */
  toDoc?: DocumentRecord
  fromDoc?: DocumentRecord
  design: DesignLink
  alert?: AssemblyAlert
  citations: CitationView[]
  checks: ChecklistItem[]
  risks: DeliveryRisk[]
}

export function buildCase(change: ChangeDiff, data: ProjectSnapshot): ChangeCase {
  const { versions, documents, audits, alerts, checklist, summary } = data
  const docById = (id?: number) => (id === undefined ? undefined : documents.find((d) => d.id === id))
  const toVersion = versions.find((v) => v.id === change.to_version_id)
  const fromVersion = change.from_version_id ? versions.find((v) => v.id === change.from_version_id) : undefined

  // Design: audits are newest first. Prefer an audit of the same requirement version as this change.
  const sameVersion = audits.filter((a) => a.requirement_version_id === change.to_version_id)
  let design: DesignLink = { state: 'unavailable' }
  if (sameVersion.length) {
    const audit = sameVersion[0]
    const finding = (audit.findings ?? []).find((f) => f.audit_id === audit.id && f.spec_key === change.spec_key)
    design = finding ? { state: 'current', audit, finding, designDoc: docById(audit.design_document_id) } : { state: 'not-covered', audit, designDoc: docById(audit.design_document_id) }
  } else if (audits.length) {
    const audit = audits[0]
    design = {
      state: 'stale', audit, auditVersion: versions.find((v) => v.id === audit.requirement_version_id), designDoc: docById(audit.design_document_id),
      finding: (audit.findings ?? []).find((f) => f.audit_id === audit.id && f.spec_key === change.spec_key),
    }
  }

  // Assembly: alerts are generated per change, so join strictly by change_diff_id.
  const alert = alerts.find((a) => a.change_diff_id === change.id && a.project_id === change.project_id)
  const citations: CitationView[] = (alert?.related_sop_citations ?? []).map((citation) => {
    const doc = docById(citation.document_id)
    return { citation, doc, archived: doc?.status === 'archived' }
  })

  // Delivery: checklist rows carry related_spec_key; risks reference the spec key in source_ref.
  const checks = checklist.filter((i) => i.project_id === change.project_id && Boolean(i.related_spec_key) && i.related_spec_key === change.spec_key)
  const risks = (summary?.risks ?? []).filter((r) => r.project_id === change.project_id && refersTo(r.source_ref, change.spec_key))

  return { change, toVersion, fromVersion, toDoc: docById(toVersion?.source_document_id), fromDoc: docById(fromVersion?.source_document_id), design, alert, citations, checks, risks }
}

/** source_ref values look like "change_diffs.power_supply/battery_heating"; match whole keys only. */
function refersTo(sourceRef: string, specKey: string): boolean {
  return sourceRef.split(/[^a-zA-Z0-9_]+/).includes(specKey)
}

export const isChecked = (item: ChecklistItem) => Boolean(Number(item.checked))

/* ------------------------------------------------------------------------------------------------ */
/* Value comparison and highlighting                                                                  */

/** Splits a specification value into comparable tokens: signed numbers with units, codes, or words. */
export function valueTokens(value: string): string[] {
  if (!value) return []
  const found = value.match(/[-−]?\d+(?:\.\d+)?\s*(?:[a-zA-Z℃°%²·]+|[\u4e00-\u9fa5]{1,2})?|[A-Za-z]+\d+[A-Za-z0-9]*|[\u4e00-\u9fa5A-Za-z]{2,}/g) ?? []
  return [...new Set(found.map((t) => t.trim()).filter(Boolean))]
}

/** Tokens of `value` that are absent from `other`: the differing phrase, unit or value. */
export function differingTokens(value: string, other: string): string[] {
  const norm = (t: string) => t.replace(/\s+/g, '').replace('−', '-').toLowerCase()
  const otherSet = new Set(valueTokens(other).map(norm))
  return valueTokens(value).filter((t) => !otherSet.has(norm(t)))
}

/** Builds a tolerant pattern for one token: optional spaces between number and unit, case-insensitive codes. */
function tokenPattern(token: string): string {
  const escaped = token.replace(/\s+/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return escaped.split('').map((ch, i, all) => {
    const next = all[i + 1]
    const boundary = next && /\d/.test(ch) !== /\d/.test(next)
    return ch + (boundary ? '\\s*' : '')
  }).join('').replace(/^-/, '[-−]')
}

export interface Segment { text: string; hit: boolean }

/** Splits verbatim text into plain and highlighted segments. Highlights only where a token really occurs. */
export function highlight(text: string, tokens: string[]): { segments: Segment[]; hits: number } {
  if (!text) return { segments: [], hits: 0 }
  const usable = tokens.filter((t) => t.replace(/\s+/g, '').length >= 2 || /\d/.test(t))
  if (!usable.length) return { segments: [{ text, hit: false }], hits: 0 }
  const lookahead = '(?![\\d.])'
  const re = new RegExp(`(?<![\\d.])(${usable.map(tokenPattern).sort((a, b) => b.length - a.length).join('|')})${lookahead}`, 'gi')
  const segments: Segment[] = []
  let last = 0
  let hits = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) segments.push({ text: text.slice(last, at), hit: false })
    segments.push({ text: m[0], hit: true })
    hits += 1
    last = at + m[0].length
  }
  if (last < text.length) segments.push({ text: text.slice(last), hit: false })
  return { segments, hits }
}

/** Parses the leading integer of a count value with an optional unit. */
export function parseCount(value?: string): number | undefined {
  const m = value?.match(/(\d+)\s*(?:[\u4e00-\u9fa5]|$)/)
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 && n < 100 ? n : undefined
}

/* ------------------------------------------------------------------------------------------------ */
/* Source sections                                                                                    */

/**
 * Returns the verbatim text of the section whose heading matches `title`, from a stored document body.
 * Matching ignores Markdown markers and surrounding whitespace; nothing is returned when no heading matches.
 */
export function sectionText(content: string | undefined, title: string | undefined): string | undefined {
  if (!content || !title) return undefined
  const clean = (s: string) => s.replace(/^#+\s*/, '').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim()
  const wanted = clean(title)
  const lines = content.split(/\r?\n/)
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && clean(l) === wanted)
  if (start < 0) return undefined
  const level = (lines[start].match(/^#+/)?.[0].length) ?? 6
  let end = lines.length
  for (let i = start + 1; i < lines.length; i += 1) {
    const m = lines[i].match(/^(#+)\s/)
    if (m && m[1].length <= level) { end = i; break }
  }
  return lines.slice(start + 1, end).join('\n').replace(/^\s*-{3,}\s*$/gm, '').trim() || undefined
}

/** Sentences of a verbatim text that contain one of the given terms, in document order. */
export function sentencesWith(text: string | undefined, terms: string[], limit = 3): string[] {
  if (!text || !terms.length) return []
  const parts = text.split(/(?<=[。；;！？])|\n+/).map((s) => s.replace(/^[-*\s]+/, '').trim()).filter((s) => s.length > 4)
  return parts.filter((s) => terms.some((t) => s.includes(t))).slice(0, limit)
}

/** Removes inline Markdown emphasis markers for display while keeping the words verbatim. */
export const plainMd = (s: string) => s.replace(/\*\*|`/g, '')
