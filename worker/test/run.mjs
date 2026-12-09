// 本地自测：把 Worker 打包后在 Node 里跑，飞书接口用内存模拟（不联网、不需要任何密钥）。
// 用法：npm test
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const out = mkdtempSync(join(tmpdir(), 'adm-mcp-'));
execFileSync('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', out], { stdio: 'pipe', env: Object.assign({}, process.env, { WRANGLER_SEND_METRICS: 'false' }) });
const worker = (await import(pathToFileURL(join(out, 'index.js')))).default;

// ---------- 内存版飞书 ----------
const F = (name, type, extra) => Object.assign({ field_id: 'fld' + name, field_name: name, type }, extra || {});
const prodFields = [
  F('事项', 1, { is_primary: true }), F('学校', 3, { ui_type: 'SingleSelect', property: { options: [{ id: 'o1', name: '文化学园', color: 1 }, { id: 'o2', name: '武藏野', color: 2 }] } }),
  F('年度', 2), F('专业名', 1), F('学部', 1), F('阶段类型', 3, { property: { options: [{ id: 'o3', name: '出愿', color: 0 }, { id: 'o4', name: '考试', color: 1 }] } }),
  F('选拔方式', 3, { property: { options: [] } }), F('开始日期', 5, { property: { date_formatter: 'yyyy/MM/dd' } }), F('结束日期', 5), F('合格发表日期', 5),
  F('详细要求 / 必备材料', 1), F('详细说明', 1), F('原文', 1), F('名额/检定料', 1), F('入学手续截止', 1), F('官方要项链接', 15),
  F('今年备考', 7), F('我要报', 7), F('公式列', 20)
];
const db = { tables: [{ table_id: 'tblPROD', name: '招生日程表', fields: prodFields, records: [] }, { table_id: 'tblX', name: '别的表', fields: [], records: [] }] };
let seq = 0; const calls = [];
const stored = (t, fields) => { const o = {}; for (const k in fields) { const fd = t.fields.find(f => f.field_name === k); if (!fd) throw new Error('FieldNameNotFound ' + k); o[k] = fd.type === 1 ? [{ type: 'text', text: fields[k] }] : fields[k]; } return o; };
globalThis.fetch = async (u, init = {}) => {
  const url = new URL(u), p = url.pathname.replace('/open-apis', ''), m = init.method || 'GET', body = init.body ? JSON.parse(init.body) : null;
  assert.equal(url.host, 'open.larksuite.com');
  calls.push(m + ' ' + p);
  const ok = data => new Response(JSON.stringify(Object.assign({ code: 0, msg: 'ok' }, data)));
  if (p === '/auth/v3/tenant_access_token/internal') { assert.deepEqual(body, { app_id: 'cli_x', app_secret: 'sec_x' }); return ok({ tenant_access_token: 't-abc', expire: 7200 }); }
  assert.equal(init.headers.Authorization, 'Bearer t-abc');
  if (p === '/wiki/v2/spaces/get_node') { assert.equal(url.searchParams.get('token'), 'wikiX'); return ok({ data: { node: { obj_token: 'appX' } } }); }
  let r;
  if (p === '/bitable/v1/apps/appX/tables' && m === 'GET') return ok({ data: { items: db.tables.map(t => ({ table_id: t.table_id, name: t.name })), has_more: false } });
  if (p === '/bitable/v1/apps/appX/tables' && m === 'POST') { const t = { table_id: 'tblT' + (++seq), name: body.table.name, fields: body.table.fields.map((f, i) => Object.assign({ field_id: 'f' + i, is_primary: i === 0 }, f)), records: [] }; db.tables.push(t); return ok({ data: { table_id: t.table_id } }); }
  if ((r = /^\/bitable\/v1\/apps\/appX\/tables\/(\w+)\/(fields|records|records\/batch_create|records\/batch_update)$/.exec(p))) {
    const t = db.tables.find(x => x.table_id === r[1]); if (!t) return new Response(JSON.stringify({ code: 1254004, msg: 'TableIdNotFound' }));
    if (r[2] === 'fields') return ok({ data: { items: t.fields, has_more: false } });
    if (r[2] === 'records') { const size = +url.searchParams.get('page_size'), from = +(url.searchParams.get('page_token') || 0), items = t.records.slice(from, from + size); return ok({ data: { items, has_more: from + size < t.records.length, page_token: String(from + size) } }); }
    if (r[2] === 'records/batch_create') { for (const x of body.records) t.records.push({ record_id: 'rec' + (++seq), fields: stored(t, x.fields) }); return ok({ data: {} }); }
    if (r[2] === 'records/batch_update') { for (const x of body.records) { const rec = t.records.find(y => y.record_id === x.record_id); assert.ok(rec); Object.assign(rec.fields, stored(t, x.fields)); } return ok({ data: {} }); }
  }
  throw new Error('模拟飞书：未实现 ' + m + ' ' + p);
};

// ---------- 用例 ----------
const PROD = 'P'.repeat(40), TEST = 'T'.repeat(40);
const env = { LARK_APP_ID: 'cli_x', LARK_APP_SECRET: 'sec_x', LARK_WIKI_TOKEN: 'wikiX', MCP_TOKEN: PROD, TEST_TOKEN: TEST };
const req = (path, method, body) => worker.fetch(new Request('https://w.example' + path, { method: method || 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }), env);
let rid = 0;
const mcp = async (tok, method, params) => (await (await req('/mcp/' + tok, 'POST', { jsonrpc: '2.0', id: ++rid, method, params })).json());
const tool = async (tok, name, args) => { const r = (await mcp(tok, 'tools/call', { name, arguments: args })).result; return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text); };
const table = n => db.tables.find(t => t.name === n);
const done = []; const t = async (name, fn) => { await fn(); done.push(name); };

await t('口令不对、口令太短、路径不对一律 404', async () => {
  for (const p of ['/', '/mcp', '/mcp/wrong', '/mcp/' + 'x'.repeat(40), '/t/wrong/data', '/t/' + PROD + '/setup']) assert.equal((await req(p, 'POST', {})).status, 404, p);
  assert.equal((await worker.fetch(new Request('https://w.example/mcp/short', { method: 'POST', body: '{}' }), Object.assign({}, env, { MCP_TOKEN: 'short' }))).status, 404);
  assert.equal((await req('/mcp/' + PROD)).status, 405);
});
await t('MCP 握手与工具清单', async () => {
  const i = await mcp(PROD, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(i.result.protocolVersion, '2025-06-18'); assert.ok(i.result.capabilities.tools);
  assert.equal((await req('/mcp/' + PROD, 'POST', { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  assert.deepEqual((await mcp(PROD, 'tools/list')).result.tools.map(x => x.name), ['write_rows', 'read_rows']);
  assert.equal((await mcp(PROD, 'nope')).error.code, -32601);
});
await t('建测试表：照正式表的列，不含公式列；重复建不动', async () => {
  assert.equal((await (await req('/t/' + TEST + '/setup', 'POST')).json()).created, true);
  assert.equal(table('招生日程表_测试').fields.length, prodFields.length - 1);
  assert.equal(table('招生日程表_测试').fields[0].field_name, '事项');
  assert.equal((await (await req('/t/' + TEST + '/setup', 'POST')).json()).created, false);
});
const rows = [
  { 事项: 'BUNKA 留学生入试 - 1期出愿', 专业名: 'BUNKA 全学科', 学部: '服装/造形', 阶段类型: '出愿', 选拔方式: '留学生入试 1期', 开始日期: '2026-10-09', 结束日期: '2026-10-15', 合格发表日期: '2026-11-25', '详细要求 / 必备材料': '材料A', 官方要项链接: 'https://example.ac.jp/a.pdf' },
  { 事项: 'BUNKA 留学生入试 - 1期考试', 专业名: 'BUNKA 全学科', 学部: '服装/造形', 阶段类型: '考试', 选拔方式: '留学生入试 1期', 开始日期: '2026-11-15', 结束日期: '2026-11-15', 合格发表日期: '2026-11-25', '详细要求 / 必备材料': '面试' }
];
await t('先放一行别的学校，再写同一批数据两次：第一次新增，第二次只更新，不重复、不删别的行', async () => {
  const other = await tool(TEST, 'write_rows', { school: '武藏野', year: 2027, rows: [{ 事项: 'MAU - 出愿', 专业名: 'MAU 日本画学科', 阶段类型: '出愿', 选拔方式: '留学生入试' }] });
  assert.equal(other.新增, 1);
  const dry = await tool(TEST, 'write_rows', { action: 'write', school: '文化学园', year: 2027, rows, dry_run: true });
  assert.deepEqual([dry.dry_run, dry.新增, dry.更新], [true, 2, 0]); assert.equal(table('招生日程表_测试').records.length, 1);
  const a = await tool(TEST, 'write_rows', { action: 'write', school: '文化学园', year: 2027, rows });
  assert.deepEqual([a.新增, a.更新, a.回读一致], [2, 0, true]);
  const rows2 = structuredClone(rows); rows2[0]['详细要求 / 必备材料'] = '材料B'; rows2[0].专业名 = 'ＢＵＮＫＡ　全学科';   // 全角/空格差异仍算同一行
  const b = await tool(TEST, 'write_rows', { school: '文化学园', year: '2027', rows: rows2 });
  assert.deepEqual([b.新增, b.更新, b.回读一致], [0, 2, true]);
  const T = table('招生日程表_测试'); assert.equal(T.records.length, 3);
  assert.equal(T.records[0].fields.事项[0].text, 'MAU - 出愿');
  assert.equal(T.records[1].fields.开始日期, Date.UTC(2026, 9, 9) - 9 * 3600e3); assert.equal(T.records[1].fields.年度, 2027);
  assert.deepEqual(T.records[1].fields.官方要项链接, { link: 'https://example.ac.jp/a.pdf', text: 'https://example.ac.jp/a.pdf' });
  assert.equal(calls.filter(c => /batch_delete|DELETE/.test(c)).length, 0);
});
await t('read_rows 读回刚写的内容；不传学校返回表结构', async () => {
  const r = await tool(TEST, 'read_rows', { school: '文化学园' });
  assert.equal(r.count, 2); assert.equal(r.rows[0]['详细要求 / 必备材料'], '材料B'); assert.equal(r.rows[0].开始日期, '2026-10-09'); assert.equal(r.rows[0].年度, 2027);
  assert.equal((await tool(TEST, 'read_rows', { school: '文化学园', year: 2026 })).count, 0);
  const s = await tool(TEST, 'read_rows', {});
  assert.deepEqual(s.rows_by_school, { 武藏野: 1, 文化学园: 2 }); assert.ok(s.fields.find(f => f.name === '学校').options.includes('文化学园'));
});
await t('有问题就一行都不写', async () => {
  const n = table('招生日程表_测试').records.length;
  for (const bad of [{ 不存在的列: 1 }, { 今年备考: true }, { 开始日期: '10月9日' }, { 选拔方式: null }]) {
    const r = await tool(TEST, 'write_rows', { school: '文化学园', year: 2027, rows: [rows[1], Object.assign({}, rows[0], { 选拔方式: '新选拔' }, bad)] });
    assert.match(r.error, /^没有写入任何行/, JSON.stringify(bad));
  }
  assert.match((await tool(TEST, 'write_rows', { school: '文化学园', year: 2027, rows: [rows[0], rows[0]] })).error, /重复/);
  assert.equal(table('招生日程表_测试').records.length, n);
});
await t('测试口令碰不到正式表；正式口令写正式表', async () => {
  assert.equal(table('招生日程表').records.length, 0);
  assert.equal((await tool(PROD, 'write_rows', { school: '文化学园', year: 2027, rows })).新增, 2);
  assert.equal(table('招生日程表').records.length, 2); assert.equal(table('招生日程表_测试').records.length, 3);
});
await t('网页只读端点：/data 读正式表，/t/<测试口令>/data 读测试表，带 CORS', async () => {
  const r = await req('/t/' + TEST + '/data'); assert.equal(r.status, 200); assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  const d = await r.json(); assert.equal(d.live, true); assert.ok(d.synced && d.schools.length === 2 && d.nodes.length > 0);
  const d2 = await (await req('/data')).json(); assert.equal(d2.schools.length, 1);
  assert.equal((await req('/data', 'POST', {})).status, 405);
});
console.log(done.map(x => '✓ ' + x).join('\n') + '\n全部通过（' + done.length + ' 组）。飞书接口调用 ' + calls.length + ' 次，其中删除类 0 次。');
