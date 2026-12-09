// 招生日程表 MCP：claude.ai 自定义连接器 → 飞书「招生日程表」。
// 写入规则与 n8n 工作流 IlsRP3WGVn1uSBpj 的 Code 节点「写入招生日程表」逐条一致（只新增/更新，从不删除）。
// 路径：
//   POST /mcp/<MCP_TOKEN>        MCP（Streamable HTTP，无状态），工具 write_rows / read_rows，对正式表
//   POST /mcp/<TEST_TOKEN>       同上，但只对「招生日程表_测试」
//   GET  /data                   只读，网页「刷新同步」用，返回与 lib/schedule.cjs pageData 相同的数据
//   GET  /t/<TEST_TOKEN>/data    同上，读测试表
//   POST /t/<TEST_TOKEN>/setup   建测试表（照正式表的列结构新建一张空表；只读正式表的列定义）
// 不打印任何日志；报错信息里只有飞书的错误码和说明。
import S from '../../lib/schedule.cjs';

const TABLE_NAME = '招生日程表';
const TEST_TABLE_NAME = '招生日程表_测试';
const LINK_BASE = 'https://wjpyvo26dlf1.jp.larksuite.com/wiki/';
const PROTECTED = ['今年备考', '我要报'];
const KEY_FIELDS = ['学校', '年度', '专业名', '选拔方式', '阶段类型'];
const BASE = 'https://open.larksuite.com/open-apis';
const WRITABLE_TYPES = [1, 2, 3, 4, 5, 7, 15];

// ---------- 飞书 ----------
let cachedToken = null;   // { value, until }，同一实例内复用，提前 5 分钟作废
async function tenantToken(env) {
  if (cachedToken && cachedToken.until > Date.now()) return cachedToken.value;
  if (!env.LARK_APP_ID || !env.LARK_APP_SECRET || !env.LARK_WIKI_TOKEN) throw new Error('Worker 还没有配置飞书凭证（Cloudflare Secrets：LARK_APP_ID / LARK_APP_SECRET / LARK_WIKI_TOKEN）');
  const res = await fetch(BASE + '/auth/v3/tenant_access_token/internal', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ app_id: env.LARK_APP_ID, app_secret: env.LARK_APP_SECRET }) });
  let j; try { j = await res.json(); } catch (e) { throw new Error('飞书令牌接口返回非 JSON：HTTP ' + res.status); }
  if (j.code !== 0 || !j.tenant_access_token) throw new Error('取飞书令牌失败：' + j.code + ' ' + j.msg);
  cachedToken = { value: j.tenant_access_token, until: Date.now() + Math.max(0, (j.expire || 600) - 300) * 1000 };
  return cachedToken.value;
}
async function lark(env) {
  const H = { Authorization: 'Bearer ' + await tenantToken(env), 'Content-Type': 'application/json; charset=utf-8' };
  return async (method, path, qs, body) => {
    const u = new URL(BASE + path); for (const k in qs || {}) u.searchParams.set(k, qs[k]);
    const res = await fetch(u, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
    const name = path.split('/').slice(-1)[0];
    let r; try { r = await res.json(); } catch (e) { throw new Error('飞书接口返回非 JSON：' + method + ' ' + name + ' HTTP ' + res.status); }
    if (r.code !== 0) throw new Error('飞书接口失败 ' + method + ' ' + name + '：' + r.code + ' ' + r.msg);
    return r.data;
  };
}

const txt = v => v == null ? '' : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(x => (x && x.text != null) ? x.text : String(x)).join('') : String(v.text || v.link || '');
const norm = s => String(s == null ? '' : s).normalize('NFKC').split(' ').join('').split('　').join('').toLowerCase();
const toMs = d => { const m = /^([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})$/.exec(String(d).trim()); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) - 9 * 3600000 : null; };
const ymd = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);

// 打开表：返回列定义和读写用的路径
async function openTable(env, tableName) {
  const call = await lark(env);
  const WIKI = env.LARK_WIKI_TOKEN;
  const app = (await call('GET', '/wiki/v2/spaces/get_node', { token: WIKI })).node.obj_token;
  const A = '/bitable/v1/apps/' + app;
  const tables = (await call('GET', A + '/tables', { page_size: 100 })).items;
  const table = tables.find(t => t.name === tableName);
  if (!table) throw new Error('多维表格里没有名为「' + tableName + '」的表。现有的表：' + tables.map(t => t.name).join('、'));
  const T = A + '/tables/' + table.table_id;
  const link = LINK_BASE + WIKI + '?table=' + table.table_id;
  const fields = (await call('GET', T + '/fields', { page_size: 100 })).items;
  const byName = {};
  for (const f of fields) byName[f.field_name] = f;
  const readAll = async () => {
    const out = [];
    let pt = '';
    for (let g = 0; g < 40; g++) {
      const d = await call('GET', T + '/records', Object.assign({ page_size: 500 }, pt ? { page_token: pt } : {}));
      out.push(...(d.items || []));
      if (!d.has_more) break;
      pt = d.page_token;
    }
    return out;
  };
  const keyNames = KEY_FIELDS.filter(n => byName[n]);
  const keyOf = get => keyNames.map(n => norm(get(n))).join('|');
  return { call, A, T, link, fields, byName, readAll, keyNames, keyOf, tableName };
}

function schemaOf(t, before) {
  const { fields, byName, keyNames, link, tableName } = t;
  const schools = {};
  if (byName['学校']) for (const r of before) { const s = txt(r.fields['学校']) || '（空）'; schools[s] = (schools[s] || 0) + 1; }
  return {
    output: '「' + tableName + '」共 ' + fields.length + ' 列、' + before.length + ' 行。',
    table: tableName, link, total_rows: before.length, rows_by_school: schools, key_fields: keyNames, protected_fields: PROTECTED,
    samples: Object.keys(schools).map(s => before.filter(r => (txt(r.fields['学校']) || '（空）') === s).slice(0, 2).map(r => { const o = {}; for (const n of keyNames.concat(['事项', '学部'])) o[n] = txt(r.fields[n]); return o; })),
    fields: fields.map(f => ({ name: f.field_name, type: f.ui_type || f.type, primary: !!f.is_primary, options: ((f.property && f.property.options) || []).map(o => o.name) }))
  };
}

// ---------- read_rows：只读 ----------
async function readRows(env, tableName, p) {
  const t = await openTable(env, tableName);
  const all = await t.readAll();
  const school = p.school == null ? '' : String(p.school).trim();
  if (!school) return schemaOf(t, all);
  const plain = r => {
    const o = {};
    for (const f of t.fields) {
      const v = r.fields[f.field_name];
      if (v == null || v === '') continue;
      if (f.type === 5 && typeof v === 'number') o[f.field_name] = ymd(v);
      else if (f.type === 7) o[f.field_name] = v === true;
      else if (f.type === 2 && typeof v === 'number') o[f.field_name] = v;
      else if (f.type === 4 && Array.isArray(v)) o[f.field_name] = v.map(x => txt(x));
      else if (f.type === 15 && v && typeof v === 'object' && !Array.isArray(v)) o[f.field_name] = v.link || v.text || '';
      else o[f.field_name] = txt(v);
    }
    return o;
  };
  let hit = all.filter(r => norm(txt(r.fields['学校'])) === norm(school));
  if (p.year != null && p.year !== '') hit = hit.filter(r => norm(txt(r.fields['年度'])) === norm(p.year));
  const rows = hit.map(plain);
  const out = { output: '「' + t.tableName + '」里「' + school + '」' + (p.year != null && p.year !== '' ? ' ' + p.year + ' 年度' : '') + '共 ' + rows.length + ' 行。', table: t.tableName, school, count: rows.length, rows, link: t.link };
  if (!rows.length) { const s = {}; for (const r of all) { const n = txt(r.fields['学校']) || '（空）'; s[n] = (s[n] || 0) + 1; } out.rows_by_school = s; }
  return out;
}

// ---------- write_rows：与 n8n「写入招生日程表」一致 ----------
async function writeRows(env, tableName, p) {
  if (typeof p.rows === 'string') { try { p = Object.assign({}, p, { rows: JSON.parse(p.rows) }); } catch (e) { throw new Error('rows 必须是数组'); } }
  if (!Array.isArray(p.rows) || !p.rows.length) throw new Error('rows 为空，没有可写入的行。');
  const t = await openTable(env, tableName);
  const { call, T, link, byName, readAll, keyNames, keyOf } = t;
  const before = await readAll();

  const errors = [];
  const seen = {};
  const prepared = [];
  p.rows.forEach((src, i) => {
    const row = Object.assign({}, src);
    if (p.school != null && byName['学校'] && row['学校'] == null) row['学校'] = p.school;
    if (p.year != null && byName['年度'] && row['年度'] == null) row['年度'] = p.year;
    const f = {};
    for (const name of Object.keys(row)) {
      const v = row[name];
      const fd = byName[name];
      if (!fd) { errors.push('第' + (i + 1) + '行：表里没有「' + name + '」这一列'); continue; }
      if (PROTECTED.includes(name)) { errors.push('第' + (i + 1) + '行：「' + name + '」由用户自己勾选，不能写入'); continue; }
      if (v == null || v === '') continue;
      if (fd.type === 1) f[name] = String(v);
      else if (fd.type === 2) { const n = Number(v); if (Number.isNaN(n)) errors.push('第' + (i + 1) + '行：「' + name + '」需要数字，收到 ' + v); else f[name] = n; }
      else if (fd.type === 3) f[name] = String(v).trim();
      else if (fd.type === 4) f[name] = [].concat(v).map(x => String(x).trim());
      else if (fd.type === 5) { const ms = toMs(v); if (ms === null) errors.push('第' + (i + 1) + '行：「' + name + '」需要 YYYY-MM-DD，收到 ' + v); else f[name] = ms; }
      else if (fd.type === 7) f[name] = v === true || v === 'true';
      else if (fd.type === 15) f[name] = typeof v === 'object' ? v : { link: String(v), text: String(v) };
      else errors.push('第' + (i + 1) + '行：「' + name + '」这一列的类型不支持写入');
    }
    for (const n of keyNames) if (f[n] == null) errors.push('第' + (i + 1) + '行：缺少「' + n + '」');
    const k = keyOf(n => f[n]);
    if (seen[k]) errors.push('第' + (i + 1) + '行与第' + seen[k] + '行重复（' + keyNames.join('+') + ' 相同）');
    else seen[k] = i + 1;
    prepared.push({ k, f });
  });
  if (errors.length) throw new Error('没有写入任何行。问题：' + errors.slice(0, 30).join('；'));

  const existing = {};
  for (const r of before) { const k = keyOf(n => txt(r.fields[n])); if (!existing[k]) existing[k] = r; }
  const creates = [], updates = [];
  for (const x of prepared) {
    if (existing[x.k]) updates.push({ record_id: existing[x.k].record_id, fields: x.f });
    else creates.push({ fields: x.f });
  }

  const schoolsTouched = Array.from(new Set(prepared.map(x => norm(x.f['学校']) + '|' + norm(x.f['年度']))));
  const touchedIds = new Set(updates.map(u => u.record_id));
  const untouched = before.filter(r => schoolsTouched.includes(norm(txt(r.fields['学校'])) + '|' + norm(txt(r.fields['年度']))) && !touchedIds.has(r.record_id));

  if (p.dry_run === true || p.dry_run === 'true') {
    return { output: '试运行，未写入：将新增 ' + creates.length + ' 行、更新 ' + updates.length + ' 行。', dry_run: true, 新增: creates.length, 更新: updates.length, 同校未涉及的旧行: untouched.map(r => txt(r.fields['事项'])), link };
  }

  for (let i = 0; i < creates.length; i += 200) await call('POST', T + '/records/batch_create', undefined, { records: creates.slice(i, i + 200) });
  for (let i = 0; i < updates.length; i += 200) await call('POST', T + '/records/batch_update', undefined, { records: updates.slice(i, i + 200) });

  const after = await readAll();
  const ok = after.length === before.length + creates.length;
  let output = '已写入「' + tableName + '」：新增 ' + creates.length + ' 行，更新 ' + updates.length + ' 行。回读行数' + (ok ? '一致' : '不一致（写入前 ' + before.length + '，写入后 ' + after.length + '）') + '。';
  if (untouched.length) output += '该校另有 ' + untouched.length + ' 条旧行这次没有涉及，未改动。';
  output += ' 链接：' + link;
  return { output, 新增: creates.length, 更新: updates.length, 回读一致: ok, 同校未涉及的旧行: untouched.map(r => txt(r.fields['事项'])), link };
}

// ---------- 网页用的只读数据 ----------
async function pageData(env, tableName) {
  const call = await lark(env);
  const records = await S.fetchRecords((p, qs) => call('GET', p, qs), env.LARK_WIKI_TOKEN, tableName);
  const { data } = S.pageData(records, new Date());
  data.synced_at = data.synced;
  data.live = true;
  return data;
}

// ---------- 建测试表：照正式表的列新建一张空表（已存在就不动） ----------
async function setupTestTable(env) {
  const src = await openTable(env, TABLE_NAME);
  const tables = (await src.call('GET', src.A + '/tables', { page_size: 100 })).items;
  const have = tables.find(t => t.name === TEST_TABLE_NAME);
  if (have) return { output: '测试表已存在，未改动。', created: false };
  const fs = src.fields.filter(f => WRITABLE_TYPES.includes(f.type)).sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0)).map(f => {
    const o = { field_name: f.field_name, type: f.type };
    if (f.ui_type) o.ui_type = f.ui_type;
    const pr = f.property || {};
    if (f.type === 3 || f.type === 4) o.property = { options: (pr.options || []).map(x => ({ name: x.name, color: x.color })) };
    else if (f.type === 5 && pr.date_formatter) o.property = { date_formatter: pr.date_formatter };
    else if (f.type === 2 && pr.formatter) o.property = { formatter: pr.formatter };
    return o;
  });
  await src.call('POST', src.A + '/tables', undefined, { table: { name: TEST_TABLE_NAME, default_view_name: '表格', fields: fs } });
  return { output: '已新建「' + TEST_TABLE_NAME + '」，' + fs.length + ' 列。', created: true, columns: fs.length };
}

// ---------- MCP（JSON-RPC over HTTP，无状态） ----------
const ROWS_DESC = '每行一个对象，键就是表里的列名：事项、专业名、学部、阶段类型、选拔方式、开始日期、结束日期、合格发表日期、详细要求 / 必备材料、详细说明、原文、名额/检定料、入学手续截止、官方要项链接。日期写 YYYY-MM-DD。不要写「今年备考」「我要报」。';
const TOOLS = [
  {
    name: 'write_rows',
    title: '写入招生日程表',
    description: '把整理好的行写进飞书「招生日程表」。同一 学校+年度+专业名+选拔方式+阶段类型 已存在的行就更新，否则新增；从不删除任何行。任何一行有问题（列名不存在、日期格式不对、缺少关键列）就一行都不写并报出问题。写完自动回读，返回新增/更新行数、该校这次没涉及的旧行、表格链接。dry_run=true 只试算不写入。',
    inputSchema: {
      type: 'object',
      properties: {
        school: { type: 'string', description: '学校名，沿用表里已有的写法（如「文化学园」「武藏野」）。行里没写「学校」时用它。' },
        year: { type: ['integer', 'string'], description: '入学年度，如 2027。行里没写「年度」时用它。' },
        rows: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: true }, description: ROWS_DESC },
        dry_run: { type: 'boolean', description: 'true = 试运行，只返回将新增和更新几行，不写入。' }
      },
      required: ['rows']
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'read_rows',
    title: '读取招生日程表',
    description: '只读。传 school：返回该学校现有的全部行（可再加 year 只看某年度），日期为 YYYY-MM-DD。不传 school：返回表结构——列名、各单选列已有的选项、各学校的行数和样例行。',
    inputSchema: {
      type: 'object',
      properties: {
        school: { type: 'string', description: '学校名（按表里「学校」列匹配，忽略空格和全半角）。不传则返回表结构。' },
        year: { type: ['integer', 'string'], description: '可选，只返回该年度的行。' }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
];
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

async function rpc(msg, env, tableName) {
  const id = msg && msg.id;
  const isNote = !msg || id === undefined || id === null;
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return isNote && msg && msg.result !== undefined ? null : fail(-32600, 'Invalid Request');
  if (isNote) return null;
  const params = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'adm-schedule', title: '招生日程表', version: '1.0.0' },
        instructions: '飞书「' + tableName + '」的读写。先 read_rows（不传 school）看列名和已有选项，再 write_rows 写入。write_rows 只新增/更新，不删除。'
      });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      if (params.name !== 'write_rows' && params.name !== 'read_rows') return fail(-32602, '未知的工具：' + params.name);
      try {
        const out = params.name === 'write_rows' ? await writeRows(env, tableName, args) : await readRows(env, tableName, args);
        return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], isError: false });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: String(e && e.message || e) }], isError: true });
      }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return fail(-32601, 'Method not found: ' + msg.method);
  }
}

// ---------- HTTP ----------
const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
// 口令 → 对应的表；口令不足 32 位一律不认
function tableFor(env, tok) {
  const valid = s => typeof s === 'string' && s.length >= 32;
  const a = valid(env.MCP_TOKEN) && same(tok, env.MCP_TOKEN), b = valid(env.TEST_TOKEN) && same(tok, env.TEST_TOKEN);
  return b ? TEST_TABLE_NAME : a ? TABLE_NAME : null;
}
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' };
const json = (obj, status, extra) => new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extra || {}) });
const notFound = () => new Response('Not found', { status: 404 });

async function serveData(request, env, tableName) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: Object.assign({ Allow: 'GET, OPTIONS' }, CORS) });
  try { return json(await pageData(env, tableName), 200, CORS); }
  catch (e) { return json({ error: String(e && e.message || e) }, 502, CORS); }
}

export default {
  async fetch(request, env) {
    const seg = new URL(request.url).pathname.split('/').filter(Boolean);
    if (seg.length === 1 && seg[0] === 'data') return serveData(request, env, TABLE_NAME);

    if (seg.length === 3 && seg[0] === 't') {
      if (tableFor(env, seg[1]) !== TEST_TABLE_NAME) return notFound();
      if (seg[2] === 'data') return serveData(request, env, TEST_TABLE_NAME);
      if (seg[2] === 'setup' && request.method === 'POST') {
        try { return json(await setupTestTable(env)); } catch (e) { return json({ error: String(e && e.message || e) }, 502); }
      }
      return notFound();
    }

    if (seg.length === 2 && seg[0] === 'mcp') {
      const tableName = tableFor(env, seg[1]);
      if (!tableName) return notFound();
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
      let body;
      try { body = await request.json(); } catch (e) { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      if (Array.isArray(body)) {
        const out = [];
        for (const m of body) { const r = await rpc(m, env, tableName); if (r) out.push(r); }
        return out.length ? json(out) : new Response(null, { status: 202 });
      }
      const r = await rpc(body, env, tableName);
      return r ? json(r) : new Response(null, { status: 202 });
    }
    return notFound();
  }
};
