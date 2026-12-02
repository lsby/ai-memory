import { 带记忆的智能体 } from '@lsby/ai-memory'
import OpenAI from 'openai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { 使用共享PGlite } from '../../helpers/shared-pglite-fixture'

let 流式请求模拟 = vi.hoisted(() => vi.fn())

vi.mock('@lsby/ai-call', async (导入原模块) => {
  let { 替换流式请求 } = await import('../../helpers/stream-request-mock')
  return 替换流式请求(await 导入原模块<typeof import('@lsby/ai-call')>(), 流式请求模拟)
})

describe('记忆库只收纯文字', () => {
  let 夹具 = 使用共享PGlite()
  let 实例: 带记忆的智能体 | undefined

  beforeEach((): void => {
    流式请求模拟.mockReset()
    流式请求模拟.mockResolvedValue({ 完整文本: '{"轮次":1}', 工具调用列表: [], 已中断: false })
  })

  afterEach(async (): Promise<void> => {
    if (实例 !== undefined) {
      await 实例.销毁()
      实例 = undefined
    }
  })

  function 选项(命令: string): {
    命令: string
    预期结果Schema: z.ZodObject<{ 轮次: z.ZodNumber }>
    预期结果描述: string
    回调: () => Promise<void>
    openai客户端: OpenAI
    模型名称: string
    是否自动召回: false
  } {
    return {
      命令,
      预期结果Schema: z.object({ 轮次: z.number() }),
      预期结果描述: '当前轮次',
      回调: async (): Promise<void> => {},
      openai客户端: new OpenAI({ apiKey: 'test' }),
      模型名称: 'mock-model',
      是否自动召回: false,
    }
  }

  let 图片命令 = [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }]

  it('纯文字命令行为不变', async (): Promise<void> => {
    实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    let 结果 = await 实例.对话(选项('你好'))

    expect(结果.结果).toEqual({ 轮次: 1 })
    expect(结果.新增上下文.some((消息) => 消息.role === 'user' && 消息.content === '你好')).toBe(true)
  })

  it('命令传数组时直接报错, 不发请求', async (): Promise<void> => {
    实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    // 绕过类型层面的收窄, 模拟 JS 调用方
    let 数组选项 = { ...选项('x'), 命令: 图片命令 } as unknown as ReturnType<typeof 选项>

    await expect(实例.对话(数组选项)).rejects.toThrow('暂不支持多段内容')
    await expect(实例.推演(数组选项)).rejects.toThrow('暂不支持多段内容')
    await expect(实例.执行回合({ ...数组选项, 消息历史: [] })).rejects.toThrow('暂不支持多段内容')
    expect(流式请求模拟).not.toHaveBeenCalled()
  })

  it('载入或传入带多段内容的用户消息历史时直接报错', async (): Promise<void> => {
    实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    let 带图历史 = [{ role: 'user' as const, content: [{ type: 'text' as const, text: '图' }] }]

    expect((): void => 实例?.载入对话历史(带图历史)).toThrow('暂不支持多段内容')
    await expect(实例.执行回合({ ...选项('x'), 消息历史: 带图历史 })).rejects.toThrow('暂不支持多段内容')
    expect(流式请求模拟).not.toHaveBeenCalled()
  })
})
