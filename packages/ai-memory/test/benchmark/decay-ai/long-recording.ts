import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { 旧数据 } from './long-data'
import { 命名空间来源, 长流配置, type 长事实 } from './long-protocol'
import { 事实Schema, 哈希 } from './protocol'

let 记录Schema = z
  .object({
    sampleIndex: z.number().int().nonnegative(),
    session: z.number().int().positive(),
    count: z.number().int().positive(),
  })
  .strict()
let 保存Schema = z.object({
  facts: z.array(
    事实Schema
      .extend({
        id: z.string(),
        session: z.number().int(),
        sampleIndex: z.number().int().nonnegative(),
        originalSources: z.array(z.string()).min(1),
      })
      .strict(),
  ),
  recorded: z.array(记录Schema),
  added: z.number().int().nonnegative(),
  eventHash: z.string(),
})
export type 长录制记录 = z.infer<typeof 记录Schema>
export type 长恢复 = {
  facts: 长事实[]
  recorded: 长录制记录[]
  vectors: [string, number[]][]
  provenance: {
    directory: string
    hashes: Record<string, string>
    reusedSessions: number
    reusedAddedFacts: number
    previousStructuredOutput: unknown
    previousReport: { calls: Record<string, unknown>; usage: Record<string, unknown>; error: string | null } | null
  }
}

export function 校验长恢复(
  保存值: unknown,
  旧: Pick<旧数据, 'facts' | 'sessions'>,
): {
  facts: 长事实[]
  recorded: 长录制记录[]
} {
  let 数据 = 保存Schema.parse(保存值)
  let 原数据 = z.object({ facts: z.array(z.unknown()) }).parse(保存值)
  if (
    数据.eventHash !== 哈希(原数据.facts) ||
    数据.added !== 数据.facts.length - 旧.facts.length ||
    哈希(数据.facts.slice(0, 旧.facts.length)) !== 哈希(保存Schema.shape.facts.parse(旧.facts))
  )
    throw new Error('恢复事实或旧base哈希不匹配')
  let 偏移 = 旧.facts.length
  for (let [i, 记录] of 数据.recorded.entries()) {
    let 计划 = 旧.sessions[i]
    if (计划 === undefined || 记录.sampleIndex !== 计划.sampleIndex || 记录.session !== 计划.session.sessionId)
      throw new Error('已录制会话不是固定计划前缀')
    let 合法来源 = new Set(计划.session.turns.map((项) => 项.dia_id))
    for (let 序号 = 0; 序号 < 记录.count; 序号 += 1) {
      let 项 = 数据.facts[偏移 + 序号]
      if (
        项 === undefined ||
        项.sampleIndex !== 记录.sampleIndex ||
        项.session !== 记录.session ||
        项.id !== 命名空间来源(记录.sampleIndex, `s${String(记录.session)}-f${String(序号)}`) ||
        项.originalSources.every((id) => 合法来源.has(id)) === false ||
        JSON.stringify(项.sources) !==
          JSON.stringify(项.originalSources.map((id) => 命名空间来源(记录.sampleIndex, id)))
      )
        throw new Error('恢复事实的sample/namespace/来源不匹配')
    }
    偏移 += 记录.count
  }
  if (偏移 !== 数据.facts.length) throw new Error('录制会话计数与事实数量不符')
  return { facts: 数据.facts, recorded: 数据.recorded }
}

export async function 读取长恢复(目录: string, 旧: 旧数据): Promise<长恢复> {
  let directory = path.resolve(目录)
  let hashes: Record<string, string> = {}
  let 读取 = async (名: string): Promise<string> => {
    let 文本 = await readFile(path.join(directory, 名), 'utf8')
    hashes[名] = createHash('sha256').update(文本).digest('hex')
    return 文本
  }
  let manifest = z
    .object({
      metadata: z.object({
        config: z.unknown(),
        base: z.object({ originalFactHash: z.string() }),
        对话模型: z.literal('gpt-oss-20b'),
        向量模型: z.literal('text-embedding-nomic-embed-text-v1.5@q4_k_m'),
        向量维度: z.literal(768),
        temperature: z.literal(0),
        maxTokens: z.literal(8192),
        structuredOutput: z.unknown().optional(),
      }),
      selection: z.unknown(),
      plannedSessions: z.unknown(),
    })
    .parse(JSON.parse(await 读取('manifest.json')))
  if (
    manifest.metadata.base.originalFactHash !== 旧.provenance.originalFactHash ||
    哈希(manifest.metadata.config) !== 哈希(长流配置) ||
    哈希(manifest.plannedSessions) !== 哈希(旧.sessions) ||
    哈希(manifest.selection) !== 哈希(旧.selection)
  )
    throw new Error('恢复计划、选题或旧base哈希不一致')
  let 名 = existsSync(path.join(directory, 'facts.json')) ? 'facts.json' : 'facts.partial.json'
  let 数据 = 校验长恢复(JSON.parse(await 读取(名)), 旧)
  await 读取('events.jsonl')
  let vectors: [string, number[]][] = []
  if (existsSync(path.join(directory, 'vectors.json')))
    vectors = z
      .array(z.tuple([z.string(), z.array(z.number().finite()).length(768)]))
      .parse(JSON.parse(await 读取('vectors.json')))
  let previousReport = existsSync(path.join(directory, 'report.json'))
    ? z
        .object({ calls: z.record(z.unknown()), usage: z.record(z.unknown()), error: z.string().nullable() })
        .parse(JSON.parse(await 读取('report.json')))
    : null
  return {
    ...数据,
    vectors,
    provenance: {
      directory,
      hashes,
      reusedSessions: 数据.recorded.length,
      reusedAddedFacts: 数据.facts.length - 旧.facts.length,
      previousStructuredOutput: manifest.metadata.structuredOutput ?? null,
      previousReport,
    },
  }
}
