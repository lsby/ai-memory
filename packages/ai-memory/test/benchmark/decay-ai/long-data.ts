import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { LocomoParsedSample } from '../locomo/src/types'
import { 加命名空间, 命名空间来源, 生成后续会话, type 长事实, type 长会话 } from './long-protocol'
import { 提取提示词 } from './prompts'
import { 事实Schema, 哈希, 校验来源, 选择问题, type 选题结果 } from './protocol'

export let 旧目录 = new URL('./output/2026-12-10T14-56-01.949Z/', import.meta.url)
export type 旧数据 = {
  facts: 长事实[]
  vectors: [string, number[]][]
  selection: 选题结果
  sessions: 长会话[]
  provenance: { directory: string; hashes: Record<string, string>; originalFactHash: string; previousIndices: number[] }
}

export async function 读取旧数据(样本: LocomoParsedSample[]): Promise<旧数据> {
  let sample = 样本[0]
  if (sample === undefined) throw new Error('样本0不存在')
  let 文本: Record<string, string> = {}
  let hashes: Record<string, string> = {}
  for (let 名 of ['facts.json', 'vectors.json', 'report.json', 'manifest.json', 'events.jsonl']) {
    let 原文 = await readFile(new URL(名, 旧目录), 'utf8')
    文本[名] = 原文
    hashes[名] = createHash('sha256').update(原文).digest('hex')
  }
  let facts = z
    .object({
      sampleHash: z.string(),
      recordedSessions: z.array(z.number()),
      facts: z.array(事实Schema.extend({ id: z.string(), session: z.number().int() }).strict()),
    })
    .parse(JSON.parse(文本['facts.json'] ?? ''))
  if (
    facts.facts.length !== 146 ||
    facts.sampleHash !== 哈希(sample.sessions.slice(0, 6)) ||
    JSON.stringify(facts.recordedSessions) !== JSON.stringify([1, 2, 3, 4, 5, 6])
  )
    throw new Error('旧事实流与固定六会话不匹配')
  校验来源(facts.facts, sample)
  let 事件Schema = z.object({
    type: z.string(),
    stage: z.string().optional(),
    request: z
      .object({
        messages: z.array(z.object({ content: z.string() })).optional(),
      })
      .optional(),
  })
  let 原请求 = (文本['events.jsonl'] ?? '')
    .split('\n')
    .filter((行) => 行 !== '')
    .map((行) => 事件Schema.parse(JSON.parse(行)))
    .find((项) => 项.type === 'request' && 项.stage === 'extract:4')
  let 对照会话 = sample.sessions[3]
  if (对照会话 === undefined || 原请求?.request?.messages?.[0]?.content !== 提取提示词(对照会话))
    throw new Error('长流提取提示与旧录制不一致')
  let report = z
    .object({
      eventHash: z.string(),
      error: z.null(),
      metadata: z.object({
        向量模型: z.literal('text-embedding-nomic-embed-text-v1.5@q4_k_m'),
        向量维度: z.literal(768),
      }),
      selection: z.object({ selected: z.array(z.object({ index: z.number().int() })).length(12) }),
    })
    .parse(JSON.parse(文本['report.json'] ?? ''))
  if (report.eventHash !== 哈希(facts.facts)) throw new Error('旧事实哈希不匹配')
  let vectors = z
    .array(z.tuple([z.string(), z.array(z.number().finite()).length(768)]))
    .parse(JSON.parse(文本['vectors.json'] ?? ''))
  let previousIndices = report.selection.selected.map((项) => 项.index)
  let selection = 选择问题(sample, 6, 12, previousIndices)
  selection.selected = selection.selected.map((题) => ({
    ...题,
    evidence: 题.evidence.map((id) => 命名空间来源(0, id)),
  }))
  if (selection.selected.length !== 12) throw new Error('新留出题不足12题')
  return {
    facts: facts.facts.map((项) => 加命名空间(项, 0)),
    vectors,
    selection,
    sessions: 生成后续会话(样本),
    provenance: { directory: fileURLToPath(旧目录), hashes, originalFactHash: report.eventHash, previousIndices },
  }
}
