/** 只翻译智能体自己发给模型的字段和枚举值; 上层扩展的字段由上层语言包追加 */
export let 英文字段映射: Record<string, string> = {
  结果: 'status',
  信息: 'message',
  错误信息: 'error',
  拦截提示: 'interception_notice',
}

export let 英文枚举值映射: Record<string, string> = {
  成功: 'success',
  失败: 'failure',
}
