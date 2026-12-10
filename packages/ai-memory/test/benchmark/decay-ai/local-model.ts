import { appendFileSync } from 'node:fs'
import OpenAI from 'openai'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { 裁判Schema, 解析JSON } from './protocol'

export let 本地地址 = 'http://127.0.0.1:11434/v1'
export let 对话模型 = 'gpt-oss-20b'
export let 向量模型 = 'text-embedding-nomic-embed-text-v1.5@q4_k_m'
export type 日志函数 = (事件: Record<string, unknown>) => void
export let 结构化协议 = 'json-schema-strict-sources-v2'

export function 阶段超时(阶段: string): number {
  return 阶段.startsWith('long-extract:') ? 180000 : 60000
}

export function 结构化格式<T>(
  schema: z.ZodType<T>,
): NonNullable<OpenAI.Chat.ChatCompletionCreateParamsNonStreaming['response_format']> {
  return {
    type: 'json_schema',
    json_schema: {
      name: 'memory_benchmark',
      strict: true,
      schema: z.record(z.unknown()).parse(zodToJsonSchema(schema, { $refStrategy: 'none' })),
    },
  }
}

export function 创建日志(文件: string): 日志函数 {
  return (事件): void => appendFileSync(文件, `${JSON.stringify({ time: new Date().toISOString(), ...事件 })}\n`)
}

export function 校验本地地址(地址: string): void {
  let url = new URL(地址)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '11434' || url.pathname !== '/v1')
    throw new Error('实验只允许用户指定的 http://127.0.0.1:11434/v1')
}

export class 本地模型 {
  public readonly client: OpenAI
  public stage = 'unset'
  public calls = 0
  public failures = 0
  public textCalls = 0
  public embeddingCalls = 0
  public usage: Record<string, number> = {}
  public readonly cache = new Map<string, number[]>()
  private readonly 日志: 日志函数
  private readonly 结构化输出: boolean

  public 获取向量 = async (内容: string): Promise<number[]> => {
    let 向量 = this.cache.get(`search_document: ${内容}`)
    if (向量 === undefined) throw new Error(`未提前录制向量：${内容}`)
    return 向量
  }
  public 查询向量 = async (内容: string): Promise<number[]> => {
    let 向量 = this.cache.get(`search_query: ${内容}`)
    if (向量 === undefined) throw new Error(`未提前录制查询向量：${内容}`)
    return 向量
  }
  public constructor(日志: 日志函数, 结构化输出: boolean = false) {
    校验本地地址(本地地址)
    this.日志 = 日志
    this.结构化输出 = 结构化输出
    this.client = new OpenAI({
      baseURL: 本地地址,
      apiKey: 'local-only',
      maxRetries: 0,
      timeout: 60000,
      fetch: async (输入, 配置): Promise<Response> => {
        let 目标 = new URL(typeof 输入 === 'string' ? 输入 : 输入 instanceof URL ? 输入.href : 输入.url)
        if (目标.origin !== new URL(本地地址).origin || 目标.pathname.startsWith('/v1/') === false)
          throw new Error(`拒绝非本地请求：${目标.href}`)
        let body: unknown = typeof 配置?.body === 'string' ? JSON.parse(配置.body) : null
        let 请求 = z.record(z.unknown()).parse(body)
        if (this.结构化输出 && this.stage.startsWith('judge:')) 请求['response_format'] = 结构化格式(裁判Schema)
        if (目标.pathname.endsWith('/chat/completions')) {
          请求['max_tokens'] = 8192
          this.textCalls += 1
        } else this.embeddingCalls += 1
        this.calls += 1
        let id = this.calls
        let 开始 = performance.now()
        this.日志({
          type: 'request',
          id,
          stage: this.stage,
          timeoutMs: 阶段超时(this.stage),
          url: 目标.href,
          request: 请求,
        })
        try {
          let 响应 = await fetch(目标, { ...配置, body: JSON.stringify(请求), redirect: 'error' })
          let 原文 = await 响应.clone().text()
          this.日志({
            type: 'response',
            id,
            stage: this.stage,
            status: 响应.status,
            elapsedMs: performance.now() - 开始,
            raw: 原文,
          })
          if (响应.ok === false) throw new Error(`本地HTTP ${String(响应.status)}：${原文}`)
          let 用量 = z.object({ usage: z.record(z.unknown()).optional() }).parse(JSON.parse(原文)).usage
          for (let [键, 值] of Object.entries(用量 ?? {}))
            if (typeof 值 === 'number') this.usage[键] = (this.usage[键] ?? 0) + 值
          if (this.stage.startsWith('judge:')) {
            let 对象 = z
              .object({
                choices: z.array(
                  z.object({ finish_reason: z.literal('stop'), message: z.object({ content: z.string() }) }),
                ),
              })
              .parse(JSON.parse(原文))
            解析JSON(对象.choices[0]?.message.content ?? '', 裁判Schema)
          }
          return 响应
        } catch (错误: unknown) {
          this.failures += 1
          this.日志({ type: 'request-error', id, stage: this.stage, error: String(错误) })
          throw 错误
        }
      },
    })
  }

  public async 请求JSON<T>(阶段: string, 提示词: string, schema: z.ZodType<T>): Promise<T> {
    this.stage = 阶段
    let 响应 = await this.client.chat.completions.create(
      {
        model: 对话模型,
        messages: [{ role: 'user', content: 提示词 }],
        temperature: 0,
        max_tokens: 8192,
        ...(this.结构化输出 ? { response_format: 结构化格式(schema) } : {}),
      },
      { timeout: 阶段超时(阶段) },
    )
    try {
      if (响应.choices[0]?.finish_reason !== 'stop') throw new Error(`模型未正常完成：${阶段}`)
      return 解析JSON(响应.choices[0].message.content ?? '', schema)
    } catch (错误: unknown) {
      this.failures += 1
      this.日志({ type: 'schema-error', stage: 阶段, error: String(错误) })
      throw 错误
    }
  }

  public async 准备向量(文本: string[], 前缀: string = 'search_document: '): Promise<void> {
    let 缺失 = Array.from(new Set(文本.map((项) => `${前缀}${项}`))).filter((项) => this.cache.has(项) === false)
    for (let 起点 = 0; 起点 < 缺失.length; 起点 += 16) {
      let 批次 = 缺失.slice(起点, 起点 + 16)
      this.stage = `embedding:${String(起点)}`
      let 响应 = await this.client.embeddings.create({ model: 向量模型, input: 批次, encoding_format: 'float' })
      let 结果 = z
        .array(z.object({ index: z.number().int().nonnegative(), embedding: z.array(z.number().finite()).min(1) }))
        .parse(响应.data)
      if (结果.length !== 批次.length || new Set(结果.map((项) => 项.index)).size !== 批次.length)
        throw new Error('本地向量响应数量或索引错误')
      for (let 项 of 结果) {
        let 内容 = 批次[项.index]
        if (内容 === undefined) throw new Error('本地向量索引越界')
        if (项.embedding.length !== 768) throw new Error(`本地向量维度错误：${String(项.embedding.length)}`)
        this.cache.set(内容, 项.embedding)
      }
      this.日志({
        type: 'embedding-cache',
        entries: 批次.map((内容) => ({ text: 内容, vector: this.cache.get(内容) })),
      })
    }
  }
}
