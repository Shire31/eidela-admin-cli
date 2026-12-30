import { readFileSync } from "node:fs"
import { ingestionReceiptPath } from "./case-receipts.mjs"

try {
  const { source } = JSON.parse(readFileSync(process.argv[2], "utf8"))
  console.log(await ingestionReceiptPath(source))
} catch {
  // JSON parse errors may include private input.
  console.error("无法查询回执。请检查原入库文件的 JSON 格式和 source 字段。")
  process.exitCode = 2
}
