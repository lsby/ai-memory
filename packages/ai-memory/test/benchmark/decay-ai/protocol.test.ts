import { describe, expect, it } from 'vitest'
import type { LocomoParsedSample, LocomoQA } from '../locomo/src/types'
import { 本地模型, 校验本地地址 } from './local-model'
import { 哈希, 回答Schema, 提取Schema, 校验来源, 汇总评分, 解析JSON, 选择问题, type 事实 } from './protocol'
import { 解析旧录制 } from './recording'
import { 回放并检索 } from './replay'
import { 汇总答题进度 } from './report'

function 样本(qa: LocomoQA[]): LocomoParsedSample {
  return {
    sampleId: 'offline',
    speakerA: 'Alice',
    speakerB: 'Bob',
    qa,
    sessions: [
      { sessionId: 1, dateTime: '2023-01-01', turns: [{ dia_id: 'D1:1', speaker: 'Alice', text: 'I like tea.' }] },
    ],
  }
}

describe('本地衰减问答协议', (): void => {
  it('保留模型四条合法线索，同时继续拒绝无效评分', (): void => {
    let fact = {
      sources: ['D1:1'],
      content: 'Alice likes tea.',
      score: 60,
      clues: ['Alice', 'tea', 'drink', 'preference'],
    }
    expect(提取Schema.parse({ facts: [fact] }).facts[0]?.clues).toEqual(fact.clues)
    expect(() => 提取Schema.parse({ facts: [{ ...fact, score: 101 }] })).toThrow()
  })

  it('按新协议复用成功原始响应并拒绝对话不一致的恢复', (): void => {
    let 数据 = 样本([])
    let 原文 = JSON.stringify({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              facts: [
                {
                  sources: ['D1:1'],
                  content: 'Alice likes tea.',
                  score: 60,
                  clues: ['Alice', 'tea', 'drink', 'preference'],
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 100 },
    })
    let 事件 = [
      { type: 'request', id: 1, stage: 'extract:1' },
      { type: 'response', id: 1, stage: 'extract:1', status: 200, raw: 原文 },
    ]
      .map((项) => JSON.stringify(项))
      .join('\n')
    let 记录 = 解析旧录制({ conversations: 数据.sessions }, 事件, 数据)
    expect(记录[0]?.output.facts[0]?.clues).toHaveLength(4)
    expect(记录[0]?.rawResponse).toBe(原文)
    expect(() => 解析旧录制({ conversations: [] }, 事件, 数据)).toThrow('对话哈希不匹配')
  })

  it('仅选已摄入全部证据且非空gold的题，并按类别稳定轮流取题', (): void => {
    let 题 = (category: number, evidence: string[], answer: string = 'tea'): LocomoQA => ({
      question: 'Drink?',
      answer,
      evidence,
      category,
    })
    let 数据 = 样本([
      题(2, ['D1:1']),
      题(1, ['D1:1']),
      题(1, ['D1:1']),
      题(5, ['D1:1']),
      题(2, []),
      题(2, ['D1:1', 'D2:1']),
      题(2, ['D1:1'], ''),
    ])
    let 结果 = 选择问题(数据, 1, 2)
    expect(结果.selected.map((项) => 项.index)).toEqual([1, 0])
    expect(结果.decisions.map((项) => 项.reason)).toEqual([
      'selected',
      'selected',
      'balanced-limit',
      'category-5',
      'empty-evidence',
      'evidence-outside-ingested-sessions',
      'empty-gold',
    ])
  })

  it('严格校验JSON，接受代码块并拒绝额外字段和文本标签兜底', (): void => {
    expect(解析JSON('```json\n{"answer":"tea"}\n```', 回答Schema)).toEqual({ answer: 'tea' })
    expect(() => 解析JSON('{"answer":"tea","extra":true}', 回答Schema)).toThrow()
    expect(() => 解析JSON('CORRECT', 回答Schema)).toThrow()
    expect(() => 解析JSON('{"answer":2}', 回答Schema)).toThrow()
  })

  it('拒绝越过会话的事实引用及任何非指定本地地址', (): void => {
    expect(() =>
      校验来源([{ id: 'f1', session: 1, sources: ['D2:1'], content: 'tea', score: 50, clues: ['drink'] }], 样本([])),
    ).toThrow()
    expect(() => 校验本地地址('https://api.openai.com/v1')).toThrow()
    expect(() => 校验本地地址('http://127.0.0.1:11434/v1')).not.toThrow()
  })

  it('评分失败独立计数，不伪装成错误答案或有效评分', (): void => {
    expect(汇总评分([{ correct: true }, { correct: false }, { correct: null }])).toEqual({
      total: 3,
      judged: 2,
      failed: 1,
      correct: 1,
      accuracy: 0.5,
    })
    expect(汇总评分([{ correct: null }]).accuracy).toBeNull()
    let 进度 = 汇总答题进度(
      [{ 名称: 'unstarted', k: 0, 阈值: 0, 容量: 5000 }],
      [],
      [{ index: 0, question: 'Drink?', answer: 'tea', evidence: ['D1:1'], category: 1 }],
    )
    expect(进度[0]).toMatchObject({ expected: 1, attempted: 0, unattempted: 1, judged: 0, failed: 0 })
  })

  it('真实PGlite各组复用相同事实流，生产只读检索不改变状态', async (): Promise<void> => {
    let facts: 事实[] = Array.from({ length: 12 }, (_, i): 事实 => ({
      id: `f${String(i)}`,
      session: 1,
      sources: ['D1:1'],
      content: `Alice likes tea ${String(i)}`,
      score: 12,
      clues: ['drink'],
    }))
    let before = 哈希(facts)
    let 模型 = new 本地模型((): void => {})
    模型.获取向量 = async (): Promise<number[]> => [1, 0]
    模型.查询向量 = async (): Promise<number[]> => [1, 0]
    let qa = [{ index: 0, question: 'What drink?', answer: 'tea', evidence: ['D1:1'], category: 1 }]
    let 快 = await 回放并检索(facts, qa, { 名称: 'fast', k: 0.05, 阈值: 10, 容量: 5000 }, 模型, (): void => {})
    let 无 = await 回放并检索(facts, qa, { 名称: 'none', k: 0, 阈值: 0, 容量: 1000 }, 模型, (): void => {})
    expect(快.eventHash).toBe(无.eventHash)
    expect(哈希(facts)).toBe(before)
    expect(快.activeMemories).toBeLessThan(无.activeMemories)
    expect(无.questions[0]?.memories.length).toBe(5)
    expect(模型.calls).toBe(0)
  })
})
