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
