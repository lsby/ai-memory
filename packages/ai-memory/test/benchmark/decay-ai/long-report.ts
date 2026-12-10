import type { 长答案 } from './long-answer'
import { 长流配置 } from './long-protocol'
import { 汇总评分 } from './protocol'
import type { 组检索结果 } from './replay'

export type 长检查点 = { added: number; result: 组检索结果 }
export let 长组名 = ['k-0.005', 'k-0.002', 'no-forgetting']

export function 提取组间差异(
  检索: 长检查点[],
  答案: 长答案[],
): {
  added: number
  questionIndex: number
  left: 长答案
  right: 长答案
  leftEvidence: 组检索结果['questions'][number] | null
  rightEvidence: 组检索结果['questions'][number] | null
}[] {
  return 答案
    .filter((项) => 项.group === 'k-0.005')
    .flatMap((left) => {
      let right = 答案.find(
        (项) => 项.group === 'k-0.002' && 项.added === left.added && 项.questionIndex === left.questionIndex,
      )
      if (right === undefined || (left.answer === right.answer && left.correct === right.correct)) return []
      let 证据 = (group: string): 组检索结果['questions'][number] | null =>
        检索
          .find((点) => 点.added === left.added && 点.result.group.名称 === group)
          ?.result.questions.find((题) => 题.questionIndex === left.questionIndex) ?? null
      return [
        {
          added: left.added,
          questionIndex: left.questionIndex,
          left,
          right,
          leftEvidence: 证据('k-0.005'),
          rightEvidence: 证据('k-0.002'),
        },
      ]
    })
}

export function 长流报告(检索: 长检查点[], 答案: 长答案[], 新事实数: number, error: string | null): string {
  let 行 = [
    '# 自然长信息流下的衰减配对问答',
    '',
    '复用旧146条事实及向量，依次摄入sample0会话7～19、sample1、sample2、必要时sample3的自然对话。新增事实达到1500或固定会话上限后停止；不根据问答成绩决定长度。跨对话人物及同名内容可产生干扰，本轮不代表同一用户持续聊天。',
    '',
    '本次新留出12题来自sample0前6会话，排除前轮12题后按类别轮流选取，类别1/2/4实际3/5/4题。事实提取只收到当前会话。所有组在同一事实前缀逐条执行生产写入与清理，无访问强化；只读top5、相似度阈值0.6、附加线索0。',
    '',
    '完全相同的题目、检索内容、完整提示、模型参数和裁判输入复用同一答案与判分，记录命中次数和来源；不同上下文单独请求。裁判仍使用既有提示，不看k。下表是本地模型裁判分，已有日历计算及容忍规则执行错误，差异断言另待人工核对，不用其自动选择默认参数。',
    '',
    '|新增事实|组|活动记忆/线索|阈值删/容量删|来源仍在完整题数|检索完整命中|正确/已评分|未知精确匹配|待核对断言|失败/未执行|缓存命中|累计回放毫秒|',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ]
  for (let added of 长流配置.检查点)
    for (let group of 长组名) {
      let 点 = 检索.find((项) => 项.added === added && 项.result.group.名称 === group)?.result
      let 题 = 答案.filter((项) => 项.added === added && 项.group === group)
      let 评分 = 汇总评分(题)
      if (点 === undefined) {
        行.push(`|${String(added)}|${group}|${added > 新事实数 ? '未覆盖' : '未回放'}|—|—|—|—|—|—|0/12|0|—|`)
        continue
      }
      行.push(
        `|${String(added)}|${group}|${String(点.activeMemories)}/${String(点.activeClues)}|${String(点.thresholdDeleted)}/${String(点.capacityDeleted)}|${String(点.questions.filter((项) => 项.survivingSourceCoverage === 1).length)}/12|${String(点.questions.filter((项) => 项.allEvidenceRetrieved).length)}/12|${String(评分.correct)}/${String(评分.judged)}|${String(题.filter((项) => 项.unknown).length)}|${String(题.filter((项) => 项.assertionNeedsReview).length)}|${String(评分.failed)}/${String(12 - 题.length)}|${String(题.filter((项) => 项.cacheHit).length)}|${点.elapsedMs.toFixed(0)}|`,
      )
    }
  行.push(
    '',
    `已录制新增事实：${String(新事实数)}；运行状态：${error === null ? '完成' : `中止：${error}`}。`,
    '',
    '未知计数仅为“I do not know”及可选句尾标点的精确匹配，不是语义判断。来源覆盖依据声明的sample命名空间turnID，无法保证同一turn的所有语义都被提取。跨对话干扰、固定事实回放和同模型自裁限制仍在，本次新留出题也不能说明跨对话问答泛化。活动表数量不包含历史提交的持久化体积。原始日志、元数据、逐题证据、保留/检索比例、答案和判分均在JSON；WRONG断言清单及包含CORRECT的全部组间差异另存，等待人工核对。',
    '',
  )
  return 行.join('\n')
}
