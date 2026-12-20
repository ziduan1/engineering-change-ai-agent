import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, BookOpen, ExternalLink, X } from 'lucide-react'
import type { DocumentRecord } from '../../types'
import { differingTokens, plainMd, sectionText, type ChangeCase } from '../../lib/changeDesk'
import { href } from '../../lib/router'
import { docTypeLabel } from '../../lib/derive'
import { requirementEvidence } from '../../lib/requirementEvidence'
import { EvidenceLocation, RequirementQuote } from './RequirementQuote'
import { ProvenanceTag, SourceLine, Verbatim, engineProvenance } from './Verbatim'

interface SourceCompareProps {
  c: ChangeCase
  contents: Record<number, string> | null
  documents: DocumentRecord[]
  onClose: () => void
}

interface FullView { doc: DocumentRecord; focus?: string; title: string }

/**
 * Focused side-by-side comparison of the customer requirement and the engineering source for one change.
 * Every excerpt comes from a stored record or document body; gaps are stated, never filled in.
 */
export function SourceCompare({ c, contents, documents, onClose }: SourceCompareProps) {
  const { change, toVersion, fromVersion, toDoc, fromDoc, design } = c
  const afterEvidence = requirementEvidence(c, contents, 'after')
  const beforeEvidence = requirementEvidence(c, contents, 'before')
  const [full, setFull] = useState<FullView | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); if (full) setFull(null); else onClose() } }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [full, onClose])

  const finding = design.state === 'current' || design.state === 'stale' ? design.finding : undefined
  const designDoc = design.state !== 'unavailable' ? design.designDoc : undefined
  const section = finding && designDoc ? sectionText(contents?.[designDoc.id], finding.design_section) : undefined
  const reqTokens = differingTokens(change.new_value, finding?.design_value ?? change.old_value)
  const oldTokens = differingTokens(change.old_value, change.new_value)
  // An omission has no design value to contrast, so its excerpt is shown without highlights and the gap is stated.
  const designTokens = finding && finding.finding_type !== 'omission' ? differingTokens(finding.design_value, finding.requirement_value) : []
  const activeCitations = c.citations.filter((cv) => cv.doc?.status === 'active')
  const archivedSops = documents.filter((d) => d.status === 'archived' && d.doc_type === 'sop_manual')

  return <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-ink/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="compare-title" onClick={onClose}>
    <div className="flex max-h-full w-full max-w-[1240px] flex-col overflow-hidden bg-white shadow-2xl sm:max-h-[92vh] sm:rounded-md" onClick={(e) => e.stopPropagation()}>
      <header className="flex flex-wrap items-center gap-3 border-b border-paper-line px-5 py-3">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-txt-3" style={{ fontSize: '0.8rem' }}>原文对照 · 需求 {fromVersion?.version_label ?? '—'} → {toVersion?.version_label ?? '—'}</p>
          <h2 id="compare-title" className="m-0 font-bold text-txt" style={{ fontSize: '1.2rem' }}>{change.label}：<span className="text-txt-2 line-through decoration-txt-3/60">{change.old_value || '无'}</span> → {change.new_value || '移除'}</h2>
        </div>
        {full && <button className="btn-secondary btn-sm" onClick={() => setFull(null)}><ArrowLeft className="h-4 w-4" />返回对照</button>}
        <button ref={closeRef} className="btn-icon" onClick={onClose} aria-label="关闭原文对照"><X className="h-5 w-5" /></button>
      </header>

      {full ? <FullText view={full} contents={contents} /> : <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-2">
        <Column title="客户需求" subtitle="需求版本的来源文档">
          <Block heading={`需求 ${toVersion?.version_label ?? ''}（变更后）`} tag={afterEvidence.status === 'located' ? 'verbatim' : 'record'}
            source={<SourceLine filename={toDoc?.filename} version={toDoc?.version_label} section={afterEvidence.section} extra={<EvidenceLocation evidence={afterEvidence} />} />}
            action={toDoc && <FullButton onClick={() => setFull({ doc: toDoc, focus: afterEvidence.status === 'located' ? afterEvidence.text : undefined, title: `需求 ${toVersion?.version_label ?? ''} 来源` })} />}>
            <RequirementQuote evidence={afterEvidence} tokens={reqTokens} />
          </Block>
          <Block heading={fromVersion ? `需求 ${fromVersion.version_label}（变更前）` : '变更前'} tag={beforeEvidence.status === 'located' ? 'verbatim' : 'record'}
            source={<SourceLine filename={fromDoc?.filename} version={fromDoc?.version_label} section={beforeEvidence.section} extra={<EvidenceLocation evidence={beforeEvidence} />} />}
            action={fromDoc && <FullButton onClick={() => setFull({ doc: fromDoc, focus: beforeEvidence.status === 'located' ? beforeEvidence.text : undefined, title: `需求 ${fromVersion?.version_label ?? ''} 来源` })} />}>
            <RequirementQuote evidence={beforeEvidence} tokens={oldTokens} />
          </Block>
          {change.review_comment && <Block heading="需求变更审批" tag="note"><p className="m-0 text-txt" style={{ fontSize: '0.9rem' }}>{change.reviewer_role}：{change.review_comment}</p></Block>}
        </Column>

        <Column title="工程来源" subtitle={designDoc ? `${docTypeLabel(designDoc.doc_type)}与生效工艺` : '设计方案与生效工艺'}>
          {design.state === 'unavailable' && <Gap>还没有设计比对记录，无法给出方案原文。请先在设计工作台比对设计方案。</Gap>}
          {design.state === 'not-covered' && <Gap>比对 #{design.audit.id} 没有涉及「{change.label}」这一规格，方案中未定位到对应原文。</Gap>}
          {design.state === 'stale' && <Gap tone="wait">最近一次比对 #{design.audit.id} 基于需求 {design.auditVersion?.version_label ?? `#${design.audit.requirement_version_id}`}，早于本变更所在的需求 {toVersion?.version_label}。以下方案原文仅供参考，需要重新比对。</Gap>}
          {finding && <>
            <Block heading={`方案 ${designDoc?.version_label ?? ''}：${finding.finding_type === 'omission' ? '需求要求、方案未包含' : '方案写法'}`} tag="verbatim"
              source={<SourceLine filename={designDoc?.filename} version={designDoc?.version_label} section={finding.design_section} />}
              action={designDoc && <FullButton onClick={() => setFull({ doc: designDoc, focus: finding.design_excerpt, title: '设计方案原文' })} />}>
              <Verbatim text={finding.design_excerpt} tokens={designTokens} />
              {section && section.replace(/\s+/g, '') !== plainMd(finding.design_excerpt).replace(/\s+/g, '') && <details className="mt-2">
                <summary className="cursor-pointer font-semibold text-agent-deep" style={{ fontSize: '0.84rem' }}>展开同一节全文</summary>
                <div className="mt-1.5"><Verbatim text={section} tokens={designTokens} /></div>
              </details>}
            </Block>
            <Block heading="差异判定" tag={engineProvenance(design.state !== 'unavailable' ? design.audit.engine_mode : undefined)}>
              <dl className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-y-1" style={{ fontSize: '0.88rem' }}>
                <dt className="text-txt-3">需求值</dt><dd className="m-0 font-semibold">{finding.requirement_value || '—'}</dd>
                <dt className="text-txt-3">方案值</dt><dd className="m-0">{finding.finding_type === 'omission' ? <span className="font-semibold text-wait">方案中未找到该项</span> : plainMd(finding.design_value) || '—'}</dd>
                <dt className="text-txt-3">判定</dt><dd className="m-0">{({ conflict: '设计冲突', omission: '设计遗漏', aligned: '已满足' } as const)[finding.finding_type]}</dd>
              </dl>
              {finding.recommendation && <p className="m-0 mt-2 text-txt-2" style={{ fontSize: '0.86rem' }}>{finding.recommendation}</p>}
            </Block>
            {finding.review_comment && <Block heading="设计发现审批" tag="note"><p className="m-0" style={{ fontSize: '0.9rem' }}>{finding.reviewer_role}：{finding.review_comment}</p></Block>}
          </>}

          {c.alert && <Block heading="生效资料引用" tag="verbatim" source={<span className="src-line">装配提醒 #{c.alert.id} 生效引用 <span className="num">{activeCitations.length}</span> 处</span>}>
            {activeCitations.length ? <ol className="m-0 list-none space-y-3 p-0">{activeCitations.map((cv, i) => <li key={i}>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <SourceLine filename={cv.citation.filename} version={cv.citation.version_label} section={cv.citation.section} />
                {cv.archived && <ProvenanceTag kind="history" />}
                {cv.doc && <FullButton onClick={() => setFull({ doc: cv.doc!, focus: cv.citation.excerpt, title: cv.archived ? '历史工艺（已归档）' : '生效工艺原文' })} />}
              </div>
              <Verbatim text={cv.citation.excerpt} tokens={reqTokens} clamp={6} />
              {cv.archived && <p className="m-0 mt-1 font-semibold text-bad" style={{ fontSize: '0.8rem' }}>该文档已归档作废，只能作为历史参考，不能作为当前装配依据。</p>}
            </li>)}</ol> : <Gap>提醒没有附带可核实的生效资料原文引用。</Gap>}
          </Block>}
          {archivedSops.length > 0 && <Block heading="已排除的历史工艺" tag="history">
            <ul className="m-0 list-none space-y-1 p-0">{archivedSops.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2" style={{ fontSize: '0.86rem' }}>
              <span className="text-txt-3 line-through decoration-txt-3/50">{d.filename}</span>{d.version_label && <span className="num text-txt-3">{d.version_label}</span>}
              <FullButton label="查看历史原文" onClick={() => setFull({ doc: d, title: '历史工艺（已归档，不作为当前依据）' })} />
            </li>)}</ul>
            <p className="m-0 mt-1.5 text-txt-3" style={{ fontSize: '0.8rem' }}>工艺问答只检索生效文档，这些归档文档不参与检索。</p>
          </Block>}
        </Column>
      </div>}

      <footer className="flex flex-wrap items-center gap-2 border-t border-paper-line bg-[#fafbfc] px-5 py-2.5" style={{ fontSize: '0.82rem' }}>
        <span className="text-txt-3">高亮只标出两侧不同的数值或用语，仅在原文中确实出现时才标。</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <a className="btn-secondary btn-sm no-underline" href={href('sales', { change: change.id })}><ExternalLink className="h-3.5 w-3.5" />需求工作台</a>
          {finding && <a className="btn-secondary btn-sm no-underline" href={href('design', { finding: finding.id })}><ExternalLink className="h-3.5 w-3.5" />设计工作台</a>}
          {c.alert && <a className="btn-secondary btn-sm no-underline" href={href('assembly', { alert: c.alert.id })}><ExternalLink className="h-3.5 w-3.5" />装配工作台</a>}
        </span>
      </footer>
    </div>
  </div>
}

function Column({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <section className="min-w-0 border-paper-line p-5 md:border-r md:last:border-r-0">
    <h3 className="m-0 font-bold text-txt" style={{ fontSize: '1.05rem' }}>{title}</h3>
    <p className="m-0 mb-3 text-txt-3" style={{ fontSize: '0.8rem' }}>{subtitle}</p>
    <div className="space-y-3">{children}</div>
  </section>
}

function Block({ heading, tag, source, action, children }: { heading: string; tag: Parameters<typeof ProvenanceTag>[0]['kind']; source?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <article className="rounded border border-paper-line bg-white p-3">
    <div className="mb-1.5 flex flex-wrap items-center gap-2">
      <ProvenanceTag kind={tag} />
      <h4 className="m-0 font-semibold text-txt" style={{ fontSize: '0.92rem' }}>{heading}</h4>
      {action && <span className="ml-auto">{action}</span>}
    </div>
    {source && <div className="mb-1.5">{source}</div>}
    {children}
  </article>
}

function Gap({ children, tone = 'mute' }: { children: ReactNode; tone?: 'mute' | 'wait' }) {
  return <p className={`m-0 rounded border px-3 py-2 ${tone === 'wait' ? 'border-wait/30 bg-wait-soft text-wait' : 'border-dashed border-paper-line bg-[#f8fafb] text-txt-2'}`} style={{ fontSize: '0.88rem' }}>{children}</p>
}

function FullButton({ onClick, label = '查看全文' }: { onClick: () => void; label?: string }) {
  return <button className="btn-ghost btn-sm" onClick={onClick}><BookOpen className="h-3.5 w-3.5" />{label}</button>
}

function FullText({ view, contents }: { view: FullView; contents: Record<number, string> | null }) {
  const text = contents?.[view.doc.id]
  const markRef = useRef<HTMLElement>(null)
  useEffect(() => { markRef.current?.scrollIntoView({ block: 'center' }) }, [view])
  let before = text ?? ''
  let hit = ''
  let after = ''
  if (text && view.focus) {
    // Locate the stored excerpt inside the stored body; Markdown markers are ignored for matching only.
    const probe = plainMd(view.focus).trim()
    const plain = plainMd(text)
    const at = probe.length >= 6 ? plain.indexOf(probe) : -1
    if (at >= 0) {
      const len = probe.length
      before = plain.slice(0, at); hit = plain.slice(at, at + len); after = plain.slice(at + len)
    } else before = plain
  } else if (text) before = plainMd(text)
  return <div className="min-h-0 flex-1 overflow-y-auto p-5">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <ProvenanceTag kind={view.doc.status === 'archived' ? 'history' : 'verbatim'} />
      <span className="font-semibold">{view.title}</span>
      <SourceLine filename={view.doc.filename} version={view.doc.version_label} />
    </div>
    {text === undefined ? <p className="text-txt-3">正文尚未读取或读取失败。</p>
      : <pre className="m-0 whitespace-pre-wrap rounded border border-paper-line bg-[#f7f9fb] p-4 text-txt-2" style={{ fontFamily: 'inherit', fontSize: '0.88rem', lineHeight: 1.7 }}>{before}{hit && <mark ref={markRef} className="full-hit">{hit}</mark>}{after}</pre>}
  </div>
}
