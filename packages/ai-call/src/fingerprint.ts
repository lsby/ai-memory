import { createHash } from 'node:crypto'
import type OpenAI from 'openai'

/**
 * 前缀指纹 = sha256(系统提示词全文 + 发给模型的工具定义 JSON)。
 * 两次请求指纹相同, 说明请求开头一致, 才有机会命中模型商的前缀缓存。
 */
export function 计算前缀指纹(
  系统提示词: string,
  发给模型的工具定义: OpenAI.Chat.Completions.ChatCompletionTool[],
): string {
  return createHash('sha256').update(系统提示词).update('\n').update(JSON.stringify(发给模型的工具定义)).digest('hex')
}

/** 任意文本的内容指纹 */
export function 计算内容指纹(内容: string): string {
  return createHash('sha256').update(内容).digest('hex')
}
