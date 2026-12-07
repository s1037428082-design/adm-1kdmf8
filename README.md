# adm-1kdmf8

招生日程手机网页（只读）。

- 网页打开时先显示 GitHub 每小时生成的快照，再向 n8n「招生日程实时读取」现场读取飞书最新数据。
- 日历订阅主地址由 n8n 现场生成；本仓库每小时生成的 `calendar.ics` 保留作备用。
- 规则（飞书行 → 网页数据 / ics）只有一份：`lib/schedule.cjs`。`build.cjs` 直接引用；n8n 的 Code 节点由 `node n8n/gen.cjs` 生成为 `n8n/live-code.js`，改规则后两边都要更新。
