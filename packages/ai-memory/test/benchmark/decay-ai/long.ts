import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { 生成记忆所需向量文本 } from '../../../src/storage/clue-storage'
import { loadLocomoSamples } from '../locomo/src/loader'
import { 创建日志, 本地模型, 结构化协议 } from './local-model'
import { 长流问答, type 长答案 } from './long-answer'
import { 读取旧数据 } from './long-data'
import { 录制自然长流 } from './long-extract'
import { 生成检查点前缀, 长流配置 } from './long-protocol'
import { 读取长恢复 } from './long-recording'
import { 提取组间差异, 长流报告, type 长检查点 } from './long-report'
import { 哈希 } from './protocol'
import { 参数组, 回放并检索 } from './replay'
import { 实验元数据 } from './report'

async function 运行长流(): Promise<void> {
  let 样本 = loadLocomoSamples()
  let 旧 = await 读取旧数据(样本)
  let 目录 = fileURLToPath(new URL(`./output/long-${new Date().toISOString().replaceAll(':', '-')}/`, import.meta.url))
  await mkdir(目录, { recursive: true })
  let 保存 = async (名: string, 值: unknown): Promise<void> =>
    await writeFile(path.join(目录, 名), `${JSON.stringify(值, null, 2)}\n`)
  let 日志 = 创建日志(path.join(目录, 'events.jsonl'))
  let 复用目录 = process.argv.find((项) => 项.startsWith('--reuse-long='))?.slice('--reuse-long='.length)
  let 恢复 = 复用目录 === undefined ? null : await 读取长恢复(复用目录, 旧)
  let 组列表 = 参数组.filter((组) => 组.k === 0.005 || 组.k === 0.002 || 组.k === 0)
  let meta = 实验元数据()
  let 元数据 = {
    ...meta,
    mode: 'long',
    config: 长流配置,
    groups: 组列表,
    base: 旧.provenance,
    reusedLong: 恢复?.provenance ?? null,
    plannedNewSessions: 旧.sessions.length,
    plannedTotalSessions: 旧.sessions.length + 6,
    expectedMaxTextRequests:
      旧.sessions.length + 长流配置.检查点.length * 组列表.length * 旧.selection.selected.length * 2,
    extractionProtocol:
      'same prompt as original; facts array min1 without count max; strict item schema and source validation',
    heldOut: '本次新留出，非跨对话问答泛化；旧12题排除，类别1/2/4为3/5/4',
    cache: 'exact full input only, no group/k in key',
    transportTimeouts: {
      defaultMs: 60000,
      longExtractMs: 180000,
      answerMs: 60000,
      judgeMs: 60000,
      embeddingMs: 60000,
      revision:
        '在任何长流QA前仅延长提取传输等待，保留旧60秒超时日志；模型body、提示、Schema、推理预算、温度和8192输出限制不变',
    },
    structuredOutput: {
      enabled: true,
      protocol: 结构化协议,
      sourcesEnum: '每次长提取sources仅允许当前会话真实dia_id，落实既有合法来源规则；不改变已录制事实',
      sourceEnumProtocol: 'source-enum-v2',
      revision:
        '在任何长流QA之前启用本地json_schema strict:true约束，修复书名引号导致的JSON语法失败；提示、模型、字段与评分不变。失败原始响应不进入事实流。',
    },
  }
  await 保存('manifest.json', { metadata: 元数据, selection: 旧.selection, plannedSessions: 旧.sessions })
  if (process.argv.includes('--plan')) {
    console.log(`长流离线计划：${目录}`)
    return
  }
  let 模型 = new 本地模型(日志, true)
  for (let [文本, 向量] of 旧.vectors) 模型.cache.set(文本, 向量)
  for (let [文本, 向量] of 恢复?.vectors ?? []) 模型.cache.set(文本, 向量)
  if (恢复 !== null) 日志({ type: 'reused-long-recording', provenance: 恢复.provenance })
  let 问答 = new 长流问答(模型, 日志, String(meta['辅助源码SHA256'] === undefined ? '' : 哈希(meta['辅助源码SHA256'])))
  let facts = [...旧.facts]
  let 检索: 长检查点[] = []
  let answers: 长答案[] = []
  let error: string | null = null
  let 开始 = performance.now()
  let 阶段耗时: Record<string, number> = {}
  try {
    facts = await 录制自然长流(
      旧.facts,
      旧.sessions,
      样本,
      模型,
      保存,
      日志,
      (当前): void => {
        facts = [...当前]
      },
      恢复,
    )
    阶段耗时['extractMs'] = performance.now() - 开始
    if (facts.length - 旧.facts.length < 长流配置.新增事实目标)
      throw new Error('固定会话上限或来源已耗尽，新增1500事实目标未达，长流试验未完成')
    console.log(`事实录制完成：新增${String(facts.length - 旧.facts.length)}条；开始统一准备向量`)
    let 阶段开始 = performance.now()
    await 模型.准备向量(facts.flatMap((项) => 生成记忆所需向量文本(项.content, 项.clues)))
    await 模型.准备向量(
      旧.selection.selected.map((题) => 题.question),
      'search_query: ',
    )
    await 保存('vectors.json', Array.from(模型.cache.entries()))
    阶段耗时['embeddingMs'] = performance.now() - 阶段开始
    console.log(`向量准备完成，共${String(模型.cache.size)}个缓存文本；开始各组生产回放`)
    let 点列表 = 生成检查点前缀(旧.facts.length, facts.length - 旧.facts.length)
    let 末点 = 点列表.at(-1)
    if (末点 === undefined) throw new Error('缺少初始检查点')
    let 回放事实 = facts.slice(0, 末点.prefix)
    阶段开始 = performance.now()
    for (let 组 of 组列表)
      await 回放并检索(回放事实, 旧.selection.selected, 组, 模型, 日志, {
        prefixes: 点列表.map((点) => 点.prefix),
        onCheckpoint: async (prefix, result): Promise<void> => {
          let added = prefix - 旧.facts.length
          检索.push({ added, result })
          日志({ type: 'long-checkpoint', added, result })
          await 保存('retrieval.json', 检索)
          console.log(`回放完成 ${组.名称}/新增${String(added)}条，活动${String(result.activeMemories)}条`)
        },
      })
    阶段耗时['replayMs'] = performance.now() - 阶段开始
    阶段开始 = performance.now()
    let 连续失败 = 0
    for (let added of 长流配置.检查点)
      for (let 组 of 组列表) {
        let 点 = 检索.find((项) => 项.added === added && 项.result.group.名称 === 组.名称)
        if (点 === undefined) continue
        for (let 题 of 旧.selection.selected) {
          let 证据 = 点.result.questions.find((项) => 项.questionIndex === 题.index)
          if (证据 === undefined) throw new Error('检查点缺少固定问题检索结果')
          let 答案 = await 问答.执行(题, 证据, 组.名称, added)
          answers.push(答案)
          await 保存('answers.json', answers)
          连续失败 = 答案.error === null ? 0 : 连续失败 + 1
          if (连续失败 >= 3) throw new Error('连续三题调用或判分失败，停止后续请求')
        }
        console.log(`问答完成 ${组.名称}/新增${String(added)}条`)
      }
    阶段耗时['qaMs'] = performance.now() - 阶段开始
  } catch (错误: unknown) {
    error = String(错误)
    日志({ type: 'run-error', error })
    process.exitCode = 1
  } finally {
    await 保存('report.json', {
      metadata: 元数据,
      added: facts.length - 旧.facts.length,
      eventHash: 哈希(facts),
      retrieval: 检索,
      answers,
      selection: 旧.selection,
      error,
      calls: {
        total: 模型.calls,
        text: 模型.textCalls,
        embedding: 模型.embeddingCalls,
        reusedBaseFacts: 旧.facts.length,
        reusedBaseVectors: 旧.vectors.length,
      },
      failures: { requestOrOutput: 模型.failures, qa: answers.filter((项) => 项.error !== null).length },
      cache: { hits: 问答.cache.hits, misses: 问答.cache.misses },
      usage: 模型.usage,
      timing: { ...阶段耗时, totalMs: performance.now() - 开始 },
    })
    await 保存(
      'assertions-for-review.json',
      answers.filter((项) => 项.assertionNeedsReview),
    )
    await 保存('group-differences-for-review.json', 提取组间差异(检索, answers))
    await writeFile(path.join(目录, 'report.md'), 长流报告(检索, answers, facts.length - 旧.facts.length, error))
    console.log(`长流报告：${目录}`)
  }
}

运行长流().catch((错误: unknown): void => {
  console.error(错误)
  process.exitCode = 1
})
