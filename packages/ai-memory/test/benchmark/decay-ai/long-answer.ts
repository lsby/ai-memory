import { LocomoJudge } from '../locomo/src/judge'
import { 完全相同缓存 } from './exact-cache'
import { 对话模型, 本地地址, 结构化协议, 结构化格式, type 日志函数, type 本地模型 } from './local-model'
import { 回答提示词 } from './prompts'
import { 回答Schema, 裁判Schema, type 选题 } from './protocol'
import type { 检索结果 } from './replay'
import type { 答题结果 } from './report'

export type 长答案 = 答题结果 & {
  added: number
  cacheHit: boolean
  cacheSource: string
  cacheKeyHash: string
  unknown: boolean
  assertionNeedsReview: boolean
}

export class 长流问答 {
  public readonly cache = new 完全相同缓存<答题结果>()
  private readonly 裁判: LocomoJudge
  private readonly 模型: 本地模型
  private readonly 日志: 日志函数
  private readonly 裁判源码哈希: string

  public constructor(模型: 本地模型, 日志: 日志函数, 裁判源码哈希: string) {
    this.模型 = 模型
    this.日志 = 日志
    this.裁判源码哈希 = 裁判源码哈希
    this.裁判 = new LocomoJudge({
      baseURL: 本地地址,
      apiKey: 'local-only',
      judgeModelName: 对话模型,
      client: 模型.client,
    })
  }

  public async 执行(题: 选题, 检索: 检索结果, group: string, added: number): Promise<长答案> {
    let prompt = 回答提示词(
      题.question,
      检索.memories.map((记忆) => 记忆.内容),
    )
    let source = `${String(added)}/${group}/${String(题.index)}`
    let 缓存 = await this.cache.读取或执行(
      {
        prompt,
        model: 对话模型,
        baseURL: 本地地址,
        temperature: 0,
        max_tokens: 8192,
        structuredOutput: 结构化协议,
        schemas: { answer: 结构化格式(回答Schema), judge: 结构化格式(裁判Schema) },
        judge: { question: 题.question, gold: String(题.answer), category: 题.category, sourceHash: this.裁判源码哈希 },
      },
      source,
      async (): Promise<答题结果> => await this.请求(题, prompt, group, source),
      (结果): boolean => 结果.error === null && 结果.correct !== null,
    )
    let answer = 缓存.value.answer
    let unknown = answer !== null && /^i do not know[.!]?$/i.test(answer.trim())
    let result: 长答案 = {
      ...缓存.value,
      group,
      added,
      questionIndex: 题.index,
      cacheHit: 缓存.cacheHit,
      cacheSource: 缓存.source,
      cacheKeyHash: 缓存.keyHash,
      unknown,
      assertionNeedsReview: answer !== null && unknown === false && 缓存.value.correct === false,
      answerMs: 缓存.cacheHit ? 0 : 缓存.value.answerMs,
      judgeMs: 缓存.cacheHit ? 0 : 缓存.value.judgeMs,
    }
    this.日志({ type: 'long-answer', result })
    return result
  }

  private async 请求(题: 选题, prompt: string, group: string, 来源: string): Promise<答题结果> {
    let result: 答题结果 = {
      group,
      questionIndex: 题.index,
      answer: null,
      correct: null,
      reasoning: null,
      error: null,
      answerMs: 0,
      judgeMs: 0,
    }
    let 开始 = performance.now()
    try {
      let 输出 = await this.模型.请求JSON(`answer:long:${来源}`, prompt, 回答Schema)
      result.answer = 输出.answer
      result.answerMs = performance.now() - 开始
      this.模型.stage = `judge:long:${来源}`
      开始 = performance.now()
      let 判定 = await this.裁判.evaluateSingle({
        questionIndex: 题.index,
        question: 题.question,
        category: 题.category,
        goldAnswer: String(题.answer),
        predictedAnswer: 输出.answer,
        evidence: [],
      })
      result.correct = 判定.isCorrect
      result.reasoning = 判定.reasoning
      result.judgeMs = performance.now() - 开始
    } catch (错误: unknown) {
      if (result.answer === null) result.answerMs = performance.now() - 开始
      else result.judgeMs = performance.now() - 开始
      result.error = String(错误)
    }
    return result
  }
}
