import type { 模型用量 } from '@lsby/ai-call'
import type { 模型审计汇总, 模型请求审计记录 } from '../types'

function 复制审计记录(记录: 模型请求审计记录): 模型请求审计记录 {
  return { ...记录, 时间: new Date(记录.时间), ...(记录.用量 !== undefined ? { 用量: { ...记录.用量 } } : {}) }
}

export class 模型审计器 {
  private 当前会话标识: string = globalThis.crypto.randomUUID()
  private 当前会话已有模型请求: boolean = false
  private 记录列表: 模型请求审计记录[] = []

  public 读取会话标识(): string {
    return this.当前会话标识
  }

  public 当前会话是否已有请求(): boolean {
    return this.当前会话已有模型请求
  }

  public 切换会话(会话标识?: string, 已有模型请求: boolean = false): void {
    this.当前会话标识 = 会话标识 ?? globalThis.crypto.randomUUID()
    this.当前会话已有模型请求 = 已有模型请求
  }

  public 添加记录(
    是否新建对话: boolean,
    发出字符数: number,
    返回字符数: number,
    更新当前会话状态: boolean,
    用量?: 模型用量,
  ): 模型请求审计记录 {
    let 记录: 模型请求审计记录 = {
      id: globalThis.crypto.randomUUID(),
      会话标识: this.当前会话标识,
      请求序号: this.记录列表.length + 1,
      时间: new Date(),
      缓存判定: 是否新建对话 ? '新建对话' : '复用已有对话',
      发出字符数,
      返回字符数,
      ...(用量 !== undefined ? { 用量: { ...用量 } } : {}),
    }
    this.记录列表.push(记录)
    if (更新当前会话状态 === true) this.当前会话已有模型请求 = true
    return 复制审计记录(记录)
  }

  public 读取记录(): 模型请求审计记录[] {
    return this.记录列表.map(复制审计记录)
  }

  public 读取汇总(): 模型审计汇总 {
    let 带用量记录 = this.记录列表.flatMap((记录) => (记录.用量 !== undefined ? [记录.用量] : []))
    return {
      模型请求次数: this.记录列表.length,
      新建对话请求次数: this.记录列表.filter((记录) => 记录.缓存判定 === '新建对话').length,
      缓存复用请求次数: this.记录列表.filter((记录) => 记录.缓存判定 === '复用已有对话').length,
      发出字符数: this.记录列表.reduce((总数, 记录) => 总数 + 记录.发出字符数, 0),
      返回字符数: this.记录列表.reduce((总数, 记录) => 总数 + 记录.返回字符数, 0),
      token用量: {
        请求次数: 带用量记录.length,
        输入token数: 带用量记录.reduce((总数, 用量) => 总数 + (用量.输入token数 ?? 0), 0),
        缓存命中token数: 带用量记录.reduce((总数, 用量) => 总数 + (用量.缓存命中token数 ?? 0), 0),
        输出token数: 带用量记录.reduce((总数, 用量) => 总数 + (用量.输出token数 ?? 0), 0),
      },
    }
  }

  public 清空记录(): void {
    this.记录列表 = []
  }
}
