import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { ChangeDiff, DocumentRecord } from '../types'
import { PROFILES, type ArtChoice, type EquipmentProfile, type PartDef } from './profiles'

export interface VocabHit { term: string; count: number; docs: string[] }
export interface PartBinding { part: PartDef; change: ChangeDiff }

export interface ProfileMatch {
  profile: EquipmentProfile
  /** Best hit per vocabulary group, or undefined when the group was not found. */
  groups: (VocabHit | undefined)[]
  vocabOk: boolean
  bindings: PartBinding[]
  ok: boolean
}

export type ArtResolution =
  | { state: 'loading' }
  | { state: 'off'; reason: 'user' | 'no-match' | 'no-changes' | 'invalid-choice'; matches: ProfileMatch[] }
  | { state: 'on'; match: ProfileMatch; chosen: boolean; matches: ProfileMatch[] }

function countOccurrences(text: string, term: string): number {
  let n = 0
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) n += 1
  return n
}

/** Verifies one profile against the project's own document bodies and change records. */
export function matchProfile(profile: EquipmentProfile, docs: DocumentRecord[], contents: Record<number, string>, changes: ChangeDiff[]): ProfileMatch {
  const groups = profile.vocabulary.map((synonyms) => {
    const hits = synonyms.map((term) => {
      const per = docs.map((d) => ({ d, n: countOccurrences(`${d.filename}\n${contents[d.id] ?? ''}`, term) })).filter((x) => x.n > 0)
      return { term, count: per.reduce((s, x) => s + x.n, 0), docs: per.map((x) => x.d.filename) }
    }).filter((h) => h.count > 0).sort((a, b) => b.count - a.count)
    return hits[0]
  })
  const bindings: PartBinding[] = []
  for (const part of profile.parts) {
    const change = part.specKeys.map((key) => changes.find((c) => c.spec_key === key)).find(Boolean)
    if (change) bindings.push({ part, change })
  }
  const vocabOk = groups.every(Boolean)
  return { profile, groups, vocabOk, bindings, ok: vocabOk && bindings.length >= profile.minBoundParts }
}

/** Resolves which illustration may be drawn (possibly none) for the current project and requirement version. */
export function resolveArt(choice: ArtChoice, docs: DocumentRecord[], contents: Record<number, string> | null, changes: ChangeDiff[]): ArtResolution {
  if (!contents) return { state: 'loading' }
  const matches = PROFILES.map((p) => matchProfile(p, docs, contents, changes))
  if (!changes.length) return { state: 'off', reason: 'no-changes', matches }
  if (choice === 'none') return { state: 'off', reason: 'user', matches }
  if (choice !== 'auto') {
    const picked = matches.find((m) => m.profile.id === choice)
    // A manual choice still requires matching documents and real change records.
    if (picked?.ok) return { state: 'on', match: picked, chosen: true, matches }
    return { state: 'off', reason: 'invalid-choice', matches }
  }
  const best = matches.filter((m) => m.ok).sort((a, b) => b.bindings.length - a.bindings.length)[0]
  return best ? { state: 'on', match: best, chosen: false, matches } : { state: 'off', reason: 'no-match', matches }
}

/* ------------------------------------------------------------------------------------------------ */

const cache = new Map<string, string>()
const cacheKey = (d: DocumentRecord) => `${d.project_id}:${d.id}:${d.sha256 ?? ''}:${d.updated_at ?? ''}`

/**
 * Loads the stored bodies of the given documents. Results are keyed by project and document, so a project switch
 * never shows another project's text; `null` means still loading.
 */
export function useDocContents(projectId: number, docs: DocumentRecord[]): { contents: Record<number, string> | null; error: string } {
  const [state, setState] = useState<{ key: string; contents: Record<number, string> | null; error: string }>({ key: '', contents: null, error: '' })
  const key = `${projectId}|${docs.map(cacheKey).join(',')}`

  useEffect(() => {
    let alive = true
    const missing = docs.filter((d) => !cache.has(cacheKey(d)))
    const finish = (error = '') => {
      if (!alive) return
      const contents: Record<number, string> = {}
      docs.forEach((d) => { const c = cache.get(cacheKey(d)); if (c !== undefined) contents[d.id] = c })
      setState({ key, contents, error })
    }
    if (!missing.length) { finish(); return }
    setState({ key, contents: null, error: '' })
    Promise.allSettled(missing.map(async (d) => {
      const full = await api.getDocument(d.id)
      if (full.project_id === projectId) cache.set(cacheKey(d), full.content ?? '')
    })).then((results) => {
      const failed = results.filter((r) => r.status === 'rejected').length
      finish(failed ? `${failed} 份文档正文读取失败` : '')
    })
    return () => { alive = false }
  }, [key])

  return state.key === key ? { contents: state.contents, error: state.error } : { contents: null, error: '' }
}
