import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { highlight, plainMd } from '../../lib/changeDesk'

/** Provenance labels. Each block of text on the desk says what kind of text it is. */
export type Provenance = 'verbatim' | 'record' | 'summary' | 'rule' | 'model' | 'note' | 'history'
const PROVENANCE: Record<Provenance, { text: string; cls: string; title: string }> = {
  verbatim: { text: '原文摘录', cls: 'prov prov-verbatim', title: '逐字摘自已存储的文档正文' },
  record: { text: '记录摘录', cls: 'prov prov-summary', title: '提取记录保留的摘录，尚待与来源正文核对' },
  summary: { text: '系统摘要', cls: 'prov prov-summary', title: '后端按规则拼接的摘要，不是原文' },
  rule: { text: '规则判定', cls: 'prov prov-rule', title: '本地通用引擎按规则计算的判定或建议' },
  model: { text: '模型输出', cls: 'prov prov-model', title: '远程 LLM 生成的内容' },
  note: { text: '工程师批注', cls: 'prov prov-note', title: '工程师在审批时填写的批注' },
  history: { text: '历史文档', cls: 'prov prov-history', title: '已归档作废，仅供历史对照，不作为当前依据' },
}

export function ProvenanceTag({ kind }: { kind: Provenance }) {
  const p = PROVENANCE[kind]
  return <span className={p.cls} title={p.title}>{p.text}</span>
}

/** Engine output is labelled by the engine that produced it, read from the record. */
export const engineProvenance = (mode?: string): Provenance => (mode === 'llm' ? 'model' : 'rule')

export function SourceLine({ filename, version, section, extra }: { filename?: string; version?: string; section?: string; extra?: ReactNode }) {
  if (!filename && !section) return null
  return <span className="src-line">
    <FileText className="h-3.5 w-3.5 shrink-0" />
    {filename && <span className="font-semibold text-txt-2">{filename}</span>}
    {version && <span className="num">{version}</span>}
    {section && <span className="min-w-0 truncate">§ {plainMd(section)}</span>}
    {extra}
  </span>
}

/**
 * A verbatim excerpt with the differing tokens highlighted. When the excerpt is missing nothing is invented;
 * when a token cannot be found the excerpt is shown unhighlighted with a short note.
 */
export function Verbatim({ text, tokens = [], clamp, emptyText = '该记录没有可引用的原文摘录', dark = false }: { text?: string; tokens?: string[]; clamp?: number; emptyText?: string; dark?: boolean }) {
  if (!text?.trim()) return <p className={`m-0 italic ${dark ? 'text-[#8fa6bf]' : 'text-txt-3'}`} style={{ fontSize: '0.86rem' }}>{emptyText}</p>
  const shown = plainMd(text.trim())
  const { segments, hits } = highlight(shown, tokens)
  return <div>
    <blockquote className={`verbatim ${clamp ? 'clamp' : ''}`} style={clamp ? { WebkitLineClamp: clamp } : undefined}>
      {segments.map((s, i) => s.hit ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>)}
    </blockquote>
    {tokens.length > 0 && hits === 0 && <p className="m-0 mt-1 text-txt-3" style={{ fontSize: '0.76rem' }}>摘录中没有出现差异值，未做高亮</p>}
  </div>
}
