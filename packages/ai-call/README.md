# @lsby/ai-call

OpenAI 兼容模型的单次请求底座。只做一次请求该做的事，不含循环、重试策略、会话和存储。

```bash
pnpm add @lsby/ai-call openai
```

```ts
import OpenAI from 'openai'
import { 流式请求 } from '@lsby/ai-call'

let 结果 = await 流式请求({
  openai客户端: new OpenAI({ apiKey: process.env['OPENAI_API_KEY'] ?? '' }),
  模型名称: 'gpt-4o-mini',
  消息列表: [{ role: 'user', content: '你好' }],
  回调: async (事件): Promise<void> => {
    if (事件.类型 === '文本片段') process.stdout.write(事件.内容)
  },
})

console.log(结果.用量) // { 输入token数, 缓存命中token数, 输出token数 }
```

## 提供的能力

- `流式请求`：组装请求体、流式拼接文本和工具调用参数、读取用量（含缓存命中 token 数）、支持中断。模型不支持原生函数调用时可用引导前缀让模型以 JSON 写出工具调用。
- `从文本提取工具调用`、`从文本提取结果`：模型把 JSON 写进正文时，用 jsonrepair 修复并按 Zod Schema 校验。
- `统计模型输入字符数`、`统计模型输出字符数`、`统计字符数`：与真实请求体口径一致的字符统计，图片按固定占位计数。
- `计算前缀指纹`、`计算内容指纹`：判断请求开头是否一致，便于命中模型商的前缀缓存。
- `生成压缩摘要`、`计算历史字符数`：压缩中不依赖存储的部分；摘要存到哪里由调用方决定。
- `消息Schema` 等消息类型、`转换为模型消息`、`校验并复制额外请求参数`。

消息上的自定义字段会被保留；不应发给模型商的字段通过 `内部字段` 参数声明后剔除。

完整文档请参阅[项目仓库](https://github.com/lsby/ai-memory#readme)。
