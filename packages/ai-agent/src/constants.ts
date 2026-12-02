export let 提交结果函数名 = '__submit_result__'
/** 智能体附加在消息上治理会话的字段, 不发给模型商。子类可通过 消息内部字段() 追加自己的字段 */
export let 智能体内部字段集合: ReadonlySet<string> = new Set([
  'isSystemCorrection',
  'isSystemInjection',
  'systemInjectionKind',
  'systemInjectionFingerprint',
  'prefixFingerprint',
  '持久化消息id',
])
