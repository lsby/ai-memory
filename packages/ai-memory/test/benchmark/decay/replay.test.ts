import { describe, expect, it } from 'vitest'
import { 回放场景组 } from './replay'
import { 创建场景, type 回放场景, type 实验组 } from './scenarios'

let 旧参数组: 实验组 = { 名称: 'k-0.05', k: 0.05, 阈值: 10, 容量: 200 }

function 创建边界场景(): 回放场景 {
  let 干扰 = 创建场景(42)[0]
  if (干扰 === undefined) throw new Error('缺少固定干扰事件')
  return {
    名称: 'boundary',
    说明: '80分无访问无线索，41条后存活，42条后删除',
    初始记忆: [{ id: 'target', 内容: '稀用重要事实', 评分: 80, 线索: [], 事实: ['事实'] }],
    事件: 干扰.事件.map((事件) => ({ ...事件, 访问: [] })),
    检查点: [0, 41, 42],
    清理批大小: 1,
    比较容量: 200,
  }
}

describe('无AI固定事件回放', (): void => {
  it('真实生产清理在80分且显式k为0.05的序号差42处首次越过阈值', async (): Promise<void> => {
    let 结果 = await 回放场景组(创建边界场景(), 旧参数组, [0, 41, 42])
    expect(结果.检查点.map((点): number => 点.存活目标)).toEqual([1, 1, 0])
    expect(结果.检查点.at(-1)?.目标[0]).toMatchObject({ 首次删除新记录数: 42, 删除时序号差: 42, 删除原因: '阈值' })
  })

  it('已删除目标收到后续访问事件仍保持删除且不会补写', async (): Promise<void> => {
    let 场景 = 创建边界场景()
    场景.事件.push({ 新信息单位数: 43, 写入: [], 访问: ['target'] })
    let 结果 = await 回放场景组(场景, 旧参数组, [42, 43])
    expect(结果.检查点[1]).toMatchObject({ 存活目标: 0, 有效访问: 0, 删除后访问: 1 })
    expect(结果.检查点[1]?.目标[0]).toMatchObject({ 首次删除新记录数: 42, 访问次数: 0 })
    expect(结果.检查点[1]?.活动记忆).toBe(结果.检查点[0]?.活动记忆)
  })

  it('仅容量组与候选组使用相同容量且无遗忘组保留所有记录', async (): Promise<void> => {
    let 场景 = 创建边界场景()
    let 容量组: 实验组 = { 名称: 'capacity-only', k: 0, 阈值: 0, 容量: 20 }
    let 仅容量 = await 回放场景组(场景, 容量组, [42])
    let 候选 = await 回放场景组(场景, { ...旧参数组, 容量: 容量组.容量 }, [42])
    let 无遗忘 = await 回放场景组(场景, { ...容量组, 名称: 'no-forgetting', 容量: 1000000 }, [42])
    expect(仅容量.组.容量).toBe(候选.组.容量)
    expect(仅容量.检查点[0]).toMatchObject({ 活动记忆: 20, 阈值删除: 0, 容量删除: 23, 存活目标: 1 })
    expect(候选.检查点[0]?.活动记忆).toBeLessThanOrEqual(20)
    expect(无遗忘.检查点[0]).toMatchObject({ 活动记忆: 43, 阈值删除: 0, 容量删除: 0, 存活目标: 1 })
  })
})
