import type OpenAI from 'openai'
import { 统计字符数 } from './char-count'
import { 校验并复制额外请求参数 } from './request-params'
import type { 模型用量, 消息 } from './types'

/** 压缩触发判断用的历史长度口径: 每条消息 JSON 序列化后的长度之和 */
export function 计算历史字符数(消息列表: 消息[]): number {
  return 消息列表.reduce((总数, 消息) => 总数 + JSON.stringify(消息).length, 0)
}

/** 等待任务完成, 但信号到点时立刻放弃等待(即使客户端不认信号), 避免卡死。 */
async function 带信号等待<T>(启动: () => Promise<T>, 信号: AbortSignal | undefined): Promise<T> {
  if (信号 === undefined) return await 启动()
  if (信号.aborted === true) throw 信号.reason
  let 监听: (() => void) | undefined
  let 中止 = new Promise<never>((_解决, 拒绝): void => {
    监听 = (): void => 拒绝(信号.reason)
    信号.addEventListener('abort', 监听, { once: true })
  })
  try {
    return await Promise.race([启动(), 中止])
  } finally {
    if (监听 !== undefined) 信号.removeEventListener('abort', 监听)
  }
}

export type 生成压缩摘要选项 = {
  openai客户端: OpenAI
  模型名称: string
  /** 要压缩的内容, 会以 JSON 序列化后作为一条 user 消息发给模型 */
  可摘要内容: unknown
  /** 摘要要求, 作为 system 消息发给模型; 应当写明摘要不能超过 目标字符数 */
  压缩要求: string
  目标字符数: number
  额外请求参数?: Record<string, unknown> | undefined
  中断信号?: AbortSignal | undefined
}

export type 压缩摘要请求记录 = {
  请求开始: Date
  耗时ms: number
  发出字符数: number
  返回字符数: number
  用量: 模型用量
}

export type 压缩摘要结果 =
  | { 成功: true; 摘要: string; 请求记录: 压缩摘要请求记录 }
  | { 成功: false; 原因: '空摘要' | '超过目标字符数'; 请求记录: 压缩摘要请求记录 }

/**
 * 发出一次非流式请求生成摘要, 并校验摘要非空且不超过目标字符数。
 * 模型已经返回但摘要不合格时返回 成功=false 并附上请求记录, 便于调用方记账; 请求本身失败或被中断时直接抛错。
 */
export async function 生成压缩摘要(选项: 生成压缩摘要选项): Promise<压缩摘要结果> {
  if (Number.isInteger(选项.目标字符数) === false || 选项.目标字符数 < 1) throw new Error('目标字符数必须是正整数')
  let 额外请求参数 = 校验并复制额外请求参数(选项.额外请求参数)
  let 请求消息: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: 选项.压缩要求 },
    { role: 'user', content: JSON.stringify(选项.可摘要内容) },
  ]
  // 额外请求参数放在最前, 库自己管理的字段在它之后写入, 不会被覆盖
  let 请求体: OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming = {
    ...额外请求参数,
    model: 选项.模型名称,
    messages: 请求消息,
    stream: false,
  }
  let 请求开始 = new Date()
  let 信号 = 选项.中断信号
  let 响应 = await 带信号等待(
    async () =>
      await 选项.openai客户端.chat.completions.create(请求体, 信号 === undefined ? undefined : { signal: 信号 }),
    信号,
  )
  let 摘要 = 响应.choices[0]?.message.content?.trim()
  let 输入token数 = 响应.usage?.prompt_tokens
  let 缓存命中token数 = 响应.usage?.prompt_tokens_details?.cached_tokens
  let 输出token数 = 响应.usage?.completion_tokens
  let 请求记录: 压缩摘要请求记录 = {
    请求开始,
    耗时ms: Date.now() - 请求开始.getTime(),
    发出字符数: 统计字符数(JSON.stringify(请求消息)),
    返回字符数: 统计字符数(摘要 ?? ''),
    用量: {
      ...(typeof 输入token数 === 'number' ? { 输入token数 } : {}),
      ...(typeof 缓存命中token数 === 'number' ? { 缓存命中token数 } : {}),
      ...(typeof 输出token数 === 'number' ? { 输出token数 } : {}),
    },
  }
  if (摘要 === undefined || 摘要 === '') return { 成功: false, 原因: '空摘要', 请求记录 }
  if (摘要.length > 选项.目标字符数) return { 成功: false, 原因: '超过目标字符数', 请求记录 }
  return { 成功: true, 摘要, 请求记录 }
}
