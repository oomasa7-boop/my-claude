// ルール入りの配布用ファイル(1ファイルで動くHTML)を作る。社内のルールを含むので、出力先はリポジトリの外にする
// 実行: node payroll/build.js ルールファイル.json 出力先フォルダ
const fs = require('fs'), path = require('path');
const [, , rulesFile, out] = process.argv;
if (!rulesFile || !out) { console.error('使い方: node payroll/build.js ルールファイル.json 出力先フォルダ'); process.exit(1); }
if (!path.relative(path.join(__dirname, '..'), path.resolve(out)).startsWith('..')) { console.error('出力先は、リポジトリの外にしてください'); process.exit(1); }
const months = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
// ルールだけを取り出す(バックアップを渡されても、スタッフの名前や金額は入れない)
const data = Object.fromEntries(Object.entries(months).map(([k, m]) => [k, { rules: m.rules, rows: [] }]));
const json = JSON.stringify(data).replace(/</g, '\\u003c');
const pages = [['index.html', '管理用_給料計算.html'], ['staff.html', 'スタッフ用_わたしの給料.html'], ['check.html', '管理用_二重チェック.html']];
for (const [page, name] of pages) {
  const html = fs.readFileSync(path.join(__dirname, page), 'utf8')
    .replace(/<link rel="stylesheet" href="(.+?)">/g, (_, f) => `<style>${fs.readFileSync(path.join(__dirname, f), 'utf8')}</style>`)
    .replace(/<script src="(.+?)"><\/script>/g, (_, f) => `<script>${fs.readFileSync(path.join(__dirname, f), 'utf8')}</script>`)
    .replace('<script>', () => `<script>window.PAYROLL_DATA=${json}</script>\n<script>`);
  fs.writeFileSync(path.join(out, name), pages.reduce((h, [from, to]) => h.replaceAll(`href="${from}"`, `href="${to}"`), html));
}
