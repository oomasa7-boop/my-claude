// 公開用に、給与ルールを暗号化して payroll/rules.enc に、ルールと名簿を店長専用の鍵で暗号化して payroll/manager.enc に書き出す
// 鍵、ルールファイル、名簿はリポジトリに入れない。同じ鍵を使えば、配ったリンクはそのまま使える
// 実行: node payroll/encrypt-rules.js ルール.json スタッフ用の鍵ファイル [名簿.json 店長用の鍵ファイル [送り先.json]]
// 送り先.json は三重チェックの { to: メールアドレス, tokens: { 本人, 店長 }, stores: [店舗名] }
const fs = require('fs'), path = require('path'), { encrypt, toLink, cleanStaff } = require('./shared.js');
const [, , rulesFile, keyFile, staffFile, managerKeyFile, sendFile] = process.argv;
const stop = t => { console.error(t); process.exit(1); };
if (!rulesFile || !keyFile || (staffFile && !managerKeyFile)) stop('使い方: node payroll/encrypt-rules.js ルール.json スタッフ用の鍵ファイル [名簿.json 店長用の鍵ファイル [送り先.json]]');
const readKey = f => { const k = fs.readFileSync(f, 'utf8').trim(); return /^[\w-]{16,}$/.test(k) ? k : stop('鍵は16文字以上の英数字にしてください'); };
const write = (name, text, key) => encrypt(text, key).then(t => fs.writeFileSync(path.join(__dirname, name), t + '\n'));
const link = toLink(JSON.parse(fs.readFileSync(rulesFile, 'utf8'))), key = readKey(keyFile);
const to = sendFile && JSON.parse(fs.readFileSync(sendFile, 'utf8'));
if (to && (!/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(to.to) || new Set(['本人', '店長'].map(k => String(to.tokens?.[k] || '')).filter(t => t.length >= 24)).size !== 2)) stop('送り先のメールアドレスか合言葉が正しくありません');
const sendAs = kind => to ? { send: { to: to.to, token: to.tokens[kind], kind, ...(kind === '本人' ? { stores: to.stores } : {}) } } : {};
write('rules.enc', to ? JSON.stringify({ link, ...sendAs('本人') }) : link, key);
if (staffFile) {
  const managerKey = readKey(managerKeyFile);
  if (managerKey === key) stop('店長用の鍵は、スタッフ用と別にしてください');
  const staff = cleanStaff(JSON.parse(fs.readFileSync(staffFile, 'utf8')));
  write('manager.enc', JSON.stringify({ link, staff, ...sendAs('店長') }), managerKey);
}
