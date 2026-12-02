import type OpenAI from 'openai'
import { 转换为模型消息 } from './message-serialization'
import { 工具调用引导前缀 } from './stream-request'
import type { 消息, 累积工具调用 } from './types'
import { 图片字数占位文本 } from './user-content'

/** 按 Unicode 码点计数，中英文和 emoji 都各算一个字符。 */
export function 统计字符数(文本: string): number {
  return Array.from(文本).length
}

/**
 * 统计字数用的消息副本: 用户消息里的图片片段只留固定短占位文本, 不带 base64 原文,
 * 否则一张图就会把"发出字符数"撑到几十万, 统计数字失去意义。
 */
function 转换为统计用消息(
  消息: 消息,
  内部字段: ReadonlySet<string> | undefined,
): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  if (消息.role !== 'user' || typeof 消息.content === 'string') return 转换为模型消息(消息, 内部字段)
  return 转换为模型消息(
    {
      ...消息,
      content: 消息.content.map((片段) =>
        片段.type === 'image_url' ? { type: 'image_url' as const, image_url: { url: 图片字数占位文本 } } : 片段,
      ),
    },
    内部字段,
  )
}

/** 统计一次请求真实发出的字符数, 口径与 流式请求 组装的请求体一致 */
export function 统计模型输入字符数(选项: {
  消息列表: 消息[]
  工具列表: OpenAI.Chat.Completions.ChatCompletionTool[]
  是否支持函数调用?: boolean | undefined
  是否使用引导前缀?: boolean | undefined
  内部字段?: ReadonlySet<string> | undefined
}): number {
  let 是否支持函数调用 = 选项.是否支持函数调用 ?? true
  let 实际消息列表: 消息[] =
    是否支持函数调用 === false && 选项.是否使用引导前缀 !== false
      ? [...选项.消息列表, { role: 'assistant', content: 工具调用引导前缀 }]
      : 选项.消息列表
  let 实际工具列表 = 是否支持函数调用 === false ? [] : 选项.工具列表
  let 请求载荷 = {
    messages: 实际消息列表.map((消息) => 转换为统计用消息(消息, 选项.内部字段)),
    ...(实际工具列表.length > 0 ? { tools: 实际工具列表 } : {}),
  }
  return 统计字符数(JSON.stringify(请求载荷))
}

export function 统计模型输出字符数(完整文本: string, 工具调用列表: 累积工具调用[]): number {
  let 返回载荷 = {
    content: 完整文本,
    ...(工具调用列表.length > 0
      ? { tool_calls: 工具调用列表.map((调用) => ({ id: 调用.id, name: 调用.名称, arguments: 调用.参数片段 })) }
      : {}),
  }
  return 统计字符数(JSON.stringify(返回载荷))
}
