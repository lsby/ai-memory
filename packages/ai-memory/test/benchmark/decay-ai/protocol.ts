import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { LocomoParsedSample, LocomoQA } from '../locomo/src/types'

export let 事实Schema = z
  .object({
    sources: z.array(z.string().min(1)).min(1),
    content: z.string().trim().min(1).max(1200),
    score: z.number().min(0).max(100),
    clues: z.array(z.string().trim().min(1).max(120)).min(1),
  })
  .strict()
export let 提取Schema = z.object({ facts: z.array(事实Schema).min(1).max(40) }).strict()
export let 回答Schema = z.object({ answer: z.string().trim().min(1).max(2000) }).strict()
export let 裁判Schema = z.object({ reasoning: z.string().min(1), label: z.enum(['CORRECT', 'WRONG']) }).strict()
export type 事实 = z.infer<typeof 事实Schema> & { id: string; session: number }
export type 选题 = LocomoQA & { index: number }
export type 选题结果 = { selected: 选题[]; decisions: { index: number; reason: string; qa: LocomoQA }[] }

export function 哈希(内容: unknown): string {
  return createHash('sha256').update(JSON.stringify(内容)).digest('hex')
}

export function 解析JSON<T>(原文: string, schema: z.ZodType<T>): T {
  let 文本 = 原文
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  return schema.parse(JSON.parse(文本))
}

export function 选择问题(样本: LocomoParsedSample, 会话数: number, 上限: number, 排除索引: number[] = []): 选题结果 {
  let 已知 = new Set(样本.sessions.slice(0, 会话数).flatMap((会话) => 会话.turns.map((轮) => 轮.dia_id)))
  let decisions = 样本.qa.map((qa, index) => ({
    index,
    qa,
    reason:
      qa.category === 5
        ? 'category-5'
        : String(qa.answer).trim() === ''
          ? 'empty-gold'
          : qa.evidence.length === 0
            ? 'empty-evidence'
            : qa.evidence.every((id) => 已知.has(id)) === false
              ? 'evidence-outside-ingested-sessions'
              : 排除索引.includes(index)
                ? 'previous-round'
                : 'eligible',
  }))
  let 候选 = decisions.filter((项) => 项.reason === 'eligible')
  let 类别 = Array.from(new Set(候选.map((项) => 项.qa.category))).sort((左, 右) => 左 - 右)
  let selected: 选题[] = []
  for (let 轮次 = 0; selected.length < 上限; 轮次 += 1) {
    let 添加数 = 0
    for (let 类 of 类别) {
      let 项 = 候选.filter((题) => 题.qa.category === 类)[轮次]
      if (项 === undefined || selected.length >= 上限) continue
      selected.push({ ...项.qa, index: 项.index })
      添加数 += 1
    }
    if (添加数 === 0) break
  }
  let 入选 = new Set(selected.map((题) => 题.index))
  for (let 项 of decisions) if (项.reason === 'eligible') 项.reason = 入选.has(项.index) ? 'selected' : 'balanced-limit'
  return { selected, decisions }
}

export function 校验来源(事实流: 事实[], 样本: LocomoParsedSample): void {
  let 已见 = new Set<string>()
  for (let 项 of 事实流) {
    let 会话 = 样本.sessions.find((节) => 节.sessionId === 项.session)
    let 来源 = new Set(会话?.turns.map((轮) => 轮.dia_id) ?? [])
    if (项.sources.every((id) => 来源.has(id)) === false) throw new Error(`事实来源越界：${项.id}`)
    if (已见.has(项.id)) throw new Error(`重复事实id：${项.id}`)
    已见.add(项.id)
  }
}

export function 汇总评分(结果: { correct: boolean | null }[]): {
  total: number
  judged: number
  failed: number
  correct: number
  accuracy: number | null
} {
  let judged = 结果.filter((项) => 项.correct !== null).length
  let correct = 结果.filter((项) => 项.correct === true).length
  return {
    total: 结果.length,
    judged,
    failed: 结果.length - judged,
    correct,
    accuracy: judged === 0 ? null : correct / judged,
  }
}
