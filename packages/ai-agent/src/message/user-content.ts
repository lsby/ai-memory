import type { 智能体用户消息内容 } from '../types'

/** 图片片段在字数统计里的固定占位文本: 图片不按 base64 原文计数, 否则字数会被图片体积撑爆 */
export let 图片字数占位文本 = '[图片]'

/** 用户内容是否为空: 空字符串和空数组都算没有内容 */
export function 用户内容是否为空(内容: 智能体用户消息内容): boolean {
  return typeof 内容 === 'string' ? 内容 === '' : 内容.length === 0
}

/** 取出用户内容里的文字: 字符串原样返回, 数组只拼接文字片段(直接相连, 不加分隔), 忽略图片片段 */
export function 提取用户内容文字(内容: 智能体用户消息内容): string {
  if (typeof 内容 === 'string') return 内容
  return 内容.map((片段) => (片段.type === 'text' ? 片段.text : '')).join('')
}

/** 把用户内容变成可显示、可统计的文字: 图片片段换成固定占位文本, 不含 base64 原文 */
export function 用户内容转为展示文字(内容: 智能体用户消息内容): string {
  if (typeof 内容 === 'string') return 内容
  return 内容.map((片段) => (片段.type === 'text' ? 片段.text : 图片字数占位文本)).join('')
}
