/** @OnlyCurrentDoc このスプレッドシートだけを読み書きする */
// 三重チェック用。Googleスプレッドシートの「拡張機能 → Apps Script」に貼って使う(①本人 ②店長 ③会社 を照らし合わせる)
// 外からは送るだけで、保存した内容を読み出す入口は作らない。合言葉(TOKENS)は公開しない
const TOKENS = { 本人: '', 店長: '', 会社: '' };

const LOG = '記録', LOG_HEAD = ['受信日時', 'だれから', '月', '店舗', '名前', '別名', 'ランク', '役職', '指名売上', 'フリー売上', '店販', 'ライフカルテ', '休日売上', '店の売上', '遅刻', '早退', '欠勤', '家族手当', '旅行積立', '調整給', '給料'];
const TEXTS = ['store', 'name', 'alias', 'rank', 'role'], NUMS = ['nom', 'free', 'retail', 'lifeSales', 'holidaySales', 'roleSales', 'late', 'early', 'absent', 'family', 'trip', 'adj', 'total'];
const LABEL = { rank: 'ランク', role: '役職', nom: '指名売上', free: 'フリー売上', retail: '店販', lifeSales: 'ライフカルテ', holidaySales: '休日売上', roleSales: '店の売上', late: '遅刻', early: '早退', absent: '欠勤', family: '家族手当', trip: '旅行積立', adj: '調整給' };
const FROM_SALES = ['rank', 'role', 'nom', 'free', 'retail', 'holidaySales', 'roleSales']; // 会社用(③)は売上から分かる項目だけを比べる
const COUNTS = ['late', 'early', 'absent'];
const CHECK_HEAD = ['店舗', '名前', '①本人', '②店長', '③会社', '結果', '違うところ', '①を送った日時'];

// 送られた文字を整える。式として動く文字は先頭に置かせない
function cleanText(v) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().replace(/^[=+\-@'\s]+/, '').slice(0, 60); }
function nameKey(v) { return String(v).normalize('NFKC').replace(/ヶ/g, 'ケ').replace(/\s/g, '').toLowerCase(); }

function readPayload(text, tokens) {
  if (!text || text.length > 200000) throw new Error('送られた内容が正しくありません');
  let p;
  try { p = JSON.parse(text); } catch (e) { throw new Error('送られた内容が正しくありません'); }
  const from = Object.keys(tokens).find(k => tokens[k] && p && tokens[k] === p.token);
  if (!from) throw new Error('送る権限がありません。もらったリンクで開き直してください');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(p.month)) throw new Error('月が正しくありません');
  if (!Array.isArray(p.rows) || !p.rows.length || p.rows.length > (from === '本人' ? 1 : 200)) throw new Error('人数が正しくありません');
  return p.rows.map(r => {
    const out = { from, month: p.month };
    for (const k of TEXTS) out[k] = cleanText(r && r[k]);
    for (const k of NUMS) { const n = Number((r && r[k]) || 0); if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new Error('金額が正しくありません'); out[k] = n; }
    if (!out.store || !out.name) throw new Error('店舗と名前を入れてください');
    return out;
  });
}

// 記録 → 照合の表。同じ人が何回も送ったら、最後の分を使う
function compare(records, month) {
  const latest = { 本人: new Map(), 店長: new Map(), 会社: new Map() };
  for (const r of records) if (r.month === month && latest[r.from]) latest[r.from].set(`${nameKey(r.store)}/${nameKey(r.name)}`, r);
  const people = new Map(), names = r => [r.name, ...String(r.alias || '').split(/[、,]/)].map(nameKey).filter(Boolean);
  for (const from of ['店長', '会社']) for (const [k, r] of latest[from]) people.set(k, { ...people.get(k), store: r.store, name: r.name, [from]: r });
  const lost = [];
  for (const r of latest.本人.values()) {
    const first = nameKey(String(r.name).trim().split(/\s+/)[0]), hit = [...people.values()].filter(p => nameKey(p.store) === nameKey(r.store) && [p.店長, p.会社].some(q => q && names(q).some(n => n === nameKey(r.name) || n === first)));
    if (hit.length === 1 && !hit[0].本人) hit[0].本人 = r;
    else lost.push({ store: r.store, name: r.name, 本人: r, why: !hit.length ? '名前が②③にありません。店舗と名前を確かめてください' : hit.length > 1 ? '同じ名前の人が2人以上います' : '同じ人が別の名前で2回送っています' });
  }
  const show = (k, v) => TEXTS.includes(k) ? v || 'なし' : COUNTS.includes(k) ? `${v}回` : `${Number(v).toLocaleString('ja-JP')}円`;
  const diff = (a, b, marks, keys) => a && b ? keys.filter(k => k === 'rank' || k === 'role' ? nameKey(a[k]) !== nameKey(b[k]) : a[k] !== b[k]).map(k => `${LABEL[k]}(${marks[0]}${show(k, a[k])} ${marks[1]}${show(k, b[k])})`) : [];
  const keys = c => c && c.lifeSales ? [...FROM_SALES, 'lifeSales'] : FROM_SALES; // ライフカルテは、③に入っているときだけ比べる
  return [...people.values(), ...lost].map(p => {
    const { 本人: a, 店長: b, 会社: c } = p;
    const diffs = [...diff(a, b, '①②', Object.keys(LABEL)), ...diff(b, c, '②③', keys(c)), ...(!b ? diff(a, c, '①③', keys(c)) : [])];
    if (a && b && a.total !== b.total && !diffs.length) diffs.push('計算ルールの版が違うかもしれません。画面を開き直して送り直してください');
    const wait = [['本人', a], ['店長', b], ['会社', c]].filter(x => !x[1]).map(x => x[0]);
    const result = p.why || diffs.length ? '⚠️ 確認' : wait.length ? `⏳ ${wait.join('・')}待ち` : '✅ 一致';
    const note = !p.why && !diffs.length && b && c && b.total !== c.total ? ['③は、遅刻・ライフカルテ・手当などを入れる前の金額です'] : [];
    return [p.store, p.name, a ? a.total : '', b ? b.total : '', c ? c.total : '', result, [...(p.why ? [p.why] : []), ...diffs, ...note].join('\n'), a ? a.at || '' : ''];
  }).sort((x, y) => String(x[0]).localeCompare(String(y[0]), 'ja') || (y[5][0] === '⚠') - (x[5][0] === '⚠') || String(x[1]).localeCompare(String(y[1]), 'ja'));
}

function sheetOf(name, head) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let s = book.getSheetByName(name);
  if (!s) { s = book.insertSheet(name); s.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold'); s.setFrozenRows(1); }
  return s;
}
function readLog(s) {
  const last = s.getLastRow();
  if (last < 2) return [];
  const keys = ['at', 'from', 'month', ...TEXTS, ...NUMS];
  return s.getRange(2, 1, last - 1, keys.length).getValues().map(v => Object.fromEntries(keys.map((k, i) => [k, NUMS.includes(k) ? Number(v[i]) || 0 : String(v[i])])));
}
function save(rows, at) {
  const s = sheetOf(LOG, LOG_HEAD), top = s.getLastRow() + 1;
  if (top + rows.length > 50000) throw new Error('記録がいっぱいです。会社に知らせてください');
  s.getRange(top, 1, rows.length, 3 + TEXTS.length).setNumberFormat('@'); // 「2026-12」や名前を、日付や数字に変えられないようにする
  s.getRange(top, 4 + TEXTS.length, rows.length, NUMS.length).setNumberFormat('#,##0');
  s.getRange(top, 1, rows.length, LOG_HEAD.length).setValues(rows.map(r => [at, r.from, r.month, ...TEXTS.map(k => r[k]), ...NUMS.map(k => r[k])]));
  refresh(rows[0].month);
}
function refresh(month) {
  const table = compare(readLog(sheetOf(LOG, LOG_HEAD)), month), s = sheetOf(`照合 ${month}`, CHECK_HEAD);
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, CHECK_HEAD.length).clearContent();
  if (!table.length) return;
  s.getRange(2, 1, table.length, 2).setNumberFormat('@');
  s.getRange(2, 3, table.length, 3).setNumberFormat('#,##0');
  s.getRange(2, 6, table.length, 3).setNumberFormat('@');
  s.getRange(2, 1, table.length, CHECK_HEAD.length).setValues(table);
}
function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  try {
    const rows = readPayload(e && e.postData && e.postData.contents, TOKENS);
    lock.waitLock(20000);
    save(rows, Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss'));
    out = { ok: true, count: rows.length };
  } catch (err) { out = { ok: false, error: String((err && err.message) || err) }; }
  finally { try { lock.releaseLock(); } catch (x) {} }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
// 最初の1回だけ、Apps Scriptの画面で実行して許可する
function setup() { sheetOf(LOG, LOG_HEAD); }

if (typeof module !== 'undefined') module.exports = { readPayload, compare, doPost, TOKENS, LOG };
