import type { 智能体消息类型 } from '@lsby/ai-agent'

/**
 * 记忆库这一版只处理纯文字: 存库、压缩、向量、搜索都按文字设计, 没有图片的存储和召回方案。
 * ai-agent 的用户消息支持多段内容(文字+图片), 但到了这里一律明确拒绝, 不静默丢掉图片:
 * 悄悄只留文字会让模型看到的上下文和调用方以为的不一样, 报错比悄悄变样更安全。
 */
let 不支持多段内容提示 = '@lsby/ai-memory 暂不支持多段内容(图片), 请只传纯文字'

/** 运行时校验: 类型层面命令已收窄为 string, 这里防住绕过类型的调用(如 JS 调用方、as 断言) */
export function 校验命令是纯文字(命令: unknown): void {
  if (typeof 命令 !== 'string') throw new Error(`命令只能是字符串: ${不支持多段内容提示}`)
}

/** 载入或传入的历史里, 用户消息的内容必须是字符串 */
export function 校验历史只含文字(消息历史: readonly 智能体消息类型[] | undefined): void {
  if (消息历史 === undefined) return
  for (let 消息 of 消息历史) {
    if (消息.role === 'user' && typeof 消息.content !== 'string') {
      throw new Error(`历史里有多段内容的用户消息: ${不支持多段内容提示}`)
    }
  }
}
