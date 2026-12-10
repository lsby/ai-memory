import { z } from 'zod'
import { 构建智能体配置 } from '../../../src/config'
import { 同步记忆线索 } from '../../../src/storage/clue-storage'
import { 查询记忆工具 } from '../../../src/tools/associative-search'
import { 记忆等级 } from '../../../src/types'
import { 使用实验数据库, 执行实验清理, 提交操作 } from '../decay/database'
import type { 实验组 } from '../decay/scenarios'
import { 向量模型, type 日志函数, type 本地模型 } from './local-model'
import { 哈希, type 事实, type 选题 } from './protocol'

export let 参数组: 实验组[] = [
  ...[0.05, 0.005, 0.002].map((k): 实验组 => ({ 名称: `k-${String(k)}`, k, 阈值: 10, 容量: 5000 })),
  { 名称: 'no-forgetting', k: 0, 阈值: 0, 容量: 1000000 },
]
export let 检索配置 = { topK: 5, 线索来源数量: 0, 相似度阈值: 0.6, 清理批大小: 1, 只读模式: true }
let 查询结果Schema = z.object({
  结果: z.literal('成功'),
  完整记忆: z.array(
    z.object({
      id: z.string(),
      内容: z.string(),
      评分: z.number(),
      线索: z.array(z.string()),
    }),
  ),
  闪现出的线索: z.array(z.string()),
})
export type 检索结果 = {
  questionIndex: number
  memories: z.infer<typeof 查询结果Schema>['完整记忆']
  sourceCoverage: number
  allEvidenceRetrieved: boolean
  survivingSourceCoverage: number
  elapsedMs: number
}
export type 组检索结果 = {
  group: 实验组
  eventHash: string
  activeMemories: number
  activeClues: number
  thresholdDeleted: number
  capacityDeleted: number
  elapsedMs: number
  questions: 检索结果[]
}
export type 检查点选项 = { prefixes: number[]; onCheckpoint: (prefix: number, result: 组检索结果) => Promise<void> }

export async function 回放并检索(
  事实流: 事实[],
  问题: 选题[],
  组: 实验组,
  模型: 本地模型,
  日志: 日志函数,
  选项?: 检查点选项,
): Promise<组检索结果> {
  let 开始 = performance.now()
  let { 配置 } = 构建智能体配置({
    只读模式: true,
    存储: { 模式: '内存' },
    向量模型: { 类型: '在线', openai客户端: 模型.client, 模型名称: 向量模型, 维度: 768 },
    向量召回相似度阈值: 检索配置.相似度阈值,
    二级记忆衰减常数k: 组.k,
    二级记忆遗忘分数阈值: 组.阈值,
    二级记忆数量上限: 组.容量,
  })
  return await 使用实验数据库(async (数据库): Promise<组检索结果> => {
    let thresholdDeleted = 0
    let capacityDeleted = 0
    let 已写入 = 0
    let 最后结果: 组检索结果 | null = null
    for (let 项 of 事实流) {
      await 提交操作(数据库, async (事务): Promise<void> => {
        let 向量 = await 模型.获取向量(项.content)
        let 插入 = await 事务
          .insertInto('当前记忆表')
          .values({
            id: 项.id,
            等级: 记忆等级.二级,
            内容: 项.content,
            评分: 项.score,
            向量: JSON.stringify(向量),
            向量维度: 向量.length,
            创建时间: new Date('2026-01-01T00:00:00Z'),
            访问次数: 0,
          })
          .returning('创建序号')
          .executeTakeFirstOrThrow()
        if (插入.创建序号 === undefined) throw new Error('事实缺少创建序号')
        await 事务.updateTable('当前记忆表').set({ 最后访问序号: 插入.创建序号 }).where('id', '=', 项.id).execute()
        await 同步记忆线索({ 数据库查询器: 事务, 获取向量: 模型.获取向量 }, 项.id, 项.content, 项.clues)
        let 删除 = await 执行实验清理(事务, 组)
        thresholdDeleted += 删除.阈值删除
        capacityDeleted += 删除.容量删除
      })
      已写入 += 1
      if (选项 !== undefined && 选项.prefixes.includes(已写入)) {
        最后结果 = await 读取当前结果()
        await 选项.onCheckpoint(已写入, 最后结果)
      }
    }
    async function 读取当前结果(): Promise<组检索结果> {
      let 状态 = async (): Promise<string> =>
        哈希(await 数据库.selectFrom('当前记忆表').selectAll().orderBy('id').execute())
      let 初态 = await 状态()
      let 活动 = await 数据库.selectFrom('当前记忆表').select('id').execute()
      let 活动id = new Set(活动.map((项) => 项.id))
      let 存活来源 = new Set(事实流.filter((项) => 活动id.has(项.id)).flatMap((项) => 项.sources))
      let 工具 = 查询记忆工具({ 配置, 数据库查询器: 数据库, 获取向量: 模型.查询向量 })
      let questions: 检索结果[] = []
      for (let 题 of 问题) {
        let 检索开始 = performance.now()
        let 原结果 = await 工具.实现({ 内容: [题.question], 完整记忆数量: 检索配置.topK, 线索来源数量: 0 })
        let 结果 = 查询结果Schema.parse(原结果)
        let ids = new Set(结果.完整记忆.map((项) => 项.id))
        let 来源 = new Set(事实流.filter((项) => ids.has(项.id)).flatMap((项) => 项.sources))
        let sourceCoverage = 题.evidence.filter((id) => 来源.has(id)).length / 题.evidence.length
        let 项: 检索结果 = {
          questionIndex: 题.index,
          memories: 结果.完整记忆,
          sourceCoverage,
          allEvidenceRetrieved: sourceCoverage === 1,
          survivingSourceCoverage: 题.evidence.filter((id) => 存活来源.has(id)).length / 题.evidence.length,
          elapsedMs: performance.now() - 检索开始,
        }
        questions.push(项)
        if ((await 状态()) !== 初态) throw new Error('只读检索改变了测试前记忆状态')
        日志({ type: 'retrieval', group: 组.名称, prefix: 已写入, result: 项 })
      }
      let 线索 = await 数据库
        .selectFrom('当前线索表')
        .select((eb) => eb.fn.countAll<number>().as('n'))
        .executeTakeFirstOrThrow()
      return {
        group: 组,
        eventHash: 哈希(事实流.slice(0, 已写入)),
        activeMemories: 活动.length,
        activeClues: Number(线索.n),
        thresholdDeleted,
        capacityDeleted,
        questions,
        elapsedMs: performance.now() - 开始,
      }
    }
    if (最后结果 !== null) return 最后结果
    return await 读取当前结果()
  })
}
