# adm-1kdmf8

招生日程手机网页（只读）。

- 网页打开时先显示 GitHub 每小时生成的快照，再向 Cloudflare Worker（`worker/`，只读端点 `/data`）现场读取飞书最新数据；下拉刷新同理，不经过 n8n。
- `worker/` 同时是 claude.ai 自定义连接器用的远程 MCP（工具 `write_rows` / `read_rows`），写入规则与 n8n「招生日程表写入」一致。密钥全部在 Cloudflare Secrets，不在仓库里。
- 日历订阅地址是本站每小时生成的 `calendar.ics`（GitHub Pages）。
- 规则（飞书行 → 网页数据 / ics）只有一份：`lib/schedule.cjs`。`build.cjs` 和 `worker/` 直接引用。
- Worker 直接引用 `lib/schedule.cjs`，改规则后还要 `cd worker && npx wrangler deploy`。本地自测：`cd worker && npm i && npm test`（飞书接口用内存模拟）。
- 网页、日历、写入都不依赖 n8n。`n8n/` 目录只是旧的 n8n 工作流（「招生日程实时读取」，仍在运行，供已订阅旧日历地址的设备继续使用）的代码生成器，留作备用；改 `lib/schedule.cjs` 后若想让旧地址保持一致，仍需 `node n8n/gen.cjs` 并更新到 n8n。
