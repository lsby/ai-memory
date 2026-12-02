import type OpenAI from 'openai'
import type { 消息, 用户消息内容 } from './types'

/**
 * 按固定的字段顺序输出已知字段, 再按原有顺序附上其余字段(包括模型商自己返回过的额外字段)。
 * 字段顺序固定, 保证同一条消息无论是刚生成的还是从存档里读回来的, 序列化后的字节都一样。
 */
function 规范化对象(
  来源: object,
  已知字段: string[],
  内部字段: ReadonlySet<string>,
  覆盖: Record<string, unknown> = {},
): Record<string, unknown> {
  let 来源记录: Record<string, unknown> = Object.fromEntries(Object.entries(来源))
  let 结果: Record<string, unknown> = {}
  for (let 键 of 已知字段) {
    if (键 in 覆盖) 结果[键] = 覆盖[键]
    else if (键 in 来源记录 && 来源记录[键] !== undefined) 结果[键] = 来源记录[键]
  }
  for (let [键, 值] of Object.entries(来源记录)) {
    if (键 in 结果 || 内部字段.has(键) === true || 值 === undefined) continue
    结果[键] = 值
  }
  return 结果
}

function 规范化工具调用(调用: object, 内部字段: ReadonlySet<string>): Record<string, unknown> {
  let 函数: unknown = Object.fromEntries(Object.entries(调用))['function']
  return 规范化对象(调用, ['id', 'type', 'function'], 内部字段, {
    ...(typeof 函数 === 'object' && 函数 !== null
      ? { function: 规范化对象(函数, ['name', 'arguments'], 内部字段) }
      : {}),
  })
}

/** 用户内容转成 openai 的 content: 字符串原样; 多段内容只保留 OpenAI 认识的字段, 顺序不变 */
function 转换用户内容(内容: 用户消息内容): string | OpenAI.Chat.Completions.ChatCompletionContentPart[] {
  if (typeof 内容 === 'string') return 内容
  return 内容.map((片段): OpenAI.Chat.Completions.ChatCompletionContentPart => {
    switch (片段.type) {
      case 'text':
        return { type: 'text', text: 片段.text }
      case 'image_url':
        return {
          type: 'image_url',
          image_url: {
            url: 片段.image_url.url,
            ...(片段.image_url.detail !== undefined ? { detail: 片段.image_url.detail } : {}),
          },
        }
    }
  })
}

let 空字段集合: ReadonlySet<string> = new Set()

/**
 * 把消息转成发给模型商的形态。
 * 内部字段: 调用方附加在消息上、不应发给模型商的字段名; 其余未知字段原样保留。
 */
export function 转换为模型消息(
  消息: 消息,
  内部字段: ReadonlySet<string> = 空字段集合,
): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  switch (消息.role) {
    case 'system':
      return { ...规范化对象(消息, ['role', 'content', 'name'], 内部字段), role: 'system', content: 消息.content }
    case 'developer':
      return { ...规范化对象(消息, ['role', 'content', 'name'], 内部字段), role: 'developer', content: 消息.content }
    case 'user':
      return {
        ...规范化对象(消息, ['role', 'content', 'name'], 内部字段),
        role: 'user',
        content: 转换用户内容(消息.content),
      }
    case 'assistant':
      return {
        ...规范化对象(消息, ['role', 'content', 'name', 'tool_calls', 'function_call'], 内部字段, {
          content: 消息.content ?? null,
          ...(消息.tool_calls !== undefined
            ? { tool_calls: 消息.tool_calls.map((调用) => 规范化工具调用(调用, 内部字段)) }
            : {}),
          ...(消息.function_call !== undefined && 消息.function_call !== null
            ? { function_call: 规范化对象(消息.function_call, ['name', 'arguments'], 内部字段) }
            : {}),
        }),
        role: 'assistant',
      }
    case 'tool':
      return {
        ...规范化对象(消息, ['role', 'content', 'tool_call_id'], 内部字段),
        role: 'tool',
        content: 消息.content,
        tool_call_id: 消息.tool_call_id,
      }
    case 'function':
      return {
        ...规范化对象(消息, ['role', 'content', 'name'], 内部字段),
        role: 'function',
        content: 消息.content,
        name: 消息.name,
      }
  }
}
