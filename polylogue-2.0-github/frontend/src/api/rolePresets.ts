/**
 * 角色预设：内置预设 + 用户自定义预设。
 *
 * 自定义预设保存在后端（契约见 docs/17-角色预设与工作流统一-后端接手.md）：
 *   GET    /api/role-presets              -> RolePreset[]（只含自定义）
 *   POST   /api/role-presets              {name, prompt} -> RolePreset
 *   PATCH  /api/role-presets/{id}         {name?, prompt?} -> RolePreset
 *   DELETE /api/role-presets/{id}         -> 204
 * 后端还没实现（返回 404/405）时退回浏览器本地存储，并标记 local=true 提示用户。
 */
import { req } from './client'

const USE_MOCK = import.meta.env.VITE_MOCK !== '0'

export interface RolePreset {
  id: string
  name: string
  prompt: string
  builtin?: boolean
}

export const BUILTIN_ROLES: RolePreset[] = [
  { id: 'b_collect', name: '资料整理', prompt: '把材料读完，整理成结构清楚的要点和原文出处，不下结论。' },
  { id: 'b_analyze', name: '分析', prompt: '基于材料做分析：找出关键数字、趋势和风险，给出可执行的建议。' },
  { id: 'b_review', name: '审查者', prompt: '逐条核对上游结论与原文是否一致，指出错误、遗漏和夸大，只给修改建议，不重写全文。' },
  { id: 'b_vision', name: '看图', prompt: '描述图片、截图和视频里的内容，标出文字、版式和可能的问题。' },
  { id: 'b_write', name: '中文写作', prompt: '把结论写成通顺的中文，句子短，术语前后统一，不加空话和套话。' },
  { id: 'b_product', name: '产品顾问', prompt: '你是产品顾问。先判断用户真正要解决的问题，再给建议。' },
  { id: 'b_eng', name: '工程评估', prompt: '从实现难度、时间、维护成本三个方面评估方案，给出具体的工作量估计。' },
  { id: 'b_user', name: '用户研究', prompt: '用真实用户行为和数据说话，没有数据时明确说"这是假设"。' },
  { id: 'b_devil', name: '唱反调', prompt: '找出前面所有观点里最薄弱的地方并反驳，不要附和任何人。' },
  { id: 'b_draft', name: '草稿员', prompt: '快速写出第一版，不追求完美，后面会有人审查。' },
  { id: 'b_sum', name: '汇总者', prompt: '整理讨论中的共识、分歧和下一步行动，不加入自己的新观点。' },
].map((r) => ({ ...r, builtin: true }))

const LOCAL_KEY = 'polylogue.rolePresets.v1'
let backendMissing = USE_MOCK

function readLocal(): RolePreset[] {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '[]') as RolePreset[] } catch { return [] }
}
function writeLocal(list: RolePreset[]) { localStorage.setItem(LOCAL_KEY, JSON.stringify(list)) }
function missing(e: unknown) {
  const status = (e as { status?: number }).status
  const msg = (e as Error).message ?? ''
  return status === 404 || status === 405 || /404|405|Not Found|Method Not Allowed|找不到/.test(msg)
}

/** 自定义预设是否只存在本地（后端未实现时为 true） */
export function presetsAreLocal() { return backendMissing }

export async function listCustomRoles(): Promise<RolePreset[]> {
  if (!backendMissing) {
    try { return await req<RolePreset[]>('GET', '/api/role-presets') }
    catch (e) { if (!missing(e)) throw e; backendMissing = true }
  }
  return readLocal()
}

export async function createCustomRole(input: { name: string; prompt: string }): Promise<RolePreset> {
  if (!backendMissing) {
    try { return await req<RolePreset>('POST', '/api/role-presets', input) }
    catch (e) { if (!missing(e)) throw e; backendMissing = true }
  }
  const item: RolePreset = { id: `local_${Date.now().toString(36)}`, ...input }
  writeLocal([...readLocal(), item])
  return item
}

export async function updateCustomRole(id: string, patch: { name?: string; prompt?: string }): Promise<RolePreset> {
  if (!backendMissing && !id.startsWith('local_')) {
    try { return await req<RolePreset>('PATCH', `/api/role-presets/${encodeURIComponent(id)}`, patch) }
    catch (e) { if (!missing(e)) throw e; backendMissing = true }
  }
  const list = readLocal().map((r) => (r.id === id ? { ...r, ...patch } : r))
  writeLocal(list)
  return list.find((r) => r.id === id)!
}

export async function deleteCustomRole(id: string): Promise<void> {
  if (!backendMissing && !id.startsWith('local_')) {
    try { await req('DELETE', `/api/role-presets/${encodeURIComponent(id)}`); return }
    catch (e) { if (!missing(e)) throw e; backendMissing = true }
  }
  writeLocal(readLocal().filter((r) => r.id !== id))
}
