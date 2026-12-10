import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { 回放结果 } from './replay'
import type { 回放场景 } from './scenarios'

let 包目录 = fileURLToPath(new URL('../../../', import.meta.url))
let 仓库目录 = path.resolve(包目录, '../..')

function 摘要目录(目录: string): string {
  let 哈希 = createHash('sha256')
  function 添加目录(当前: string): void {
    for (let 项 of readdirSync(当前, { withFileTypes: true }).sort((左, 右): number =>
      左.name.localeCompare(右.name),
    )) {
      if (项.name === 'output') continue
      let 文件 = path.join(当前, 项.name)
      if (项.isDirectory() === true) 添加目录(文件)
      else {
        哈希.update(path.relative(目录, 文件).replaceAll('\\', '/'))
        哈希.update('\0')
        哈希.update(readFileSync(文件))
        哈希.update('\0')
      }
    }
  }
  添加目录(目录)
  return 哈希.digest('hex')
}

export function 生成元数据(场景: 回放场景[]): {
  时间: string
  gitHEAD: string
  dirty: boolean
  git状态: string
  Node: string
  平台: string
  源码SHA256: Record<string, string>
  配置SHA256: Record<string, string>
  事件流SHA256: string
  AI调用: number
} {
  let git = (参数: string[]): string => execFileSync('git', 参数, { cwd: 仓库目录, encoding: 'utf8' }).trim()
  let git状态 = git(['status', '--short', '--untracked-files=all'])
  let 源码SHA256: Record<string, string> = {}
  for (let 名称 of ['ai-call', 'ai-agent', 'ai-memory'])
    源码SHA256[名称] = 摘要目录(path.join(仓库目录, 'packages', 名称, 'src'))
  源码SHA256['decay-benchmark'] = 摘要目录(path.join(包目录, 'test/benchmark/decay').replaceAll('\\', '/'))
  let 配置SHA256: Record<string, string> = {}
  for (let 文件 of ['pnpm-lock.yaml', 'packages/ai-memory/package.json']) {
    配置SHA256[文件] = createHash('sha256')
      .update(readFileSync(path.join(仓库目录, 文件)))
      .digest('hex')
  }
  return {
    时间: new Date().toISOString(),
    gitHEAD: git(['rev-parse', 'HEAD']),
    dirty: git状态 !== '',
    git状态,
    Node: process.version,
    平台: `${process.platform}/${process.arch}`,
    源码SHA256,
    配置SHA256,
    事件流SHA256: createHash('sha256').update(JSON.stringify(场景)).digest('hex'),
    AI调用: 0,
  }
}

export function 生成报告(元数据: ReturnType<typeof 生成元数据>, 结果: 回放结果[], 场景: 回放场景[]): string {
  let 行 = [
    '# 无 AI 衰减固定事件回放',
    '',
    `时间：${元数据.时间}；HEAD：${元数据.gitHEAD}；dirty：${String(元数据.dirty)}；Node：${元数据.Node}。`,
    '',
    '本轮只观察合成场景下的数据保留、删除和活动存储数量；没有问答、模型评分、向量请求或本地模型加载。不会据此选择新默认参数。',
    '',
    '同场景各组复用完全相同的事件流。初始批量写入后清理；之后每10个逻辑信息单位清理一次，批内依次写入、执行预定访问，批末清理，再以只读 SQL 记录检查点。访问失败不补写，不复活。首次删除时间为实际批末时刻，逐条清理可能更早发生。',
    '',
    'k 候选均用阈值10。mixed-memory与两种拆分场景容量5000，高于本轮写入量，隔离阈值作用；capacity-pressure容量200，观察容量压力。各场景的capacity-only使用相同容量、k=0/阈值0，按评分加线索数排名，是无衰减的容量策略对照。no-forgetting用k=0/阈值0/容量1000000，本轮最多1005条，作为无限容量参考。访问次数上限沿用生产默认10000。全部直接写入二级，不经历一级降级。',
    '',
    '新记录数从初始批次后计数；创建序号由真实 SERIAL 生成。初始批次内部已有序号差，批次最后一条与第一条不同。清理采用活动表 MAX(创建序号)，删除后该值可能后退；JSON 同时记录清理前/后最大序号、存活目标的最后访问序号/访问次数/实际差，以及首次删除时差。',
    '',
    '删除计数解析生产清理回调；累计阈值删除与容量删除覆盖目标和干扰。若同次包含两种删除，逐目标原因会标为未分配，避免猜测。活动数量只统计当前表，不包含保留的提交历史，不能据此声称总数据库节省。耗时含初始化、事务、报告查询和记录，仅供本次运行参考。',
    '',
    '## 场景',
    '',
    ...场景.map(
      (项): string => `- ${项.名称}：${项.说明} 比较容量${String(项.比较容量)}；检查点${项.检查点.join('/')}逻辑单位。`,
    ),
    '',
    '拆分场景按相同250个逻辑信息单位比较：每单位含完全相同的4条干扰事实，bundled写1行/4条线索，split写4行/每行1条线索；每行固定12分。初始目标也为同4事实，写1/4行，每行60分，总线索均4条。评分按每行固定，不视为可加总资源。报告同时列逻辑单位与实际新记录数，直接呈现序号冲刷及每行线索加分的共同影响。同事实按存活内容计算，不进行检索质量评价。',
    '',
    '## 检查点',
    '',
    '|场景|组|逻辑单位/新记录|目标存活|事实存活|活动记忆/线索|阈值删/容量删|有效访问/失败访问|最大序号前/后|',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (let 项 of 结果) {
    for (let 点 of 项.检查点)
      行.push(
        `|${项.场景}|${项.组.名称}|${String(点.新信息单位数)}/${String(点.新记录数)}|${String(点.存活目标)}/${String(点.目标总数)}|${String(点.存活事实)}/${String(点.事实总数)}|${String(点.活动记忆)}/${String(点.活动线索)}|${String(点.阈值删除)}/${String(点.容量删除)}|${String(点.有效访问)}/${String(点.删除后访问)}|${String(点.清理前最大序号)}/${String(点.清理后最大序号)}|`,
      )
  }
  行.push('', '## 目标首次删除', '', '|场景|组|目标|逻辑单位/新记录|删除时序号差|原因|', '|---|---|---|---:|---:|---|')
  for (let 项 of 结果) {
    for (let 目标 of 项.检查点.at(-1)?.目标 ?? [])
      行.push(
        `|${项.场景}|${项.组.名称}|${目标.id}|${目标.首次删除新记录数 === null ? '仍存活' : `${String(目标.首次删除信息单位数)}/${String(目标.首次删除新记录数)}`}|${目标.删除时序号差 === null ? '—' : String(目标.删除时序号差)}|${目标.删除原因 ?? '—'}|`,
      )
  }
  行.push(
    '',
    '## 复现元数据',
    '',
    '完整事件、配置、SHA256、工作区状态及逐目标字段见 report.json。',
    '',
    '```text',
    元数据.git状态 === '' ? '(工作区干净)' : 元数据.git状态,
    '```',
    '',
  )
  return 行.join('\n')
}
