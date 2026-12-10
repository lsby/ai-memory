import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { Kysely, sql } from 'kysely'
import { 构建智能体配置 } from '../../../src/config'
import { 检查并清理二级记忆 } from '../../../src/lifecycle'
import { 在提交中执行 } from '../../../src/operations/commit'
import { 同步记忆线索 } from '../../../src/storage/clue-storage'
import { 带互斥的PGlite方言 } from '../../../src/storage/connection'
import { 初始化数据库 } from '../../../src/tools/db-schema'
import { 记忆等级, type 记忆数据库 } from '../../../src/types'
import type { 固定记忆, 实验组 } from './scenarios'

export type 清理计数 = { 阈值删除: number; 容量删除: number }

/** 仅实验使用的真实内存数据库。所有变更仍经过生产提交与数据库触发器。 */
export async function 使用实验数据库<T>(操作: (数据库: Kysely<记忆数据库>) => Promise<T>): Promise<T> {
  let 实例 = new PGlite({ extensions: { vector } })
  let 数据库 = new Kysely<记忆数据库>({ dialect: new 带互斥的PGlite方言((): PGlite => 实例) })
  try {
    await 初始化数据库(数据库)
    return await 操作(数据库)
  } finally {
    await 数据库.destroy()
    if (实例.closed === false) await 实例.close()
  }
}

export async function 写入固定记忆(数据库: Kysely<记忆数据库>, 项: 固定记忆): Promise<void> {
  let 插入 = await 数据库
    .insertInto('当前记忆表')
    .values({
      id: 项.id,
      等级: 记忆等级.二级,
      评分: 项.评分,
      内容: 项.内容,
      创建时间: new Date('2026-01-01T00:00:00Z'),
      向量: null,
      向量维度: null,
      访问次数: 0,
    })
    .returning('创建序号')
    .executeTakeFirstOrThrow()
  if (插入.创建序号 === undefined) throw new Error('固定记忆缺少数据库生成的序号')
  await 数据库.updateTable('当前记忆表').set({ 最后访问序号: 插入.创建序号 }).where('id', '=', 项.id).execute()
  await 同步记忆线索({ 数据库查询器: 数据库, 获取向量: async (): Promise<null> => null }, 项.id, 项.内容, 项.线索)
}

/** 与生产查询工具更新同样两个字段；UPDATE 不插入已被删除的行。 */
export async function 访问固定记忆(数据库: Kysely<记忆数据库>, id: string): Promise<boolean> {
  let 结果 = await 数据库
    .updateTable('当前记忆表')
    .set({
      最后访问序号: sql<number>`(SELECT COALESCE(MAX(创建序号), 0) FROM 当前记忆表)`,
      访问次数: sql`访问次数 + 1`,
    })
    .where('id', '=', id)
    .executeTakeFirstOrThrow()
  return 结果.numUpdatedRows === 1n
}

export async function 执行实验清理(数据库: Kysely<记忆数据库>, 组: 实验组): Promise<清理计数> {
  let { 配置 } = 构建智能体配置({
    向量模型: { 类型: '无' },
    存储: { 模式: '内存' },
    二级记忆衰减常数k: 组.k,
    二级记忆遗忘分数阈值: 组.阈值,
    二级记忆数量上限: 组.容量,
  })
  let 计数: 清理计数 = { 阈值删除: 0, 容量删除: 0 }
  await 检查并清理二级记忆(数据库, 配置, async (事件): Promise<void> => {
    if (事件.类型 !== '流程信息') throw new Error('清理返回了非预期事件')
    let 匹配 = /低于阈值: (\d+)条, 超出防爆容量: (\d+)条/.exec(事件.内容)
    if (匹配?.[1] === undefined || 匹配[2] === undefined) throw new Error(`无法识别生产清理计数：${事件.内容}`)
    计数.阈值删除 += Number(匹配[1])
    计数.容量删除 += Number(匹配[2])
  })
  return 计数
}

export async function 提交操作<T>(
  数据库: Kysely<记忆数据库>,
  操作: (事务: Kysely<记忆数据库>) => Promise<T>,
): Promise<T> {
  return await 数据库
    .transaction()
    .execute(async (事务): Promise<T> => await 在提交中执行(事务, '无AI固定事件回放', 操作))
}

export async function 读取最大序号(数据库: Kysely<记忆数据库>): Promise<number> {
  let 结果 = await 数据库
    .selectFrom('当前记忆表')
    .select((表达式) => 表达式.fn.max<number>('创建序号').as('值'))
    .executeTakeFirst()
  return Number(结果?.值 ?? 0)
}
