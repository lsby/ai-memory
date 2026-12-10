import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { 生成元数据 } from '../decay/report'
import type { 实验组 } from '../decay/scenarios'
import { 向量模型, 对话模型, 本地地址 } from './local-model'
import { 汇总评分, type 选题 } from './protocol'
import { 检索配置, type 组检索结果 } from './replay'

export type 答题结果 = {
  group: string
  questionIndex: number
  answer: string | null
  correct: boolean | null
  reasoning: string | null
  error: string | null
  answerMs: number
  judgeMs: number
}

export function 实验元数据(): Record<string, unknown> {
  let 目录 = fileURLToPath(new URL('.', import.meta.url))
  let 摘要 = createHash('sha256')
  for (let 文件 of readdirSync(目录)
    .filter((名) => 名.endsWith('.ts') || 名.endsWith('.md'))
    .sort()) {
    摘要.update(文件)
      .update('\0')
      .update(readFileSync(path.join(目录, 文件)))
      .update('\0')
  }
  let 辅助源码SHA256: Record<string, string> = {}
  for (let 文件 of [
    '../locomo/src/judge.ts',
    '../locomo/src/loader.ts',
    '../locomo/src/types.ts',
    '../locomo/data/locomo10.json',
    '../decay/database.ts',
    '../decay/report.ts',
    '../decay/scenarios.ts',
  ])
    辅助源码SHA256[文件] = createHash('sha256')
      .update(readFileSync(path.resolve(目录, 文件)))
      .digest('hex')
  return {
    ...生成元数据([]),
    AI调用: undefined,
    事件流SHA256: undefined,
    实验源码SHA256: 摘要.digest('hex'),
    辅助源码SHA256,
    本地地址,
    对话模型,
    向量模型,
    向量维度: 768,
    向量前缀: { document: 'search_document: ', query: 'search_query: ' },
    检索配置,
    maxRetries: 0,
    timeout: 60000,
    maxTokens: 8192,
    temperature: 0,
    访问次数上限: 10000,
  }
}

export function 汇总答题进度(
  组列表: 实验组[],
  答题: 答题结果[],
  问题: 选题[],
): {
  group: string
  expected: number
  attempted: number
  unattempted: number
  judged: number
  failed: number
  correct: number
  accuracy: number | null
}[] {
  return 组列表.map((组) => {
    let 结果 = 答题.filter((题) => 题.group === 组.名称)
    return {
      group: 组.名称,
      expected: 问题.length,
      attempted: 结果.length,
      unattempted: 问题.length - 结果.length,
      ...汇总评分(结果),
    }
  })
}

export function 生成报告(
  检索: 组检索结果[],
  答题: 答题结果[],
  问题: 选题[],
  错误: string | null,
  组列表: 实验组[],
): string {
  let 行 = [
    '# 本地 AI 固定事实衰减配对问答',
    '',
    '样本0前6会话，只按来源覆盖和类别确定选题。事实提取仅看对话原文；各组共享事实、评分、线索和向量，逐条写入后调用生产清理，直接写入二级，无访问强化。',
    '',
    '提取提示期待1～3条线索；事实协议保留模型全部合法线索。数组max3上限在任何QA前移除，其余Schema约束保留。恢复运行的旧目录、原始事件SHA256、旧用量与新调用数分别记录在JSON中，既有事实未重提取或裁剪。',
    '',
    '每题单独使用生产查询记忆工具的 top5 结果回答，线索来源数量0；只读检索前后核对记忆表完全一致。裁判只收到题目、gold和答案，不收到参数组。',
    '',
    '来源覆盖以事实声明的turnID计算，不验证提取内容是否包含该轮的所有语义。模型可能漏提或错误归纳；同模型回答和裁判有共同偏差。本轮是有限场景的固定事实回放，不能作为智能体完整运行或默认参数优劣的结论。',
    '',
    '|组|活动记忆/线索|阈值删/容量删|全部来源命中题数|正确/已评分|答题或评分失败|未执行|有效评分正确率|全部题正确比例|',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (let 汇总 of 汇总答题进度(组列表, 答题, 问题)) {
    let 组 = 检索.find((项) => 项.group.名称 === 汇总.group)
    行.push(
      `|${汇总.group}|${String(组?.activeMemories ?? '未回放')}/${String(组?.activeClues ?? '未回放')}|${String(组?.thresholdDeleted ?? '未回放')}/${String(组?.capacityDeleted ?? '未回放')}|${String(组?.questions.filter((题) => 题.allEvidenceRetrieved).length ?? '未检索')}/${String(问题.length)}|${String(汇总.correct)}/${String(汇总.judged)}|${String(汇总.failed)}|${String(汇总.unattempted)}|${汇总.accuracy === null ? 'NA' : `${(汇总.accuracy * 100).toFixed(1)}%`}|${问题.length === 0 ? 'NA' : `${((汇总.correct / 问题.length) * 100).toFixed(1)}%`}|`,
    )
  }
  行.push('', '## 按类别评分', '', '|组|类别|正确/已评分|失败|', '|---|---:|---:|---:|')
  for (let 组 of 组列表)
    for (let 类 of Array.from(new Set(问题.map((题) => 题.category))).sort()) {
      let ids = new Set(问题.filter((题) => 题.category === 类).map((题) => 题.index))
      let 总结 = 汇总评分(答题.filter((项) => 项.group === 组.名称 && ids.has(项.questionIndex)))
      行.push(`|${组.名称}|${String(类)}|${String(总结.correct)}/${String(总结.judged)}|${String(总结.failed)}|`)
    }
  行.push(
    '',
    `运行状态：${错误 === null ? '完成' : `中止：${错误}`}`,
    '',
    '完整问题及排除理由、原始会话、事实流、每题检索证据、答案、判分、耗时、调用原文/用量/错误、源码及事件哈希见同目录JSON与events.jsonl。中断时已完成请求和阶段记录保留。',
    '',
  )
  return 行.join('\n')
}
