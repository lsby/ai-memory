import { 转换为模型消息, type 流式请求选项, type 消息 } from '@lsby/ai-call'
import { 带记忆的智能体, 智能体, 记忆等级 } from '@lsby/ai-memory'
import OpenAI from 'openai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { 使用共享PGlite } from '../../helpers/shared-pglite-fixture'

let 流式请求模拟 = vi.hoisted(() => vi.fn())

vi.mock('@lsby/ai-call', async (导入原模块) => {
  let { 替换流式请求 } = await import('../../helpers/stream-request-mock')
  return 替换流式请求(await 导入原模块<typeof import('@lsby/ai-call')>(), 流式请求模拟)
})

type 请求消息 = { role: string; content?: string | null }

describe('实例级对话历史', () => {
  let 夹具 = 使用共享PGlite()
  let 请求消息快照: 请求消息[][] = []
  let 带记忆实例: 带记忆的智能体 | undefined

  beforeEach((): void => {
    请求消息快照 = []
    流式请求模拟.mockReset()
    流式请求模拟.mockImplementation(
      async ({ 消息列表 }: { 消息列表: 消息[] }): Promise<{ 完整文本: string; 工具调用列表: []; 已中断: false }> => {
        请求消息快照.push(JSON.parse(JSON.stringify(消息列表)) as 请求消息[])
        return { 完整文本: `{"轮次":${String(请求消息快照.length)}}`, 工具调用列表: [], 已中断: false }
      },
    )
  })

  afterEach(async (): Promise<void> => {
    if (带记忆实例 !== undefined) {
      await 带记忆实例.销毁()
      带记忆实例 = undefined
    }
  })

  function 创建选项(命令: string): {
    命令: string
    预期结果Schema: z.ZodObject<{ 轮次: z.ZodNumber }>
    预期结果描述: string
    回调: () => Promise<void>
    openai客户端: OpenAI
    模型名称: string
  } {
    return {
      命令,
      预期结果Schema: z.object({ 轮次: z.number() }),
      预期结果描述: '当前轮次',
      回调: async (): Promise<void> => {},
      openai客户端: new OpenAI({ apiKey: 'test' }),
      模型名称: 'mock-model',
    }
  }

  it('多轮对话只追加消息，使前一轮请求成为后一轮请求的稳定前缀', async (): Promise<void> => {
    let 智能体实例 = new 智能体({ 系统提示词: '固定系统提示词' })

    await 智能体实例.对话(创建选项('第一轮'))
    await 智能体实例.对话(创建选项('第二轮'))
    await 智能体实例.对话(创建选项('第三轮'))

    let 第一轮请求 = 请求消息快照[0]
    let 第二轮请求 = 请求消息快照[1]
    let 第三轮请求 = 请求消息快照[2]
    if (第一轮请求 === undefined || 第二轮请求 === undefined || 第三轮请求 === undefined) {
      throw new Error('缺少模型请求快照')
    }
    expect(第二轮请求.slice(0, 第一轮请求.length)).toEqual(第一轮请求)
    expect(第三轮请求.slice(0, 第二轮请求.length)).toEqual(第二轮请求)
  })

  it('推演读取对话环境但不会写入历史', async (): Promise<void> => {
    let 智能体实例 = new 智能体({ 系统提示词: '固定系统提示词' })

    await 智能体实例.对话(创建选项('正式对话'))
    await 智能体实例.推演(创建选项('临时推演'))
    await 智能体实例.对话(创建选项('继续正式对话'))

    let 第一轮请求 = 请求消息快照[0]
    let 推演请求 = 请求消息快照[1]
    let 第二轮对话请求 = 请求消息快照[2]
    if (第一轮请求 === undefined || 推演请求 === undefined || 第二轮对话请求 === undefined) {
      throw new Error('缺少模型请求快照')
    }
    expect(推演请求.slice(0, 第一轮请求.length)).toEqual(第一轮请求)
    expect(第二轮对话请求.slice(0, 第一轮请求.length)).toEqual(第一轮请求)
    expect(JSON.stringify(第二轮对话请求)).not.toContain('临时推演')
  })

  it('私有反思可使用记忆工具但不会写入对话历史', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })

    await 带记忆实例.对话({ ...创建选项('建立正式会话'), 是否自动召回: false })
    await 带记忆实例.私有反思({ ...创建选项('整理刚才的线索'), 是否自动召回: false })
    await 带记忆实例.对话({ ...创建选项('继续正式会话'), 是否自动召回: false })

    let 私有反思请求 = 请求消息快照[1]
    let 后续对话请求 = 请求消息快照[2]
    let 私有反思工具列表 = (流式请求模拟.mock.calls[1]?.[0] as { 工具列表?: unknown } | undefined)?.工具列表 as
      Array<{ function: { name: string } }> | undefined
    if (私有反思请求 === undefined || 后续对话请求 === undefined) {
      throw new Error('缺少模型请求快照')
    }
    expect(JSON.stringify(私有反思请求)).toContain('系统事件:私有反思')
    expect(私有反思工具列表?.map((工具) => 工具.function.name)).toContain('add_level_1_memory')
    expect(JSON.stringify(后续对话请求)).not.toContain('系统事件:私有反思')
  })

  it('会话反思会写入对话历史', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })

    await 带记忆实例.对话({ ...创建选项('建立正式会话'), 是否自动召回: false })
    await 带记忆实例.会话反思({ ...创建选项('整理刚才的线索'), 是否自动召回: false })
    await 带记忆实例.对话({ ...创建选项('继续正式会话'), 是否自动召回: false })

    let 后续对话请求 = 请求消息快照[2]
    if (后续对话请求 === undefined) {
      throw new Error('缺少模型请求快照')
    }
    expect(JSON.stringify(后续对话请求)).toContain('系统事件:会话反思')
  })

  it('重置对话后以空历史开始新的可缓存前缀', async (): Promise<void> => {
    let 智能体实例 = new 智能体({ 系统提示词: '固定系统提示词' })

    await 智能体实例.对话(创建选项('旧对话'))
    智能体实例.重置对话()
    await 智能体实例.对话(创建选项('新对话'))

    let 新对话请求 = 请求消息快照[1]
    if (新对话请求 === undefined) throw new Error('缺少新对话请求快照')
    expect(JSON.stringify(新对话请求)).not.toContain('旧对话')
    expect(JSON.stringify(新对话请求)).toContain('新对话')
  })

  it('推演不向带记忆智能体暴露写记忆工具，也不会修改已有记忆', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    await 带记忆实例.批量注入记忆([
      {
        内容: '原始记忆',
        线索: ['原始'],
        评分: 80,
        等级: 记忆等级.一级,
        创建时间: new Date('2026-01-01T00:00:00.000Z'),
      },
    ])

    await 带记忆实例.对话({ ...创建选项('建立会话'), 是否自动召回: false })
    await 带记忆实例.推演({ ...创建选项('检查记忆'), 是否自动召回: false })

    let 推演工具列表 = (流式请求模拟.mock.calls[1]?.[0] as { 工具列表?: unknown } | undefined)?.工具列表 as
      Array<{ function: { name: string } }> | undefined
    expect(推演工具列表?.map((工具) => 工具.function.name)).not.toContain('add_level_1_memory')
    expect(await 带记忆实例.查询记忆()).toHaveLength(1)
  })

  it('对话写入记忆后仍不重写已发送的系统前缀', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    let 响应列表 = [
      {
        完整文本: '',
        工具调用列表: [
          {
            id: 'add_memory',
            名称: 'add_level_1_memory',
            参数片段: JSON.stringify({
              内容: '新写入的记忆',
              线索: ['新记忆'],
              评分: 90,
              消息: '这条信息需要在后续对话中继续使用',
            }),
          },
        ],
        已中断: false,
      },
      { 完整文本: '{"轮次":1}', 工具调用列表: [], 已中断: false },
      { 完整文本: '{"轮次":2}', 工具调用列表: [], 已中断: false },
    ]
    流式请求模拟.mockReset()
    流式请求模拟.mockImplementation(async ({ 消息列表 }: { 消息列表: 消息[] }) => {
      请求消息快照.push(JSON.parse(JSON.stringify(消息列表)) as 请求消息[])
      let 响应 = 响应列表.shift()
      if (响应 === undefined) throw new Error('缺少模拟响应')
      return 响应
    })

    await 带记忆实例.对话({ ...创建选项('记住这条信息'), 是否自动召回: false })
    await 带记忆实例.对话({ ...创建选项('继续讨论'), 是否自动召回: false })

    let 首次请求 = 请求消息快照[0]
    let 写入后的下一轮请求 = 请求消息快照[2]
    if (首次请求 === undefined || 写入后的下一轮请求 === undefined) {
      throw new Error('缺少模型请求快照')
    }
    expect(写入后的下一轮请求.slice(0, 首次请求.length)).toEqual(首次请求)
    expect(写入后的下一轮请求[0]).toEqual(首次请求[0])
  })

  it('同一实例的并发对话严格串行并保留完整前缀', async (): Promise<void> => {
    let 释放第一轮: () => void = () => {}
    let 第一轮闸门 = new Promise<void>((resolve) => {
      释放第一轮 = resolve
    })
    流式请求模拟.mockReset()
    流式请求模拟.mockImplementation(async ({ 消息列表 }: { 消息列表: 消息[] }) => {
      请求消息快照.push(JSON.parse(JSON.stringify(消息列表)) as 请求消息[])
      if (请求消息快照.length === 1) await 第一轮闸门
      return { 完整文本: `{"轮次":${String(请求消息快照.length)}}`, 工具调用列表: [], 已中断: false }
    })
    let 智能体实例 = new 智能体({ 系统提示词: '固定系统提示词' })

    let 第一轮任务 = 智能体实例.对话(创建选项('并发第一轮'))
    await vi.waitFor(() => expect(流式请求模拟).toHaveBeenCalledTimes(1))
    let 第二轮任务 = 智能体实例.对话(创建选项('并发第二轮'))
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
    expect(流式请求模拟).toHaveBeenCalledTimes(1)
    释放第一轮()
    await Promise.all([第一轮任务, 第二轮任务])

    let 第一轮请求 = 请求消息快照[0]
    let 第二轮请求 = 请求消息快照[1]
    if (第一轮请求 === undefined || 第二轮请求 === undefined) throw new Error('缺少并发请求快照')
    expect(第二轮请求.slice(0, 第一轮请求.length)).toEqual(第一轮请求)
  })

  it('持久化会话支持查询、检出分支和创建压缩派生会话', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' }, 系统提示词: '固定系统提示词' })
    await 带记忆实例.对话({ ...创建选项('第一轮'), 是否自动召回: false })

    let 会话 = await 带记忆实例.读取当前会话()
    let 原消息列表 = await 带记忆实例.读取会话消息(会话.id)
    let 用户消息 = 原消息列表.find((消息) => 消息.消息.role === 'user' && 消息.消息.content === '第一轮')
    if (用户消息 === undefined) throw new Error('缺少用户消息')

    await 带记忆实例.检出消息(会话.id, 用户消息.id)
    let 分支回复 = await 带记忆实例.追加会话消息({
      会话id: 会话.id,
      预期父消息id: 用户消息.id,
      消息: { role: 'assistant', content: '人工分支回复' },
    })
    let 子分支 = await 带记忆实例.查询消息分支(用户消息.id)
    expect(子分支.map((消息) => 消息.id)).toContain(分支回复.id)
    expect(子分支).toHaveLength(2)

    let 派生会话 = await 带记忆实例.创建派生会话({
      前驱消息id: 分支回复.id,
      摘要: '此前会话的不可变摘要',
      标题: '压缩后的会话',
    })
    expect(派生会话).toMatchObject({ 前驱消息id: 分支回复.id })
    let 派生消息列表 = await 带记忆实例.读取会话消息(派生会话.id)
    expect(派生消息列表.map((消息) => 消息.消息.role)).toEqual(['system', 'system'])
    expect(派生消息列表[1]?.消息.content).toBe('此前会话的不可变摘要')

    await 带记忆实例.对话({ ...创建选项('压缩后继续'), 是否自动召回: false })
    let 压缩后请求 = 请求消息快照.at(-1)
    if (压缩后请求 === undefined) throw new Error('缺少压缩后请求快照')
    expect(JSON.stringify(压缩后请求)).toContain('此前会话的不可变摘要')
    let 压缩后请求选项 = 流式请求模拟.mock.calls.at(-1)?.[0] as 流式请求选项 | undefined
    if (压缩后请求选项 === undefined) throw new Error('缺少压缩后请求选项')
    let 发给模型的消息 = 压缩后请求选项.消息列表.map((消息) => 转换为模型消息(消息, 压缩后请求选项.内部字段))
    expect(JSON.stringify(压缩后请求选项.消息列表)).toContain('compressionSourceSessionId')
    expect(JSON.stringify(发给模型的消息)).not.toContain('compressionSourceSessionId')
    expect(JSON.stringify(发给模型的消息)).not.toContain('compressionSourceMessageId')
  })

  it('高层压缩生成摘要并原子切换到派生会话', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' }, 系统提示词: '固定系统提示词' })
    await 带记忆实例.对话({ ...创建选项('需要压缩的原会话'), 是否自动召回: false })
    let 原会话 = await 带记忆实例.读取当前会话()
    let 摘要客户端 = {
      chat: {
        completions: { create: vi.fn().mockResolvedValue({ choices: [{ message: { content: '精确压缩摘要' } }] }) },
      },
    } as unknown as OpenAI

    let 派生会话 = await 带记忆实例.压缩当前会话({
      openai客户端: 摘要客户端,
      模型名称: 'summary-model',
      目标字符数: 100,
    })

    expect(派生会话.前驱消息id).toBe(原会话.当前消息id)
    expect((await 带记忆实例.读取会话消息(派生会话.id))[1]?.消息.content).toBe('精确压缩摘要')
    expect((await 带记忆实例.读取会话消息(原会话.id)).length).toBeGreaterThan(0)
  })

  it('记忆状态不变时不重复注入并可单独读取界面历史', async (): Promise<void> => {
    带记忆实例 = 夹具.新建智能体({ 向量模型: { 类型: '无' } })
    await 带记忆实例.添加记忆({
      内容: '稳定记忆',
      线索: ['稳定'],
      评分: 80,
      等级: 记忆等级.一级,
      创建时间: new Date('2026-01-01T00:00:00.000Z'),
    })

    await 带记忆实例.对话({ ...创建选项('第一轮'), 是否自动召回: false })
    await 带记忆实例.对话({ ...创建选项('第二轮'), 是否自动召回: false })

    let 完整历史 = 带记忆实例.读取对话历史()
    let 可见历史 = 带记忆实例.读取可见对话历史()
    let 记忆状态列表 = 完整历史.filter((消息) => 消息.role === 'user' && 消息.systemInjectionKind === 'memory-state')
    expect(记忆状态列表).toHaveLength(1)
    expect(JSON.stringify(完整历史)).toContain('稳定记忆')
    expect(JSON.stringify(可见历史)).not.toContain('稳定记忆')
  })

  it('导入完整状态后下一轮对话复用恢复的历史', async (): Promise<void> => {
    let 原实例 = new 智能体({ 系统提示词: '固定系统提示词' })
    await 原实例.对话(创建选项('需要恢复的历史'))
    let 状态 = await 原实例.导出完整状态()
    let 恢复实例 = new 智能体({ 系统提示词: '固定系统提示词' })
    await 恢复实例.导入完整状态(状态)
    await 恢复实例.对话(创建选项('恢复后的新消息'))

    let 恢复后请求 = 请求消息快照[1]
    if (恢复后请求 === undefined) throw new Error('缺少恢复后的请求快照')
    expect(JSON.stringify(恢复后请求)).toContain('需要恢复的历史')
    expect(JSON.stringify(恢复后请求)).toContain('恢复后的新消息')
  })

  it('执行回合使用调用方历史但不读写实例会话', async (): Promise<void> => {
    let 智能体实例 = new 智能体({ 系统提示词: '固定系统提示词' })
    let 调用方历史 = (await 智能体实例.执行回合({ ...创建选项('调用方历史'), 消息历史: [] })).新增上下文
    await 智能体实例.执行回合({ ...创建选项('无状态命令'), 消息历史: 调用方历史 })
    await 智能体实例.对话(创建选项('实例正式会话'))

    let 无状态请求 = 请求消息快照[1]
    let 实例请求 = 请求消息快照[2]
    if (无状态请求 === undefined || 实例请求 === undefined) throw new Error('缺少无状态请求快照')
    expect(JSON.stringify(无状态请求)).toContain('调用方历史')
    expect(JSON.stringify(实例请求)).not.toContain('调用方历史')
    expect(JSON.stringify(实例请求)).not.toContain('无状态命令')
  })
})
