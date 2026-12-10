import type { LocomoParsedSample } from '../locomo/src/types'
import type { 日志函数, 本地模型 } from './local-model'
import { 当前会话提取Schema, 转换提取事实, 长流配置, type 长事实, type 长会话 } from './long-protocol'
import type { 长录制记录, 长恢复 } from './long-recording'
import { 提取提示词 } from './prompts'
import { 哈希 } from './protocol'

export async function 录制自然长流(
  基础: 长事实[],
  会话列表: 长会话[],
  样本列表: LocomoParsedSample[],
  模型: 本地模型,
  保存: (名: string, 值: unknown) => Promise<void>,
  日志: 日志函数,
  进度: (facts: 长事实[]) => void,
  恢复: 长恢复 | null,
): Promise<长事实[]> {
  let facts = [...(恢复?.facts ?? 基础)]
  let recorded: 长录制记录[] = [...(恢复?.recorded ?? [])]
  进度(facts)
  for (let 会话 of 会话列表.slice(recorded.length)) {
    if (facts.length - 基础.length >= 长流配置.新增事实目标) break
    let 样本 = 样本列表[会话.sampleIndex]
    if (样本 === undefined) throw new Error('缺少会话所属样本')
    let 输出 = await 模型.请求JSON(
      `long-extract:${String(会话.sampleIndex)}:${String(会话.session.sessionId)}`,
      提取提示词(会话.session),
      当前会话提取Schema(会话.session),
    )
    let 新事实 = 转换提取事实(输出, 会话, 样本)
    facts.push(...新事实)
    recorded.push({ sampleIndex: 会话.sampleIndex, session: 会话.session.sessionId, count: 新事实.length })
    进度(facts)
    日志({ type: 'long-extracted-session', session: 会话, facts: 新事实, totalAdded: facts.length - 基础.length })
    await 保存('facts.partial.json', { facts, recorded, added: facts.length - 基础.length, eventHash: 哈希(facts) })
    console.log(
      `提取完成 sample${String(会话.sampleIndex)}/session${String(会话.session.sessionId)}；新增累计${String(facts.length - 基础.length)}条`,
    )
  }
  await 保存('facts.json', {
    facts,
    recorded,
    added: facts.length - 基础.length,
    eventHash: 哈希(facts),
    stopReason:
      facts.length - 基础.length >= 长流配置.新增事实目标 ? 'fact-target' : 'session-limit-or-source-exhausted',
  })
  return facts
}
