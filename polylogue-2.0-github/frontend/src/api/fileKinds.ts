import type { AgentCapabilities, FileKind, FileStatus, Modality, SessionFile } from './types'

/** 扩展名 → 类别。前端只用它决定图标和预览组件，真正的处理能力以后端返回的 processing 为准 */
const EXT: Record<string, FileKind> = {
  txt: 'text', md: 'text', markdown: 'text', log: 'text',
  json: 'data', csv: 'data', tsv: 'data',
  pdf: 'pdf',
  doc: 'doc', docx: 'doc',
  xls: 'sheet', xlsx: 'sheet',
  ppt: 'slides', pptx: 'slides',
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', heic: 'image', heif: 'image',
  mp3: 'audio', wav: 'audio', m4a: 'audio',
  mp4: 'video', mov: 'video', webm: 'video',
  zip: 'archive', rar: 'archive', '7z': 'archive',
}

export const ACCEPT = Object.keys(EXT).map((e) => `.${e}`).join(',')
export const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')
export const kindOf = (name: string): FileKind => EXT[extOf(name)] ?? 'other'

export const KIND_NAME: Record<FileKind, string> = {
  text: '文本', data: '数据', pdf: 'PDF', doc: '文档', sheet: '表格', slides: '演示文稿',
  image: '图片', audio: '音频', video: '视频', archive: '压缩包', other: '其他',
}

/** 文件图标的底色：按类别区分，和 Agent 的身份色错开 */
export const KIND_COLOR: Record<FileKind, string> = {
  text: '#6B6B73', data: '#0E8A9A', pdf: '#D6453D', doc: '#2B6CD8', sheet: '#1E9E61', slides: '#D9822B',
  image: '#B0479B', audio: '#7A5AF8', video: '#3A3A3E', archive: '#8C6D3F', other: '#8E8E95',
}

export const STATUS_NAME: Record<FileStatus, string> = {
  uploading: '上传中', parsing: '解析中', previewable: '可以预览', text_extracted: '文本已提取', transcribed: '已转写', failed: '解析失败',
}
export const STATUS_TONE: Record<FileStatus, 'run' | 'ok' | 'bad' | 'mute'> = {
  uploading: 'run', parsing: 'run', previewable: 'ok', text_extracted: 'ok', transcribed: 'ok', failed: 'bad',
}

export const MODALITY_NAME: Record<Modality, string> = { text: '文字', image: '图片', audio: '音频', video: '视频' }

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

/**
 * 这个 Agent 能不能理解这个文件。返回 null 表示可以，否则返回给人看的原因。
 * 文件能上传、能预览，不代表模型能理解：例如音频要先转写成文字，或者模型本身支持音频输入。
 */
export function fileBlockReason(f: SessionFile, caps: AgentCapabilities | null | undefined): string | null {
  if (f.status === 'uploading' || f.status === 'parsing') return '还在处理'
  if (f.status === 'failed') return '解析失败'
  const need = f.processing?.model_input ?? null
  if (!need) return '模型无法读取这个文件'
  if (!caps) return null // 能力未知时不拦，交给后端判断
  if (!caps.input.includes(need)) return `当前模型不支持${MODALITY_NAME[need]}`
  return null
}
