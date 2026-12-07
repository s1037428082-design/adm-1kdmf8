// 生成 n8n Code 节点「生成」的完整代码：lib/schedule.cjs（共用规则）+ n8n/glue.js（读飞书、选输出）。
// 用法：node n8n/gen.cjs   → 写出 n8n/live-code.js 并打印 sha256，便于和 n8n 里的节点核对。
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const lib = fs.readFileSync(path.join(__dirname, '..', 'lib', 'schedule.cjs'), 'utf8').replace(/\r\n/g, '\n');
const glue = fs.readFileSync(path.join(__dirname, 'glue.js'), 'utf8').replace(/\r\n/g, '\n');
const code = '// 由 n8n/gen.cjs 生成，勿在 n8n 里手改；规则改 lib/schedule.cjs。\n' + lib.replace(/^if \(typeof module.*\n?$/m, '') + '\n' + glue;
fs.writeFileSync(path.join(__dirname, 'live-code.js'), code);
console.log('n8n/live-code.js', code.length, 'chars, sha256', crypto.createHash('sha256').update(code).digest('hex'));
