import { httpApi, type Api } from './client'
import { mockApi } from './mock'
import { httpWorkspace, type WorkspaceApi } from './workspace'
import { workspaceMock } from './workspaceMock'

export const USE_MOCK = import.meta.env.VITE_MOCK === '1'
export const api: Api = USE_MOCK ? mockApi : httpApi
/** 合作工作台 API */
export const ws: WorkspaceApi = USE_MOCK ? workspaceMock : httpWorkspace
export * from './types'
export * from './v12'
export type { ConnStatus } from './client'
export type { CreateSessionInput } from './workspace'
