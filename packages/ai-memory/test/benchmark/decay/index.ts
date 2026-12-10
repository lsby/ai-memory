import { mkdir, writeFile } from 'node:fs/promises'
import { 回放场景组, type 回放结果 } from './replay'
import { 生成元数据, 生成报告 } from './report'
import { 创建场景, 实验组列表 } from './scenarios'

async function 运行(): Promise<void> {
  let 场景 = 创建场景()
  let 元数据 = 生成元数据(场景)
  let 结果: 回放结果[] = []
  for (let 项 of 场景) {
    for (let 组 of 实验组列表) {
      let 实际组 = { ...组, 容量: 组.名称 === 'no-forgetting' ? 组.容量 : 项.比较容量 }
      let 回放 = await 回放场景组(项, 实际组)
      结果.push(回放)
      console.log(`${项.名称} / ${组.名称} 完成 (${String(回放.耗时毫秒)}ms)`)
    }
  }
  let 目录 = new URL('./output/', import.meta.url)
  await mkdir(目录, { recursive: true })
  await writeFile(new URL('report.json', 目录), `${JSON.stringify({ 元数据, 场景, 结果 }, null, 2)}\n`)
  await writeFile(new URL('report.md', 目录), 生成报告(元数据, 结果, 场景))
  console.log(`报告：${new URL('report.md', 目录).pathname}`)
}

运行().catch((错误: unknown): void => {
  console.error(错误)
  process.exitCode = 1
})
