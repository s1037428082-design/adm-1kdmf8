// 从飞书「招生日程表」生成 public/index.html 和 public/calendar.ics（GitHub 每小时的备用快照）。只读，不写飞书。
// 凭证只从环境变量读取，不打印：LARK_APP_ID、LARK_APP_SECRET、LARK_WIKI_TOKEN。
// 「飞书行 → 网页数据 / ics」的规则在 lib/schedule.cjs，n8n「招生日程实时读取」用同一份（n8n/gen.cjs 生成其 Code 节点）。
// 网页打开时先显示这里嵌入的快照，再向 Cloudflare Worker（DATA）现场读取最新数据；日历订阅地址仍是 n8n（LIVE），不变。
// 用法：node build.cjs            （读飞书）
//       node build.cjs rows.json  （用本地保存的记录调试，不联网）
const fs = require('fs'), path = require('path');
const S = require('./lib/schedule.cjs');
const BASE = process.env.LARK_API_BASE || 'https://open.larksuite.com/open-apis';
const TABLE = process.env.LARK_TARGET_TABLE || '招生日程表';
const LIVE = process.env.LIVE_BASE || 'https://s1037428082.app.n8n.cloud/webhook/adm-1kdmf8/';   // n8n：只用于日历订阅 LIVE + 'calendar.ics'（订阅地址不变）
const DATA = process.env.DATA_URL || 'https://adm-mcp.adm-1kdmf8.workers.dev/data';   // Cloudflare Worker 只读端点（worker/），网页刷新用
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
async function fetchRecords() {
  const ID = process.env.LARK_APP_ID, SECRET = process.env.LARK_APP_SECRET, WIKI = process.env.LARK_WIKI_TOKEN;
  if (!ID || !SECRET || !WIKI) throw new Error('缺少环境变量 LARK_APP_ID / LARK_APP_SECRET / LARK_WIKI_TOKEN');
  const tk = await call('POST', '/auth/v3/tenant_access_token/internal', null, { app_id: ID, app_secret: SECRET });
  H = { Authorization: 'Bearer ' + tk.tenant_access_token };
  return S.fetchRecords((p, qs) => call('GET', p, qs), WIKI, TABLE);
}

// ---------- 网页 ----------
function client(LIVE, DATA) {
  var cur = JSON.parse(document.getElementById('data').textContent), live = false, loading = false;
  var today;
  var W = '日一二三四五六', KN = { open: '出愿开始', due: '出愿截止', exam: '考试', res: '合格发表', enr: '入学手续', oth: '其他' };
  function jst(ms) { return new Date(ms + 9 * 3600e3).toISOString(); }
  function dn(s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5; }
  function diff(s) { return dn(s) - dn(today); }
  function cd(s) { var n = diff(s); return n === 0 ? '今天' : n === 1 ? '明天' : n > 0 ? '还有 ' + n + ' 天' : '已过'; }
  function fd(s) { return (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)); }
  function wk(s) { return '周' + W[new Date(dn(s) * 864e5).getUTCDay()]; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function block(text) { var b = el('div', 'txt'); String(text).split('\n').forEach(function (l) { if (!l.trim()) return; b.appendChild(el('p', /^⚠/.test(l) ? 'warn' : /^【.*】$/.test(l) ? 'sec' : '', l)); }); return b; }
  function chev() { return el('span', 'chev'); }
  function last(n) { return n.e || n.d; }

  // 大标题滚出后，顶部显示居中小标题 + 毛玻璃
  var bar = document.getElementById('bar'), h1 = document.getElementById('h1');
  function onScroll() { bar.classList.toggle('on', h1.getBoundingClientRect().bottom <= bar.offsetHeight + 4); }
  addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll); onScroll();
  document.addEventListener('touchstart', function () {}, { passive: true });   // iOS Safari 需要它才显示 :active 按下效果

  // 订阅：主地址是 n8n 现场生成的日历；GitHub 上的 calendar.ics 保留作备用
  var liveHost = LIVE.replace(/^https?:\/\//, ''), dir = location.host + location.pathname.replace(/[^/]*$/, '');
  document.getElementById('sub').href = 'webcal://' + liveHost + 'calendar.ics';
  document.getElementById('bak').href = 'webcal://' + dir + 'calendar.ics';
  var cp = document.getElementById('copy');
  cp.onclick = function () { var u = 'https://' + liveHost + 'calendar.ics'; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { cp.textContent = '已复制'; }, function () { prompt('日历地址', u); }); };

  var up = document.getElementById('up'), list = document.getElementById('list');
  function render(D) {
    today = jst(Date.now()).slice(0, 10);
    var keep = {}; Array.prototype.forEach.call(list.querySelectorAll('details[open]'), function (d) { keep[d.getAttribute('data-k')] = 1; });
    var nodesBySel = {}; D.nodes.forEach(function (n) { (nodesBySel[n.sel] = nodesBySel[n.sel] || []).push(n); });
    up.textContent = ''; list.textContent = '';

    // 接下来
    var next = D.nodes.filter(function (n) { return last(n) >= today; }).slice(0, 10);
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
    function rowEl(r, key) {
      var past = r.end && r.end < today, det = el('details', 'row' + (past ? ' past' : '')); det.setAttribute('data-k', key);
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
      if (r.detail) { var more = el('details', 'more'), ms = el('summary'); more.setAttribute('data-k', key + '|m'); ms.appendChild(el('span', 'name', '详细说明')); ms.appendChild(chev()); more.appendChild(ms); more.appendChild(block(r.detail)); body.appendChild(more); }
      if (r.pdf) { var a = el('a', 'pdf', 'PDF · ' + r.pdf.text); a.href = r.pdf.link; a.target = '_blank'; a.rel = 'noopener'; body.appendChild(a); }
      det.appendChild(body); return det;
    }
    function selEl(s, key) {
      var ns = nodesBySel[s.id] || [], fut = ns.filter(function (n) { return last(n) >= today; });
      var past = ns.length > 0 && !fut.length, det = el('details', 'sel' + (past ? ' past' : '')); det.id = 's' + s.id; det.setAttribute('data-k', key);
      var sm = el('summary'); sm.appendChild(el('span', 'name', s.name));
      sm.appendChild(el('span', 'hint' + (fut[0] && diff(fut[0].d) <= 7 ? ' soon' : ''), past ? '已结束' : fut[0] ? KN[fut[0].k] + ' ' + fd(fut[0].d) : '待确认'));
      sm.appendChild(chev()); det.appendChild(sm); s.rows.forEach(function (r, i) { det.appendChild(rowEl(r, key + '|' + i)); });
      return { el: det, past: past, next: fut[0] ? fut[0].d : '9999' };
    }
    D.schools.forEach(function (sc) {
      var ck = 'c|' + sc.name, det = el('details', 'school'), items = sc.sels.map(function (s) { return selEl(s, ck + '|' + s.name); }), live = items.filter(function (x) { return !x.past; }), gone = items.filter(function (x) { return x.past; });
      det.setAttribute('data-k', ck);
      live.sort(function (a, b) { return a.next.localeCompare(b.next); });
      var sm = el('summary'); sm.appendChild(el('span', 'name', sc.name)); sm.appendChild(el('span', 'hint', live.length ? live.length + ' 个选拔' : '已结束')); sm.appendChild(chev()); det.appendChild(sm);
      live.forEach(function (x) { det.appendChild(x.el); });
      if (gone.length) { var g = el('details', 'gone'), gs = el('summary'); g.setAttribute('data-k', ck + '|gone'); gs.appendChild(el('span', 'name', '已结束（' + gone.length + '）')); gs.appendChild(chev()); g.appendChild(gs); gone.forEach(function (x) { g.appendChild(x.el); }); det.appendChild(g); }
      if (!live.length) det.classList.add('past');
      list.appendChild(det);
    });
    Array.prototype.forEach.call(list.querySelectorAll('details'), function (d) { if (keep[d.getAttribute('data-k')]) d.open = true; });   // 刷新后保持展开状态
    status();
  }

  // 同步状态：实时 · 16:52 ／ 离线数据，更新于 16:00
  function status() {
    var j = jst(Date.parse(cur.synced)), t = (j.slice(0, 10) === today ? '' : fd(j.slice(0, 10)) + ' ') + j.slice(11, 16);
    var s = live ? '实时 · ' + t : '离线数据，更新于 ' + t + (loading ? ' · 正在读取最新…' : '');
    document.getElementById('state').textContent = s;
    document.getElementById('state').className = live ? 'ok' : '';
    document.getElementById('sync').textContent = '最后同步时间：' + s + '（日本时间）· 日历事件 ' + cur.nodes.length + ' 个';
  }

  // 现场读取 Worker 只读端点：8 秒没响应或失败就保留现有数据
  var pending = null, lastTry = 0;
  function load() {
    if (pending) return pending;
    lastTry = Date.now(); loading = true; status();
    var ctl = window.AbortController ? new AbortController() : null, timer;
    var timeout = new Promise(function (_, no) { timer = setTimeout(function () { if (ctl) ctl.abort(); no(new Error('timeout')); }, 8000); });
    var req = fetch(DATA, { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (D) { if (!D || !D.synced || !D.schools || !D.nodes || !D.nodes.length) throw new Error('bad data'); return D; });
    pending = Promise.race([req, timeout]).then(function (D) { cur = D; live = true; loading = false; render(D); },
      function () { live = false; loading = false; status(); })
      .then(function () { clearTimeout(timer); pending = null; });
    return pending;
  }
  render(cur);
  load();
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - lastTry > 2000) load(); });
  addEventListener('pageshow', function (e) { if (e.persisted) load(); });

  // 下拉刷新（iOS 风格转圈）
  var ptr = document.getElementById('ptr'), main = document.querySelector('main'), spokes = [], TH = 70, HOLD = 52;
  var wheel = ptr.firstElementChild;
  for (var i = 0; i < 8; i++) { var sp = el('i'); sp.style.transform = 'rotate(' + i * 45 + 'deg) translateY(-8px)'; sp.style.opacity = 1 - ((8 - i) % 8) * .1; wheel.appendChild(sp); spokes.push(sp); }   // 顺时针转，尾巴逐渐变淡
  var y0 = null, pull = 0, busy = false;
  function place(p, anim) {
    main.style.transition = ptr.style.transition = anim ? 'transform .3s ease, opacity .3s ease' : 'none';
    main.style.transform = p ? 'translateY(' + p + 'px)' : '';
    ptr.style.opacity = p ? Math.min(1, p / 30) : 0;
    ptr.style.transform = 'translateY(' + Math.min(p, HOLD) / 2 + 'px)';
    if (!busy) { var k = Math.min(8, Math.ceil(p / TH * 8)); spokes.forEach(function (s, i) { s.style.visibility = i < k ? 'visible' : 'hidden'; }); }
  }
  document.addEventListener('touchstart', function (e) { y0 = !busy && scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null; pull = 0; }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (y0 == null) return; var dy = e.touches[0].clientY - y0;
    if (dy <= 0) { if (pull) place(0); pull = 0; return; }
    if (scrollY > 0) { y0 = null; return; }
    e.preventDefault(); pull = Math.min(130, dy * .5); place(pull);
  }, { passive: false });
  document.addEventListener('touchend', function () {
    if (y0 == null) return; y0 = null;
    if (pull < TH) { place(0, true); pull = 0; return; }
    busy = true; ptr.classList.add('spin'); spokes.forEach(function (s) { s.style.visibility = 'visible'; }); place(HOLD, true);
    var t0 = Date.now();
    load().then(function () { setTimeout(function () { busy = false; ptr.classList.remove('spin'); place(0, true); pull = 0; }, Math.max(0, 500 - (Date.now() - t0))); });
  });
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
body{margin:0;overscroll-behavior-y:none;background:var(--bg);color:var(--label);font:17px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Hiragino Sans",sans-serif;-webkit-font-smoothing:antialiased}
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
#state{margin:-12px 0 16px;font-size:13px;line-height:18px;color:var(--sub);font-variant-numeric:tabular-nums}
#state.ok::before{content:"";display:inline-block;width:7px;height:7px;margin-right:6px;border-radius:50%;background:var(--green);vertical-align:1px}
#ptr{position:fixed;z-index:5;left:50%;top:calc(var(--safe-t) + 30px);width:28px;height:28px;margin-left:-14px;opacity:0;pointer-events:none}
#ptr b{position:absolute;inset:0}
#ptr i{position:absolute;left:12.75px;top:10.5px;width:2.5px;height:7px;border-radius:1.25px;background:var(--sub)}
#ptr.spin b{animation:ptr .8s steps(8) infinite}
@keyframes ptr{to{transform:rotate(360deg)}}
.tip a{color:var(--blue);text-decoration:none}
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
<link rel="preconnect" href="${new URL(DATA).origin}" crossorigin>
<title>招生日程</title><style>${CSS}</style></head>
<body>
<div id="bar" aria-hidden="true"><span>招生日程</span></div>
<div id="ptr" aria-hidden="true"><b></b></div>
<main>
<h1 id="h1">招生日程</h1>
<p id="state" role="status"></p>
<a id="sub" href="calendar.ics">订阅日历</a>
<button id="copy" type="button">复制地址</button>
<p class="tip">iPhone 点「订阅日历」即可（日历由 n8n 现场读取飞书生成）；Google 日历请复制地址，在网页版「通过网址添加」。</p>
<p class="tip">GitHub 每小时生成的<a id="bak" href="calendar.ics">备用日历</a>仍保留，n8n 不可用时可改订它。</p>
<h2>接下来</h2><div id="up" class="card"></div>
<h2>全部学校</h2><div id="list" class="card"></div>
<footer id="sync"></footer>
</main>
<script id="data" type="application/json">${json}</script>
<script>(${client.toString()})(${JSON.stringify(LIVE)}, ${JSON.stringify(DATA)});</script>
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
  const now = new Date();
  const { data, nodes, schools } = S.pageData(records, now);   // 没有事件会报错，不覆盖已发布的页面
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.html'), html(data));
  fs.writeFileSync(path.join(OUT, 'calendar.ics'), S.ics(nodes, S.stampOf(now)));
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  fs.writeFileSync(path.join(OUT, 'apple-touch-icon.png'), iconPNG());
  const by = {}; for (const n of nodes) by[n.k] = (by[n.k] || 0) + 1;
  console.log(JSON.stringify({ 行数: records.length, 学校: schools.length, 选拔: schools.reduce((a, s) => a + s.sels.length, 0), 事件: nodes.length, 分类: by }));
})().catch(e => { console.error('生成失败：' + e.message); process.exit(1); });
