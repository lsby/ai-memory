import { z } from 'zod'

// ============================================================
// 消息: OpenAI 兼容协议的消息形态。所有消息都保留未知字段(passthrough),
// 以便上层附加自己的治理字段, 也能原样保留模型商返回过的额外字段。
// ============================================================

export let 系统消息Schema = z
  .object({ role: z.literal('system'), content: z.string(), name: z.string().optional() })
  .passthrough()
export type 系统消息 = z.infer<typeof 系统消息Schema>

export let 开发者消息Schema = z
  .object({ role: z.literal('developer'), content: z.string(), name: z.string().optional() })
  .passthrough()
export type 开发者消息 = z.infer<typeof 开发者消息Schema>

/** 用户消息里的文字片段, 形态同 OpenAI 的 text 内容片段 */
export let 文字内容片段Schema = z.object({ type: z.literal('text'), text: z.string() }).passthrough()
export type 文字内容片段 = z.infer<typeof 文字内容片段Schema>

/** 用户消息里的图片片段, 形态同 OpenAI 的 image_url 内容片段; url 可以是网址或 data: URI */
export let 图片内容片段Schema = z
  .object({
    type: z.literal('image_url'),
    image_url: z.object({ url: z.string(), detail: z.enum(['auto', 'low', 'high']).optional() }).passthrough(),
  })
  .passthrough()
export type 图片内容片段 = z.infer<typeof 图片内容片段Schema>

export let 用户内容片段Schema = z.union([文字内容片段Schema, 图片内容片段Schema])
export type 用户内容片段 = z.infer<typeof 用户内容片段Schema>

/** 用户消息的内容: 纯文字, 或多段内容(文字+图片)。只有用户消息支持多段内容 */
export let 用户消息内容Schema = z.union([z.string(), z.array(用户内容片段Schema)])
export type 用户消息内容 = z.infer<typeof 用户消息内容Schema>

export let 用户消息Schema = z
  .object({ role: z.literal('user'), content: 用户消息内容Schema, name: z.string().optional() })
  .passthrough()
export type 用户消息 = z.infer<typeof 用户消息Schema>

export let 助手消息Schema = z
  .object({
    role: z.literal('assistant'),
    content: z.string().nullable().optional(),
    name: z.string().optional(),
    tool_calls: z
      .array(
        z
          .object({
            id: z.string(),
            type: z.literal('function'),
            function: z.object({ name: z.string(), arguments: z.string() }).passthrough(),
          })
          .passthrough(),
      )
      .optional(),
    function_call: z.object({ name: z.string(), arguments: z.string() }).passthrough().nullable().optional(),
  })
  .passthrough()
export type 助手消息 = z.infer<typeof 助手消息Schema>

export let 工具消息Schema = z
  .object({ role: z.literal('tool'), content: z.string(), tool_call_id: z.string() })
  .passthrough()
export type 工具消息 = z.infer<typeof 工具消息Schema>

export let 函数消息Schema = z
  .object({ role: z.literal('function'), content: z.string().nullable(), name: z.string() })
  .passthrough()
export type 函数消息 = z.infer<typeof 函数消息Schema>

export let 消息Schema = z.discriminatedUnion('role', [
  系统消息Schema,
  开发者消息Schema,
  用户消息Schema,
  助手消息Schema,
  工具消息Schema,
  函数消息Schema,
])
export type 消息 = z.infer<typeof 消息Schema>

// ============================================================
// 请求结果
// ============================================================

/** 流式返回中按索引拼好的一次工具调用; 参数片段是模型给出的参数原文, 未经解析 */
export type 累积工具调用 = { id: string; 名称: string; 参数片段: string }

/** 一次模型请求的真实 token 用量; 模型商没有返回的字段留空 */
export type 模型用量 = { 输入token数?: number; 缓存命中token数?: number; 输出token数?: number }
