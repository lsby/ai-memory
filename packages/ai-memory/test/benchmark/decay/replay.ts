import type { Kysely } from 'kysely'
import type { 记忆数据库 } from '../../../src/types'
import {
  使用实验数据库,
  写入固定记忆,
  执行实验清理,
  提交操作,
  访问固定记忆,
  读取最大序号,
  type 清理计数,
} from './database'
import type { 回放场景, 实验组 } from './scenarios'

type 目标行 = { id: string; 创建序号: number; 最后访问序号: number; 访问次数: number }
export type 目标状态 = 目标行 & {
  存活: boolean
  首次删除新记录数: number | null
  首次删除信息单位数: number | null
  删除时序号差: number | null
  删除原因: string | null
  当前序号差: number | null
}
export type 检查点结果 = 清理计数 & {
  新记录数: number
  新信息单位数: number
  清理前最大序号: number
  清理后最大序号: number
  活动记忆: number
  活动线索: number
  活动关联: number
  存活目标: number
  目标总数: number
  存活事实: number
  事实总数: number
  有效访问: number
  删除后访问: number
  目标: 目标状态[]
}
export type 回放结果 = { 场景: string; 组: 实验组; 耗时毫秒: number; 检查点: 检查点结果[] }

async function 读取目标行(数据库: Kysely<记忆数据库>, ids: string[]): Promise<目标行[]> {
  if (ids.length === 0) return []
  let 行列表 = await 数据库
    .selectFrom('当前记忆表')
    .select(['id', '创建序号', '最后访问序号', '访问次数'])
    .where('id', 'in', ids)
    .orderBy('id')
    .execute()
  return 行列表.map((行): 目标行 => {
    if (行.创建序号 === undefined || 行.最后访问序号 === undefined || 行.访问次数 === undefined)
      throw new Error('目标缺少访问字段')
    return { id: 行.id, 创建序号: 行.创建序号, 最后访问序号: 行.最后访问序号, 访问次数: 行.访问次数 }
  })
}

async function 活动计数(数据库: Kysely<记忆数据库>): Promise<{ 活动记忆: number; 活动线索: number; 活动关联: number }> {
  let 记忆 = await 数据库
    .selectFrom('当前记忆表')
    .select((表达式) => 表达式.fn.countAll<number>().as('数'))
    .executeTakeFirstOrThrow()
  let 线索 = await 数据库
    .selectFrom('当前线索表')
    .select((表达式) => 表达式.fn.countAll<number>().as('数'))
    .executeTakeFirstOrThrow()
  let 关联 = await 数据库
    .selectFrom('当前记忆线索关联表')
    .select((表达式) => 表达式.fn.countAll<number>().as('数'))
    .executeTakeFirstOrThrow()
  return { 活动记忆: Number(记忆.数), 活动线索: Number(线索.数), 活动关联: Number(关联.数) }
}

export async function 回放场景组(场景: 回放场景, 组: 实验组, 选定检查点: number[] = 场景.检查点): Promise<回放结果> {
  if (Number.isInteger(场景.清理批大小) === false || 场景.清理批大小 < 1) throw new Error('清理批大小必须为正整数')
  let 开始 = performance.now()
  return await 使用实验数据库(async (数据库): Promise<回放结果> => {
    let ids = 场景.初始记忆.map((项): string => 项.id)
    let 目标 = new Map<string, 目标状态>()
    let 累计: 清理计数 = { 阈值删除: 0, 容量删除: 0 }
    let 有效访问 = 0
    let 删除后访问 = 0
    let 结果: 检查点结果[] = []
    let 清理前最大序号 = 0
    let 新记录数 = 0

    async function 清理并记录(事务: Kysely<记忆数据库>, 新信息单位数: number): Promise<void> {
      清理前最大序号 = await 读取最大序号(事务)
      for (let 行 of await 读取目标行(事务, ids)) {
        目标.set(行.id, {
          ...行,
          存活: true,
          首次删除新记录数: null,
          首次删除信息单位数: null,
          删除时序号差: null,
          删除原因: null,
          当前序号差: null,
        })
      }
      let 删除 = await 执行实验清理(事务, 组)
      累计.阈值删除 += 删除.阈值删除
      累计.容量删除 += 删除.容量删除
      let 存活ids = new Set((await 读取目标行(事务, ids)).map((行): string => 行.id))
      for (let 项 of 目标.values()) {
        if (项.存活 === true && 存活ids.has(项.id) === false) {
          项.存活 = false
          项.首次删除新记录数 = 新记录数
          项.首次删除信息单位数 = 新信息单位数
          项.删除时序号差 = Math.max(0, 清理前最大序号 - 项.最后访问序号)
          项.删除原因 =
            删除.阈值删除 > 0 && 删除.容量删除 > 0
              ? '同次含两种删除，未分配逐行原因'
              : 删除.阈值删除 > 0
                ? '阈值'
                : '容量'
        }
      }
    }

    async function 记录检查点(新信息单位数: number): Promise<void> {
      if (选定检查点.includes(新信息单位数) === false) return
      let 清理后最大序号 = await 读取最大序号(数据库)
      let 目标列表 = ids.map((id): 目标状态 => {
        let 项 = 目标.get(id)
        if (项 === undefined) throw new Error(`缺少初始目标：${id}`)
        return { ...项, 当前序号差: 项.存活 === true ? Math.max(0, 清理后最大序号 - 项.最后访问序号) : null }
      })
      let 存活事实 = new Set<string>()
      let 全部事实 = new Set<string>()
      for (let 项 of 场景.初始记忆) {
        for (let 事实 of 项.事实) {
          全部事实.add(事实)
          if (目标.get(项.id)?.存活 === true) 存活事实.add(事实)
        }
      }
      结果.push({
        新记录数,
        新信息单位数,
        清理前最大序号,
        清理后最大序号,
        ...(await 活动计数(数据库)),
        ...累计,
        存活目标: 目标列表.filter((项): boolean => 项.存活 === true).length,
        目标总数: ids.length,
        存活事实: 存活事实.size,
        事实总数: 全部事实.size,
        有效访问,
        删除后访问,
        目标: 目标列表,
      })
    }

    await 提交操作(数据库, async (事务): Promise<void> => {
      for (let 项 of 场景.初始记忆) await 写入固定记忆(事务, 项)
      await 清理并记录(事务, 0)
    })
    await 记录检查点(0)
    for (let 起点 = 0; 起点 < 场景.事件.length; 起点 += 场景.清理批大小) {
      let 批次 = 场景.事件.slice(起点, 起点 + 场景.清理批大小)
      let 末项 = 批次.at(-1)
      if (末项 === undefined) throw new Error('回放批次为空')
      await 提交操作(数据库, async (事务): Promise<void> => {
        for (let 事件 of 批次) {
          for (let 项 of 事件.写入) {
            await 写入固定记忆(事务, 项)
            新记录数 += 1
          }
          for (let id of 事件.访问) {
            if ((await 访问固定记忆(事务, id)) === true) 有效访问 += 1
            else 删除后访问 += 1
          }
        }
        await 清理并记录(事务, 末项.新信息单位数)
      })
      await 记录检查点(末项.新信息单位数)
    }
    return { 场景: 场景.名称, 组, 耗时毫秒: Math.round(performance.now() - 开始), 检查点: 结果 }
  })
}
