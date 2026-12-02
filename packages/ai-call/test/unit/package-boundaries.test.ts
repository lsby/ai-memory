import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

type 包信息 = {
  name: string
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

describe('@lsby/ai-call 包边界', () => {
  it('只依赖解析与校验所需的轻量包, openai 由使用方提供', () => {
    let 内容 = fs.readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf-8')
    let 包信息 = JSON.parse(内容) as 包信息

    expect(包信息.name).toBe('@lsby/ai-call')
    expect(Object.keys(包信息.dependencies ?? {}).sort()).toEqual(['jsonrepair', 'zod'])
    expect(包信息.peerDependencies).toHaveProperty('openai')
  })
})
