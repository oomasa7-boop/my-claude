// 三重チェック: ①本人と②店長から届いたメールを、③会社の計算と照らし合わせて、違うところを出す
// 実行: node payroll/check.js 送り先.json メール.json 会社.json
//   送り先.json: encrypt-rules.js と同じもの / メール.json: [{ at: 受信日時, body: 本文 }](古い順) / 会社.json: company.js が書き出したもの
// どのファイルも給料を含むので、リポジトリの外に置く
const zlib = require('zlib'), { PACK, parseCsv, whoIs } = require('./shared.js');
const TEXTS = ['store', 'name', 'rank', 'role'];
const LABEL = { rank: 'ランク', role: '役職', nom: '指名売上', free: 'フリー売上', retail: '店販', lifeSales: 'ライフカルテ', holidaySales: '休日売上', roleSales: '店の売上', late: '遅刻', early: '早退', absent: '欠勤', family: '家族手当', trip: '旅行積立', adj: '調整給' };
const FROM_SALES = ['rank', 'role', 'nom', 'free', 'retail', 'holidaySales', 'roleSales']; // 会社(③)は売上から分かる項目だけを比べる
const COUNTS = ['late', 'early', 'absent'];

const nameKey = v => String(v).normalize('NFKC').replace(/ヶ/g, 'ケ').replace(/髙/g, '高').replace(/\s/g, '').toLowerCase();

// メールの本文 → 送られた人の計算。途中で切れた文や、合言葉の違うものは受け取らない
function readMail(body, tokens) {
  const code = String(body).match(/\[\[([zj][\w\s>-]+)\]\]/)?.[1].replace(/[\s>]/g, '');
  if (!code) throw new Error('照らし合わせの文字がありません');
  let p;
  try { const b = Buffer.from(code.slice(1), 'base64url'); p = JSON.parse(code[0] === 'z' ? zlib.inflateSync(b, { maxOutputLength: 1e6 }) : b); } catch { throw new Error('照らし合わせの文字が途中で切れています'); }
  const [token, month, ...rows] = Array.isArray(p) ? p : [], from = ['本人', '店長'].find(k => tokens[k] && tokens[k] === token);
  if (!from) throw new Error('会社のリンクから送られたものではありません');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月が正しくありません');
  if (!rows.length || rows.length > (from === '本人' ? 1 : 200)) throw new Error('人数が正しくありません');
  const list = rows.map(r => {
    const out = { from, month };
    PACK.forEach((k, i) => {
      out[k] = TEXTS.includes(k) ? String(r?.[i] ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) : Number(r?.[i] || 0);
      if (!TEXTS.includes(k) && (!Number.isFinite(out[k]) || Math.abs(out[k]) > 1e9)) throw new Error('金額が正しくありません');
    });
    if (!out.store || !out.name) throw new Error('店舗か名前がありません');
    return out;
  });
  const stores = new Set(list.map(r => nameKey(r.store))).size; // このメールに入っている店舗の数
  return list.map(r => ({ ...r, stores }));
}

// タイムカードのフォームの回答(CSV) → その月の、人ごとの回数。同じ人が何回も答えたら、最後の分を使う
// 月の欄には年がないので、受信日時で見分ける。その月の20日より前の回答は、前の月の分とみなして使わない
function readCard(text, month, staff) {
  const [head, ...rows] = parseCsv(text), at = w => head.findIndex(h => h.trim().startsWith(w)), col = { time: at('タイムスタンプ'), month: at('集計対象月'), name: at('スタッフ名'), absent: at('欠勤'), late: at('遅刻'), early: at('早退') };
  if (Object.values(col).some(i => i < 0)) throw new Error('タイムカードの表の列が違います');
  const [y, m] = month.split('-').map(Number), from = new Date(y, m - 1, 20), to = new Date(y, m + 1, 15), plain = v => String(v || '').normalize('NFKC').replace(/\s/g, '');
  const when = r => { const t = String(r[col.time] || '').trim().match(/^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})$/); return t ? new Date(t[1], t[2] - 1, t[3], t[4], t[5], t[6]) : null; };
  const found = new Map(), lost = [];
  for (const [t, r] of rows.map(r => [when(r), r]).filter(([t, r]) => t && t >= from && t < to && parseInt(plain(r[col.month]), 10) === m).sort((a, b) => a[0] - b[0])) {
    const name = plain(r[col.name]), who = whoIs(staff, { id: '', name }), n = ['absent', 'late', 'early'].map(k => plain(r[col[k]])).map(v => (/^(なし)?$/.test(v) ? 0 : /^\d{1,2}(回|日)?$/.test(v) ? parseInt(v, 10) : NaN));
    if (!who) lost.push(`${name}(名簿にない)`);
    else if (n.some(Number.isNaN)) lost.push(`${name}(回数が読めない)`);
    else if (who.skip !== 'yes') found.set(who, { absent: n[0], late: n[1], early: n[2] });
  }
  return { found, lost, wait: staff.filter(p => p.skip !== 'yes' && !found.has(p)) };
}

// 2店舗で働く人は、店長2人のメールに分かれて届く。所属店舗の分(役職手当の元になる店の売上がある)と、もう1つの店舗の分を足す
// 給料の合計は足せないので空にして、売上と回数で比べる
function joinStores(list) {
  const full = list.filter(r => r.roleSales).pop(), part = list.filter(r => r.role && !r.roleSales && r.stores > 1).pop();
  if (!full || !part || full.stores > 1) return list[list.length - 1];
  const sum = k => (full[k] || 0) + (part[k] || 0), max = k => Math.max(full[k] || 0, part[k] || 0);
  return { ...full, ...Object.fromEntries(['nom', 'free', 'retail', 'lifeSales', 'holidaySales'].map(k => [k, sum(k)])), ...Object.fromEntries(COUNTS.map(k => [k, max(k)])), total: null };
}

// 本人のメールの月は、送った日で決まる。前の版の画面はルールが始まる前の月をまちがえて次の月にしていたので、受信日時(ISO形式)より先の月なら直す
function fixMonth(r, at) {
  if (r.from !== '本人' || !/^\d{4}-\d{2}-\d{2}T/.test(at)) return r;
  const d = new Date(new Date(at).getTime() + 9 * 3600e3); // 日本時間
  if (d.getUTCDate() < 25) d.setUTCDate(0);
  const month = d.toISOString().slice(0, 7);
  return r.month > month ? { ...r, month } : r;
}

// 記録 → 照合の表。同じ人が何回も送ったら、最後の分を使う
function compare(records, month) {
  const latest = { 本人: new Map(), 店長: new Map(), 会社: new Map() };
  const bosses = new Map();
  for (const r of records) if (r.month === month && latest[r.from]) {
    const k = `${nameKey(r.store)}/${nameKey(r.name)}`;
    if (r.from === '店長') { bosses.set(k, [...(bosses.get(k) || []), r]); latest.店長.set(k, joinStores(bosses.get(k))); } else latest[r.from].set(k, r);
  }
  const people = new Map(), names = r => [r.name, ...String(r.alias || '').split(/[、,]/)].map(nameKey).filter(Boolean);
  for (const from of ['店長', '会社']) for (const [k, r] of latest[from]) people.set(k, { ...people.get(k), store: r.store, name: r.name, [from]: r });
  const lost = [];
  for (const r of latest.本人.values()) {
    const key = nameKey(r.name), first = nameKey(String(r.name).trim().split(/\s+/)[0]), wide = s => /[^\x00-\x7f]/.test(s);
    const find = f => [...people.values()].filter(p => nameKey(p.store) === nameKey(r.store) && [p.店長, p.会社].some(q => q && names(q).some(f)));
    let hit = find(n => n === key || n === first);
    if (!hit.length && wide(key)) hit = find(n => n.startsWith(key) || (n.length > 1 && wide(n) && key.startsWith(n))); // 名字だけや、空白のない本名でも見つける
    if (hit.length === 1 && !hit[0].本人) hit[0].本人 = r;
    else lost.push({ store: r.store, name: r.name, 本人: r, why: !hit.length ? '名前が②③にありません。店舗と名前を確かめてください' : hit.length > 1 ? '同じ名前の人が2人以上います' : '同じ人が別の名前で2回送っています' });
  }
  const show = (k, v) => TEXTS.includes(k) ? v || 'なし' : COUNTS.includes(k) ? `${v}回` : `${Number(v).toLocaleString('ja-JP')}円`;
  const diff = (a, b, marks, keys) => a && b ? keys.filter(k => k === 'rank' || k === 'role' ? nameKey(a[k]) !== nameKey(b[k]) : a[k] !== b[k]).map(k => `${LABEL[k]}(${marks[0]}${show(k, a[k])} ${marks[1]}${show(k, b[k])})`) : [];
  const keys = c => [...FROM_SALES, ...(c?.life ? ['lifeSales'] : []), ...(c?.card ? COUNTS : [])]; // ライフカルテと遅刻・早退・欠勤は、③でも読み込んだときだけ比べる
  return [...people.values(), ...lost].map(p => {
    const { 本人: a, 店長: b, 会社: c } = p;
    const diffs = [...diff(a, b, '①②', Object.keys(LABEL)), ...diff(b, c, '②③', keys(c)), ...(!b ? diff(a, c, '①③', keys(c)) : [])];
    if (a && b && b.total !== null && a.total !== b.total && !diffs.length) diffs.push('計算ルールの版が違うかもしれません。画面を開き直して送り直してください');
    const wait = [['本人', a], ['店長', b], ['会社', c]].filter(x => !x[1]).map(x => x[0]);
    if (c?.card === false) wait.push('タイムカードのフォーム');
    const result = p.why || diffs.length ? '⚠️ 確認' : wait.length ? `⏳ ${wait.join('・')}待ち` : '✅ 一致';
    const note = !p.why && !diffs.length && b && c && b.total !== null && b.total !== c.total ? ['③には、ライフカルテや手当など、会社で分からないものが入っていません'] : [];
    return [p.store, p.name, a ? a.total : '', b ? b.total ?? '2店舗分' : '', c ? c.total : '', result, [...(p.why ? [p.why] : []), ...diffs, ...note].join('\n'), a ? a.at || '' : ''];
  }).sort((x, y) => String(x[0]).localeCompare(String(y[0]), 'ja') || (y[5][0] === '⚠') - (x[5][0] === '⚠') || String(x[1]).localeCompare(String(y[1]), 'ja'));
}

module.exports = { readMail, readCard, fixMonth, compare };

if (require.main === module) {
  const fs = require('fs'), [sendFile, mailFile, companyFile] = process.argv.slice(2), read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!companyFile) { console.error('使い方: node payroll/check.js 送り先.json メール.json 会社.json'); process.exit(1); }
  const { tokens } = read(sendFile), company = read(companyFile), bad = [];
  const got = read(mailFile).flatMap(({ at, body }) => { try { return readMail(body, tokens).map(r => ({ ...fixMonth(r, at), at })); } catch (e) { bad.push(`${at}: ${e.message}`); return []; } });
  const table = compare([...got, ...company.rows.map(r => ({ ...r, from: '会社', month: company.month, life: company.life }))], company.month);
  console.log(['店舗', '名前', '①本人', '②店長', '③会社', '結果', '違うところ', '①の受信日時'].join(' | '));
  for (const r of table) console.log(r.map(x => String(x).replace(/\n/g, ' / ')).join(' | '));
  if (bad.length) console.log(`\n読めなかったメール\n${bad.join('\n')}`);
}
