import type { 消息 } from '@lsby/ai-call'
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

describe('本轮临时消息透传', () => {
  let 夹具 = 使用共享PGlite()
  let 实例: 带记忆的智能体 | undefined
  let 消息快照: Array<Array<{ role: string; content?: string | null }>> = []

  beforeEach((): void => {
    消息快照 = []
    流式请求模拟.mockReset()
    流式请求模拟.mockImplementation(
      async ({ 消息列表 }: { 消息列表: 消息[] }): Promise<{ 完整文本: string; 工具调用列表: []; 已中断: false }> => {
        消息快照.push(JSON.parse(JSON.stringify(消息列表)) as Array<{ role: string; content?: string | null }>)
        return { 完整文本: '{"轮次":1}', 工具调用列表: [], 已中断: false }
      },
    )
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

  it('透传到模型请求, 位置在用户命令之后, 且不进入历史和返回内容', async (): Promise<void> => {
    实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })

    let 结果 = await 实例.对话({ ...选项('第一回合'), 本轮临时消息: ['台词一', '台词二'] })
    await 实例.对话(选项('第二回合'))

    let 第一回合消息 = 消息快照[0] ?? []
    let 命令位置 = 第一回合消息.findIndex((消息) => 消息.content === '第一回合')
    expect(命令位置).toBeGreaterThanOrEqual(0)
    expect(第一回合消息.slice(命令位置 + 1, 命令位置 + 3)).toEqual([
      { role: 'user', content: '台词一' },
      { role: 'user', content: '台词二' },
    ])
    expect(JSON.stringify(结果.消息列表)).not.toContain('台词')
    expect(JSON.stringify(结果.新增上下文)).not.toContain('台词')
    expect(JSON.stringify(消息快照[1])).not.toContain('台词')
  })
})
