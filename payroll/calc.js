// 給料計算の中身(画面とテストの両方から使う)
(function (root) {
  const OT60 = 60; // 月60時間を超えた残業は割増率が上がる

  // 入力文字 → 数値。空欄は null、読めないもの・負の数は NaN
  function parseNum(text) {
    const s = String(text ?? '').normalize('NFKC').replace(/[,\s円¥%]/g, '');
    if (s === '') return null;
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }

  // 率は0.01%単位の整数にして、小数の誤差を避ける
  const bp = rate => Math.round(rate * 100);

  function commission(base, tiers, method) {
    let sum = 0;
    if (method === 'slice') { // 超えた分だけ高い率
      tiers.forEach((t, i) => {
        const to = i + 1 < tiers.length ? tiers[i + 1].from : Infinity;
        if (base > t.from) sum += (Math.min(base, to) - t.from) * bp(t.rate);
      });
    } else { // 売上全体に、届いた段の率
      const hit = tiers.filter(t => base >= t.from).pop();
      sum = base * bp(hit.rate);
    }
    return Math.round(sum / 10000);
  }

  // settings: { tax:'in'|'ex', method:'whole'|'slice', guarantee:文字, tiers:[{from,rate}](文字) }
  // row: { rate, sales, hours, ot, night, holiday }(すべて文字)
  function calc(settings, row) {
    const errors = [], notes = [];
    const num = (v, label) => {
      const n = parseNum(v);
      if (Number.isNaN(n)) { errors.push(label + 'は0以上の数字で入力してください'); return null; }
      return n;
    };
    const ownRate = num(row.rate, '個別の歩合率');
    const sales = num(row.sales, '売上');
    const hours = num(row.hours, '総労働時間');
    const ot = num(row.ot, '残業') || 0;
    const night = num(row.night, '深夜') || 0;
    const holiday = num(row.holiday, '法定休日') || 0;
    const guarantee = num(settings.guarantee, '保障時給') || 0;

    let tiers;
    if (ownRate !== null) {
      tiers = [{ from: 0, rate: ownRate }];
    } else {
      tiers = settings.tiers.map((t, i) => ({
        from: i === 0 ? 0 : num(t.from, `歩合表${i + 1}段目の売上`),
        rate: num(t.rate, `歩合表${i + 1}段目の率`)
      }));
      if (!errors.length) {
        if (tiers.some(t => t.rate === null || t.from === null)) errors.push('歩合率が未設定です');
        else if (tiers.some((t, i) => i && t.from <= tiers[i - 1].from)) errors.push('歩合表の売上は、小さい順に入力してください');
      }
    }
    if (tiers.some(t => t.rate > 100)) errors.push('歩合率は100%以下で入力してください');
    if ((ot || night || holiday) && !hours) errors.push('割増の計算には総労働時間が必要です');
    else if (hours !== null && (ot + holiday > hours || night > hours)) errors.push('残業・深夜・休日の時間が、総労働時間を超えています');
    if (errors.length) return { errors, notes };
    if (sales === null) return { errors, notes, empty: true };

    const base = settings.tax === 'in' ? Math.round(sales * 10 / 11) : Math.round(sales);
    const comm = commission(base, tiers, settings.method);
    const topUp = hours ? Math.max(0, Math.round(guarantee * hours) - comm) : 0;
    const hourly = hours ? (comm + topUp) / hours : 0;
    // 歩合給は残業時間分の本体も歩合に含まれるため、割増分だけを足す
    const premium = Math.round(hourly *
      (Math.min(ot, OT60) * 25 + Math.max(0, ot - OT60) * 50 + night * 25 + holiday * 35) / 100);

    if (!hours) notes.push('総労働時間が未入力のため、保障給と割増は計算していません');
    else if (!guarantee) notes.push('保障時給が未設定のため、最低賃金を下回っていないか確認できません');
    return { errors, notes, base, comm, topUp, hourly, premium, total: comm + topUp + premium };
  }

  const api = { calc, parseNum };
  if (typeof module !== 'undefined') module.exports = api; else root.Payroll = api;
})(this);
