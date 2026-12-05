/**
 * 统一的 Mock 模式开关。只有明确设置 VITE_MOCK=1 时才启用模拟后端。
 * 生产构建未设置 VITE_MOCK 时，Rollup 会静态裁剪所有模拟模块，确保不进入生产包。
 */
export const USE_MOCK = import.meta.env.DEV && import.meta.env.VITE_MOCK === '1'
