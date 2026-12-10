import { describe, expect, it } from 'vitest'
import { loadLocomoSamples } from '../locomo/src/loader'
import { 完全相同缓存 } from './exact-cache'
import { 本地模型, 结构化格式 } from './local-model'
import { 加命名空间, 当前会话提取Schema, 生成后续会话, 生成检查点前缀, 长提取Schema } from './long-protocol'
import { 哈希, 选择问题, type 事实 } from './protocol'
import { 回放并检索, type 组检索结果 } from './replay'

describe('自然长信息流协议', (): void => {
  it('隔离跨样本同名轮次且保留原来源与事实内容', (): void => {
    let fact: 事实 = {
      id: 's1-f0',
      session: 1,
      sources: ['D1:1'],
      content: 'Alice likes tea.',
      score: 60,
      clues: ['tea'],
    }
    let 左 = 加命名空间(fact, 0)
    let 右 = 加命名空间(fact, 1)
    expect(左.id).not.toBe(右.id)
    expect(左.sources).toEqual(['sample0:D1:1'])
    expect(右.sources).toEqual(['sample1:D1:1'])
    expect(右.originalSources).toEqual(fact.sources)
    expect(左.content).toBe(右.content)
    expect(fact.sources).toEqual(['D1:1'])
  })

  it('排除固定旧12题并沿已摄入证据与类别轮流选新题', (): void => {
    let 样本 = loadLocomoSamples()
    let 首样本 = 样本[0]
    if (首样本 === undefined) throw new Error('缺少样本0')
    let 旧索引 = [3, 0, 2, 82, 4, 1, 14, 83, 7, 5, 22, 84]
    let 选题 = 选择问题(首样本, 6, 12, 旧索引)
    let 证据 = new Set(首样本.sessions.slice(0, 6).flatMap((会话) => 会话.turns.map((轮) => 轮.dia_id)))
    expect(选题.selected.map((题) => 题.index)).toEqual([11, 6, 85, 13, 8, 86, 19, 9, 87, 10, 88, 12])
    expect(选题.selected.every((题) => 旧索引.includes(题.index) === false)).toBe(true)
    expect(选题.selected.every((题) => 题.evidence.length > 0 && 题.evidence.every((id) => 证据.has(id)))).toBe(true)
    expect(选题.decisions.filter((项) => 项.reason === 'previous-round')).toHaveLength(12)
    let 会话 = 生成后续会话(样本)
    expect(会话).toHaveLength(93)
    expect(会话[0]?.session.sessionId).toBe(7)
  })

  it('保留超过提示条数的合法事实且拒绝非法评分', (): void => {
    let fact = { sources: ['D1:1'], content: 'Alice likes tea.', score: 60, clues: ['tea'] }
    expect(长提取Schema.parse({ facts: Array.from({ length: 41 }, () => fact) }).facts).toHaveLength(41)
    expect(() => 长提取Schema.parse({ facts: [{ ...fact, score: -1 }] })).toThrow()
    let schema = 当前会话提取Schema({
      sessionId: 1,
      dateTime: '2023-01-01',
      turns: [{ dia_id: 'D1:1', text: 'Tea.', speaker: 'Alice' }],
    })
    expect(schema.parse({ facts: [fact] }).facts).toHaveLength(1)
    expect(() => schema.parse({ facts: [{ ...fact, sources: ['session date'] }] })).toThrow()
    let 另一会话 = 当前会话提取Schema({
      sessionId: 2,
      dateTime: '2023-01-02',
      turns: [{ dia_id: 'D2:1', text: 'Art.', speaker: 'Bob' }],
    })
    expect(结构化格式(schema)).not.toEqual(结构化格式(另一会话))
    expect(() => 另一会话.parse({ facts: [fact] })).toThrow()
  })

  it('同检查点两组使用相同前缀，真实数据库只读查询保持状态', async (): Promise<void> => {
    let facts: 事实[] = Array.from({ length: 12 }, (_, i): 事实 => ({
      id: `f${String(i)}`,
      session: 1,
      sources: ['sample0:D1:1'],
      content: `Alice likes tea ${String(i)}`,
      score: 12,
      clues: ['drink'],
    }))
    let 模型 = new 本地模型((): void => {})
    模型.获取向量 = async (): Promise<number[]> => [1, 0]
    模型.查询向量 = async (): Promise<number[]> => [1, 0]
    let 问题 = [{ index: 0, question: 'Drink?', answer: 'tea', evidence: ['sample0:D1:1'], category: 1 }]
    let 前缀 = 生成检查点前缀(4, 8, [0, 4, 8, 12])
    expect(前缀.map((项) => 项.prefix)).toEqual([4, 8, 12])
    let 所有点: { prefix: number; result: 组检索结果 }[] = []
    for (let k of [0.05, 0])
      await 回放并检索(facts, 问题, { 名称: String(k), k, 阈值: k === 0 ? 0 : 10, 容量: 5000 }, 模型, (): void => {}, {
        prefixes: 前缀.map((项) => 项.prefix),
        onCheckpoint: async (prefix, result): Promise<void> => {
          所有点.push({ prefix, result })
        },
      })
    expect(所有点).toHaveLength(6)
    for (let 点 of 所有点) expect(点.result.eventHash).toBe(哈希(facts.slice(0, 点.prefix)))
    expect(模型.calls).toBe(0)
  })

  it('完整输入相同才复用，改变上下文或模型参数必须重新执行', async (): Promise<void> => {
    let 缓存 = new 完全相同缓存<string>()
    let 次数 = 0
    let 执行 = async (): Promise<string> => {
      次数 += 1
      return 'tea'
    }
    let 输入 = { question: 'Drink?', memories: ['tea'], model: 'local', temperature: 0 }
    let 首次 = await 缓存.读取或执行(输入, 'point0/group1', 执行)
    let 相同 = await 缓存.读取或执行(输入, 'point250/group2', 执行)
    let 不同 = await 缓存.读取或执行({ ...输入, memories: ['coffee'] }, 'point500/group2', 执行)
    await 缓存.读取或执行({ ...输入, temperature: 1 }, 'point500/group3', 执行)
    expect(首次.cacheHit).toBe(false)
    expect(相同.cacheHit).toBe(true)
    expect(相同.source).toBe('point0/group1')
    expect(不同.cacheHit).toBe(false)
    expect(次数).toBe(3)
  })
})
