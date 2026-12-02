import { 智能体 } from '@lsby/ai-agent'
import OpenAI from 'openai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

async function* 文本流(内容: string): AsyncGenerator<{ choices: [{ delta: { content: string } }] }> {
  yield { choices: [{ delta: { content: 内容 } }] }
}

describe('智能体消息内部字段', () => {
  it('发请求时剔除注入消息上的治理字段, 保留注入内容', async (): Promise<void> => {
    let 客户端 = new OpenAI({ apiKey: 'test' })
    let 创建请求模拟 = vi.spyOn(客户端.chat.completions, 'create').mockReturnValue(文本流('{"答案":1}') as never)

    await new 智能体({}).执行回合({
      命令: '继续',
      追加注入消息: [{ 类型: 'custom-kind', 内容: '注入内容' }],
      预期结果Schema: z.object({ 答案: z.number() }),
      预期结果描述: '答案',
      回调: async (): Promise<void> => {},
      openai客户端: 客户端,
      模型名称: 'mock-model',
    })

    let 请求消息 = JSON.stringify(创建请求模拟.mock.calls[0]?.[0].messages)
    expect(请求消息).toContain('注入内容')
    expect(请求消息).not.toContain('isSystemInjection')
    expect(请求消息).not.toContain('systemInjectionKind')
    expect(请求消息).not.toContain('systemInjectionFingerprint')
  })
})
