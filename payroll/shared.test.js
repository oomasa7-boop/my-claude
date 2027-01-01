// 実行: node --test payroll/shared.test.js (データはすべて架空)
const test = require('node:test');
const assert = require('node:assert');
const X = require('./shared.js');

test('Shift_JISとUTF-8を読み分ける', () => {
  assert.equal(X.decode(Uint8Array.from([0x8e, 0x77, 0x96, 0xbc])), '指名');
  assert.equal(X.decode(new TextEncoder().encode('指名')), '指名');
});
test('CSVの引用符・改行・カンマ', () => assert.deepEqual(X.parseCsv('\ufeffa,b\r\n"1,000","x""\ny"\r\n\r\n'), [['a', 'b'], ['1,000', 'x"\ny']]));
test('サロンボードのCSV: オプションは技術に含め、フリーは総売上から指名を引く', () => {
  const head = 'スタイリスト名,総売上,総売上_内訳_技術,総売上_内訳_店販,総売上_内訳_オプション,客単価,指名売上,指名売上_内訳_技術,指名売上_内訳_店販,指名売上_内訳_オプション';
  const text = head + '\rMIHON A ,1600,1000,500,100,9,900,700,150,50\rフリー,30,20,10,0,9,0,0,0,0\r';
  const r = X.fromSalonBoard(X.parseCsv(text + '店舗全体,1630,1020,510,100,9,900,700,150,50\r'));
  assert.deepEqual(r, { staff: [{ name: 'MIHON A', nom: 750, free: 350, retail: 500, holidaySales: 0 }, { name: 'フリー', nom: 0, free: 20, retail: 10, holidaySales: 0 }], storeTech: 1120 });
  assert.throws(() => X.fromSalonBoard(X.parseCsv(text)), /途中で切れて/);
  assert.throws(() => X.fromSalonBoard(X.parseCsv(text + '店舗全体,1,1,1,1,9,1,1,1,1')), /合いません/);
  assert.equal(X.fromSalonBoard([['会計日', '金額']]), null);
  assert.equal(X.nameKey('Mihon Ａ '), X.nameKey('MIHON A'));
});
test('「名前 休日30%」の行は、本人の休日の技術売上になる', () => {
  const head = 'スタイリスト名,総売上_内訳_技術,総売上_内訳_店販,総売上_内訳_オプション,指名売上_内訳_技術,指名売上_内訳_オプション\n';
  const r = X.fromSalonBoard(X.parseCsv(head + 'MIHON,100,5,0,60,0\nMIHON　休日30%,200,7,10,50,0\nBETSU 休日３０％,30,0,0,0,0\n店舗全体,330,12,10,110,0'));
  assert.deepEqual(r, { staff: [{ name: 'MIHON', nom: 60, free: 40, retail: 12, holidaySales: 210 }, { name: 'BETSU', nom: 0, free: 0, retail: 0, holidaySales: 30 }], storeTech: 340 });
});
test('別名でも本人と分かる。休日の書き方の違いも読める', () => {
  assert.ok(X.isNamed({ name: '見本', alias: 'ミホン、MIHON' }, 'mihon '));
  assert.ok(!X.isNamed({ name: '見本', alias: '' }, '')); assert.ok(!X.isNamed({ name: '見本' }, 'ミホン'));
  const head = 'スタイリスト名,総売上_内訳_技術,総売上_内訳_店販,総売上_内訳_オプション,指名売上_内訳_技術,指名売上_内訳_オプション\n';
  for (const n of ['A休日', 'A（休日）', 'A 【休日30%】', 'A・休日手当', 'A　休日 30％分']) assert.deepEqual(X.fromSalonBoard(X.parseCsv(`${head}${n},9,0,0,0,0\n店舗全体,9,0,0,0,0`)).staff, [{ name: 'A', nom: 0, free: 0, retail: 0, holidaySales: 9 }]);
});
test('複数店舗の人は所属店舗の行に合算し、ほかの同名の人は混ぜない', () => {
  const rows = [{ store: '甲', name: 'A', nom: '100', late: '1', role: '役職', roleSales: '9' }, { store: '乙', name: 'a ', nom: '1,000', free: '5', late: '', multi: 'yes', role: '', roleSales: '7' },
    { store: '甲', name: 'B', nom: '1' }, { store: '乙', name: 'B', nom: '2' }];
  const r = X.combine(rows);
  assert.deepEqual(r.map(x => x.into), [1, null, null, null]);
  assert.deepEqual([r[1].row.nom, r[1].row.free, r[1].row.late, r[1].row.store, r[1].row.role, r[1].row.roleSales], ['1100', '5', '1', '乙・甲', '', '7']);
  assert.deepEqual([r[2].row.nom, r[3].row.nom], ['1', '2']);
  assert.equal(X.combine([{ name: 'A', nom: 'x' }, { name: 'A', nom: '1', multi: 'yes' }])[1].row.nom, 'x');
});
test('専用リンクのルールは元に戻せる。スタッフの行は入れない。壊れたリンクは無視', () => {
  const rules = { tax: 'in', free: '1', ranks: [{ name: '見本〜?>', fixed: '5', comm: '' }], nom: [{ from: '', rate: '1' }], retail: [{ from: '', rate: '1' }], roles: [{ name: '', rate: '' }] };
  const link = X.toLink({ '2030-01': { rules, rows: [{ name: '秘密' }] } });
  assert.deepEqual(X.fromLink(link), { '2030-01': { rules, rows: [] } });
  for (const bad of ['', '#rules=', '#rules=abc', link.slice(0, -9), '#rules=e30', null]) assert.equal(X.fromLink(bad), null);
});
test('写した数字から指名とフリーを出す。写し間違いは止める', () => {
  const f = (allTech, nomTech, nomOpt) => X.fromCopied({ allTech, nomTech, nomOpt });
  assert.deepEqual(f('1,000', '700', '50'), { nom: 750, free: 300 }); // オプションは指名の分だけに数える
  assert.deepEqual(f('1000', '0', ''), { nom: 0, free: 1000 });
  assert.ok(f('', '700', '').missing); assert.ok(f('1000', '', '').missing);
  for (const bad of [['100', '200', ''], ['x', '1', ''], ['100', '50', 'x']]) assert.ok(f(...bad).error);
});
test('CSVの名前から店舗を、ファイル名から月を当てる', () => {
  const people = [['A店', 'x'], ['A店', 'y'], ['A店', 'v'], ['A店', 'w'], ['B店', 'z'], ['B店', 'x']].map(([store, name]) => ({ store, name, alias: '' }));
  assert.equal(X.guessStore(['x', 'y', 'q'], people), 'A店');
  assert.equal(X.guessStore(['x', 'k'], people), '');      // 知っている人が半分だけ
  assert.equal(X.guessStore(['y'], people), '');           // A店の人が1人だけいる、別の店舗かもしれない
  assert.equal(X.guessStore(['x', 'q', 'r'], people), ''); // 知らない人のほうが多い
  assert.equal(X.guessMonth('uriage_20261230191113.csv'), '2026-12');
  assert.equal(X.guessMonth('uriage_20270103091500 (1).csv'), '2026-12');
  assert.equal(X.guessMonth('real.csv'), '');
  assert.deepEqual(X.cleanStaff([{ store: 'A店', name: 'x', rank: '見本' }, { name: 'y' }]), [{ store: 'A店', name: 'x', rank: '見本', role: '', alias: '', multi: '', skip: '', was: '', only: '', family: '', apart: '' }]);
});
test('計算に入れない人を、店舗と名前で見分ける', () => {
  const s = [{ store: 'A店', name: '見ケ本', skip: 'yes' }, { store: 'A店', name: '例', skip: 'yes' }, { store: 'A店', name: '森' }];
  assert.equal(X.skipOf(s, 'A店', '見ヶ本 花子'), 'yes');
  assert.equal(X.skipOf(s, 'Ａ店', '例'), 'yes');
  assert.equal(X.skipOf(s, 'A店', '例田'), 'ask'); // 別の名字かもしれない
  assert.equal(X.skipOf(s, 'B店', '例'), 'ask');   // 別の店舗の、同じ名字の人かもしれない
  assert.equal(X.skipOf(s, 'A店', '森'), '');
  const o = [{ store: 'C店', name: '林', only: 'yes' }]; // 名簿の人だけを計算する店舗
  assert.equal(X.skipOf(o, 'C店', '林 花子'), '');
  assert.equal(X.skipOf(o, 'C店', '谷'), 'other');
  assert.equal(X.skipOf(o, 'D店', '谷'), '');
});
test('役職手当のもとから、名簿で決めた人の売上だけを引く', () => {
  const s = (name, nom, free, holidaySales = 0) => ({ name, nom, free, retail: 7, holidaySales });
  const sb = { staff: [s('見ヶ本　花子', 100, 20, 3), s('例', 40, 0), s('森', 500, 60)], storeTech: 723 }; // 休日の行も、店舗全体には入っている
  const people = [{ store: 'A店', name: '見ケ本', skip: 'yes', apart: 'yes' }, { store: 'A店', name: '例', skip: 'yes' }, { store: 'B店', name: '森', apart: 'yes' }];
  assert.equal(X.roleTech(sb, people, 'Ａ店'), 600);
  assert.equal(X.roleTech(sb, people, 'C店'), 723);
});
test('暗号化したルールは、正しい鍵でだけ読める', async () => {
  const enc = await X.encrypt('見本', 'kagi-no-mihon-123');
  assert.equal(await X.decrypt(enc, 'kagi-no-mihon-123'), '見本');
  await assert.rejects(X.decrypt(enc, 'kagi-no-mihon-124'));
});
test('売上集計の画面をコピーした文字を、区切りが違っても読む', () => {
  const rows = [['見本 花子', 1100, 900, 100, 100, 550, 2, 1, 1, 650, 500, 100, 50, 1], ['見本 休日30%', 220, 220, 0, 0, 220, 1, 1, 0, 0, 0, 0, 0, 0], ['フリー', -20, 0, -20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ['店舗全体', 1300, 1120, 80, 100, 433, 3, 2, 1, 650, 500, 100, 50, 1]];
  const head = '集計期間 ： 2026年12月1日（火）～2026年12月31日（木）\n※割引は反映されません。\n', cols = 'スタイリスト名\n(スタイリスト/アシスタント)\t総売上\t内訳\t客単価\t指名数\n技術\t店販\n', foot = '\nプライバシーポリシー\n2026 Co., Ltd. 100\n';
  const yen = (n, i) => n.toLocaleString('ja-JP') + ([5, 6, 7, 12].includes(i) ? ' 人' : ' 円');
  const role = n => ['フリー', '店舗全体'].includes(n) ? n : `${n.replace(' ', '　')}\n(スタイリスト)`;
  const make = sep => head + cols + rows.map(([n, ...v]) => [role(n), ...v.map(yen)].join(sep)).join('\n') + foot;
  const want = X.fromSalonBoard(X.parseCsv(['スタイリスト名,総売上_内訳_技術,総売上_内訳_店販,総売上_内訳_オプション,指名売上_内訳_技術,指名売上_内訳_オプション', ...rows.map(r => [r[0], r[2], r[3], r[4], r[10], r[12]].join(','))].join('\n')));
  for (const sep of ['\t', '\n', ' ', '\n\n', '\t\n']) { const g = X.fromPasted(make(sep)); assert.equal(g.month, '2026-12'); assert.deepEqual(X.fromSalonBoard(X.parseCsv(g.csv)), want, JSON.stringify(sep)); }
  assert.throws(() => X.fromPasted(head + cols + '見本\t1,100 円\t900 円'), /右端まで/);
  assert.throws(() => X.fromPasted(make('\t').replace('900 円', '800 円')), /内訳が合いません/);
  assert.throws(() => X.fromPasted(make('\t').replace('2026年12月1日', '2026年11月16日')), /またがって/);
  assert.throws(() => X.fromPasted('こんにちは'), /見つかりません/);
  const cut = X.fromPasted(make('\t').split('店舗全体')[0]); assert.throws(() => X.fromSalonBoard(X.parseCsv(cut.csv)), /店舗全体/);
});

test('ライフカルテのスタッフ別売上を、コピーした文字から読む', () => {
  const H = 'スタッフのログインID\nスタッフ名\n店舗コード\n店舗名\n注文数\n商品代金（税抜）\n利用ポイント（税抜）\n利用クーポン（税抜）\nキャンペーン適用（税抜）\nポイント、クーポン利用/キャンペーン適用後\u3000商品金額（税抜き）\n送料（税抜）\n代引手数料（税抜）\n消費税\n合計金額\n';
  const row = (id, name, shop, n) => [id, name, '1', shop, '1', n.toLocaleString('ja-JP'), 0, 0, 0, n.toLocaleString('ja-JP'), 0, 0, n / 10, (n * 1.1).toLocaleString('ja-JP')].join('\n') + '\n';
  const page = (rows, to = '2030/04/30', n = rows.length, from = '2030/04/01') => `EC用スタッフ別売上\n注文日\n${from}\n～\n${to}\n全 ${n} 件中 1 ～ ${n} 件を表示\n1\n${H}${rows.join('')}全 ${n} 件中 1 ～ ${n} 件を表示`;
  const A = row('hana', '見本花子', 'A店', 12000), B = row('-', '指定なし', 'A店', 2000), may = new Date(2030, 4, 1);
  assert.deepEqual(X.fromLifekarte(page([A, B]), may), { month: '2030-04', open: false, all: false, list: [{ id: 'hana', name: '見本花子', shop: 'A店', amount: 12000 }, { id: '-', name: '指定なし', shop: 'A店', amount: 2000 }] });
  assert.equal(X.fromLifekarte(page([A], ''), new Date(2030, 3, 20)).open, true);
  assert.throws(() => X.fromLifekarte(page([A], ''), may), /月末/); assert.throws(() => X.fromLifekarte(page([A], '2030/05/01'), may), /月末/); assert.throws(() => X.fromLifekarte(page([A], '2030/04/30', 1, '2030/04/02'), may), /月末/);
  assert.throws(() => X.fromLifekarte(page([A], '2030/04/30', 51), may), /51件/);
  assert.throws(() => X.fromLifekarte(page([A]).replace('送料（税抜）\n', ''), may), /列/); assert.throws(() => X.fromLifekarte(page([A]).replace('13,200', '13,201'), may), /見本花子/);
  assert.throws(() => X.fromLifekarte('EC用スタッフ別売上 該当の売上はございません'), /0件/); assert.equal(X.fromLifekarte('スタイリスト名'), null);
});
test('ライフカルテの店舗と人を、名簿に結び付ける', () => {
  assert.equal(X.shopOf(['見本', '見本A'], '見本 A店'), '見本A'); assert.equal(X.shopOf(['見本'], '別の店'), '');
  const P = (name, alias = '') => ({ name, alias }), who = (people, name, id = 'x') => X.whoIs(people, { id, name })?.name;
  assert.equal(who([P('HANA'), P('MOHANA')], '花子', 'hana'), 'HANA'); assert.equal(who([P('宮ケ原')], '宮ヶ原太郎'), '宮ケ原');
  assert.equal(who([P('山田'), P('川田')], '山田花子'), '山田'); assert.equal(who([P('山田'), P('山田花')], '山田花子'), undefined); assert.equal(who([P('HANA')], 'hanako'), undefined);
});
test('業務委託が多い店舗のCSVは、名簿といちばん多く合う店舗にする', () => {
  const p = (store, name, alias = '') => ({ store, name, alias }), staff = [p('A店', '見本'), p('A店', 'hana', '花 子'), p('B店', '例')];
  assert.equal(X.mostStore(['外 一', '外 二', '外 三', '見本 太郎', '花 子', '例 四'], staff), 'A店');
  assert.equal(X.mostStore(['見本 太郎', '例 四'], staff), '');  // 1人ずつでは決めない
  assert.equal(X.mostStore(['外 一'], staff), '');
  // 同じ名前の人が2人いても、その店舗の半分より少なければ決めない(別の店舗のCSVかもしれない)
  const five = X.cleanStaff(['a', 'b', 'c', 'd', 'e'].map(name => ({ store: 'C店', name })));
  assert.equal(X.mostStore(['a', 'b', 'x', 'y'], five), ''); assert.equal(X.mostStore(['a', 'b', 'c', 'x', 'y'], five), 'C店');
});
test('別の店舗のCSVが混ざった店舗を元に戻す', () => {
  const people = X.cleanStaff([...'abcde'].map(name => ({ store: 'C店', name, rank: '上' })));
  const R = (name, nom, o = {}) => ({ store: 'C店', name, rank: '', nom: String(nom), free: '0', retail: '0', holidaySales: '', roleSales: '100', late: '', ...o });
  const team = sales => [...'abcde'].map((n, i) => R(n, sales[i], { rank: '上', late: n === 'a' ? '1' : '' }));
  // 別の店舗のCSVだけが入った: 知らない人のほうが、売上のある名簿の人より多い
  let rows = [...team([0, 0, 0, 0, 30]), R('x', 40), R('y', 30)];
  assert.deepEqual(X.unmix(rows, people), [{ store: 'C店', names: ['x', 'y'] }]);
  assert.deepEqual(rows.map(r => r.name + r.nom + r.free + r.roleSales), [...'abcde']); assert.equal(rows[0].late, '1'); // 遅刻などの入力は残す
  // 正しいCSVの後に別の店舗のCSVが入った: 全員の技術売上が、店の技術売上を超える
  rows = [...team([200, 100, 50, 10, 30]), R('x', 70)];
  assert.equal(X.unmix(rows, people).length, 1); assert.equal(rows.length, 5);
  // はじめての人がいるだけ、画面で足してランクを選んだ人、まだ売上がない月、名簿のない店舗は変えない
  for (const same of [[...team([40, 20, 10, 5, 5]), R('x', 20)], [...team([0, 0, 0, 0, 30]), R('x', 40, { rank: '上' }), R('y', 30, { rank: '上' })],
    [...team(['', '', '', '', '']), R('x', '', { free: '', retail: '' })], [R('x', 900, { store: 'D店' }), R('y', 900, { store: 'D店' })]]) {
    const was = structuredClone(same); assert.deepEqual(X.unmix(same, people), []); assert.deepEqual(same, was);
  }
  assert.deepEqual(X.strays([R('a', 1), R('x', 1), R('y', 1, { rank: '上' }), R('z', 1, { store: 'D店' })], people).map(r => r.name), ['x']);
});
test('給料を出している月は、25日から今月になる', () => {
  for (const [d, m] of [['2026-12-31', '2026-12'], ['2027-01-24', '2026-12'], ['2027-01-25', '2027-01'], ['2027-03-31', '2027-03'], ['2027-03-01', '2027-02']]) assert.equal(X.workMonth(new Date(`${d}T12:00:00`)), m);
});
test('端末に残っている行を、変わった名簿に合わせる', () => {
  const blank = () => ({ store: '', name: '', rank: '', role: '', multi: '', alias: '', family: '', base: '' });
  const row = o => ({ ...blank(), ...o }), man = o => X.cleanStaff([{ store: 'A店', ...o }])[0], see = r => [r.store, r.name, r.rank, r.role, r.multi].join('/');
  const rows = [row({ store: 'A店', name: 'x', rank: '上', nom: '100', roleSales: '900' }), row({ store: 'A店', name: 'y', rank: '上' })];
  const people = [man({ name: 'x', rank: '下' }), man({ name: 'y', rank: '上' })];
  assert.deepEqual(X.align(rows, people, blank), ['xのランク 上→下']);
  assert.equal(rows[0].nom, '100');
  rows[0].rank = '特'; rows[1].role = '長'; // 画面で選び直した分は、名簿が変わらない限り残る
  assert.deepEqual(X.align(rows, people, blank), []);
  assert.deepEqual(X.align(rows, [people[0], man({ name: 'y', rank: '中' })], blank), ['yのランク 上→中', 'yの役職 長→なし']);
  assert.equal(rows[0].rank, '特');
  // 2店舗で働く人の所属店舗が変わった: 前の店舗の行は売上だけにし、新しい所属店舗の行で手当を出す
  const two = [rows[0], row({ store: 'B店', name: 'z', rank: '上', role: '副', multi: 'yes', nom: '50', late: '1' })], z = man({ name: 'z', rank: '上', role: '副', multi: 'yes' });
  assert.deepEqual(X.align(two, [z], blank), ['zの所属店舗 B店→A店(副)']);
  assert.deepEqual(X.byStore(two).slice(1).map(see), ['A店/z/上/副/yes', 'B店/z/上//']);
  assert.deepEqual([two[1].nom, two[1].late, two[2].nom, two[2].roleSales], ['50', '1', '0', '900']);
  assert.deepEqual(X.align(two, [z], blank), []); assert.equal(two.length, 3);
  // 別の表示名で入っていた、もう1つの店舗の行も1人にまとめる。新しい行は、同じ店舗の人の次に並べる
  const alias = [rows[0], row({ store: 'B店', name: '見本 ブリーチ', nom: '50' }), row({ store: 'B店', name: 'w', rank: '上' })], m = man({ name: '見本', rank: '上', role: '副', multi: 'yes' });
  assert.deepEqual(X.align(alias, [m], blank), ['見本 ブリーチ(B店)を見本にまとめました']);
  assert.deepEqual(X.byStore(alias).map(see).slice(1), ['A店/見本/上/副/yes', 'B店/見本///', 'B店/w/上//']); assert.ok(X.isNamed(alias[1], '見本 ブリーチ'));
  assert.deepEqual(X.combine(X.byStore(alias)).map(x => x.into), [null, null, 1, null]);
  // 名簿の人だけを計算する店舗に残っている、ランクのない対象外の人は外す。ランクを選んだ人、売上のない人、合算する人は残す
  const only = [row({ store: 'B店', name: 'u', nom: '10' }), row({ store: 'B店', name: 'v', nom: '10', rank: '上' }), row({ store: 'B店', name: 't' }), row({ store: 'B店', name: '見本', nom: '5' })];
  assert.deepEqual(X.align(only, [m, X.cleanStaff([{ store: 'B店', name: 'w', rank: '上', only: 'yes' }])[0]], blank), ['計算に入れない人を外しました(u)']);
  assert.deepEqual(only.map(r => r.name), ['v', 't', '見本', '見本']);
  // 1人を別々の名前の2人として入れていた: 名簿で1人にしたら、同じ店舗の2行を足して1行にし、もう1つの店舗の分も合算する
  const same = [row({ store: 'A店', name: '見本', rank: '上', nom: '1,000', late: '1' }), row({ store: 'A店', name: '別名', rank: '上', role: '副', multi: 'yes', nom: '0', lifeSales: '30', roleSales: '900' }), row({ store: 'B店', name: '別名', nom: '50' })];
  assert.deepEqual(X.align(same, [man({ name: '見本', rank: '上', role: '副', multi: 'yes', alias: '別名' })], blank), ['別名(A店)を見本にまとめました', '別名(B店)を見本にまとめました', '見本の役職 なし→副']);
  assert.deepEqual(same.map(see), ['A店/見本/上/副/yes', 'B店/見本///']);
  assert.deepEqual([same[0].nom, same[0].late, same[0].lifeSales, same[0].roleSales], ['1000', '1', '30', '900']); assert.equal(X.combine(same)[0].row.nom, '1050');
  // 名簿に増えた2店舗の人は、所属店舗の売上がもうあるときだけ足す
  const one = [rows[0]]; assert.deepEqual(X.align(one, [z], blank), ['z(副)をA店に追加']); assert.equal(see(one[1]), 'A店/z/上/副/yes');
  const none = [row({ store: 'A店', name: 'x', rank: '上' })]; X.align(none, [z], blank); assert.equal(none.length, 1);
  // 計算に入れない人と、ランクのない人は変えない
  const off = [row({ store: 'A店', name: 'q', rank: '上' })]; assert.deepEqual(X.align(off, [man({ name: 'q', rank: '下', skip: 'yes' }), man({ name: 'q' })], blank), []);
});
