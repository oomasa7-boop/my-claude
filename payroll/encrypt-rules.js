// 公開用に、給与ルールを暗号化して payroll/rules.enc に、ルールと名簿を店長専用の鍵で暗号化して payroll/manager.enc に書き出す
// 鍵、ルールファイル、名簿はリポジトリに入れない。同じ鍵を使えば、配ったリンクはそのまま使える
// 実行: node payroll/encrypt-rules.js ルール.json スタッフ用の鍵ファイル [名簿.json 店長用の鍵ファイル]
const fs = require('fs'), path = require('path'), { encrypt, toLink, cleanStaff } = require('./shared.js');
const [, , rulesFile, keyFile, staffFile, managerKeyFile] = process.argv;
const stop = t => { console.error(t); process.exit(1); };
if (!rulesFile || !keyFile || (staffFile && !managerKeyFile)) stop('使い方: node payroll/encrypt-rules.js ルール.json スタッフ用の鍵ファイル [名簿.json 店長用の鍵ファイル]');
const readKey = f => { const k = fs.readFileSync(f, 'utf8').trim(); return /^[\w-]{16,}$/.test(k) ? k : stop('鍵は16文字以上の英数字にしてください'); };
const write = (name, text, key) => encrypt(text, key).then(t => fs.writeFileSync(path.join(__dirname, name), t + '\n'));
const link = toLink(JSON.parse(fs.readFileSync(rulesFile, 'utf8'))), key = readKey(keyFile);
write('rules.enc', link, key);
if (staffFile) {
  const managerKey = readKey(managerKeyFile);
  if (managerKey === key) stop('店長用の鍵は、スタッフ用と別にしてください');
  write('manager.enc', JSON.stringify({ link, staff: cleanStaff(JSON.parse(fs.readFileSync(staffFile, 'utf8'))) }), managerKey);
}
