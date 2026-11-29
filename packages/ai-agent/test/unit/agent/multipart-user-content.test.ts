import {
  智能体,
  智能体用户内容片段Schema,
  智能体用户消息Schema,
  type 智能体事件,
  type 智能体用户消息内容,
} from '@lsby/ai-agent'
import OpenAI from 'openai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

type 流块 = { choices: [{ delta: { content?: string } }] }

async function* 文本流(内容: string): AsyncGenerator<流块> {
  yield { choices: [{ delta: { content: 内容 } }] }
}

let 结果Schema = z.object({ 答案: z.number() })
let 大图数据 = `data:image/png;base64,${'A'.repeat(20000)}`
let 多段命令: 智能体用户消息内容 = [
  { type: 'text', text: '看这张图' },
  { type: 'image_url', image_url: { url: 大图数据, detail: 'low' } },
  { type: 'text', text: '它是什么?' },
]

function 创建客户端(响应文本列表: string[]): {
  客户端: OpenAI
  请求消息列表: () => Array<Array<{ role: string; content: unknown }>>
} {
  let 客户端 = new OpenAI({ apiKey: 'test' })
  let 序号 = 0
  let 模拟 = vi.spyOn(客户端.chat.completions, 'create').mockImplementation(() => {
    let 文本 = 响应文本列表[序号]
    序号++
    if (文本 === undefined) throw new Error('没有更多模拟响应')
    return 文本流(文本) as never
  })
  return {
    客户端,
    请求消息列表: (): Array<Array<{ role: string; content: unknown }>> =>
      模拟.mock.calls.map(
        (调用) => JSON.parse(JSON.stringify(调用[0].messages)) as Array<{ role: string; content: unknown }>,
      ),
  }
}

function 公共选项(
  客户端: OpenAI,
  命令: 智能体用户消息内容,
  回调: (事件: 智能体事件) => Promise<void> = async (): Promise<void> => {},
): Parameters<智能体['对话']>[0] {
  return { 命令, 预期结果Schema: 结果Schema, 预期结果描述: '答案', 回调, openai客户端: 客户端, 模型名称: 'mock-model' }
}

describe('用户消息多段内容', () => {
  it('命令传片段数组时, 请求里的用户消息是多段内容且顺序不变', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端(['{"答案": 1}'])
    await new 智能体({}).对话(公共选项(客户端, 多段命令))

    let 用户消息 = (请求消息列表()[0] ?? []).filter((消息) => 消息.role === 'user')
    expect(用户消息.at(-1)?.content).toEqual([
      { type: 'text', text: '看这张图' },
      { type: 'image_url', image_url: { url: 大图数据, detail: 'low' } },
      { type: 'text', text: '它是什么?' },
    ])
  })

  it('消息列表和新增上下文里保留多段内容, 下一回合仍原样发给模型', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端(['{"答案": 1}', '{"答案": 2}'])
    let 实例 = new 智能体({})
    let 结果 = await 实例.对话(公共选项(客户端, 多段命令))

    expect(结果.消息列表.some((消息) => 消息.role === 'user' && Array.isArray(消息.content))).toBe(true)
    expect(结果.新增上下文.some((消息) => 消息.role === 'user' && Array.isArray(消息.content))).toBe(true)

    await 实例.对话(公共选项(客户端, '第二问'))
    let 第二次请求 = 请求消息列表()[1] ?? []
    expect(
      第二次请求.some((消息) => Array.isArray(消息.content) && JSON.stringify(消息.content).includes(大图数据)),
    ).toBe(true)
  })

  it('历史里带多段内容的用户消息原样发给模型', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端(['{"答案": 1}'])
    let 实例 = new 智能体({})
    实例.载入对话历史([
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] },
    ])
    let 结果 = await 实例.推演(公共选项(客户端, '后续问题'))

    let 请求 = 请求消息列表()[0] ?? []
    expect(请求.find((消息) => Array.isArray(消息.content))?.content).toEqual([
      { type: 'image_url', image_url: { url: 'https://example.com/a.png' } },
    ])
    expect(结果.结果).toEqual({ 答案: 1 })
  })

  it('校验失败后纠错重试, 请求里仍完整带着多段内容', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端(['{"答案": "错"}', '{"答案": 3}'])
    let 结果 = await new 智能体({}).对话(公共选项(客户端, 多段命令))

    expect(结果.结果).toEqual({ 答案: 3 })
    let 请求列表 = 请求消息列表()
    expect(请求列表).toHaveLength(2)
    let 第二次 = 请求列表[1] ?? []
    expect(第二次.some((消息) => Array.isArray(消息.content) && (消息.content as unknown[]).length === 3)).toBe(true)
    expect(第二次.at(-1)?.role).toBe('user')
  })

  it('审计字数把图片按固定占位计数, 审计记录里没有 base64 原文', async (): Promise<void> => {
    let { 客户端 } = 创建客户端(['{"答案": 1}'])
    let 事件列表: 智能体事件[] = []
    let 实例 = new 智能体({})
    await 实例.对话(
      公共选项(客户端, 多段命令, async (事件): Promise<void> => {
        事件列表.push(事件)
      }),
    )

    let 记录 = 实例.读取模型审计记录()
    expect(记录).toHaveLength(1)
    // 大图有两万字符, 按占位计数时整个请求远小于它
    expect(记录[0]?.发出字符数).toBeLessThan(5000)
    expect(JSON.stringify(记录)).not.toContain('AAAAAAAAAA')
    let 审计事件 = 事件列表.filter((事件) => 事件.类型 === '模型请求审计')
    expect(审计事件.length).toBeGreaterThan(0)
    expect(JSON.stringify(审计事件)).not.toContain('AAAAAAAAAA')
  })

  it('命令是空数组时等同空命令, 不追加用户消息', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端(['{"答案": 1}', '{"答案": 1}'])
    await new 智能体({}).对话(公共选项(客户端, []))
    await new 智能体({}).对话(公共选项(客户端, ''))

    let [空数组请求, 空字符串请求] = 请求消息列表()
    expect(空数组请求).toEqual(空字符串请求)
    expect(空数组请求?.some((消息) => 消息.role === 'user')).toBe(false)
  })

  it('文本兜底模式(不支持函数调用)也能带多段内容', async (): Promise<void> => {
    let { 客户端, 请求消息列表 } = 创建客户端([' "__submit_result__", "arguments": {"答案": 5}}}\n```'])
    let 结果 = await new 智能体({}).对话({ ...公共选项(客户端, 多段命令), 是否支持函数调用: false })

    expect(结果.结果).toEqual({ 答案: 5 })
    let 用户消息 = (请求消息列表()[0] ?? []).filter((消息) => Array.isArray(消息.content))
    expect(用户消息).toHaveLength(1)
  })
})

describe('多段内容 Schema', () => {
  it('接受合法的文字片段和图片片段', (): void => {
    expect(智能体用户内容片段Schema.safeParse({ type: 'text', text: '你好' }).success).toBe(true)
    expect(
      智能体用户内容片段Schema.safeParse({ type: 'image_url', image_url: { url: 'https://a/b.png', detail: 'high' } })
        .success,
    ).toBe(true)
    expect(智能体用户消息Schema.safeParse({ role: 'user', content: 多段命令 }).success).toBe(true)
    expect(智能体用户消息Schema.safeParse({ role: 'user', content: '纯文字' }).success).toBe(true)
  })

  it('拒绝非法片段', (): void => {
    expect(智能体用户内容片段Schema.safeParse({ type: 'text' }).success).toBe(false)
    expect(智能体用户内容片段Schema.safeParse({ type: 'image_url', image_url: {} }).success).toBe(false)
    expect(
      智能体用户内容片段Schema.safeParse({ type: 'image_url', image_url: { url: 'x', detail: 'huge' } }).success,
    ).toBe(false)
    expect(智能体用户内容片段Schema.safeParse({ type: 'audio', audio: {} }).success).toBe(false)
    expect(智能体用户消息Schema.safeParse({ role: 'user', content: [{ type: 'video' }] }).success).toBe(false)
  })

  it('只有用户消息支持多段内容', async (): Promise<void> => {
    let { 智能体系统消息Schema, 智能体助手消息Schema } = await import('@lsby/ai-agent')
    expect(智能体系统消息Schema.safeParse({ role: 'system', content: [{ type: 'text', text: 'x' }] }).success).toBe(
      false,
    )
    expect(智能体助手消息Schema.safeParse({ role: 'assistant', content: [{ type: 'text', text: 'x' }] }).success).toBe(
      false,
    )
  })
})
