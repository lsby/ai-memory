import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { 本地模型 } from './local-model'
import { 长提取Schema } from './long-protocol'
import { 回答Schema } from './protocol'

afterEach((): void => {
  vi.unstubAllGlobals()
})

describe('本地结构化输出协议', (): void => {
  it('长模式提取、回答、裁判发送严格Schema，旧模式默认不发送', async (): Promise<void> => {
    let 输出 = JSON.stringify({
      facts: [{ sources: ['D1:1'], content: 'Read "Becoming Nicole".', score: 60, clues: ['"Becoming Nicole"'] }],
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (): Promise<Response> =>
          new Response(
            JSON.stringify({
              id: 'offline',
              object: 'chat.completion',
              created: 0,
              model: 'gpt-oss-20b',
              choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 输出 } }],
              usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )
    let 请求: Record<string, unknown>[] = []
    let 日志 = (事件: Record<string, unknown>): void => {
      if (事件['type'] === 'request') 请求.push(z.record(z.unknown()).parse(事件['request']))
    }
    let 长 = new 本地模型(日志, true)
    let 创建 = vi.spyOn(长.client.chat.completions, 'create')
    await 长.请求JSON('long-extract:0:1', 'fixture', 长提取Schema)
    输出 = JSON.stringify({ answer: 'Becoming Nicole' })
    await 长.请求JSON('answer:long:fixture', 'fixture', 回答Schema)
    expect(创建.mock.calls[0]?.[1]?.timeout).toBe(180000)
    expect(创建.mock.calls[1]?.[1]?.timeout).toBe(60000)
    输出 = JSON.stringify({ reasoning: 'Matches gold', label: 'CORRECT' })
    长.stage = 'judge:long:fixture'
    await 长.client.chat.completions.create({ model: 'gpt-oss-20b', messages: [{ role: 'user', content: 'fixture' }] })
    let 旧 = new 本地模型(日志)
    输出 = JSON.stringify({ answer: 'Becoming Nicole' })
    await 旧.请求JSON('answer:fixture', 'fixture', 回答Schema)
    for (let 项 of 请求.slice(0, 3))
      expect(项['response_format']).toMatchObject({ type: 'json_schema', json_schema: { strict: true } })
    expect(请求[3]?.['response_format']).toBeUndefined()
  })
})
