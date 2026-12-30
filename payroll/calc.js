// 給料計算の中身(画面とテストの両方から使う)。金額や率はここに書かず、ルールとして受け取る
(function (root) {
  // 入力文字 → 数値。空欄は null、読めないもの・負の数は NaN
  function parseNum(text) {
    const s = String(text ?? '').normalize('NFKC').replace(/[,\s円¥%]/g, '');
    if (s === '') return null;
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  // 率は0.01%単位の整数にして、小数の誤差を避ける
  const share = (amount, rate) => Math.round(amount * Math.round(rate * 100) / 10000);

  const toExTax = n => Math.round(n * 10 / 11); // 税込(10%) → 税抜

  // rules: { tax:'ex'|'in', ranks:[{name,fixed,comm}], nom:[{from,rate}], free, retail:[{from,rate}], roles:[{name,rate}], holidayRate, absent, late, transitCap }
  // ranks の comm が 'yes' の人は、fixed と「指名+フリー+店販の歩合」の高いほう。それ以外は fixed に店販歩合を足す
  function calc(rules, row) {
    const errors = [], notes = [];
    const num = (v, label) => {
      const n = parseNum(v);
      if (Number.isNaN(n)) { errors.push(label + 'は0以上の数字で入力してください'); return null; }
      return n;
    };
    const must = (v, label) => {
      const n = num(v, label);
      if (n === null && parseNum(v) === null) errors.push(label + 'が未設定です');
      return n;
    };
    const rateOf = (v, label) => {
      const n = must(v, label);
      if (n > 100) errors.push(label + 'は100%以下で入力してください');
      return n;
    };
    const exTax = n => rules.tax === 'in' ? toExTax(n) : Math.round(n);
    const pick = (amount, bands, label) => { // 届いた段の率を全体にかける
      const list = bands.map((b, i) => ({ from: i ? must(b.from, label + 'の境目') : 0, rate: rateOf(b.rate, label + 'の率') }));
      if (list.some((b, i) => i && b.from <= list[i - 1].from)) errors.push(label + 'の境目は、小さい順に入力してください');
      return list.filter(b => amount >= b.from).pop()?.rate ?? 0;
    };

    const rank = rules.ranks.find(r => r.name && r.name === row.rank);
    if (!rank) return row.rank ? { errors: ['ランク「' + row.rank + '」がルールにありません'], notes } : { errors, notes, empty: 'ランクを選ぶと計算します' };
    const isComm = rank.comm === 'yes';
    const fixed = isComm ? num(rank.fixed, rank.name + 'の保証額') || 0 : must(rank.fixed, rank.name + 'の固定給');

    const nomIn = num(row.nom, '指名技術売上'), freeIn = num(row.free, 'フリー技術売上');
    const nom = exTax(nomIn || 0), free = exTax(freeIn || 0), retail = exTax(num(row.retail, '店販売上') || 0);
    const nomRate = isComm ? pick(nom, rules.nom, '指名歩合') : 0;
    const freeRate = isComm ? rateOf(rules.free, 'フリー歩合の率') : 0;
    const retailRate = retail ? pick(retail, rules.retail, '店販歩合') : 0;

    let rolePay = 0, roleSales = 0;
    if (row.role) {
      const role = rules.roles.find(r => r.name === row.role);
      if (!role) errors.push('役職「' + row.role + '」がルールにありません');
      else {
        const rate = rateOf(role.rate, role.name + 'の率'), sales = num(row.roleSales, '店の技術売上');
        if (sales === null) notes.push('店の技術売上が未入力のため、役職手当は0円です');
        roleSales = exTax(sales || 0);
        rolePay = share(roleSales, rate);
      }
    }
    const family = num(row.family, '家族手当') || 0, holidaySales = exTax(num(row.holidaySales, '休日の施術技術売上') || 0);
    // 休日手当は固定給のランク(アシスタント)だけ。歩合のランクは技術歩合に含まれる
    const holiday = holidaySales && !isComm ? share(holidaySales, rateOf(rules.holidayRate, '休日手当の率')) : 0;
    if (holidaySales && isComm) notes.push('休日手当はアシスタントだけのため、計算に入れていません');
    const life = num(row.life, 'ライフカルテ手当') || 0, adj = num(row.adj, '調整給') || 0;
    const absent = num(row.absent, '欠勤') || 0, late = num(row.late, '遅刻') || 0, early = num(row.early, '早退') || 0;
    if ([absent, late, early].some(n => !Number.isInteger(n))) errors.push('欠勤・遅刻・早退は回数(整数)で入力してください');
    const deduct = (absent ? absent * must(rules.absent, '欠勤1回の控除') : 0) + (late + early ? (late + early) * must(rules.late, '遅刻・早退1回の控除') : 0);
    const trip = num(row.trip, '旅行積立') || 0;
    const transitIn = num(row.transit, '交通費') || 0, cap = num(rules.transitCap, '交通費の上限');

    if (errors.length) return { errors: [...new Set(errors)], notes };
    if (isComm && nomIn === null) return { errors, notes, empty: '指名技術売上を入力すると計算します(ない月は0)' };

    const nomPay = share(nom, nomRate), freePay = share(free, freeRate), retailComm = share(retail, retailRate);
    const commTotal = nomPay + freePay + retailComm;
    const useFixed = !isComm || fixed > commTotal;
    const retailPay = isComm && useFixed ? 0 : retailComm; // 保証になった月は、店販歩合を別に足さない
    const main = useFixed ? fixed : nomPay + freePay;
    const gross = Math.round(main + retailPay + rolePay + family + holiday + life + adj);
    const total = Math.round(gross - deduct - trip);
    if (total < 0) return { errors: ['控除が支給額を超えています'], notes };
    if (cap !== null && transitIn > cap) notes.push('交通費は上限額にしています');
    return { errors, notes, isComm, useFixed, fixed, nom, free, retail, nomRate, freeRate, retailRate, nomPay, freePay, retailComm, commTotal, main,
      retailPay, roleSales, rolePay, holidaySales, family, holiday, life, adj, gross, deduct, trip, total, transit: cap === null ? transitIn : Math.min(transitIn, cap) };
  }

  const api = { calc, toExTax, parseNum };
  if (typeof module !== 'undefined') module.exports = api; else root.Payroll = api;
})(this);
