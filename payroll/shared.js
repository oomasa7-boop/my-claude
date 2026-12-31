// スタッフ用とチェック用で共通の処理(申告の文章、サロンボードCSVの読み取り)
(function (root) {
  const { parseNum } = typeof module !== 'undefined' ? require('./calc.js') : root.Payroll;
  const HEAD = '【給料の申告】';
  const LABELS = { month: '月', store: '店舗', name: '名前', rank: 'ランク', role: '役職', tax: '売上の税', nom: '指名技術売上', free: 'フリー技術売上', retail: '店販売上', roleSales: '店の技術売上',
    family: '家族手当', holidaySales: '休日の施術技術売上', lifeSales: 'ライフカルテの売上', adjName: '調整給の名目', adj: '調整給', absent: '欠勤', late: '遅刻', early: '早退', trip: '旅行積立', total: '給与合計' };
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
    text = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
    const first = text.split('\n', 1)[0], sep = first.includes('\t') && !first.includes(',') ? '\t' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else if (c === '"' && cell === '') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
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
  const nameKey = s => String(s).normalize('NFKC').replace(/\s/g, '').toLowerCase();

  // サロンボードの「スタイリスト別」CSV(金額は税込)。この形でなければ null
  // 技術売上 = 技術+オプション(指名料)。フリー = 総売上−指名売上。店販は指名・フリーの合計
  const SB = ['スタイリスト名', '総売上_内訳_技術', '総売上_内訳_店販', '総売上_内訳_オプション', '指名売上_内訳_技術', '指名売上_内訳_オプション'];
  const SB_FREE = 'フリー', SB_TOTAL = '店舗全体';
  function fromSalonBoard(rows) {
    const at = rows.findIndex(r => SB.every(h => r.includes(h)));
    if (at < 0) return null;
    const col = SB.map(h => rows[at].indexOf(h));
    const list = rows.slice(at + 1).map(r => {
      const [tech, retail, opt, nomTech, nomOpt] = col.slice(1).map(i => r[i] === undefined || r[i] === '' ? NaN : money(r[i]));
      if ([tech, retail, opt, nomTech, nomOpt].some(Number.isNaN)) throw new Error(`「${r[col[0]] || '名前なし'}」の行の金額が読めません`);
      return { name: r[col[0]], nom: nomTech + nomOpt, free: tech + opt - nomTech - nomOpt, retail };
    });
    const total = list.find(s => s.name === SB_TOTAL), staff = list.filter(s => s.name !== SB_TOTAL);
    if (!total) throw new Error(`「${SB_TOTAL}」の行がありません。CSVが途中で切れていないか確認してください`);
    for (const k of ['nom', 'free', 'retail']) if (staff.reduce((n, s) => n + s[k], 0) !== total[k]) throw new Error(`スタッフの合計が「${SB_TOTAL}」と合いません。CSVを取り直してください`);
    // 「名前 休日30%」「名前(休日)」などの行は、その人の休日の施術技術売上としてまとめる(店販は本人の店販に足す)
    const merged = [];
    const get = name => { let s = merged.find(x => nameKey(x.name) === nameKey(name)); if (!s) merged.push(s = { name, nom: 0, free: 0, retail: 0, holidaySales: 0 }); return s; };
    for (const s of staff) {
      const h = s.name.normalize('NFKC').match(/^(.+?)[\s(\[【・_\-]*休日/), to = get(h ? h[1] : s.name);
      to.retail += s.retail;
      if (h) to.holidaySales += s.nom + s.free; else { to.nom += s.nom; to.free += s.free; }
    }
    return { staff: merged, storeTech: total.nom + total.free };
  }

  // スタッフ用: サロンボードの数字をそのまま写したもの → 指名・フリーの技術売上(オプションは技術に含める)
  // 戻り値は { nom, free } か { error } か { missing }(まだ入力の途中)
  function fromCopied({ allTech, allOpt, nomTech, nomOpt }) {
    const [at, ao, nt, no] = [allTech, allOpt, nomTech, nomOpt].map(parseNum);
    if ([at, ao, nt, no].some(Number.isNaN)) return { error: '売上は0以上の数字で入力してください' };
    if (at === null || nt === null) return { missing: true };
    if (nt > at || (no || 0) > (ao || 0)) return { error: '指名売上が総売上より大きくなっています。写した数字を確認してください' };
    return { nom: nt + (no || 0), free: at + (ao || 0) - nt - (no || 0) };
  }

  // 行の名前か、覚えた別名(「、」区切り)のどれかがCSVの名前と同じか
  const isNamed = (row, name) => [row.name, ...String(row.alias || '').split(/[、,]/)].some(n => n.trim() && nameKey(n) === nameKey(name));

  // 複数店舗で働く人の行をまとめる。multi が 'yes' の行(所属店舗)に、同じ名前の行の売上・回数・手当を足す
  // 役職と店の技術売上は所属店舗のものだけを使う。戻り値は rows と同じ並びで、まとめられた側は into に所属店舗の行番号が入る
  const SUM = ['nom', 'free', 'retail', 'holidaySales', 'family', 'lifeSales', 'adj', 'absent', 'late', 'early', 'trip'];
  function combine(rows) {
    return rows.map((r, i) => {
      const group = r.name ? rows.map((x, n) => n).filter(n => nameKey(rows[n].name) === nameKey(r.name)) : [i];
      const home = group.find(n => rows[n].multi === 'yes');
      if (home === undefined || group.length < 2) return { row: r, into: null };
      if (home !== i) return { row: r, into: home };
      const all = group.map(n => rows[n]), row = { ...r, store: [r.store, ...all.filter(x => x !== r).map(x => x.store)].filter(Boolean).join('・') };
      for (const k of SUM) {
        const vals = all.map(x => x[k] || '').filter(Boolean), nums = vals.map(parseNum), bad = nums.findIndex(Number.isNaN);
        row[k] = bad >= 0 ? vals[bad] : vals.length ? String(nums.reduce((a, b) => a + b, 0)) : '';
      }
      return { row, into: null };
    });
  }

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

  // 専用リンク: ルールを URL の # の後ろに付けて渡す(# の後ろは、ページを開くときにサーバーへ送られない)
  const toLink = months => '#rules=' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(Object.fromEntries(Object.entries(months).map(([k, m]) => [k, m.rules])))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function fromLink(hash) { // 読めなければ null
    const m = String(hash).match(/^#rules=([\w-]+)$/);
    if (!m) return null;
    try {
      const o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
      const ok = Object.entries(o).every(([k, r]) => /^\d{4}-\d{2}$/.test(k) && ['ranks', 'nom', 'retail', 'roles'].every(l => Array.isArray(r?.[l]) && r[l].length));
      return ok && Object.keys(o).length ? Object.fromEntries(Object.entries(o).map(([k, rules]) => [k, { rules, rows: [] }])) : null;
    } catch { return null; }
  }

  const api = { toLink, fromLink, HEAD, LABELS, blankReport, toReport, fromReports, rulesFor, decode, parseCsv, findHeader, guessCol, guessKind, guessShimei, aggregate, fromSalonBoard, combine, isNamed, fromCopied, SB_FREE, monthOf, nameKey, parseNum };
  if (typeof module !== 'undefined') module.exports = api;
  else {
    root.Shared = api;
    // 専用リンクで一度開けば、その端末ではルールを覚えておく
    const KEY = 'payroll.rules', linked = fromLink(location.hash);
    try {
      if (linked) localStorage.setItem(KEY, toLink(linked));
      root.PAYROLL_LINK = linked || fromLink(localStorage.getItem(KEY));
    } catch { root.PAYROLL_LINK = linked; }
  }
})(this);
