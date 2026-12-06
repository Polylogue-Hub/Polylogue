import { httpApi, type Api } from './client'
import { USE_MOCK } from './config'
import { _setV12Impl, httpV12, type V12Api } from './v12client'
import { httpWorkspace, type WorkspaceApi } from './workspace'

import { httpRunner } from './runner'
export let runnerApi = httpRunner
export { USE_MOCK }
export let api: Api = httpApi
/** 合作工作台 API */
export let ws: WorkspaceApi = httpWorkspace
export let v12: V12Api = httpV12

/**
 * 仅在 VITE_MOCK === '1' 时按需加载模拟后端。
 * 生产构建下 Vite 会把 import.meta.env.VITE_MOCK === '1' 静态折叠为 false，
 * Rollup 会彻底裁剪所有 mock 模块，保证生产包不含任何 mock 代码或数据。
 */
export async function initApi(): Promise<void> {
  if (USE_MOCK) {
    const [m, wm, vm, rm] = await Promise.all([
      import('./mock'),
      import('./workspaceMock'),
      import('./v12Mock'),
      import('./runnerMock'),
    ])
    runnerApi = rm.runnerMock
    api = m.mockApi
    ws = wm.workspaceMock
    v12 = vm.mockV12
    _setV12Impl(vm.mockV12)
  }
}

export * from './types'
export * from './v12'
export type { ConnStatus, UserConnection } from './client'
export type { CreateSessionInput } from './workspace'
export type { MergeWorktreeOptions, DecideApprovalOptions } from './v12client'
