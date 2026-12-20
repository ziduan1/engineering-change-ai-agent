import { useRef, useState } from 'react'
import { FileUp, Loader2, X } from 'lucide-react'
import type { UploadOptions } from '../api/client'

interface UploadDocModalProps {
  open: boolean
  projectId: number
  onClose: () => void
  onSubmit: (file: File, options: UploadOptions) => Promise<void>
}

const docTypes = [
  ['', '自动识别文档类型'],
  ['general', '通用资料'],
  ['sales_raw', '销售需求'],
  ['change_minutes', '变更纪要'],
  ['design_doc', '设计方案'],
  ['sop_manual', '工艺手册'],
  ['product_catalog', '企业产品库'],
]

export default function UploadDocModal({ open, projectId, onClose, onSubmit }: UploadDocModalProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [docType, setDocType] = useState('')
  const [versionLabel, setVersionLabel] = useState('')
  const [status, setStatus] = useState<'' | 'active' | 'archived'>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!open) return null

  async function submit() {
    if (!file) { setError('请选择需要上传的文档'); return }
    setSaving(true); setError('')
    try { await onSubmit(file, { projectId, docType, versionLabel, status }); setFile(null); onClose() } catch (reason) { setError(reason instanceof Error ? reason.message : '上传失败') } finally { setSaving(false) }
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4" role="dialog" aria-modal="true">
    <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4"><div><p className="eyebrow">Document intake</p><h2 className="mt-1 text-lg font-bold text-slate-900">上传项目文档</h2></div><button onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
      <div className="space-y-4 p-5">
        <button onClick={() => inputRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const dropped = event.dataTransfer.files[0]; if (dropped) setFile(dropped) }} className="flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-5 py-8 text-center hover:border-cyan-400 hover:bg-cyan-50/40"><FileUp className="h-8 w-8 text-cyan-600" /><span className="mt-2 text-sm font-semibold text-slate-700">拖拽或选择 TXT / MD / DOCX / PDF / PPTX / XLSX</span><span className="mt-1 text-xs text-slate-500">{file?.name || '支持任意企业文档，系统将自动解析版本与状态'}</span><input ref={inputRef} type="file" accept=".txt,.md,.docx,.pdf,.pptx,.xlsx" className="hidden" onChange={(event) => setFile(event.target.files?.[0] || null)} /></button>
        <div className="grid gap-3 sm:grid-cols-2"><label><span className="mb-1 block text-xs font-medium text-slate-500">文档分类</span><select value={docType} onChange={(event) => setDocType(event.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">{docTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span className="mb-1 block text-xs font-medium text-slate-500">版本号（可选）</span><input value={versionLabel} onChange={(event) => setVersionLabel(event.target.value)} placeholder="由系统自动推断" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" /></label></div>
        <label className="block"><span className="mb-1 block text-xs font-medium text-slate-500">初始状态</span><select value={status} onChange={(event) => setStatus(event.target.value as '' | 'active' | 'archived')} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"><option value="">自动识别文件状态</option><option value="active">生效中</option><option value="archived">已归档作废</option></select></label>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4"><button onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">取消</button><button disabled={saving} onClick={() => void submit()} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving && <Loader2 className="h-4 w-4 animate-spin" />}上传并解析</button></div>
    </div>
  </div>
}
