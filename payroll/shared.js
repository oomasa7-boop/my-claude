// スタッフ用と店長用の画面で共通の処理(サロンボードCSVの読み取り、給与ルールの受け渡し)
(function (root) {
  const { parseNum } = typeof module !== 'undefined' ? require('./calc.js') : root.Payroll;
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

  function money(v) { // 返金などのマイナスも読む
    const s = String(v ?? '').normalize('NFKC').replace(/[,\s円¥\\]/g, '');
    if (s === '') return 0;
    const m = s.match(/^(?:([-−▲△])?(\d+(?:\.\d+)?)|\((\d+(?:\.\d+)?)\))$/);
    return m ? (m[1] || m[3] ? -1 : 1) * Number(m[2] ?? m[3]) : NaN;
  }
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

  // サロンボードの売上集計の画面をコピーした文字 → { csv, month }。区切り(タブ・改行・空白)は端末で違うので、名前のあとに続く13個の数字で読む
  const SB_COLS = ['総売上', '総売上_内訳_技術', '総売上_内訳_店販', '総売上_内訳_オプション', '客単価', '総客数', '総客数_内訳_新規', '総客数_内訳_再来', '指名売上', '指名売上_内訳_技術', '指名売上_内訳_店販', '指名売上_内訳_オプション', '指名数'];
  function fromPasted(text) {
    text = String(text).replace(/\r\n?/g, '\n');
    if (SB.every(h => text.includes(h))) return { csv: text, month: '' }; // CSVの中身をそのまま貼ったとき
    const plain = text.normalize('NFKC'), p = plain.match(/(20\d{2})年(\d{1,2})月(\d{1,2})日[^\d\n]*[~〜][^\d]*(20\d{2})年(\d{1,2})月(\d{1,2})日/);
    if (p && (p[1] !== p[4] || p[2] !== p[5])) throw new Error('集計期間が2つの月にまたがっています。1日から月末までにしてください');
    const head = plain.lastIndexOf('スタイリスト名'), num = '[-−▲△]?\\d[\\d,]*(?:\\.\\d+)?\\s*(?:円|人|名|件|回)?';
    const tail = new RegExp(`(?:^|\\s)((?:${num}(?:\\s+|$|(?<=[円人名件回])))+)$`), list = [];
    let name = '', nums = [];
    const flush = () => {
      if (!nums.length) return;
      if (!name || nums.length !== SB_COLS.length) throw new Error(`「${name || '名前なし'}」の数字が${nums.length}個でした(${SB_COLS.length}個必要です)。表の右端まで全部コピーしてください`);
      const v = nums.map(money), row = Object.fromEntries(SB_COLS.map((c, i) => [c, v[i]]));
      for (const k of ['総売上', '指名売上']) if (row[k] !== ['技術', '店販', 'オプション'].reduce((n, x) => n + row[`${k}_内訳_${x}`], 0)) throw new Error(`「${name}」の${k}と内訳が合いません。表を全部コピーし直してください`);
      list.push([name, ...v]); nums = [];
    };
    for (let cell of plain.slice(Math.max(head, 0)).split(/[\t\n]/)) {
      cell = cell.trim();
      if (!cell) continue;
      const m = cell.match(tail), label = (m ? cell.slice(0, m.index) : cell).replace(/\((?:スタイリスト|アシスタント)\)/g, '').trim();
      if (label) { flush(); if (list.at(-1)?.[0] === SB_TOTAL) break; name = label; }
      if (m) nums.push(...m[1].match(new RegExp(num, 'g')).map(x => x.replace(/[人名件回]/, '').trim()));
    }
    flush();
    if (!list.length) throw new Error('売上の表が見つかりません。サロンボードの「売上集計」のページを全部コピーしてください');
    const q = s => `"${String(s).replace(/"/g, '""')}"`;
    return { csv: [['スタイリスト名', ...SB_COLS], ...list].map(r => r.map(q).join(',')).join('\n'), month: p ? `${p[1]}-${p[2].padStart(2, '0')}` : '' };
  }

  // スタッフ用: サロンボードの数字をそのまま写したもの → 指名・フリーの技術売上(オプションは技術に含める)
  // 戻り値は { nom, free } か { error } か { missing }(まだ入力の途中)
  function fromCopied({ allTech, nomTech, nomOpt }) {
    const [at, nt, no] = [allTech, nomTech, nomOpt].map(parseNum); // オプションは、すべて指名の分とみなす
    if ([at, nt, no].some(Number.isNaN)) return { error: '売上は0以上の数字で入力してください' };
    if (at === null || nt === null) return { missing: true };
    if (nt > at) return { error: '指名売上が総売上より大きくなっています。写した数字を確認してください' };
    return { nom: nt + (no || 0), free: at - nt };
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

  // 給料を出している月: 25日以降は今月、それより前は先月
  function workMonth(d = new Date()) {
    const m = new Date(d.getFullYear(), d.getMonth() - (d.getDate() < 25 ? 1 : 0), 1);
    return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
  }

  // 端末に残っている行を、名簿に合わせる。名簿が前と変わった人だけを直すので、画面で選び直したランクや役職は、名簿が変わらない限り残る
  // 行の base に、最後に合わせた名簿の内容を覚える。戻り値は、直したところの説明
  function align(rows, people, blankRow) {
    const notes = [], same = (a, b) => nameKey(a) === nameKey(b), SALES = ['nom', 'free', 'retail', 'holidaySales'];
    for (const p of people.filter(p => p.skip !== 'yes' && p.rank)) {
      const mine = rows.filter(r => r.name && same(r.store, p.store) && matches(p, r.name));
      let r = mine.find(r => same(r.name, p.name)) || mine[0];
      if (p.multi === 'yes') { // 2店舗で働く人: ほかの店舗の行は、売上を足すだけの行にする。別の表示名で入っていた行も、名前をそろえて1人にまとめる
        const other = rows.filter(x => x.name && !same(x.store, p.store) && matches(p, x.name)), near = rows.findLastIndex(x => same(x.store, p.store) && SALES.some(k => x[k]));
        for (const x of [...mine, ...other]) if (!same(x.name, p.name)) {
          notes.push(`${x.name}${x.store ? `(${x.store})` : ''}を${p.name}にまとめました`);
          x.alias = [x.alias, x.name].filter(Boolean).join('、');
          if (r && x !== r && mine.includes(x)) { // 同じ店舗に別々の名前で2行あった: 売上や回数を足して1行にする
            for (const k of SUM) { const v = [r[k], x[k]].filter(Boolean); if (v.length) r[k] = v.find(n => Number.isNaN(parseNum(n))) ?? String(v.reduce((n, a) => n + parseNum(a), 0)); }
            r.roleSales ||= x.roleSales; r.alias = [r.alias, x.alias].filter(Boolean).join('、');
            rows.splice(rows.indexOf(x), 1);
          } else x.name = p.name;
        }
        for (const x of other) {
          if (x.multi === 'yes') notes.push(`${p.name}の所属店舗 ${x.store}→${p.store}${p.role ? `(${p.role})` : ''}`);
          x.multi = x.role = '';
        }
        // 所属店舗の売上がもう入っていれば、売上0円で足す(CSVに名前がなかった人なので)
        if (!r && (other.length || near >= 0)) {
          if (!other.length) notes.push(`${p.name}${p.role ? `(${p.role})` : ''}を${p.store}に追加`);
          r = { ...blankRow(), store: p.store, name: p.name, rank: p.rank, role: p.role, alias: p.alias, ...(near >= 0 ? { nom: '0', free: '0', retail: '0', roleSales: rows[near].roleSales } : {}) };
          rows.push(r);
        }
      }
      const base = [p.rank, p.role, p.multi, p.family].join('|');
      if (!r || r.base === base) continue;
      for (const [k, label] of [['rank', 'ランク'], ['role', '役職']]) if (r[k] !== p[k]) { if (r[k] || k === 'role') notes.push(`${p.name}の${label} ${r[k] || 'なし'}→${p[k] || 'なし'}`); r[k] = p[k]; }
      if (p.multi === 'yes') r.multi = 'yes'; // 画面で「合算する」を選んだ分は消さない
      if (p.family) r.family = p.family;
      r.base = base;
    }
    // 名簿の人だけを計算する店舗で、前の版が入れた対象外の人(ランクなし)を外す。画面で足してランクを選んだ人は残る
    const out = rows.filter(r => r.name && !r.rank && SALES.some(k => r[k]) && skipOf(people, r.store, r.name) === 'other' && !people.some(p => p.multi === 'yes' && matches(p, r.name)));
    for (const r of out) rows.splice(rows.indexOf(r), 1);
    if (out.length) notes.push(`計算に入れない人を外しました(${out.map(r => r.name).join('、')})`);
    return notes;
  }
  // 同じ店舗の人を続けて並べる(店舗も人も、入れた順のまま)
  const byStore = rows => [...new Set(rows.map(r => nameKey(r.store)))].flatMap(s => rows.filter(r => nameKey(r.store) === s));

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

  // 短いリンク(#k=鍵): 公開しているのは暗号化したルールだけ。鍵を知っている人だけが読める
  const aesKey = async key => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function encrypt(text, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(key), new TextEncoder().encode(text)));
    return btoa(String.fromCharCode(...iv, ...data));
  }
  async function decrypt(b64, key) {
    const b = Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0));
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await aesKey(key), b.slice(12)));
  }

  // 店長用の名簿 [{ store, name, rank, role, alias, multi, skip, was, only, family, apart }]。形が違えば空にする
  // skip が 'yes' の人(業務委託など)は計算に入れない。multi が 'yes' の人は、ほかの店舗の売上も所属店舗に合算する。was は店舗名を直したときの前の名前
  // apart が 'yes' の人の売上は、店の売上で決まる役職手当のもとに入れない
  const cleanStaff = list => Array.isArray(list) ? list.filter(s => s && s.name && s.store).map(s => Object.fromEntries(['store', 'name', 'rank', 'role', 'alias', 'multi', 'skip', 'was', 'only', 'family', 'apart'].map(k => [k, String(s[k] ?? '')]))) : [];
  // 名簿の人とCSVの名前が合うか。名字だけの登録なら「名字 名前」とも合う
  const small = s => String(s).normalize('NFKC').replace(/ヶ/g, 'ケ').trim();
  const names = p => [p.name, ...String(p.alias || '').split(/[、,]/)].map(n => nameKey(small(n))).filter(Boolean);
  const matches = (p, name) => names(p).some(n => n === nameKey(small(name)) || n === nameKey(small(name).split(/\s+/)[0]));
  // 計算に入れない人か。店舗と名前が合えば 'yes'、名簿の人だけを計算する店舗(only)の名簿にいない人なら 'other'、名前が似ているだけなら 'ask'
  // ライフカルテの「EC用スタッフ別売上」をコピーした文字 → { month, open, all, list: [{ id, name, shop, amount(税抜・値引き後) }] }。ほかの表なら null
  const EC = ['スタッフのログインID', 'スタッフ名', '店舗コード', '店舗名', '注文数', '商品代金(税抜)', '利用ポイント(税抜)', '利用クーポン(税抜)', 'キャンペーン適用(税抜)', 'ポイント、クーポン利用/キャンペーン適用後商品金額(税抜き)', '送料(税抜)', '代引手数料(税抜)', '消費税', '合計金額'].map(h => nameKey(h));
  function fromLifekarte(text, today = new Date()) {
    const plain = String(text).normalize('NFKC');
    if (!plain.includes('スタッフのログインID') && !plain.includes('EC用スタッフ別売上')) return null;
    const cells = plain.split(/[\t\r\n]/).map(c => c.trim()).filter(Boolean), at = cells.findIndex(c => nameKey(c) === EC[0]);
    if (at < 0) throw new Error('ライフカルテの売上が0件でした。店舗と注文日を選んで、検索してからコピーしてください');
    if (EC.some((h, i) => nameKey(cells[at + i] || '') !== h)) throw new Error('ライフカルテの表の列が足りません。「表示設定」で全部の列を出してからコピーしてください');
    const list = [], num = c => /^-?\d[\d,]*$/.test(c || '') ? Number(c.replace(/,/g, '')) : NaN;
    for (let i = at + EC.length; i < cells.length && !/^全\s*\d+\s*件/.test(cells[i]); i += EC.length) {
      const r = cells.slice(i, i + EC.length), n = r.slice(4).map(num);
      if (r.length < EC.length || !/^\d+$/.test(r[2]) || n.some(Number.isNaN) || n[5] + n[6] + n[7] + n[8] !== n[9]) throw new Error(`ライフカルテの「${r[1] || '名前なし'}」の行を読めませんでした。表を全部コピーし直してください`);
      list.push({ id: r[0], name: r[1], shop: r[3], amount: n[1] });
    }
    const count = plain.match(/全\s*(\d+)\s*件中/);
    if (!list.length || (count && +count[1] !== list.length)) throw new Error(`ライフカルテは${count ? count[1] : 0}件あるのに、${list.length}件しか読めませんでした。「表示件数」を増やして、全部コピーしてください`);
    // 注文日: 1日からその月の中まで。終わりの日が空なら、まだその月のうちだけ使える
    const p = plain.match(/注文日\s*(\d{4})\/(\d{2})\/(\d{2})\s*[~〜]\s*(?:(\d{4})\/(\d{2})\/(\d{2}))?/), last = p && new Date(+p[1], +p[2], 0).getDate();
    if (p) {
      const now = today.getFullYear() === +p[1] && today.getMonth() + 1 === +p[2];
      if (p[3] !== '01' || (p[4] ? p[4] !== p[1] || p[5] !== p[2] : !now)) throw new Error('ライフカルテの注文日を、1日から月末までにして、検索し直してください');
    }
    return { month: p ? `${p[1]}-${p[2]}` : '', open: !!p && +p[6] !== last, all: new Set(list.map(x => x.shop)).size > 1, list };
  }
  // ライフカルテの店舗名(後ろに「店」や地名が付く)に当たる店舗。長く合うものを選ぶ
  const shopOf = (stores, shop) => [...stores].filter(s => s && nameKey(shop).startsWith(nameKey(s))).sort((a, b) => b.length - a.length)[0] || '';
  // 表示名・ログインID・名字で、だれの売上かを決める。1人に決まらなければ undefined
  function whoIs(people, { id, name }) {
    const key = s => nameKey(s).replace(/ヶ/g, 'ケ'), one = f => { const hit = people.filter(f); return hit.length === 1 ? hit[0] : undefined; };
    return one(p => matches(p, name) || names(p).includes(nameKey(id)))
      || one(p => names(p).some(n => n.length > 1 && /[^\x00-\x7f]/.test(n) && key(name).startsWith(key(n))));
  }
  // 役職手当のもとになる店の技術売上。店舗全体から、名簿で apart の人の分を引く
  const roleTech = (sb, people, store) => sb.staff.filter(s => people.some(p => p.apart === 'yes' && nameKey(p.store) === nameKey(store) && matches(p, s.name)))
    .reduce((n, s) => n - s.nom - s.free - s.holidaySales, sb.storeTech);
  function skipOf(staff, store, name) {
    const here = staff.filter(p => nameKey(p.store) === nameKey(store)), hit = here.find(p => matches(p, name));
    if (hit) return hit.skip === 'yes' ? 'yes' : '';
    if (here.some(p => p.only === 'yes')) return 'other';
    return staff.some(p => p.skip === 'yes' && names(p).some(n => nameKey(small(name)).startsWith(n))) ? 'ask' : '';
  }
  // CSVの名前から店舗を当てる。CSVの半分より多くがその店舗の人で、その店舗の人の半分以上がCSVにいるときだけ店舗名を返す
  // (2店舗で働く人がいるだけの、別の店舗のCSVを取り違えない)
  function guessStore(names, people) {
    const stores = new Map();
    for (const p of people) if (p.store && p.name) {
      const s = stores.get(nameKey(p.store)) || { store: p.store, who: new Map() };
      s.who.set(nameKey(p.name), p); stores.set(nameKey(p.store), s);
    }
    const hit = [...stores.values()].map(({ store, who }) => ({ store, all: who.size, n: names.filter(n => [...who.values()].some(p => isNamed(p, n))).length }))
      .filter(x => x.n * 2 > names.length && x.n * 2 >= x.all);
    return hit.length === 1 ? hit[0].store : '';
  }
  // CSVの名前が、いちばん多く名簿と合う店舗。2人以上、その店舗の半分以上が合い、次の店舗の2倍以上のときだけ返す(別の店舗に同じ名前の人がいるだけで決めない)
  function mostStore(names, people) {
    const n = new Map();
    for (const p of people) if (p.store && names.some(x => matches(p, x))) n.set(p.store, (n.get(p.store) || 0) + 1);
    const [a, b] = [...n].sort((x, y) => y[1] - x[1]);
    return a && a[1] >= 2 && a[1] >= 2 * (b?.[1] || 0) && a[1] * 2 >= people.filter(p => p.store === a[0]).length ? a[0] : '';
  }
  // 名簿のある店舗に、名簿になくランクもないまま入っている行(はじめての人か、別の店舗のCSVをまちがえて入れたときの人)
  const strays = (rows, people) => rows.filter(r => r.name && !r.rank && people.some(p => nameKey(p.store) === nameKey(r.store))
    && !people.some(p => (p.multi === 'yes' || nameKey(p.store) === nameKey(r.store)) && matches(p, r.name)));
  // 前の版が別の店舗のCSVを混ぜてしまった店舗から、その人たちを外す。同じ名前の人の売上も別の店舗の数字に変わっているので、その店舗の売上は消して入れ直してもらう
  // はじめての人がいるだけの店舗は変えない: 知らない人のほうが売上のある名簿の人より多いか、全員の技術売上が店の技術売上を超えるときだけ直す
  function unmix(rows, people) {
    const SALES = ['nom', 'free', 'retail', 'holidaySales'], num = (r, k) => parseNum(r[k]) || 0, fixed = [];
    for (const key of new Set(strays(rows, people).map(r => nameKey(r.store)))) {
      const here = rows.filter(r => nameKey(r.store) === key), odd = strays(here, people), rest = here.filter(r => !odd.includes(r));
      if (!odd.some(r => SALES.some(k => num(r, k)))) continue;
      const tech = here.reduce((n, r) => n + num(r, 'nom') + num(r, 'free'), 0), shop = Math.max(...here.map(r => num(r, 'roleSales')));
      if (odd.length <= rest.filter(r => SALES.some(k => num(r, k))).length && tech <= shop * 1.01) continue;
      for (const r of odd) rows.splice(rows.indexOf(r), 1);
      for (const r of rest) for (const k of [...SALES, 'roleSales']) r[k] = '';
      fixed.push({ store: here[0].store, names: odd.map(r => r.name) });
    }
    return fixed;
  }
  // サロンボードのファイル名の末尾はダウンロードした日時。15日までなら前の月、16日からはその月の売上とみなす
  function guessMonth(fileName) {
    const m = String(fileName).match(/(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{6}(?!\d)/);
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1], m[2] - 1 - (+m[3] <= 15 ? 1 : 0), 1));
    return d.toISOString().slice(0, 7);
  }

  // 三重チェック: 計算結果を、会社あてのメールにする。送り先と合言葉は、暗号化したファイルから読んだものだけを使う
  const PACK = ['store', 'name', 'rank', 'role', 'nom', 'free', 'retail', 'lifeSales', 'holidaySales', 'roleSales', 'late', 'early', 'absent', 'family', 'trip', 'adj', 'total'];
  async function mail(to, { month, rows, title, lines }) {
    let bytes = new TextEncoder().encode(JSON.stringify([to.token, month, ...rows.map(r => PACK.map(k => r[k] || ''))])), kind = 'j';
    if (typeof CompressionStream !== 'undefined') { // 人数が多くても、メールの文が長くなりすぎないように縮める
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); kind = 'z';
    }
    const code = kind + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const text = [...lines, '', '下の文字は照らし合わせに使います。消さずに送ってください。', `[[${code}]]`].join('\r\n'), e = encodeURIComponent, subject = `給料チェック ${title}`;
    return { text: `${subject}\n${text}`, app: `mailto:${to.to}?subject=${e(subject)}&body=${e(text)}`, web: `https://mail.google.com/mail/?view=cm&fs=1&to=${e(to.to)}&su=${e(subject)}&body=${e(text)}` };
  }
  // 「会社に送る」を、いまの数字に合わせる。make() はメールの中身か、まだ送れない理由(文字)を返す
  function mailer(to, { app, web, copy, info }, make) {
    let turn = 0, last = '', opened = false, why = '', text = '';
    const go = a => ev => {
      if (!a.getAttribute('href')) { ev.preventDefault(); info.textContent = why; return; }
      opened = true; info.textContent = '開いたメールの「送信」を押すと届きます。数字を直したときは、もう一度送ってください。';
    };
    app.onclick = go(app); web.onclick = go(web);
    copy.onclick = async () => {
      if (!text) { info.textContent = why; return; }
      try { await navigator.clipboard.writeText(text); opened = true; info.textContent = 'コピーしました。LINEなどに貼って、会社に送ってください。'; } catch { info.textContent = 'コピーできませんでした。Safariか Chromeで開いてください。'; }
    };
    return async () => {
      const got = make(), key = JSON.stringify(got);
      if (key === last) return;
      last = key;
      const my = ++turn;
      app.removeAttribute('href'); web.removeAttribute('href'); text = '';
      info.textContent = opened ? '数字が変わりました。もう一度送ってください。' : '';
      if (typeof got === 'string') { why = got; return; }
      why = '準備しています。もう一度押してください。';
      const m = await mail(to, got);
      if (my === turn) { app.href = m.app; web.href = m.web; text = m.text; }
    };
  }
  // 計算結果 → 送る1人分。売上は税抜。計算に使わない休日売上や店の売上は0にそろえる
  const report = (r, c) => ({ store: r.store, name: r.name, alias: r.alias || '', rank: r.rank, role: r.role || '', nom: c.nom, free: c.free, retail: c.retail, lifeSales: c.lifeSales,
    holidaySales: c.isComm ? 0 : c.holidaySales, roleSales: r.role ? c.roleSales : 0, ...Object.fromEntries(['late', 'early', 'absent'].map(k => [k, parseNum(r[k]) || 0])), family: c.family, trip: c.trip, adj: c.adj, total: c.total });

  const api = { PACK, mail, mailer, report, fromLifekarte, shopOf, whoIs, matches, skipOf, roleTech, cleanStaff, guessStore, mostStore, strays, unmix, align, byStore, workMonth, guessMonth, encrypt, decrypt, toLink, fromLink, rulesFor, decode, parseCsv, fromSalonBoard, combine, isNamed, fromCopied, fromPasted, SB_FREE, nameKey, parseNum };
  if (typeof module !== 'undefined') module.exports = api;
  else {
    root.Shared = api;
    // 専用リンクで一度開けば、その端末ではルールを覚えておく
    const KEY = 'payroll.rules', SEND = 'payroll.send', linked = fromLink(location.hash);
    try {
      if (linked) localStorage.setItem(KEY, toLink(linked));
      root.PAYROLL_LINK = linked || fromLink(localStorage.getItem(KEY));
    } catch { root.PAYROLL_LINK = linked; }
    // 鍵を覚えておき、開くたびに最新のルールを確かめる(変わったときだけ読み込み直す)
    const inUrl = location.hash.match(/^#k=([\w-]{16,})$/)?.[1];
    let k = inUrl;
    try { if (inUrl) localStorage.setItem('payroll.key', inUrl); else if (linked) localStorage.removeItem('payroll.key'); else k = localStorage.getItem('payroll.key'); } catch {}
    // 店長用の画面は、店長専用の鍵なら manager.enc(ルールと名簿)を読む。スタッフの鍵では名簿は読めない
    const STAFF = 'payroll.staff', open = f => fetch(f, { cache: 'no-store' }).then(r => { if (!r.ok) throw 0; return r.text(); }).then(t => decrypt(t, k));
    try { root.PAYROLL_STAFF = cleanStaff(JSON.parse(localStorage.getItem(STAFF))); } catch { root.PAYROLL_STAFF = []; }
    try { root.PAYROLL_SEND = JSON.parse(localStorage.getItem(SEND)); } catch {}
    const rulesOnly = () => open('rules.enc').then(t => t.startsWith('{') ? JSON.parse(t) : { link: t });
    const mine = /staff\.html$/.test(location.pathname); // 本人の画面
    const load = mine ? rulesOnly : () => open('manager.enc').then(JSON.parse).catch(() => rulesOnly().then(({ link }) => ({ link })));
    // 画面のファイルも確かめる。ブラウザは少し前の版を覚えていることがあるので、変わっていたら読み込み直す
    // 本人の画面で売上を入れ始めていたら、消えないようにそのままにする(次に開くと新しくなる)
    const renew = async () => {
      const get = cache => Promise.all([location.pathname, 'calc.js', 'shared.js', 'style.css', ...(mine ? ['ui.js'] : [])].map(f => fetch(f, { cache }).then(r => { if (!r.ok) throw 0; return r.text(); })));
      const [old, now] = [await get('force-cache'), await get('no-cache')], typed = mine && [...document.querySelectorAll('input[data-k]')].some(i => i.value);
      if (typed || old.every((t, i) => t === now[i]) || Date.now() - (Number(sessionStorage.getItem('payroll.renew')) || 0) < 6e4) return;
      sessionStorage.setItem('payroll.renew', Date.now()); // 何度もくり返さない
      location.reload();
    };
    let last = 0;
    const check = () => { last = Date.now(); renew().catch(() => {}); load().then(({ link, staff, send }) => {
      const to = JSON.stringify(send || null);
      const names = staff && JSON.stringify(cleanStaff(staff));
      if (!fromLink(link) || (localStorage.getItem(KEY) === link && (!names || localStorage.getItem(STAFF) === names) && (localStorage.getItem(SEND) || 'null') === to)) return;
      localStorage.setItem(KEY, link);
      if (names) localStorage.setItem(STAFF, names);
      localStorage.setItem(SEND, to);
      if (localStorage.getItem(KEY) === link) location.reload();
    }).catch(() => {}); }; // 圏外や鍵違いのときは、覚えているルールのまま使う
    if (k && !root.PAYROLL_DATA) {
      check();
      // 店長用は、開いたままの画面に戻ってきたときも確かめる(入力はそのつど保存しているので、読み込み直しても消えない)
      if (!mine) document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - last > 6e5) check(); });
    }
  }
})(this);
