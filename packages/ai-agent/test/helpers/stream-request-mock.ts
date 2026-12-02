import type * as AI调用模块 from '@lsby/ai-call'
import type { 流式请求结果, 流式请求选项 } from '@lsby/ai-call'
import type { Mock } from 'vitest'

/**
 * 用测试里的模拟函数替换 ai-call 的 流式请求, 其余导出保持原样。
 * 模拟函数收到真实的请求选项, 只需返回用例关心的字段; 用量和原始完整文本按真实请求的默认形态补齐。
 */
export function 替换流式请求(原模块: typeof AI调用模块, 模拟: Mock): typeof AI调用模块 {
  let 流式请求 = async (选项: 流式请求选项): Promise<流式请求结果> => {
    let 结果 = (await 模拟(选项)) as Partial<流式请求结果> & { 完整文本: string }
    return { 工具调用列表: [], 已中断: false, 用量: {}, 原始完整文本: 结果.完整文本, ...结果 }
  }
  return { ...原模块, 流式请求 }
}
