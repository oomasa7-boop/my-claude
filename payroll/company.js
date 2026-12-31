// 三重チェックの③会社: 店長とは別に取ったCSVを、店長用の画面で計算して書き出す
// 実行: node payroll/company.js 店長用リンク 出力.json 売上1.csv [売上2.csv ...] [ライフカルテ.txt] [タイムカード.csv]
//   ライフカルテ.txt: 「EC用スタッフ別売上」のページをコピーした文字。入力も出力もリポジトリの外に置く
//   タイムカード.csv: 遅刻・早退・欠勤を答えるフォームの回答
const fs = require('fs'), { chromium } = require('playwright'), { decode, parseCsv, fromSalonBoard, SB_FREE } = require('./shared.js'), { readCard } = require('./check.js');
const [url, out, ...files] = process.argv.slice(2);
if (!files.length) { console.error('使い方: node payroll/company.js 店長用リンク 出力.json 売上.csv ... [ライフカルテ.txt] [タイムカード.csv]'); process.exit(1); }
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage();
  page.setDefaultTimeout(15000);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.PAYROLL_STAFF?.length && document.querySelector('#list select')?.options.length > 1);
    const namesIn = f => fromSalonBoard(parseCsv(decode(fs.readFileSync(f)))).staff.map(s => s.name).filter(n => n !== SB_FREE);
    const isCard = f => decode(fs.readFileSync(f)).split('\n')[0].includes('集計対象月');
    const txt = files.filter(f => /\.txt$/i.test(f)), card = files.filter(f => !txt.includes(f) && isCard(f)), csv = files.filter(f => !txt.includes(f) && !card.includes(f)), months = new Set();
    const done = async (f, act) => {
      const before = await page.innerText('#salonInfo');
      await act();
      await page.waitForFunction(t => !document.querySelector('#salonErr').hidden || !document.querySelector('#salonMap').hidden || document.querySelector('#salonInfo').textContent !== t, before);
      // 業務委託が多い店舗は、画面が店舗名を聞いてくる。ファイル名はまちがうことがあるので使わず、CSVの中の名前がいちばん多く名簿と合う店舗にする
      if (await page.isVisible('#storeAsk')) {
        const store = await page.evaluate(names => Shared.mostStore(names, PAYROLL_STAFF), namesIn(f));
        if (!store) throw new Error(`${f}: どの店舗のCSVか分かりません`);
        await page.fill('#salonStore', store);
        await page.click('#storeGo');
        await page.waitForFunction(() => document.querySelector('#storeAsk').hidden || !document.querySelector('#salonMap').hidden);
        await page.waitForFunction(t => !document.querySelector('#salonErr').hidden || !document.querySelector('#salonMap').hidden || document.querySelector('#salonInfo').textContent !== t, before);
      }
      if (await page.isVisible('#salonErr')) throw new Error(`${f}: ${await page.innerText('#salonErr')}`);
      if (await page.isVisible('#salonMap')) throw new Error(`${f}: 名簿にない人の確認が必要です。${await page.innerText('#salonMap')}`);
      console.log(`${f}: ${await page.innerText('#salonInfo')}`);
      months.add(await page.inputValue('#month'));
    };
    for (const f of csv) await done(f, () => page.setInputFiles('#salonFile', f));
    for (const f of txt) await done(f, async () => { await page.click('#pasteOpen'); await page.fill('#paste', fs.readFileSync(f, 'utf8')); });
    if (months.size !== 1) throw new Error(`月がそろっていません: ${[...months].join('、')}`);
    let answered = null; // フォームに答えた人
    if (card.length) {
      const { found, lost, wait } = readCard(decode(fs.readFileSync(card[0])), [...months][0], await page.evaluate(() => PAYROLL_STAFF));
      answered = [...found].map(([p, n]) => ({ store: p.store, name: p.name, ...n }));
      await page.evaluate(list => {
        const key = r => `${Shared.nameKey(r.store)}/${Shared.nameKey(r.name)}`;
        for (const x of list) { const r = cur.rows.find(r => key(r) === key(x)); if (r) for (const k of ['late', 'early', 'absent']) r[k] = String(x[k]); }
        render(); changed();
      }, answered);
      console.log(`タイムカード: ${found.size}人。まだの人: ${wait.map(p => `${p.store} ${p.name}`).join('、') || 'なし'}。読めなかった回答: ${lost.join('、') || 'なし'}`);
    }
    const rows = await page.evaluate(() => reportRows());
    if (typeof rows === 'string') throw new Error(rows);
    fs.writeFileSync(out, JSON.stringify({ month: [...months][0], life: txt.length > 0, rows: answered ? rows.map(r => ({ ...r, card: answered.some(x => x.store === r.store && x.name === r.name) })) : rows }), { mode: 0o600 });
    console.log(`${rows.length}人分を書き出しました`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exit(1); });
