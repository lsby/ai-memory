import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocomoJudge } from './judge'
import type { LocomoQAResult } from './types'

let mock = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('openai', () => ({
  default: class {
    public chat = { completions: { create: mock.create } }
  },
}))

function 创建题目(overrides: Partial<LocomoQAResult> = {}): LocomoQAResult {
  return {
    questionIndex: 1,
    question: 'What happened?',
    category: 1,
    goldAnswer: 'a blue bicycle',
    predictedAnswer: 'a blue bicycle',
    evidence: [],
    ...overrides,
  }
}
function 设置判决(content: string): void {
  mock.create.mockResolvedValue({ choices: [{ message: { content } }] })
}

describe('LoCoMo 裁判', () => {
  beforeEach(() => {
    mock.create.mockReset()
  })
  it.each(['INCORRECT', 'WRONG', '{"reasoning":"matches words", "label":"WRONG"}'])(
    '将 %s 判为错误，即使答案与标准答案相同',
    async (verdict) => {
      设置判决(verdict)
      let result = await new LocomoJudge({ apiKey: 'test', baseURL: 'http://localhost' }).evaluateSingle(创建题目())
      expect(result.isCorrect).toBe(false)
    },
  )
  it('支持 Markdown 包裹的 JSON 正确判决', async () => {
    设置判决('```json\n{"reasoning":"matches", "label":"CORRECT"}\n```')
    let result = await new LocomoJudge({ apiKey: 'test', baseURL: 'http://localhost' }).evaluateSingle(创建题目())
    expect(result.isCorrect).toBe(true)
    expect(result.reasoning).toBe('matches')
  })
  it.each([{ predictedAnswer: '' }, { goldAnswer: '', predictedAnswer: '' }])(
    '空答案或空标准答案由裁判判决，不能因空串匹配得分',
    async (overrides) => {
      设置判决('WRONG')
      let result = await new LocomoJudge({ apiKey: 'test', baseURL: 'http://localhost' }).evaluateSingle(
        创建题目(overrides),
      )
      expect(result.isCorrect).toBe(false)
    },
  )
  it.each(['', 'uncertain', '{"reasoning":"x", "label":"MAYBE"}', '{"label":"CORRECT"'])(
    '无法解析的判决 %s 明确报错',
    async (verdict) => {
      设置判决(verdict)
      await expect(
        new LocomoJudge({ apiKey: 'test', baseURL: 'http://localhost' }).evaluateSingle(创建题目()),
      ).rejects.toThrow('[Judge]')
    },
  )
  it('裁判调用失败时抛出错误', async () => {
    mock.create.mockRejectedValue(new Error('offline'))
    await expect(
      new LocomoJudge({ apiKey: 'test', baseURL: 'http://localhost' }).evaluateSingle(创建题目()),
    ).rejects.toThrow('offline')
  })
})
