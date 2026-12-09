// 由 n8n/gen.cjs 生成，勿在 n8n 里手改；规则改 lib/schedule.cjs。
// 招生日程的共用规则：「飞书行 → 网页数据」「飞书行 → ics」。GitHub 构建（build.cjs）、Cloudflare Worker（worker/）和旧的 n8n「招生日程实时读取」用同一份代码。
// 纯 JavaScript，不依赖 require / Buffer，可以原样放进 n8n 的 Code 节点（由 n8n/gen.cjs 拼接生成）。
// 改这里的规则后：cd worker && npx wrangler deploy；旧的 n8n 工作流若还要保持一致，再 node n8n/gen.cjs 并更新到 n8n 的 Code 节点。
function scheduleLib() {
  // ---------- 读飞书（只读）：get(path, qs) 由调用方提供，返回接口的 data ----------
  async function fetchRecords(get, wikiToken, tableName) {
    const all = async p => { const out = []; let pt = ''; for (let i = 0; i < 200; i++) { const d = await get(p, Object.assign({ page_size: 100 }, pt ? { page_token: pt } : {})); out.push(...(d.items || [])); if (!d.has_more) break; pt = d.page_token; } return out; };
    const app = (await get('/wiki/v2/spaces/get_node', { token: wikiToken })).node.obj_token;
    const tables = await all('/bitable/v1/apps/' + app + '/tables');
    const t = tables.find(x => x.name === tableName); if (!t) throw new Error('找不到表「' + tableName + '」');
    return all('/bitable/v1/apps/' + app + '/tables/' + t.table_id + '/records');
  }

  // ---------- 工具 ----------
  const utf8 = s => { const b = []; for (const ch of s) { let c = ch.codePointAt(0); if (c >= 0xD800 && c <= 0xDFFF) c = 0xFFFD;   // 落单代理项按 Node 的做法换成 U+FFFD
    if (c < 0x80) b.push(c); else if (c < 0x800) b.push(0xC0 | c >> 6, 0x80 | c & 63);
    else if (c < 0x10000) b.push(0xE0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    else b.push(0xF0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63); } return b; };
  const byteLen = ch => { const c = ch.codePointAt(0); return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; };
  function sha1hex(str) {
    const m = utf8(str), ml = m.length; m.push(0x80); while (m.length % 64 !== 56) m.push(0);
    const bits = ml * 8; m.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
    let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0; const w = new Array(80);
    const rotl = (x, n) => (x << n) | (x >>> (32 - n));
    for (let i = 0; i < m.length; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = (m[i + 4 * t] << 24) | (m[i + 4 * t + 1] << 16) | (m[i + 4 * t + 2] << 8) | m[i + 4 * t + 3];
      for (let t = 16; t < 80; t++) w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let t = 0; t < 80; t++) {
        const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
        const k = t < 20 ? 0x5A827999 : t < 40 ? 0x6ED9EBA1 : t < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
        const tmp = (rotl(a, 5) + f + e + k + w[t]) | 0; e = d; d = c; c = rotl(b, 30); b = a; a = tmp;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    return [h0, h1, h2, h3, h4].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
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
  const uid = (...parts) => sha1hex(parts.join('|')).slice(0, 24) + '@adm-schedule';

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

  // ---------- 网页数据（网页里 <script id="data"> 和 Worker /data 的内容） ----------
  function pageData(records, now) {
    const { schools, nodes } = organize(records);
    if (!nodes.length) throw new Error('没有生成任何事件');
    const data = {
      synced: now.toISOString(),
      schools: schools.map(sc => ({ name: sc.name, sels: sc.sels.map(s => ({ id: s.id, name: s.name, rows: s.rows.map(r => ({ kind: r.kind, stage: r.stage, major: r.major, start: r.start, end: r.end, time: r.time, rule2: r.rule2, unverified: r.unverified, brief: r.brief, detail: r.detail, quota: r.quota, result: r.result, enroll: r.enroll, pdf: r.pdf })) })) })),
      nodes: nodes.map(n => ({ sel: n.sel, k: n.k, d: n.d, e: n.e, t: n.t, title: n.title })),
    };
    return { data, nodes, schools };
  }
  const stampOf = now => now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

  // ---------- 日历 ----------
  function ics(nodes, stamp) {
    const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const fold = line => { const out = []; let cur = '', len = 0; for (const ch of line) { const b = byteLen(ch); if (len + b > 73) { out.push(cur); cur = ' '; len = 1; } cur += ch; len += b; } out.push(cur); return out.join('\r\n'); };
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

  return { fetchRecords, organize, pageData, ics, stampOf, sha1hex };
}

// ---------- n8n「招生日程实时读取」：Code 节点「生成」的运行部分（规则全在上面的 scheduleLib） ----------
// 只读：只调用飞书 GET 接口。wiki 节点和表名来自上游「配置」节点，令牌来自「飞书令牌」节点（凭证在 n8n 里，不在这里）。
const L = scheduleLib();
const cfg = $('配置').first().json;
const token = $('飞书令牌').first().json.tenant_access_token;
if (!token) throw new Error('没有取到飞书令牌');
const BASE = 'https://open.larksuite.com/open-apis';
const get = async (p, qs) => {
  const r = await this.helpers.httpRequest({ method: 'GET', url: BASE + p, qs, headers: { Authorization: 'Bearer ' + token }, json: true });
  if (r.code !== 0) throw new Error('飞书接口失败 ' + p.split('/').slice(-1)[0] + '：' + r.code + ' ' + r.msg);
  return r.data;
};
const records = await L.fetchRecords(get, cfg.wiki, cfg.table);
const now = new Date();
const { data, nodes } = L.pageData(records, now);
let wantIcs = false;
try { wantIcs = $('读取 calendar.ics').isExecuted; } catch (e) { wantIcs = false; }
if (wantIcs) return [{ json: { contentType: 'text/calendar; charset=utf-8', body: L.ics(nodes, L.stampOf(now)), events: nodes.length } }];
data.synced_at = data.synced;
data.live = true;
return [{ json: { contentType: 'application/json; charset=utf-8', body: JSON.stringify(data), events: nodes.length } }];
