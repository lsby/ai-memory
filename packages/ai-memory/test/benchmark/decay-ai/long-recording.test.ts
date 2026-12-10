import { describe, expect, it } from 'vitest'
import { 完全相同缓存 } from './exact-cache'
import { 加命名空间 } from './long-protocol'
import { 校验长恢复 } from './long-recording'
import { 哈希 } from './protocol'

describe('长流恢复与失败缓存', (): void => {
  it('恢复只接受相同旧base及固定会话前缀，校验命名空间和原来源', (): void => {
    let 基础 = 加命名空间(
      { id: 's1-f0', session: 1, sources: ['D1:1'], content: 'Alice likes tea.', score: 60, clues: ['tea'] },
      0,
    )
    let 新项 = 加命名空间(
      { id: 's7-f0', session: 7, sources: ['D7:1'], content: 'Alice likes art.', score: 60, clues: ['art'] },
      0,
    )
    let 旧 = {
      facts: [基础],
      sessions: [
        {
          sampleIndex: 0,
          sampleId: 's0',
          session: {
            sessionId: 7,
            dateTime: '2023-01-01',
            turns: [{ dia_id: 'D7:1', text: 'I like art.', speaker: 'Alice' }],
          },
        },
      ],
    }
    let facts = [基础, 新项]
    let 数据 = { facts, recorded: [{ sampleIndex: 0, session: 7, count: 1 }], added: 1, eventHash: 哈希(facts) }
    expect(校验长恢复(数据, 旧).facts).toEqual(facts)
    expect(() => 校验长恢复({ ...数据, eventHash: 'bad' }, 旧)).toThrow('哈希')
    expect(() => 校验长恢复({ ...数据, recorded: [{ sampleIndex: 1, session: 7, count: 1 }] }, 旧)).toThrow('前缀')
    let 坏事实 = [基础, { ...新项, sources: ['sample1:D7:1'] }]
    expect(() => 校验长恢复({ ...数据, facts: 坏事实, eventHash: 哈希(坏事实) }, 旧)).toThrow('namespace')
    expect(() => 校验长恢复(数据, { ...旧, facts: [{ ...基础, score: 59 }] })).toThrow('旧base')
  })

  it('失败结果不缓存，同输入下一次独立尝试重新执行', async (): Promise<void> => {
    let 缓存 = new 完全相同缓存<{ error: string | null }>()
    let 次数 = 0
    let 执行 = async (): Promise<{ error: string | null }> => {
      次数 += 1
      return { error: 'format-error' }
    }
    let 成功 = (项: { error: string | null }): boolean => 项.error === null
    let 一 = await 缓存.读取或执行({ prompt: 'same' }, 'q1', 执行, 成功)
    let 二 = await 缓存.读取或执行({ prompt: 'same' }, 'q2', 执行, 成功)
    expect(一.cacheHit).toBe(false)
    expect(二.cacheHit).toBe(false)
    expect(次数).toBe(2)
    expect(缓存.hits).toBe(0)
  })
})
