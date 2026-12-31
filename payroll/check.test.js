const test = require('node:test'), assert = require('node:assert/strict'), G = require('./check.js');
const base = { store: 'A店', name: '見本', alias: '', rank: '甲', role: '', nom: 1000, free: 0, retail: 0, lifeSales: 0, holidaySales: 0, roleSales: 0, late: 0, early: 0, absent: 0, family: 0, trip: 0, adj: 0, total: 500 };
const rec = (from, x = {}) => ({ ...base, from, month: '2026-12', at: 't', ...x });
const one = (...r) => G.compare(r, '2026-12')[0];
const { mail } = require('./shared.js'), T = { 本人: 'a', 店長: 'b' }, to = { to: 'x@example.com', token: 'a' };
test('メールにした計算を、そのまま読み戻せる', async () => {
  const m = await mail(to, { month: '2026-12', rows: [{ ...base, name: '見本 花子', late: 2 }], title: '見本', lines: ['給料 500円'] }), u = new URL(m.app);
  assert.equal(u.pathname, 'x@example.com'); assert.equal(u.searchParams.get('subject'), '給料チェック 見本'); assert.equal(new URL(m.web).searchParams.get('body'), u.searchParams.get('body'));
  const body = u.searchParams.get('body'), code = body.match(/\[\[.+\]\]/)[0];
  assert.match(body, /^給料 500円\r\n/); assert.ok(!body.includes('"a"'));
  const wrapped = body.replace(code, code.replace(/(.{40})/g, '$1\r\n> ')); // 途中で改行されたり、引用の印が付いても読める
  for (const b of [body, wrapped, m.text]) { const [r] = G.readMail(b, T); assert.deepEqual([r.from, r.month, r.name, r.late, r.total, r.nom, r.role], ['本人', '2026-12', '見本 花子', 2, 500, 1000, '']); }
  assert.throws(() => G.readMail(body.replace(code, code.slice(0, 30) + ']]'), T), /途中/); assert.throws(() => G.readMail('こんにちは', T), /ありません/);
});
test('合言葉でだれからかを決め、正しくない内容は受け取らない', () => {
  const P = require('./shared.js').PACK, send = (x = {}) => G.readMail(`[[j${Buffer.from(JSON.stringify([x.token ?? 'a', x.month ?? '2026-12', ...(x.rows || [base]).map(r => P.map(k => r[k]))])).toString('base64url')}]]`, T);
  assert.equal(send()[0].from, '本人'); assert.equal(send({ token: 'b', rows: [base, base] }).length, 2);
  for (const token of ['', 'x']) assert.throws(() => send({ token }), /リンク/);
  assert.throws(() => send({ rows: [base, base] }), /人数/); assert.throws(() => send({ month: '2026-13' }), /月/);
  assert.throws(() => send({ rows: [{ ...base, name: ' ' }] }), /名前/); assert.throws(() => send({ rows: [{ ...base, total: 'abc' }] }), /金額/);
});
test('三つがそろって同じなら一致、足りなければ待ち', () => {
  assert.equal(one(rec('本人'), rec('店長'), rec('会社'))[5], '✅ 一致');
  assert.equal(one(rec('店長'), rec('会社'))[5], '⏳ 本人待ち');
  assert.equal(one(rec('会社'))[5], '⏳ 本人・店長待ち');
  assert.deepEqual(G.compare([rec('本人')], '2026-11'), []);
});
test('違う項目を、だれの数字がいくつかまで出す', () => {
  const r = one(rec('本人'), rec('店長', { late: 1, total: 400 }), rec('会社'));
  assert.equal(r[5], '⚠️ 確認'); assert.equal(r[6], '遅刻(①0回 ②1回)'); assert.deepEqual(r.slice(2, 5), [500, 400, 500]);
  assert.match(one(rec('本人'), rec('店長'), rec('会社', { nom: 2000 }))[6], /^指名売上\(②1,000円 ③2,000円\)$/);
  assert.match(one(rec('本人', { nom: 2000 }), rec('会社'))[6], /①2,000円 ③1,000円/); // 店長がまだでも、本人と会社を比べる
  const ok = one(rec('本人', { late: 1, total: 400 }), rec('店長', { late: 1, total: 400 }), rec('会社')); // CSVに出ない項目は③と比べない
  assert.equal(ok[5], '✅ 一致'); assert.match(ok[6], /③は/);
  assert.equal(one(rec('本人'), rec('店長'), rec('会社', { life: true, lifeSales: 9 }))[6].split('\n')[0], 'ライフカルテ(②0円 ③9円)');
  assert.equal(one(rec('本人', { lifeSales: 9 }), rec('店長', { lifeSales: 9 }), rec('会社'))[5], '✅ 一致'); // ③がまだ貼っていないときは比べない
  assert.match(one(rec('本人', { total: 1 }), rec('店長'), rec('会社'))[6], /計算ルール/);
});
test('送り直したら最後の分を使い、名字と名前・別名でも同じ人と分かる', () => {
  assert.equal(one(rec('本人', { nom: 5 }), rec('本人'), rec('店長'), rec('会社'))[5], '✅ 一致');
  for (const name of ['見本　花子', '見本花子', 'MIHON']) assert.equal(G.compare([rec('本人', { name }), rec('店長', { alias: '見本 花子、mihon' }), rec('会社')], '2026-12').length, 1, name);
  const t = G.compare([rec('本人', { name: '別人' }), rec('店長'), rec('会社')], '2026-12'); assert.equal(t.length, 2); assert.match(t.find(r => r[1] === '別人')[6], /②③にありません/);
  assert.equal(G.compare([rec('本人', { store: 'B店' }), rec('店長')], '2026-12').length, 2);
});
