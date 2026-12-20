import { useEffect, useRef, useState } from 'react'
import { FileUp, Loader2, X } from 'lucide-react'
import type { UploadOptions } from '../api/client'

interface UploadDocModalProps {
  open: boolean
  projectId: number
  projectName?: string
  onClose: () => void
  onSubmit: (file: File, options: UploadOptions) => Promise<void>
}

const docTypes: [string, string, string][] = [
  ['', '自动识别', '按文件名和正文判断'],
  ['sales_raw', '销售需求', '用于提取需求基线'],
  ['change_minutes', '变更纪要', '用于生成新版需求和变更比对'],
  ['design_doc', '设计方案', '用于与最新需求比对'],
  ['sop_manual', '工艺手册', '用于装配问答和工艺放行项'],
  ['general', '通用资料', '仅在「全部生效文档」范围内检索'],
]

export default function UploadDocModal({ open, projectId, projectName, onClose, onSubmit }: UploadDocModalProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [docType, setDocType] = useState('')
  const [versionLabel, setVersionLabel] = useState('')
  const [status, setStatus] = useState<'' | 'active' | 'archived'>('')
  const [saving, setSaving] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open, saving, onClose])
  if (!open) return null

  async function submit() {
    if (!file) { setError('请选择要上传的文档'); return }
    setSaving(true); setError('')
    try {
      await onSubmit(file, { projectId, docType, versionLabel, status })
      setFile(null); setVersionLabel(''); setDocType(''); setStatus('')
      onClose()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '上传失败') } finally { setSaving(false) }
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4" role="dialog" aria-modal="true" aria-labelledby="upload-title">
    <div className="w-full max-w-xl overflow-hidden rounded-md bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-paper-line px-5 py-3.5">
        <div>
          <h2 id="upload-title" className="m-0 font-bold" style={{ fontSize: '1.15rem' }}>上传项目文档</h2>
          {projectName && <p className="m-0 text-txt-3" style={{ fontSize: '0.8rem' }}>上传到：{projectName}</p>}
        </div>
        <button onClick={onClose} className="btn-icon" aria-label="关闭"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-4 p-5">
        <button type="button" onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); const dropped = e.dataTransfer.files[0]; if (dropped) setFile(dropped) }}
          className={`flex w-full flex-col items-center justify-center rounded border-2 border-dashed px-5 py-7 text-center transition-colors ${dragging ? 'border-agent bg-agent-soft' : file ? 'border-agent-deep/50 bg-[#f4fbfc]' : 'border-paper-line bg-[#f8fafb] hover:border-[#9fb0c2]'}`}>
          <FileUp className="h-8 w-8 text-agent-deep" />
          <span className="mt-2 font-semibold text-txt">{file ? file.name : '拖入文件，或点击选择'}</span>
          <span className="mt-0.5 text-txt-3" style={{ fontSize: '0.82rem' }}>{file ? `${(file.size / 1024).toFixed(1)} KB，点击更换` : '支持 TXT、MD、DOCX、PDF'}</span>
          <input ref={inputRef} type="file" accept=".txt,.md,.docx,.pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </button>
        <fieldset className="m-0 border-0 p-0">
          <legend className="field-label">文档分类</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {docTypes.map(([value, label, hint]) => <label key={value} className={`flex cursor-pointer items-start gap-2 rounded border px-3 py-2 ${docType === value ? 'border-ink bg-[#f3f6f9]' : 'border-paper-line hover:border-[#b9c4d0]'}`}>
              <input type="radio" name="doc-type" value={value} checked={docType === value} onChange={() => setDocType(value)} className="mt-1 accent-[var(--ink)]" />
              <span><span className="block font-semibold" style={{ fontSize: '0.9rem' }}>{label}</span><span className="block text-txt-3" style={{ fontSize: '0.76rem' }}>{hint}</span></span>
            </label>)}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="field-label">版本号（可选）</span><input value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder="留空则从文件名推断" className="control w-full" /></label>
          <label><span className="field-label">初始状态</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as '' | 'active' | 'archived')} className="control w-full">
              <option value="">自动识别（含「作废」等字样则归档）</option><option value="active">生效中</option><option value="archived">已归档作废</option>
            </select>
          </label>
        </div>
        {error && <p role="alert" className="m-0 rounded border border-bad/30 bg-bad-soft px-3 py-2 text-bad" style={{ fontSize: '0.88rem' }}>{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-paper-line bg-[#fafbfc] px-5 py-3">
        <button onClick={onClose} className="btn-secondary" disabled={saving}>取消</button>
        <button disabled={saving || !file} onClick={() => void submit()} className="btn-primary">{saving && <Loader2 className="h-4 w-4 animate-spin" />}上传并解析</button>
      </div>
    </div>
  </div>
}
