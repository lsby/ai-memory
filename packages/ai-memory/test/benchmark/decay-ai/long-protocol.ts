import { z } from 'zod'
import type { LocomoParsedSample, LocomoParsedSession } from '../locomo/src/types'
import { 事实Schema, 校验来源, type 事实 } from './protocol'

export let 长提取Schema = z.object({ facts: z.array(事实Schema).min(1) }).strict()

export function 当前会话提取Schema(会话: LocomoParsedSession): z.ZodType<z.infer<typeof 长提取Schema>> {
  let ids = Array.from(new Set(会话.turns.map((轮) => 轮.dia_id)))
  let 首id = ids[0]
  if (首id === undefined) throw new Error('当前会话没有可引用的dia_id')
  return z
    .object({ facts: z.array(事实Schema.extend({ sources: z.array(z.enum([首id, ...ids.slice(1)])).min(1) })).min(1) })
    .strict()
}
export let 长流配置 = {
  新增事实目标: 1500,
  总会话上限: 100,
  旧会话数: 6,
  检查点: [0, 250, 500, 1000, 1500],
  说明: '跨LoCoMo对话的自然干扰流；不代表同一用户连续聊天。无访问强化；不改生产默认。提示up to40不作数量硬限制，保留全部合法提取事实。',
}
export type 长事实 = 事实 & { sampleIndex: number; originalSources: string[] }
export type 长会话 = { sampleIndex: number; sampleId: string; session: LocomoParsedSession }

export function 命名空间来源(sampleIndex: number, 来源: string): string {
  return `sample${String(sampleIndex)}:${来源}`
}

export function 加命名空间(项: 事实, sampleIndex: number): 长事实 {
  return {
    ...项,
    id: 命名空间来源(sampleIndex, 项.id),
    sampleIndex,
    originalSources: [...项.sources],
    sources: 项.sources.map((来源) => 命名空间来源(sampleIndex, 来源)),
  }
}

export function 生成后续会话(样本: LocomoParsedSample[]): 长会话[] {
  return 样本
    .slice(0, 4)
    .flatMap((项, sampleIndex) =>
      项.sessions
        .filter((会话) => sampleIndex !== 0 || (会话.sessionId >= 7 && 会话.sessionId <= 19))
        .map((session): 长会话 => ({ sampleIndex, sampleId: 项.sampleId, session })),
    )
    .slice(0, 长流配置.总会话上限 - 长流配置.旧会话数)
}

export function 转换提取事实(输出: z.infer<typeof 长提取Schema>, 会话: 长会话, 样本: LocomoParsedSample): 长事实[] {
  let 原事实 = 输出.facts.map((项, 序号): 事实 => ({
    ...项,
    id: `s${String(会话.session.sessionId)}-f${String(序号)}`,
    session: 会话.session.sessionId,
  }))
  校验来源(原事实, 样本)
  return 原事实.map((项) => 加命名空间(项, 会话.sampleIndex))
}

export function 生成检查点前缀(
  旧事实数: number,
  新事实数: number,
  检查点: number[] = 长流配置.检查点,
): {
  added: number
  prefix: number
}[] {
  return 检查点.filter((数) => 数 <= 新事实数).map((added) => ({ added, prefix: 旧事实数 + added }))
}
