// 三重チェックの③会社: 店長とは別に取ったCSVを、店長用の画面で計算して書き出す
// 実行: node payroll/company.js 店長用リンク 出力.json 売上1.csv [売上2.csv ...] [ライフカルテ.txt]
//   ライフカルテ.txt: 「EC用スタッフ別売上」のページをコピーした文字。入力も出力もリポジトリの外に置く
const fs = require('fs'), { chromium } = require('playwright');
const [url, out, ...files] = process.argv.slice(2);
if (!files.length) { console.error('使い方: node payroll/company.js 店長用リンク 出力.json 売上.csv ... [ライフカルテ.txt]'); process.exit(1); }
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage();
  page.setDefaultTimeout(15000);
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.PAYROLL_STAFF?.length && document.querySelector('#list select')?.options.length > 1);
    const txt = files.filter(f => /\.txt$/i.test(f)), csv = files.filter(f => !txt.includes(f)), months = new Set();
    const done = async (f, act) => {
      const before = await page.innerText('#salonInfo');
      await act();
      await page.waitForFunction(t => !document.querySelector('#salonErr').hidden || !document.querySelector('#salonMap').hidden || document.querySelector('#salonInfo').textContent !== t, before);
      if (await page.isVisible('#salonErr')) throw new Error(`${f}: ${await page.innerText('#salonErr')}`);
      if (await page.isVisible('#salonMap')) throw new Error(`${f}: 名簿にない人の確認が必要です。${await page.innerText('#salonMap')}`);
      console.log(`${f}: ${await page.innerText('#salonInfo')}`);
      months.add(await page.inputValue('#month'));
    };
    for (const f of csv) await done(f, () => page.setInputFiles('#salonFile', f));
    for (const f of txt) await done(f, async () => { await page.click('#pasteOpen'); await page.fill('#paste', fs.readFileSync(f, 'utf8')); });
    if (months.size !== 1) throw new Error(`月がそろっていません: ${[...months].join('、')}`);
    const rows = await page.evaluate(() => reportRows());
    if (typeof rows === 'string') throw new Error(rows);
    fs.writeFileSync(out, JSON.stringify({ month: [...months][0], life: txt.length > 0, rows }), { mode: 0o600 });
    console.log(`${rows.length}人分を書き出しました`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exit(1); });
