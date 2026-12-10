import { 带记忆的智能体, 记忆等级, type 批量注入记忆项 } from '@lsby/ai-memory'
import { afterEach, describe, expect, it } from 'vitest'
import { 使用共享PGlite } from '../../helpers/shared-pglite-fixture'

describe('二级记忆默认衰减', (): void => {
  let 夹具 = 使用共享PGlite()
  let 实例: 带记忆的智能体 | undefined

  afterEach(async (): Promise<void> => {
    if (实例 !== undefined) {
      await 实例.销毁()
      实例 = undefined
    }
  })

  function 记忆项(内容: string, 评分: number): 批量注入记忆项 {
    return { 内容, 评分, 线索: [], 等级: 记忆等级.二级, 创建时间: new Date('2026-01-01T00:00:00.000Z') }
  }

  for (let { 名称, 配置, 删除距离 } of [
    { 名称: '未指定时使用0.002', 配置: {}, 删除距离: 48 },
    { 名称: '显式0.002与默认行为一致', 配置: { 二级记忆衰减常数k: 0.002 }, 删除距离: 48 },
    { 名称: '显式0.05仍按调用方参数衰减', 配置: { 二级记忆衰减常数k: 0.05 }, 删除距离: 2 },
  ]) {
    it(名称, async (): Promise<void> => {
      let 当前实例 = 夹具.新建智能体(配置)
      实例 = 当前实例
      let { id } = await 当前实例.添加记忆(记忆项('需要验证存活边界的事实', 11))
      await 当前实例.批量注入记忆(
        Array.from({ length: 删除距离 - 1 }, (_, 序号): 批量注入记忆项 => 记忆项(`干扰${String(序号)}`, 80)),
      )
      expect(await 当前实例.查找记忆(id)).not.toBeNull()
      await 当前实例.添加记忆(记忆项('越过遗忘阈值的最后一条干扰', 80))
      expect(await 当前实例.查找记忆(id)).toBeNull()
    })
  }

  it('显式0关闭指数衰减，不回退到默认参数', async (): Promise<void> => {
    let 当前实例 = 夹具.新建智能体({ 二级记忆衰减常数k: 0 })
    实例 = 当前实例
    let { id } = await 当前实例.添加记忆(记忆项('不随信息冲刷衰减的事实', 11))
    await 当前实例.批量注入记忆(
      Array.from({ length: 48 }, (_, 序号): 批量注入记忆项 => 记忆项(`干扰${String(序号)}`, 80)),
    )
    expect(await 当前实例.查找记忆(id)).not.toBeNull()
  })
})
