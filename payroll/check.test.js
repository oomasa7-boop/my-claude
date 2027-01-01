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
  assert.equal(ok[5], '✅ 一致'); assert.match(ok[6], /^③には/);
  assert.equal(one(rec('本人'), rec('店長'), rec('会社', { life: true, lifeSales: 9 }))[6].split('\n')[0], 'ライフカルテ(②0円 ③9円)');
  assert.equal(one(rec('本人', { lifeSales: 9 }), rec('店長', { lifeSales: 9 }), rec('会社'))[5], '✅ 一致'); // ③がまだ貼っていないときは比べない
  assert.match(one(rec('本人', { total: 1 }), rec('店長'), rec('会社'))[6], /計算ルール/);
});
test('送り直したら最後の分を使い、名字と名前・別名でも同じ人と分かる', () => {
  assert.equal(one(rec('本人', { nom: 5 }), rec('本人'), rec('店長'), rec('会社'))[5], '✅ 一致');
  for (const name of ['見本　花子', '見本花子', 'MIHON']) assert.equal(G.compare([rec('本人', { name }), rec('店長', { alias: '見本 花子、mihon' }), rec('会社')], '2026-12').length, 1, name);
  const t = G.compare([rec('本人', { name: '別人' }), rec('店長'), rec('会社')], '2026-12'); assert.equal(t.length, 2); assert.match(t.find(r => r[1] === '別人')[6], /②③にありません/);
  assert.equal(G.compare([rec('本人', { store: 'B店' }), rec('店長')], '2026-12').length, 2);
  // 名字だけや、空白のない本名でも見つける。同じ名字が2人いるときは、決めつけない
  const who = (name, ...co) => G.compare([rec('本人', { name }), ...co.map(x => rec('会社', x))], '2026-12').filter(r => r[2] !== '').map(r => [r[1], r[4] !== '']);
  const a = { name: 'HANA', alias: '高見 花子' }, b = { name: '例', alias: '例田' };
  for (const [name, to] of [['高見', 'HANA'], ['髙見花子', 'HANA'], ['例田次郎', '例']]) assert.deepEqual(who(name, a, b), [[to, true]], name);
  assert.deepEqual(who('高見', a, { name: 'JIRO', alias: '高見次郎' }), [['高見', false]]);
  assert.deepEqual(who('HA', a, b), [['HA', false]]);
});
test('タイムカードのフォームから、その月の回数を人ごとに読む', () => {
  const H = 'タイムスタンプ,集計対象月,スタッフ名（漢字フルネーム）,欠勤,遅刻,早退,有給休暇\n', P = (name, alias = '', skip = '') => ({ store: 'A店', name, alias, skip }), hana = P('HANA', '見本花子'), taro = P('見本'), out = P('外部', '', 'yes');
  const read = (lines, month = '2026-12', staff = [hana, taro, out]) => { const r = G.readCard(H + lines.join('\n'), month, staff); return { got: [...r.found].map(([p, n]) => [p.name, n.absent, n.late, n.early]), lost: r.lost, wait: r.wait.map(p => p.name) }; };
  assert.deepEqual(read(['2026/12/30 20:00:00,12月,見本　花子,1,0,２回,0', '2026/12/31 9:05:00,12月,見本太郎,0,1,なし,0']), { got: [['HANA', 1, 0, 2], ['見本', 0, 1, 0]], lost: [], wait: [] });
  assert.deepEqual(read(['2026/12/31 21:00:00,12月,見本花子,0,0,0,0', '2026/12/31 9:00:00,12月,見本花子,5,0,0,0']).got, [['HANA', 0, 0, 0]]); // 並びが違っても、時刻が最後の分
  assert.deepEqual(read(['2026/11/30 20:00:00,12月,見本花子,3,0,0,0', '2025/12/30 20:00:00,12月,見本花子,3,0,0,0', '2026/12/30 20:00:00,11月,見本花子,3,0,0,0']).wait, ['HANA', '見本']);
  assert.deepEqual(read(['2027/1/5 12:00:00,12月,見本花子,1,0,0,0']).got, [['HANA', 1, 0, 0]]);
  assert.deepEqual(read(['2026/12/30 20:00:00,12月,別人,1,0,0,0', '2026/12/30 20:00:00,12月,見本花子,少し,0,0,0', '2026/12/30 20:00:00,12月,外部,1,0,0,0']).lost, ['別人(名簿にない)', '見本花子(回数が読めない)']);
  assert.throws(() => G.readCard('a,b\n', '2026-12', []), /列/);
});
test('③にタイムカードがあるときは、①と②が同じでも食い違いに気づく', () => {
  const c = x => rec('会社', { card: true, ...x });
  assert.equal(one(rec('本人'), rec('店長'), c({ absent: 1, total: 400 }))[6], '欠勤(②0回 ③1回)');
  assert.equal(one(rec('本人', { late: 1 }), rec('店長', { late: 1 }), c({ late: 1 }))[5], '✅ 一致');
  assert.equal(one(rec('本人'), rec('店長'), rec('会社', { card: false }))[5], '⏳ タイムカードのフォーム待ち');
});
test('2店舗で働く人は、店長2人のメールを足して比べる', () => {
  const home = x => rec('店長', { role: '副店長', roleSales: 1000, nom: 0, free: 0, retail: 0, total: 402, stores: 1, ...x }), other = x => rec('店長', { role: '副店長', roleSales: 0, nom: 100, free: 20, retail: 0, total: 400, stores: 2, ...x });
  const me = rec('本人', { role: '副店長', roleSales: 1000, nom: 100, free: 20, retail: 0, total: 402 }), co = { ...me, from: '会社' };
  assert.equal(one(me, home(), other(), co)[5], '✅ 一致'); assert.equal(one(me, other(), home(), co)[5], '✅ 一致');
  assert.match(one(me, home(), other({ nom: 90 }), co)[6], /指名売上/);
  assert.equal(one(me, other(), rec('店長', { role: '副店長', roleSales: 1000, nom: 100, free: 20, retail: 0, total: 402, stores: 2 }), co)[5], '✅ 一致'); // 1人の店長が2店舗とも入れたら、足さない
});
test('本人のメールの月が受信日より先なら、送った日の月に直す', () => {
  const m = (from, month, at) => G.fixMonth({ from, month }, at).month;
  assert.equal(m('本人', '2027-01', '2026-12-31T13:33:00Z'), '2026-12');
  assert.equal(m('本人', '2027-01', '2027-01-24T14:59:00Z'), '2026-12'); // 日本時間で24日まで
  assert.equal(m('本人', '2027-01', '2027-01-24T15:00:00Z'), '2027-01');
  assert.equal(m('本人', '2026-12', '2027-01-26T00:00:00Z'), '2026-12'); // 前の月の送り直しは、そのまま
  assert.equal(m('店長', '2027-01', '2026-12-31T13:33:00Z'), '2027-01'); // 店長は月を自分で選べる
});
