// 公開用に、給与ルールを暗号化して payroll/rules.enc に書き出す。鍵とルールファイルはリポジトリに入れない
// 実行: node payroll/encrypt-rules.js ルールファイル.json 鍵ファイル (同じ鍵を使えば、配ったリンクはそのまま使える)
const fs = require('fs'), path = require('path'), { encrypt, toLink } = require('./shared.js');
const [, , rulesFile, keyFile] = process.argv;
if (!rulesFile || !keyFile) { console.error('使い方: node payroll/encrypt-rules.js ルールファイル.json 鍵ファイル'); process.exit(1); }
const key = fs.readFileSync(keyFile, 'utf8').trim();
if (!/^[\w-]{16,}$/.test(key)) { console.error('鍵は16文字以上の英数字にしてください'); process.exit(1); }
encrypt(toLink(JSON.parse(fs.readFileSync(rulesFile, 'utf8'))), key).then(t => fs.writeFileSync(path.join(__dirname, 'rules.enc'), t + '\n'));
