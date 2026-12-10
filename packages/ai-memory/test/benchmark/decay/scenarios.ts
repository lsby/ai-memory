export type 固定记忆 = { id: string; 内容: string; 评分: number; 线索: string[]; 事实: string[] }
export type 回放事件 = { 新信息单位数: number; 写入: 固定记忆[]; 访问: string[] }
export type 回放场景 = {
  名称: string
  说明: string
  初始记忆: 固定记忆[]
  事件: 回放事件[]
  检查点: number[]
  清理批大小: number
  比较容量: number
}
export type 实验组 = { 名称: string; k: number; 阈值: number; 容量: number }

export let 实验组列表: 实验组[] = [
  ...[0.05, 0.02, 0.01, 0.005, 0.002].map((k): 实验组 => ({ 名称: `k-${String(k)}`, k, 阈值: 10, 容量: 200 })),
  { 名称: 'capacity-only', k: 0, 阈值: 0, 容量: 200 },
  { 名称: 'no-forgetting', k: 0, 阈值: 0, 容量: 1000000 },
]

function 记忆(id: string, 评分: number, 线索数: number, 事实: string[] = [id]): 固定记忆 {
  return {
    id,
    内容: `固定事实：${事实.join('；')}`,
    评分,
    线索: Array.from({ length: 线索数 }, (_, 序号): string => `${id}-clue-${String(序号 + 1)}`),
    事实,
  }
}

function 事件流(总数: number, 启用访问: boolean, 拆分: boolean = false, 四事实: boolean = false): 回放事件[] {
  return Array.from({ length: 总数 }, (_, 序号): 回放事件 => {
    let 新信息单位数 = 序号 + 1
    let 访问: string[] = []
    if (启用访问 === true && 新信息单位数 % 10 === 0) 访问.push('frequent')
    if (启用访问 === true && (新信息单位数 === 250 || 新信息单位数 === 750)) 访问.push('rare-important')
    let id = `noise-${String(新信息单位数)}`
    let 事实 = Array.from({ length: 四事实 === true ? 4 : 1 }, (_, 序): string => `${id}的固定信息${String(序 + 1)}`)
    let 写入 =
      拆分 === true
        ? 事实.map((项, 序): 固定记忆 => 记忆(`${id}-${String(序 + 1)}`, 12, 1, [项]))
        : [记忆(id, 12, 事实.length, 事实)]
    return { 新信息单位数, 写入, 访问 }
  })
}

export function 创建场景(总数: number = 1000): 回放场景[] {
  let 事实 = ['项目使用 pnpm', '发布需确认', '数据库使用 PGlite', '公共入口为 index.ts']
  return [
    {
      名称: 'mixed-memory',
      说明: '稀用重要事实80分、每10条访问的事实50分、低价值12分；40分事实分别绑定0/8条线索。重要事实仅在250/750尝试访问。',
      初始记忆: [
        记忆('rare-important', 80, 2),
        记忆('frequent', 50, 2),
        记忆('low-value', 12, 1, []),
        记忆('clue-zero', 40, 0),
        记忆('clue-eight', 40, 8),
      ],
      事件: 事件流(总数, true),
      检查点: [0, 50, 100, 250, 500, 1000].filter((值): boolean => 值 <= 总数),
      清理批大小: 10,
      比较容量: 5000,
    },
    {
      名称: 'capacity-pressure',
      说明: '沿用混合场景初始记忆及访问事件，容量200，250条外部新增触发容量压力；capacity-only以k0按原始分数加线索数排序。',
      初始记忆: [
        记忆('rare-important', 80, 2),
        记忆('frequent', 50, 2),
        记忆('low-value', 12, 1, []),
        记忆('clue-zero', 40, 0),
        记忆('clue-eight', 40, 8),
      ],
      事件: 事件流(Math.min(总数, 250), true),
      检查点: [0, 50, 100, 200, 250].filter((值): boolean => 值 <= 总数),
      清理批大小: 10,
      比较容量: 200,
    },
    {
      名称: 'bundled-facts',
      说明: '四个逻辑事实合为一条60分记忆、4条线索，无访问；与split-facts比较拆分粒度。',
      初始记忆: [记忆('bundle', 60, 4, 事实)],
      事件: 事件流(Math.min(总数, 250), false, false, true),
      检查点: [0, 50, 100, 250].filter((值): boolean => 值 <= 总数),
      清理批大小: 10,
      比较容量: 5000,
    },
    {
      名称: 'split-facts',
      说明: '同四个逻辑事实拆成四条60分记忆、每条1条线索，无访问；总线索数相同，评分按每条固定，未假设评分可加总。',
      初始记忆: 事实.map((内容, 序号): 固定记忆 => 记忆(`split-${String(序号 + 1)}`, 60, 1, [内容])),
      事件: 事件流(Math.min(总数, 250), false, true, true),
      检查点: [0, 50, 100, 250].filter((值): boolean => 值 <= 总数),
      清理批大小: 10,
      比较容量: 5000,
    },
  ]
}
