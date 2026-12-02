import type OpenAI from 'openai'
import { 转换为模型消息 } from './message-serialization'
import type { 模型用量, 消息, 累积工具调用 } from './types'

/** 模型不支持原生函数调用时, 预填在助手消息里的引导前缀, 让模型以 JSON 形式写出工具调用 */
export let 工具调用引导前缀 = '```json\n{"type": "function", "function": {"name":'

export type 流式请求事件 =
  | { 类型: '原始请求配置'; 配置: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming }
  | { 类型: '文本片段'; 内容: string }
  | { 类型: '工具调用参数片段'; 工具调用索引: number; id: string; 工具名称: string; 片段: string; 已累积参数: string }

export type 流式请求选项 = {
  openai客户端: OpenAI
  模型名称: string
  消息列表: 消息[]
  工具列表?: OpenAI.Chat.Completions.ChatCompletionTool[] | undefined
  /** 观察请求过程的回调; 回调抛错只记录到控制台, 不中断请求 */
  回调?: ((事件: 流式请求事件) => Promise<void>) | undefined
  中断信号?: AbortSignal | undefined
  /** 是否支持原生函数调用, 默认 true; 为 false 时不发送工具定义 */
  是否支持函数调用?: boolean | undefined
  /** 是否使用引导前缀, 默认 true, 只在 是否支持函数调用=false 时生效 */
  是否使用引导前缀?: boolean | undefined
  最大输出token?: number | undefined
  温度?: number | undefined
  核采样?: number | undefined
  存在惩罚?: number | undefined
  频率惩罚?: number | undefined
  /** 合并进请求体的模型商私有参数, 由调用方先用 校验并复制额外请求参数 校验 */
  额外请求参数?: Record<string, unknown> | undefined
  /** 消息上不发给模型商的字段名 */
  内部字段?: ReadonlySet<string> | undefined
}

export type 流式请求结果 = {
  /** 使用引导前缀时, 已补回前缀的完整文本 */
  完整文本: string
  /** 模型实际返回的文本, 不含补回的引导前缀 */
  原始完整文本: string
  工具调用列表: 累积工具调用[]
  已中断: boolean
  用量: 模型用量
}

async function 通知(回调: 流式请求选项['回调'], 事件: 流式请求事件): Promise<void> {
  if (回调 === undefined) return
  try {
    await 回调(事件)
  } catch (e) {
    console.error(`[ai-call] 回调处理 ${事件.类型} 时出错:`, e)
  }
}

function 是中断错误(错误: unknown, 中断信号: AbortSignal | undefined): boolean {
  if (中断信号?.aborted === true) return true
  if (错误 instanceof Error === false) return false
  return (
    错误.name === 'AbortError' ||
    错误.name === 'APIUserAbortError' ||
    错误.message.includes('abort') ||
    错误.message.includes('aborted')
  )
}

/** 发出一次流式请求, 拼接文本和工具调用参数, 读取用量。中断时返回已收到的部分, 其他错误照常抛出 */
export async function 流式请求(选项: 流式请求选项): Promise<流式请求结果> {
  let 是否支持函数调用 = 选项.是否支持函数调用 ?? true
  let 使用引导前缀 = 是否支持函数调用 === false && 选项.是否使用引导前缀 !== false
  let 完整文本 = ''
  let 工具调用映射 = new Map<number, 累积工具调用>()
  let 已中断 = false
  let 用量: 模型用量 = {}

  let 实际工具列表 = 是否支持函数调用 === false ? [] : (选项.工具列表 ?? [])
  let 实际消息列表: 消息[] = 使用引导前缀
    ? [...选项.消息列表, { role: 'assistant', content: 工具调用引导前缀 }]
    : 选项.消息列表

  try {
    // 额外请求参数放在最前, 库自己管理的字段和按次传的采样参数都在它之后写入, 不会被覆盖
    let 请求配置: OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming = {
      ...选项.额外请求参数,
      model: 选项.模型名称,
      messages: 实际消息列表.map((消息) => 转换为模型消息(消息, 选项.内部字段)),
      stream: true,
      stream_options: { include_usage: true },
    }
    if (选项.最大输出token !== undefined) 请求配置.max_tokens = 选项.最大输出token
    if (选项.温度 !== undefined) 请求配置.temperature = 选项.温度
    if (选项.核采样 !== undefined) 请求配置.top_p = 选项.核采样
    if (选项.存在惩罚 !== undefined) 请求配置.presence_penalty = 选项.存在惩罚
    if (选项.频率惩罚 !== undefined) 请求配置.frequency_penalty = 选项.频率惩罚
    if (实际工具列表.length > 0) 请求配置.tools = 实际工具列表

    await 通知(选项.回调, { 类型: '原始请求配置', 配置: 请求配置 })

    let 流式响应 = await 选项.openai客户端.chat.completions.create(请求配置, { signal: 选项.中断信号 })

    for await (let chunk of 流式响应) {
      if (chunk.usage !== undefined && chunk.usage !== null) {
        let 缓存命中token数 = chunk.usage.prompt_tokens_details?.cached_tokens
        用量 = {
          输入token数: chunk.usage.prompt_tokens,
          输出token数: chunk.usage.completion_tokens,
          ...(缓存命中token数 !== undefined ? { 缓存命中token数 } : {}),
        }
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (chunk.choices === undefined || chunk.choices === null || chunk.choices.length === 0) continue
      let delta = chunk.choices[0]?.delta
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (delta === undefined || delta === null) continue

      let 文本片段 = delta.content ?? null
      if (文本片段 !== null) {
        完整文本 += 文本片段
        await 通知(选项.回调, { 类型: '文本片段', 内容: 文本片段 })
      }

      for (let 片段 of delta.tool_calls ?? []) {
        let 当前条目 = 工具调用映射.get(片段.index)
        if (当前条目 === undefined) {
          当前条目 = { id: 片段.id ?? '', 名称: 片段.function?.name ?? '', 参数片段: 片段.function?.arguments ?? '' }
          工具调用映射.set(片段.index, 当前条目)
        } else {
          if (片段.function?.name !== undefined) 当前条目.名称 += 片段.function.name
          if (片段.function?.arguments !== undefined) 当前条目.参数片段 += 片段.function.arguments
        }
        let 新参数片段 = 片段.function?.arguments ?? ''
        if (新参数片段 !== '') {
          await 通知(选项.回调, {
            类型: '工具调用参数片段',
            工具调用索引: 片段.index,
            id: 当前条目.id,
            工具名称: 当前条目.名称,
            片段: 新参数片段,
            已累积参数: 当前条目.参数片段,
          })
        }
      }
    }
  } catch (错误) {
    if (是中断错误(错误, 选项.中断信号) === false) throw 错误
    已中断 = true
  }

  let 原始完整文本 = 完整文本
  if (使用引导前缀 === true && 完整文本.trim().startsWith(工具调用引导前缀) === false) {
    完整文本 = 工具调用引导前缀 + 完整文本
  }

  return { 完整文本, 原始完整文本, 工具调用列表: Array.from(工具调用映射.values()), 已中断, 用量 }
}
