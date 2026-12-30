// スタッフ用とチェック用で共通の処理(申告の文章、サロンボードCSVの読み取り)
(function (root) {
  const { parseNum } = typeof module !== 'undefined' ? require('./calc.js') : root.Payroll;
  const HEAD = '【給料の申告】';
  const LABELS = { month: '月', store: '店舗', name: '名前', rank: 'ランク', role: '役職', tax: '売上の税', nom: '指名技術売上', free: 'フリー技術売上', retail: '店販売上', roleSales: '店の技術売上',
    family: '家族手当', holidaySales: '休日の施術技術売上', life: 'ライフカルテ手当', adjName: '調整給の名目', adj: '調整給', absent: '欠勤', late: '遅刻', early: '早退', trip: '旅行積立', transit: '交通費', total: '給与合計' };
  const blankReport = () => Object.fromEntries(Object.keys(LABELS).map(k => [k, '']));

  const toReport = r => [HEAD, ...Object.entries(LABELS).filter(([k]) => r[k]).map(([k, l]) => `${l}: ${r[k]}`)].join('\n');
  function fromReports(text) { // LINEなどからまとめて貼り付けた文章 → 申告の一覧
    const keyOf = Object.fromEntries(Object.entries(LABELS).map(([k, l]) => [l, k]));
    return text.split(HEAD).slice(1).map(part => {
      const r = blankReport();
      for (const s of part.split(/\r?\n/)) {
        const m = s.match(/^\s*([^:：]+?)\s*[:：]\s*(.*?)\s*$/);
        if (m && keyOf[m[1]] && !r[keyOf[m[1]]]) r[keyOf[m[1]]] = m[2];
      }
      return r;
    });
  }

  // その月以前で、いちばん新しいルール
  function rulesFor(data, ym) { const k = Object.keys(data).filter(k => k <= ym).sort().pop(); return k ? data[k].rules : null; }

  function decode(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch { return new TextDecoder('shift_jis').decode(buf); }
  }
  function parseCsv(text) {
    text = text.replace(/^\ufeff/, '');
    const first = text.split('\n', 1)[0], sep = first.includes('\t') && !first.includes(',') ? '\t' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    if (q) throw new Error('CSVが途中で切れています');
    return rows.map(r => r.map(x => x.trim())).filter(r => r.some(Boolean));
  }

  const GUESS = {
    staff: [/^(主担当|担当)?スタッフ(名)?$/, /担当/, /スタッフ/], date: [/会計日/, /来店日/, /日付|年月日/],
    amount: [/^(税抜|税込)?(金額|売上)/, /金額|売上/], kind: [/区分|種別|カテゴリ|分類/], shimei: [/^指名(有無|区分)?$/, /指名(?!.*(金額|売上|料))/],
    nom: [/指名.*(技術|施術)?.*(売上|金額)/], free: [/(フリー|指名なし).*(売上|金額)/], retail: [/(店販|商品).*(売上|金額)/]
  };
  const guessCol = (head, key) => { for (const re of GUESS[key]) { const i = head.findIndex(h => re.test(h) && !(key === 'nom' && /指名なし|指名料/.test(h))); if (i >= 0) return i; } return -1; };
  function findHeader(rows) { // 見出しの前に題名の行が付くCSVにも対応
    const score = r => Object.keys(GUESS).filter(k => guessCol(r, k) >= 0).length;
    let best = 0;
    rows.slice(0, 15).forEach((r, i) => { if (score(r) > score(rows[best])) best = i; });
    return best;
  }
  const guessKind = v => /店販|商品|物販/.test(v) ? 'retail' : /^(技術|施術|メニュー|クーポン|オプション|指名料)/.test(v) ? 'tech' : '';
  const guessShimei = v => /フリー|無|なし|^0$|^×$/.test(v) ? 'free' : /指名|有|あり|^1$|^[○〇]$/.test(v) ? 'nom' : '';

  function money(v) { // 返金などのマイナスも読む
    const s = String(v ?? '').normalize('NFKC').replace(/[,\s円¥\\]/g, '');
    if (s === '') return 0;
    const m = s.match(/^(?:([-−▲△])?(\d+(?:\.\d+)?)|\((\d+(?:\.\d+)?)\))$/);
    return m ? (m[1] || m[3] ? -1 : 1) * Number(m[2] ?? m[3]) : NaN;
  }
  function monthOf(v) { const m = String(v).normalize('NFKC').match(/^(\d{4})\D?(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}` : null; }
  const nameKey = s => String(s).normalize('NFKC').replace(/\s/g, '');

  // map: { mode:'detail'|'summary', tax:'in'|'ex', staff,date,amount,kind,shimei,nom,free,retail(列番号,-1はなし), kinds:{値:分類}, shimeis:{値:分類} }
  function aggregate(rows, map, ym) {
    const by = {}, errors = []; let used = 0, otherMonth = 0;
    const bad = (i, t) => { if (errors.length < 5) errors.push(`データ${i + 1}行目: ${t}`); else if (errors.length === 5) errors.push('ほかにも読めない行があります'); };
    rows.forEach((r, i) => {
      if (map.date >= 0) {
        const m = monthOf(r[map.date] ?? '');
        if (!m) return bad(i, '日付が読めません');
        if (m !== ym) { otherMonth++; return; }
      }
      const name = r[map.staff] || '';
      const add = (key, v) => {
        const n = money(v);
        if (Number.isNaN(n)) return bad(i, '金額が読めません');
        if (!n) return;
        if (!name) return bad(i, 'スタッフ名が空です');
        (by[nameKey(name)] ??= { name, nom: 0, free: 0, retail: 0 })[key] += n;
      };
      used++;
      if (map.mode === 'summary') { for (const k of ['nom', 'free', 'retail']) if (map[k] >= 0) add(k, r[map[k]]); return; }
      const kind = map.kinds[r[map.kind] ?? ''];
      if (kind === 'skip') return;
      add(kind === 'retail' ? 'retail' : map.shimeis[r[map.shimei] ?? ''], r[map.amount]);
    });
    const ex = n => map.tax === 'in' ? Math.round(n * 10 / 11) : Math.round(n);
    for (const s of Object.values(by)) for (const k of ['nom', 'free', 'retail']) s[k] = ex(s[k]);
    return { by, errors, used, otherMonth };
  }

  const api = { HEAD, LABELS, blankReport, toReport, fromReports, rulesFor, decode, parseCsv, findHeader, guessCol, guessKind, guessShimei, aggregate, monthOf, nameKey, parseNum };
  if (typeof module !== 'undefined') module.exports = api; else root.Shared = api;
})(this);
