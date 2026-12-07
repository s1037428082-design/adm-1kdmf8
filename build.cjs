// 从飞书「招生日程表」生成 public/index.html 和 public/calendar.ics。只读，不写飞书。
// 凭证只从环境变量读取，不打印：LARK_APP_ID、LARK_APP_SECRET、LARK_WIKI_TOKEN。
// 用法：node build.cjs            （读飞书）
//       node build.cjs rows.json  （用本地保存的记录调试，不联网）
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const BASE = process.env.LARK_API_BASE || 'https://open.larksuite.com/open-apis';
const TABLE = process.env.LARK_TARGET_TABLE || '招生日程表';
const OUT = path.join(__dirname, 'public');

// ---------- 读飞书 ----------
let H = {};
async function call(method, p, qs, body) {
  const u = new URL(BASE + p); for (const k in qs || {}) u.searchParams.set(k, qs[k]);
  const res = await fetch(u, { method, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, H), body: body ? JSON.stringify(body) : undefined });
  const name = p.split('/').slice(-1)[0];
  let j; try { j = await res.json(); } catch (e) { throw new Error('飞书接口返回非 JSON：' + name + ' HTTP ' + res.status); }
  if (j.code !== 0) throw new Error('飞书接口失败 ' + name + '：' + j.code + ' ' + j.msg);
  return j.data !== undefined ? j.data : j;
}
async function all(p) { const out = []; let pt = ''; for (let i = 0; i < 200; i++) { const d = await call('GET', p, Object.assign({ page_size: 100 }, pt ? { page_token: pt } : {})); out.push(...(d.items || [])); if (!d.has_more) break; pt = d.page_token; } return out; }
async function fetchRecords() {
  const ID = process.env.LARK_APP_ID, SECRET = process.env.LARK_APP_SECRET, WIKI = process.env.LARK_WIKI_TOKEN;
  if (!ID || !SECRET || !WIKI) throw new Error('缺少环境变量 LARK_APP_ID / LARK_APP_SECRET / LARK_WIKI_TOKEN');
  const tk = await call('POST', '/auth/v3/tenant_access_token/internal', null, { app_id: ID, app_secret: SECRET });
  H = { Authorization: 'Bearer ' + tk.tenant_access_token };
  const app = (await call('GET', '/wiki/v2/spaces/get_node', { token: WIKI })).node.obj_token;
  const tables = await all('/bitable/v1/apps/' + app + '/tables');
  const t = tables.find(x => x.name === TABLE); if (!t) throw new Error('找不到表「' + TABLE + '」');
  return all('/bitable/v1/apps/' + app + '/tables/' + t.table_id + '/records');
}

// ---------- 整理 ----------
const txt = v => v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(x => (x && x.text != null) ? x.text : String(x)).join('') : String(v.text || '');
const ymd = ms => typeof ms === 'number' ? new Date(ms + 9 * 3600000).toISOString().slice(0, 10) : '';
const addDay = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);
const md = d => d ? (+d.slice(5, 7)) + '/' + (+d.slice(8, 10)) : '';
const pad = n => String(n).padStart(2, '0');

// 截止当天的具体时刻：在「详细要求」里找「截止日 + 时刻」，取最早的一个（网报通常早于材料）
function deadlineTime(text, d) {
  if (!d) return '';
  const re = new RegExp('(?<![\\d/])0?' + (+d.slice(5, 7)) + '[/月]0?' + (+d.slice(8, 10)) + '日?[^\\d;；，,。)）]{0,6}?(\\d{1,2})[:：](\\d{2})', 'g');
  let m, best = '';
  while ((m = re.exec(text))) { let h = +m[1], mi = +m[2]; if (h === 24) { h = 23; mi = 59; } if (h > 23 || mi > 59) continue; const t = pad(h) + ':' + pad(mi); if (!best || t < best) best = t; }
  return best;
}
// 单日考试的开始时刻：只认「考试日 + 时刻 + 开始」这种明确写法
function examTime(text, d) {
  if (!d) return '';
  const re = new RegExp('(?<![\\d/])0?' + (+d.slice(5, 7)) + '[/月]0?' + (+d.slice(8, 10)) + '日?[（(，,\\s]{0,3}(\\d{1,2})[:：](\\d{2})\\s*开始');
  const m = re.exec(text); return m && +m[1] < 24 ? pad(+m[1]) + ':' + m[2] : '';
}
function deadlineRule(row) {
  if (row.rule) return row.rule.replace('邮戳有效', '消印有效');
  const m = /必着|消印有效|邮戳有效/.exec(row.brief); return m ? m[0].replace('邮戳有效', '消印有效') : '';
}
// 「入学手续截止」是文字列：范围取最后一天；「一次/二次」各算一个；否则取第一个日期
function parseEnroll(text, ref) {
  const s = String(text || '').replace(/[（(][^）)]*[）)]/g, ''); if (!s.trim()) return [];
  let year = ref ? +ref.slice(0, 4) : 0; const refM = ref ? +ref.slice(5, 7) : 0;
  const dates = part => { const out = []; const re = /(?:(\d{4})\s*[\/年]\s*)?(\d{1,2})\s*[\/月]\s*(\d{1,2})日?/g; let m; while ((m = re.exec(part))) { let y = m[1] ? +m[1] : 0; if (y) year = y; else { y = year; if (ref && !out.length && y === +ref.slice(0, 4) && +m[2] < refM) y += 1; } if (!y || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) continue; out.push(y + '-' + pad(+m[2]) + '-' + pad(+m[3])); } return out; };
  if (/一次|二次/.test(s)) return s.split(/[；;]/).map(p => { const d = dates(p)[0]; const l = (/一次|二次/.exec(p) || [''])[0]; return d ? { date: d, label: l } : null; }).filter(Boolean);
  const ds = dates(s); if (!ds.length) return [];
  return [{ date: /[～~–—]/.test(s) ? ds[ds.length - 1] : ds[0], label: '' }];
}
const uid = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 24) + '@adm-schedule';

function organize(records) {
  const rows = records.map(r => { const f = r.fields || {}; const link = f.官方要项链接; return {
    school: txt(f.学校), year: txt(f.年度), major: txt(f.专业名), sel: txt(f.选拔方式), stage: txt(f.阶段类型), title: txt(f.事项),
    start: ymd(f.开始日期), end: ymd(f.结束日期), result: ymd(f.合格发表日期), enroll: txt(f.入学手续截止), rule: txt(f.截止规则), check: txt(f.核对),
    brief: txt(f['详细要求 / 必备材料']), detail: txt(f.详细说明), quota: txt(f['名额/检定料']),
    pdf: link && link.link && /^https?:\/\//.test(link.link) ? { link: link.link, text: link.text || '官方要项' } : null }; })
    .filter(r => r.school && r.sel && (r.stage || r.start || r.brief));   // 空行不要
  for (const r of rows) {
    r.kind = r.stage === '出愿' || r.stage === '考试与成绩判定' ? 'apply' : r.stage === '考试' ? 'exam' : 'other';
    r.unverified = /^未核实/.test(r.check) && /日期/.test(r.check);
    if (!r.end) r.end = r.start;
    r.time = r.kind === 'apply' ? deadlineTime(r.brief, r.end) : r.kind === 'exam' && r.start && r.start === r.end ? examTime(r.detail + '\n' + r.brief, r.start) : '';
    r.rule2 = r.kind === 'apply' ? deadlineRule(r) : '';
  }
  // 学校 → 选拔
  const schools = [], sIdx = new Map(), sels = [];
  for (const r of rows) {
    if (!sIdx.has(r.school)) { sIdx.set(r.school, { name: r.school, sels: [], map: new Map() }); schools.push(sIdx.get(r.school)); }
    const sc = sIdx.get(r.school), k = r.year + '|' + r.sel;
    if (!sc.map.has(k)) { const s = { id: sels.length, school: r.school, year: r.year, name: r.sel, rows: [] }; sc.map.set(k, s); sc.sels.push(s); sels.push(s); }
    sc.map.get(k).rows.push(r);
  }
  const order = { apply: 0, exam: 1, other: 2 };
  const nodes = [];
  for (const s of sels) {
    s.rows.sort((a, b) => order[a.kind] - order[b.kind] || (a.start || '9').localeCompare(b.start || '9'));
    const applies = s.rows.filter(r => r.kind === 'apply'), exams = s.rows.filter(r => r.kind === 'exam');
    const who = s.school + ' ' + s.name;
    const short = r => r.major.replace(/^[A-Z]+\s+/, '');
    const dateLine = () => { const a = applies[0], e = exams.length === 1 ? exams[0] : null, o = [];
      if (a && a.start) o.push('出愿 ' + md(a.start) + '–' + md(a.end) + (a.time ? ' ' + a.time : '') + (a.rule2 ? '（' + a.rule2 + '）' : ''));
      if (e && e.start) o.push('考试 ' + md(e.start) + (e.end !== e.start ? '–' + md(e.end) : ''));
      const res = [...new Set(s.rows.map(r => r.result).filter(Boolean))]; if (res.length) o.push('合格发表 ' + res.map(md).join('、'));
      const en = [...new Set(s.rows.map(r => r.enroll).filter(Boolean))]; if (en.length) o.push('入学手续 ' + en[0]);
      return o.join('｜'); };
    const desc = own => { const o = ['日期：' + dateLine()];
      const a = own && own.kind === 'apply' ? own : applies[0];
      const e = own && own.kind === 'exam' ? own : exams.length === 1 ? exams[0] : null;
      if (a && a.brief) o.push('', '【出愿材料 / 语言成绩】', a.brief);
      if (e && e.brief) o.push('', '【考试内容】' + (e.major && exams.length > 1 ? short(e) : ''), e.brief);
      else if (exams.length > 1) o.push('', '【考试内容】各学科不同，见各学科的考试事件');
      const q = (own || s.rows[0]).quota; if (q) o.push('', '名额/检定料：' + q);
      const p = (own || s.rows[0]).pdf || (s.rows.find(r => r.pdf) || {}).pdf; if (p) o.push('', 'PDF：' + p.link);
      return { text: o.join('\n'), url: p ? p.link : '' }; };
    const push = (n, own) => { const d = desc(own); nodes.push(Object.assign({ sel: s.id, t: '', e: '', desc: d.text, url: d.url, alarm: false }, n)); };
    const multi = k => new Set(s.rows.filter(r => r.kind === k).map(r => r.major)).size > 1;
    for (const r of s.rows) {
      if (!r.start || r.unverified) continue;                         // 日期为空或未核实：不生成事件
      const tag = multi(r.kind) && r.major ? ' · ' + short(r) : '', key = multi(r.kind) ? r.major : '';
      if (r.kind === 'apply') {
        push({ k: 'open', d: r.start, title: '出愿开始｜' + who + tag, uid: uid(s.year, s.school, s.name, key, '出愿开始') }, r);
        push({ k: 'due', d: r.end, t: r.time, alarm: true, title: '⚠出愿截止｜' + who + tag + (r.rule2 ? '（' + r.rule2 + '）' : ''), uid: uid(s.year, s.school, s.name, key, '出愿截止') }, r);
      } else if (r.kind === 'exam') {
        push({ k: 'exam', d: r.start, e: r.end !== r.start ? r.end : '', t: r.time, alarm: true, title: '考试｜' + who + tag, uid: uid(s.year, s.school, s.name, key, '考试') }, r);
      } else {
        push({ k: 'oth', d: r.start, e: r.end !== r.start ? r.end : '', title: r.stage + '｜' + who + tag, uid: uid(s.year, s.school, s.name, r.major, r.stage) }, r);
      }
    }
    const ok = s.rows.filter(r => !r.unverified);
    [...new Set(ok.map(r => r.result).filter(Boolean))].sort().forEach((d, i) => push({ k: 'res', d, title: '合格发表｜' + who, uid: uid(s.year, s.school, s.name, '合格发表', i || '') }));
    const en = new Map(); for (const r of ok) for (const x of parseEnroll(r.enroll, r.result || r.end)) en.set(x.date + x.label, Object.assign({ raw: r.enroll }, x));
    [...en.values()].sort((a, b) => a.date.localeCompare(b.date)).forEach((x, i) => push({ k: 'enr', d: x.date, alarm: true, title: '入学手续截止' + (x.label ? '（' + x.label + '）' : '') + '｜' + who, uid: uid(s.year, s.school, s.name, '入学手续截止', x.label || i || '') }));
  }
  nodes.sort((a, b) => (a.d + (a.t || '')).localeCompare(b.d + (b.t || '')) || a.title.localeCompare(b.title));
  { const seen = new Set(); for (const n of nodes) { if (seen.has(n.uid)) throw new Error('UID 重复：' + n.title); seen.add(n.uid); } }
  return { schools, sels, nodes };
}

// ---------- 日历 ----------
function ics(nodes, stamp) {
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const fold = line => { const out = []; let cur = '', len = 0; for (const ch of line) { const b = Buffer.byteLength(ch); if (len + b > 73) { out.push(cur); cur = ' '; len = 1; } cur += ch; len += b; } out.push(cur); return out.join('\r\n'); };
  const cmp = d => d.replace(/-/g, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//adm-schedule//ZH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:招生日程', 'X-WR-TIMEZONE:Asia/Tokyo', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE'];
  for (const n of nodes) {
    L.push('BEGIN:VEVENT', 'UID:' + n.uid, 'DTSTAMP:' + stamp);
    if (n.t) { const [h, m] = n.t.split(':').map(Number); const end = new Date(Date.UTC(2000, 0, 1, h, m + (n.k === 'exam' ? 60 : 15))); const over = end.getUTCDate() > 1;
      L.push('DTSTART;TZID=Asia/Tokyo:' + cmp(n.d) + 'T' + pad(h) + pad(m) + '00', 'DTEND;TZID=Asia/Tokyo:' + cmp(over ? addDay(n.d, 1) : n.d) + 'T' + pad(end.getUTCHours()) + pad(end.getUTCMinutes()) + '00');
    } else L.push('DTSTART;VALUE=DATE:' + cmp(n.d), 'DTEND;VALUE=DATE:' + cmp(addDay(n.e || n.d, 1)));
    L.push('SUMMARY:' + esc(n.title + (n.t && n.k === 'due' ? ' ' + n.t : '')), 'DESCRIPTION:' + esc(n.desc)); if (n.url) L.push('URL:' + n.url);
    L.push('TRANSP:TRANSPARENT');
    if (n.alarm) for (const tr of n.t ? ['-P7D', '-P1D'] : ['-P6DT15H', '-PT15H'])   // 全天事件：7 天前、1 天前的 9:00
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(n.title), 'TRIGGER:' + tr, 'END:VALARM');
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

// ---------- 网页 ----------
function client() {
  var D = JSON.parse(document.getElementById('data').textContent);
  var today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  var W = '日一二三四五六', KN = { open: '出愿开始', due: '出愿截止', exam: '考试', res: '合格发表', enr: '入学手续', oth: '其他' };
  function dn(s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5; }
  function diff(s) { return dn(s) - dn(today); }
  function cd(s) { var n = diff(s); return n === 0 ? '今天' : n === 1 ? '明天' : n > 0 ? '还有 ' + n + ' 天' : '已过'; }
  function fd(s) { return (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)); }
  function wk(s) { return '周' + W[new Date(dn(s) * 864e5).getUTCDay()]; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function block(text) { var b = el('div', 'txt'); String(text).split('\n').forEach(function (l) { if (!l.trim()) return; b.appendChild(el('p', /^⚠/.test(l) ? 'warn' : /^【.*】$/.test(l) ? 'sec' : '', l)); }); return b; }
  function chev() { return el('span', 'chev'); }
  var nodesBySel = {}; D.nodes.forEach(function (n) { (nodesBySel[n.sel] = nodesBySel[n.sel] || []).push(n); });
  function last(n) { return n.e || n.d; }

  // 大标题滚出后，顶部显示居中小标题 + 毛玻璃
  var bar = document.getElementById('bar'), h1 = document.getElementById('h1');
  function onScroll() { bar.classList.toggle('on', h1.getBoundingClientRect().bottom <= bar.offsetHeight + 4); }
  addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll); onScroll();
  document.addEventListener('touchstart', function () {}, { passive: true });   // iOS Safari 需要它才显示 :active 按下效果

  // 订阅
  var dir = location.host + location.pathname.replace(/[^/]*$/, ''), sub = document.getElementById('sub');
  sub.href = 'webcal://' + dir + 'calendar.ics';
  var cp = document.getElementById('copy');
  cp.onclick = function () { var u = 'https://' + dir + 'calendar.ics'; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { cp.textContent = '已复制'; }, function () { prompt('日历地址', u); }); };

  // 接下来
  var up = document.getElementById('up'), next = D.nodes.filter(function (n) { return last(n) >= today; }).slice(0, 10);
  if (!next.length) up.appendChild(el('p', 'empty', '暂时没有即将到来的节点'));
  next.forEach(function (n) {
    var a = el('button', 'node k-' + n.k); a.type = 'button';
    a.appendChild(el('span', 'kbar'));
    var m = el('span', 'mid'); m.appendChild(el('span', 'ev', KN[n.k] + (n.t ? ' ' + n.t : '') + (n.e ? ' 至 ' + fd(n.e) : ''))); m.appendChild(el('span', 'who', n.title.replace(/^[^｜]*｜/, ''))); a.appendChild(m);
    var c = diff(n.d), r = el('span', 'end');
    r.appendChild(el('span', 'dt', fd(n.d) + ' ' + wk(n.d)));
    r.appendChild(el('span', 'pill' + (c <= 7 ? ' soon' : ''), c < 0 ? '进行中' : cd(n.d))); a.appendChild(r);
    a.onclick = function () { var t = document.getElementById('s' + n.sel); if (!t) return; for (var p = t; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true; t.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    up.appendChild(a);
  });

  // 学校 → 选拔
  var list = document.getElementById('list');
  function rowEl(r) {
    var past = r.end && r.end < today, det = el('details', 'row' + (past ? ' past' : ''));
    var sm = el('summary'); sm.appendChild(el('span', 'dot st-' + r.kind));
    var mid = el('span', 'mid'); mid.appendChild(el('span', 'stage', r.stage || '—'));
    var when = !r.start ? '待确认' : fd(r.start) + (r.end && r.end !== r.start ? ' – ' + fd(r.end) : '') + (r.time ? ' ' + r.time : '') + (r.rule2 ? ' ' + r.rule2 : '');
    mid.appendChild(el('span', 'when' + (r.start ? '' : ' tbd'), when + (r.unverified ? '（待确认）' : '')));
    if (r.major && !/全学科$/.test(r.major)) mid.appendChild(el('span', 'major', r.major.replace(/^[A-Z]+\s+/, '')));
    sm.appendChild(mid);
    if (r.start) { var ref = r.kind === 'apply' ? r.end : r.start, c = diff(ref), lab = past ? '已过' : r.kind === 'apply' ? (diff(r.start) > 0 ? cd(r.start).replace('还有 ', '') + '后开始' : c === 0 ? '今天截止' : '截止' + cd(ref)) : c < 0 ? '进行中' : cd(ref); sm.appendChild(el('span', 'pill' + (!past && c <= 7 ? ' soon' : ''), lab)); }
    sm.appendChild(chev()); det.appendChild(sm);
    var body = el('div', 'body');
    if (r.brief) body.appendChild(block(r.brief));
    var meta = el('dl');
    function kv(k, v) { if (!v) return; meta.appendChild(el('dt', '', k)); meta.appendChild(el('dd', '', v)); }
    kv('名额/检定料', r.quota); kv('合格发表', r.result ? r.result.replace(/-/g, '/') : ''); kv('入学手续', r.enroll);
    if (meta.children.length) body.appendChild(meta);
    if (r.detail) { var more = el('details', 'more'), ms = el('summary'); ms.appendChild(el('span', 'name', '详细说明')); ms.appendChild(chev()); more.appendChild(ms); more.appendChild(block(r.detail)); body.appendChild(more); }
    if (r.pdf) { var a = el('a', 'pdf', 'PDF · ' + r.pdf.text); a.href = r.pdf.link; a.target = '_blank'; a.rel = 'noopener'; body.appendChild(a); }
    det.appendChild(body); return det;
  }
  function selEl(s) {
    var ns = nodesBySel[s.id] || [], fut = ns.filter(function (n) { return last(n) >= today; });
    var past = ns.length > 0 && !fut.length, det = el('details', 'sel' + (past ? ' past' : '')); det.id = 's' + s.id;
    var sm = el('summary'); sm.appendChild(el('span', 'name', s.name));
    sm.appendChild(el('span', 'hint' + (fut[0] && diff(fut[0].d) <= 7 ? ' soon' : ''), past ? '已结束' : fut[0] ? KN[fut[0].k] + ' ' + fd(fut[0].d) : '待确认'));
    sm.appendChild(chev()); det.appendChild(sm); s.rows.forEach(function (r) { det.appendChild(rowEl(r)); });
    return { el: det, past: past, next: fut[0] ? fut[0].d : '9999' };
  }
  D.schools.forEach(function (sc) {
    var det = el('details', 'school'), items = sc.sels.map(selEl), live = items.filter(function (x) { return !x.past; }), gone = items.filter(function (x) { return x.past; });
    live.sort(function (a, b) { return a.next.localeCompare(b.next); });
    var sm = el('summary'); sm.appendChild(el('span', 'name', sc.name)); sm.appendChild(el('span', 'hint', live.length ? live.length + ' 个选拔' : '已结束')); sm.appendChild(chev()); det.appendChild(sm);
    live.forEach(function (x) { det.appendChild(x.el); });
    if (gone.length) { var g = el('details', 'gone'), gs = el('summary'); gs.appendChild(el('span', 'name', '已结束（' + gone.length + '）')); gs.appendChild(chev()); g.appendChild(gs); gone.forEach(function (x) { g.appendChild(x.el); }); det.appendChild(g); }
    if (!live.length) det.classList.add('past');
    list.appendChild(det);
  });
  var t = new Date(D.synced);
  document.getElementById('sync').textContent = '最后同步时间：' + new Date(t.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + '（日本时间）· 日历事件 ' + D.nodes.length + ' 个';
}

// iOS 风格：分组列表浅灰底 + 白色圆角卡片，系统色，自动深色模式
const CHEV = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 13'%3E%3Cpath d='M1.5 1.5l5 5-5 5' fill='none' stroke='%23000' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")";
const CSS = `
:root{color-scheme:light dark;--bg:#F2F2F7;--card:#FFFFFF;--label:#000000;--sub:rgba(60,60,67,.6);--ter:rgba(60,60,67,.3);--sep:rgba(60,60,67,.29);--fill:rgba(120,120,128,.12);--inset:#F2F2F7;--press:#D1D1D6;--barbg:rgba(249,249,249,.8);
--blue:#007AFF;--red:#FF3B30;--orange:#FF9500;--green:#34C759;--gray:#8E8E93;--warn:rgba(255,149,0,.12);--safe-t:env(safe-area-inset-top,0px);--safe-b:env(safe-area-inset-bottom,0px)}
@media (prefers-color-scheme:dark){:root{--bg:#000000;--card:#1C1C1E;--label:#FFFFFF;--sub:rgba(235,235,245,.6);--ter:rgba(235,235,245,.3);--sep:rgba(84,84,88,.6);--fill:rgba(118,118,128,.24);--inset:#2C2C2E;--press:#3A3A3C;--barbg:rgba(28,28,30,.72);
--blue:#0A84FF;--red:#FF453A;--orange:#FF9F0A;--green:#30D158;--gray:#98989D;--warn:rgba(255,159,10,.16)}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--label);font:17px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans",sans-serif;-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit}
#bar{position:fixed;z-index:10;top:0;left:0;right:0;padding:var(--safe-t) env(safe-area-inset-right,0px) 0 env(safe-area-inset-left,0px);border-bottom:.5px solid transparent;transition:background-color .2s,border-color .2s}
#bar span{display:block;height:44px;line-height:44px;text-align:center;font-size:17px;font-weight:600;opacity:0;transition:opacity .2s}
#bar.on{background:var(--barbg);-webkit-backdrop-filter:saturate(180%) blur(20px);backdrop-filter:saturate(180%) blur(20px);border-bottom-color:var(--sep)}
#bar.on span{opacity:1}
main{max-width:640px;margin:0 auto;padding:calc(44px + var(--safe-t)) max(16px,env(safe-area-inset-right,0px)) calc(36px + var(--safe-b)) max(16px,env(safe-area-inset-left,0px))}
h1{font-size:34px;line-height:41px;font-weight:700;letter-spacing:.01em;margin:0 0 18px}
h2{font-size:13px;line-height:18px;font-weight:400;color:var(--sub);margin:30px 16px 7px}
.card{background:var(--card);border-radius:12px;overflow:hidden}
#sub{display:flex;align-items:center;justify-content:center;height:50px;border-radius:12px;background:var(--blue);color:#fff;font-size:17px;font-weight:600;text-decoration:none}
#sub:active{opacity:.7}
#copy{display:block;margin:8px auto 0;padding:6px 14px;border:0;border-radius:8px;background:none;color:var(--blue);font-size:15px;cursor:pointer}
#copy:active{background:var(--press)}
.tip{margin:4px 16px 0;font-size:13px;line-height:1.4;color:var(--sub);text-align:center}
.empty{margin:0;padding:14px 16px;color:var(--sub)}
.node{position:relative;display:flex;align-items:center;gap:12px;width:100%;min-height:64px;padding:11px 16px;border:0;background:none;text-align:left;cursor:pointer}
.node+.node::before{content:"";position:absolute;top:0;left:32px;right:0;height:.5px;background:var(--sep)}
.kbar{flex:none;align-self:stretch;width:4px;border-radius:2px;background:var(--c)}
.k-due,.st-apply{--c:var(--red)}.k-exam,.st-exam{--c:var(--orange)}.k-res,.k-enr{--c:var(--green)}.k-open{--c:var(--blue)}.k-oth,.st-other{--c:var(--gray)}
.mid{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ev{font-size:16px;font-weight:600}
.who{font-size:14px;line-height:1.3;color:var(--sub);overflow-wrap:anywhere}
.end{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:5px}
.dt{font-size:15px;font-variant-numeric:tabular-nums;white-space:nowrap}
.pill{flex:none;padding:0 8px;border-radius:10px;background:var(--fill);color:var(--sub);font-size:12px;font-weight:600;line-height:20px;white-space:nowrap;font-variant-numeric:tabular-nums}
.pill.soon{background:var(--red);color:#fff}
summary{position:relative;display:flex;align-items:center;gap:10px;min-height:44px;padding:11px 16px;list-style:none;cursor:pointer}
summary::-webkit-details-marker{display:none}
#list summary::before{content:"";position:absolute;top:0;right:0;left:var(--in,16px);height:.5px;background:var(--sep)}
#list>.school:first-child>summary::before,#list .more>summary::before{display:none}
.node:active,summary:active{background:var(--press)}
.chev{flex:none;width:8px;height:13px;background:var(--ter);-webkit-mask:${CHEV} center/contain no-repeat;mask:${CHEV} center/contain no-repeat;transition:transform .2s ease}
details[open]>summary>.chev{transform:rotate(90deg)}
details[open]>summary~*{animation:reveal .2s ease-out}
@keyframes reveal{from{opacity:0;transform:translateY(-4px)}}
@media (prefers-reduced-motion:reduce){.chev,#bar,#bar span{transition:none}details[open]>summary~*{animation:none}}
.name{flex:1;min-width:0;overflow-wrap:anywhere}
.hint{flex:none;font-size:15px;color:var(--sub)}.hint.soon{color:var(--red)}
.school>summary{font-size:17px}
.sel{scroll-margin-top:calc(52px + var(--safe-t))}
.sel>summary{--in:32px;padding-left:32px;font-size:16px}.sel>summary .name{font-weight:600}
.gone>summary{--in:32px;padding-left:32px;font-size:15px;color:var(--sub)}
.gone .sel>summary{--in:44px;padding-left:44px}
.row>summary{--in:50px;padding-left:32px;align-items:flex-start}
.gone .row>summary{--in:62px;padding-left:44px}
.dot{flex:none;width:8px;height:8px;margin-top:7px;border-radius:50%;background:var(--c)}
.row>summary>.pill{margin-top:1px}.row>summary>.chev{margin-top:4px}
.stage{font-size:16px}
.when{font-size:14px;color:var(--sub);font-variant-numeric:tabular-nums}.when.tbd{color:var(--orange)}
.major{font-size:13px;color:var(--sub)}
.body{padding:0 16px 14px 50px}.gone .body{padding-left:62px}
.txt p{margin:0 0 8px;font-size:15px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
.txt .warn{padding:8px 10px;border-radius:10px;background:var(--warn)}
.txt .sec{margin-top:12px;font-size:13px;color:var(--sub)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:10px 0;padding:10px 12px;border-radius:10px;background:var(--inset);font-size:14px}
dt{color:var(--sub)}dd{margin:0;overflow-wrap:anywhere}
.more{margin:8px 0;border-radius:10px;background:var(--inset);overflow:hidden}
.more>summary{min-height:0;padding:10px 12px;font-size:15px;color:var(--blue)}
.more>.txt{padding:2px 12px 4px}
.pdf{display:inline-block;margin-top:6px;padding:4px 0;font-size:15px;color:var(--blue);text-decoration:none;overflow-wrap:anywhere}.pdf:active{opacity:.5}
.past>summary,.past>summary .when,.past>summary .hint{color:var(--sub)}
.past>summary .dot{background:var(--ter)}
.past>summary .pill{background:var(--fill);color:var(--sub)}
footer{margin:28px 16px 0;font-size:12px;line-height:1.5;color:var(--sub);text-align:center}
`;
function html(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#F2F2F7" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="招生日程"><meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<title>招生日程</title><style>${CSS}</style></head>
<body>
<div id="bar" aria-hidden="true"><span>招生日程</span></div>
<main>
<h1 id="h1">招生日程</h1>
<a id="sub" href="calendar.ics">订阅日历</a>
<button id="copy" type="button">复制地址</button>
<p class="tip">iPhone 点「订阅日历」即可；Google 日历请复制地址，在网页版「通过网址添加」。</p>
<h2>接下来</h2><div id="up" class="card"></div>
<h2>全部学校</h2><div id="list" class="card"></div>
<footer id="sync"></footer>
</main>
<script id="data" type="application/json">${json}</script>
<script>(${client.toString()})();</script>
</body></html>
`;
}

// ---------- 主屏幕图标：180×180 PNG，蓝色底 + 白色日历图形（运行时画，不依赖外部文件） ----------
function iconPNG() {
  const S = 180, N = 4, BG = [0, 122, 255], FG = [255, 255, 255];
  const rr = (x, y, x0, y0, x1, y1, r) => { if (x < x0 || x > x1 || y < y0 || y > y1) return false; const cx = Math.max(x0 + r, Math.min(x1 - r, x)), cy = Math.max(y0 + r, Math.min(y1 - r, y)); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
  const rings = [60, 108];
  const white = (x, y) => {
    for (const rx of rings) { if (rr(x, y, rx, 32, rx + 12, 60, 6)) return true; if (rr(x, y, rx - 5, 27, rx + 17, 65, 11)) return false; }   // 吊环，周围留一圈底色
    if (!rr(x, y, 36, 46, 144, 146, 18)) return false;                       // 日历本体
    if (y >= 76 && y < 82) return false;                                      // 表头分隔线
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if (rr(x, y, 51 + i * 22, 92 + j * 18, 63 + i * 22, 104 + j * 18, 3)) return false;   // 日期格
    return true;
  };
  const raw = Buffer.alloc(S * (1 + S * 3));
  for (let y = 0; y < S; y++) { raw[y * (1 + S * 3)] = 0; for (let x = 0; x < S; x++) {
    let w = 0; for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) if (white(x + (a + .5) / N, y + (b + .5) / N)) w++;
    const f = w / (N * N), o = y * (1 + S * 3) + 1 + x * 3; for (let c = 0; c < 3; c++) raw[o + c] = Math.round(BG[c] * (1 - f) + FG[c] * f); } }
  const T = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = buf => { let c = ~0; for (const x of buf) c = T[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const chunk = (type, d) => { const td = Buffer.concat([Buffer.from(type, 'ascii'), d]), out = Buffer.alloc(8 + td.length); out.writeUInt32BE(d.length, 0); td.copy(out, 4); out.writeUInt32BE(crc(td), 4 + td.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- 主流程 ----------
(async () => {
  const local = process.argv[2];
  const records = local ? JSON.parse(fs.readFileSync(local, 'utf8')) : await fetchRecords();
  const { schools, nodes } = organize(records);
  if (!nodes.length) throw new Error('没有生成任何事件，不覆盖已发布的页面');
  const now = new Date();
  const data = {
    synced: now.toISOString(),
    schools: schools.map(sc => ({ name: sc.name, sels: sc.sels.map(s => ({ id: s.id, name: s.name, rows: s.rows.map(r => ({ kind: r.kind, stage: r.stage, major: r.major, start: r.start, end: r.end, time: r.time, rule2: r.rule2, unverified: r.unverified, brief: r.brief, detail: r.detail, quota: r.quota, result: r.result, enroll: r.enroll, pdf: r.pdf })) })) })),
    nodes: nodes.map(n => ({ sel: n.sel, k: n.k, d: n.d, e: n.e, t: n.t, title: n.title })),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.html'), html(data));
  fs.writeFileSync(path.join(OUT, 'calendar.ics'), ics(nodes, now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  fs.writeFileSync(path.join(OUT, 'apple-touch-icon.png'), iconPNG());
  const by = {}; for (const n of nodes) by[n.k] = (by[n.k] || 0) + 1;
  console.log(JSON.stringify({ 行数: records.length, 学校: schools.length, 选拔: schools.reduce((a, s) => a + s.sels.length, 0), 事件: nodes.length, 分类: by }));
})().catch(e => { console.error('生成失败：' + e.message); process.exit(1); });
