import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { LocomoParsedSample } from '../locomo/src/types'
import { 哈希, 提取Schema, 校验来源, 解析JSON } from './protocol'

export let 协议修订说明 =
  '在任何QA执行之前移除非生产约束clues数组max3；提示仍期待1～3条，保留模型全部合法线索，不裁剪、不修改事实，不改变其余Schema。'
let 事件Schema = z
  .object({
    type: z.string(),
    id: z.number().optional(),
    stage: z.string().optional(),
    status: z.number().optional(),
    raw: z.string().optional(),
  })
  .passthrough()
let 响应Schema = z.object({
  choices: z
    .array(z.object({ finish_reason: z.literal('stop'), message: z.object({ content: z.string() }) }))
    .length(1),
  usage: z.record(z.unknown()).optional(),
})
export type 录制项 = {
  session: number
  responseId: number
  rawResponse: string
  output: z.infer<typeof 提取Schema>
  usage: Record<string, unknown>
}
export type 恢复录制 = { directory: string; eventFileSHA256: string; manifestSHA256: string; records: 录制项[] }

export function 解析旧录制(manifest: unknown, 事件文本: string, 样本: LocomoParsedSample): 录制项[] {
  let 旧清单 = z.object({ conversations: z.array(z.unknown()) }).parse(manifest)
  if (哈希(旧清单.conversations) !== 哈希(样本.sessions.slice(0, 6))) throw new Error('恢复录制的对话哈希不匹配')
  let 事件 = 事件文本
    .split(/\r?\n/)
    .filter((行) => 行.trim() !== '')
    .map((行) => 事件Schema.parse(JSON.parse(行)))
  if (事件.some((项) => 项.stage?.startsWith('answer:') === true || 项.stage?.startsWith('judge:') === true))
    throw new Error('本协议修订仅允许恢复尚未执行任何QA的录制')
  let 结果: 录制项[] = []
  for (let 项 of 事件) {
    if (项.type !== 'response' || 项.status !== 200 || 项.stage === undefined) continue
    let 匹配 = /^extract:(\d+)$/.exec(项.stage)
    if (匹配?.[1] === undefined) continue
    let session = Number(匹配[1])
    if (样本.sessions.slice(0, 6).some((会话) => 会话.sessionId === session) === false)
      throw new Error('恢复录制包含范围外会话')
    if (结果.some((旧) => 旧.session === session)) throw new Error('同一会话存在多份HTTP成功提取响应')
    if (项.id === undefined || 项.raw === undefined) throw new Error('恢复录制缺少原始响应或调用id')
    if (事件.some((请求) => 请求.type === 'request' && 请求.id === 项.id && 请求.stage === 项.stage) === false)
      throw new Error('恢复响应缺少对应请求记录')
    let 响应 = 响应Schema.parse(JSON.parse(项.raw))
    let output = 解析JSON(响应.choices[0]?.message.content ?? '', 提取Schema)
    校验来源(
      output.facts.map((事实, 序号) => ({ ...事实, id: `s${String(session)}-f${String(序号)}`, session })),
      样本,
    )
    结果.push({ session, responseId: 项.id, rawResponse: 项.raw, output, usage: 响应.usage ?? {} })
  }
  if (结果.length === 0) throw new Error('旧录制没有可复用的HTTP成功提取响应')
  return 结果.sort((左, 右) => 左.session - 右.session)
}

export async function 读取恢复录制(目录: string, 样本: LocomoParsedSample): Promise<恢复录制> {
  let directory = path.resolve(目录)
  let [事件文本, 清单文本] = await Promise.all([
    readFile(path.join(directory, 'events.jsonl'), 'utf8'),
    readFile(path.join(directory, 'manifest.json'), 'utf8'),
  ])
  return {
    directory,
    eventFileSHA256: createHash('sha256').update(事件文本).digest('hex'),
    manifestSHA256: createHash('sha256').update(清单文本).digest('hex'),
    records: 解析旧录制(JSON.parse(清单文本), 事件文本, 样本),
  }
}
