import { jsonrepair } from 'jsonrepair'
import type { z } from 'zod'
import type { 累积工具调用 } from './types'

/**
 * 从文本中提取工具调用结构。
 * 模型有时不使用 tool_calls 字段, 而是把工具调用以 JSON 形式写进回复文本; 只认 已知工具名称 里的工具。
 */
export function 从文本提取工具调用(文本: string, 已知工具名称: ReadonlySet<string>): 累积工具调用[] | null {
  let 所有工具调用: 累积工具调用[] = []
  let 收集 = (调用列表: 累积工具调用[] | null): void => {
    for (let 调用 of 调用列表 ?? []) {
      let 已存在 = 所有工具调用.some((t) => t.名称 === 调用.名称 && t.参数片段 === 调用.参数片段)
      if (已存在 === false) {
        所有工具调用.push({
          id: `text_extracted_${String(所有工具调用.length)}`,
          名称: 调用.名称,
          参数片段: 调用.参数片段,
        })
      }
    }
  }

  for (let json文本 of 提取候选json(文本)) {
    let 解析结果 = 尝试解析json(json文本)
    if (解析结果 === null) continue

    if (Array.isArray(解析结果) === true) {
      收集(解析工具调用数组(解析结果 as unknown[], 已知工具名称))
      continue
    }

    if (typeof 解析结果 === 'object') {
      let 对象 = 解析结果 as Record<string, unknown>
      if (Array.isArray(对象['tool_calls']) === true) {
        收集(解析工具调用数组(对象['tool_calls'] as unknown[], 已知工具名称))
      }
      let 单个调用 = 解析单个工具调用对象(对象, 已知工具名称)
      if (单个调用 !== null) 收集([单个调用])
      if (typeof 对象['function'] === 'object' && 对象['function'] !== null) {
        let 单个 = 解析单个工具调用对象(对象['function'] as Record<string, unknown>, 已知工具名称)
        if (单个 !== null) 收集([单个])
      }
    }
  }

  return 所有工具调用.length > 0 ? 所有工具调用 : null
}

function 提取候选json(文本: string): string[] {
  let 候选列表: string[] = []
  let 匹配: RegExpExecArray | null
  let 代码块正则 = /```(?:json)?\s*\n?([\s\S]*?)```/g
  while ((匹配 = 代码块正则.exec(文本)) !== null) {
    let 内容 = 匹配[1] ?? null
    if (内容 !== null) 候选列表.push(内容)
  }
  let 数组正则 = /\[[\s\S]*\]/g
  while ((匹配 = 数组正则.exec(文本)) !== null) 候选列表.push(匹配[0])
  let 对象正则 = /\{[\s\S]*\}/g
  while ((匹配 = 对象正则.exec(文本)) !== null) 候选列表.push(匹配[0])
  return 候选列表
}

function 尝试解析json(文本: string): unknown | null {
  try {
    return JSON.parse(jsonrepair(文本)) as unknown
  } catch {
    return null
  }
}

function 解析工具调用数组(数组: unknown[], 已知工具名称: ReadonlySet<string>): 累积工具调用[] | null {
  let 结果列表: 累积工具调用[] = []
  for (let 项 of 数组) {
    if (typeof 项 !== 'object' || 项 === null) continue
    let 对象 = 项 as Record<string, unknown>
    if (typeof 对象['function'] === 'object' && 对象['function'] !== null) {
      let 调用 = 解析单个工具调用对象(对象['function'] as Record<string, unknown>, 已知工具名称)
      if (调用 !== null) {
        结果列表.push(调用)
        continue
      }
    }
    let 调用 = 解析单个工具调用对象(对象, 已知工具名称)
    if (调用 !== null) 结果列表.push(调用)
  }
  return 结果列表.length > 0 ? 结果列表 : null
}

function 解析单个工具调用对象(对象: Record<string, unknown>, 已知工具名称: ReadonlySet<string>): 累积工具调用 | null {
  let 名称 = 对象['name']
  if (typeof 名称 !== 'string' || 名称.trim() === '') return null
  let 参数 = 对象['arguments'] ?? 对象['parameters'] ?? null
  if (参数 === null) return null
  if (已知工具名称.has(名称) === false) return null
  return { id: '', 名称, 参数片段: typeof 参数 === 'string' ? 参数 : JSON.stringify(参数) }
}

/** 从文本中找出第一段能通过 预期结果Schema 校验的 JSON 对象, 先找代码块, 再找裸对象; 找不到返回 null */
export function 从文本提取结果(文本: string, 预期结果Schema: z.ZodType): Record<string, unknown> | null {
  let 匹配: RegExpExecArray | null
  let 代码块正则 = /```(?:json)?\s*\n?([\s\S]*?)```/g
  while ((匹配 = 代码块正则.exec(文本)) !== null) {
    let 内容 = 匹配[1] ?? null
    if (内容 === null) continue
    let 结果 = 尝试解析并校验(内容, 预期结果Schema)
    if (结果 !== null) return 结果
  }
  let json对象正则 = /\{[\s\S]*\}/g
  while ((匹配 = json对象正则.exec(文本)) !== null) {
    let 结果 = 尝试解析并校验(匹配[0], 预期结果Schema)
    if (结果 !== null) return 结果
  }
  return null
}

function 尝试解析并校验(文本: string, schema: z.ZodType): Record<string, unknown> | null {
  try {
    let 解析结果 = JSON.parse(jsonrepair(文本)) as Record<string, unknown>
    let 校验结果 = schema.safeParse(解析结果)
    if (校验结果.success === true) return 校验结果.data as Record<string, unknown>
  } catch {
    /* 解析失败, 忽略 */
  }
  return null
}
