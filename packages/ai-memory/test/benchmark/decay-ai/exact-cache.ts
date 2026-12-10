import { 哈希 } from './protocol'

export type 缓存响应<T> = { value: T; cacheHit: boolean; source: string; keyHash: string }

/** 只按完整序列化输入复用，调用方不得把组名或k纳入键。 */
export class 完全相同缓存<T> {
  public hits = 0
  public misses = 0
  private readonly 值 = new Map<string, { value: T; source: string }>()

  public async 读取或执行(
    输入: unknown,
    来源: string,
    执行: () => Promise<T>,
    可缓存: (value: T) => boolean = (): boolean => true,
  ): Promise<缓存响应<T>> {
    let 键 = JSON.stringify(输入)
    let 已有 = this.值.get(键)
    if (已有 !== undefined) {
      this.hits += 1
      return { ...已有, cacheHit: true, keyHash: 哈希(输入) }
    }
    this.misses += 1
    let value = await 执行()
    if (可缓存(value)) this.值.set(键, { value, source: 来源 })
    return { value, source: 来源, cacheHit: false, keyHash: 哈希(输入) }
  }
}
