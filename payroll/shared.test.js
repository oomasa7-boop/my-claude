// 実行: node --test payroll/shared.test.js (データはすべて架空)
const test = require('node:test');
const assert = require('node:assert');
const X = require('./shared.js');

test('申告は文章にして戻せる。複数人・全角コロン・前後の文章も読める', () => {
  const a = { ...X.blankReport(), month: '2030-01', name: '見本 A', nom: '1,000', total: '5' };
  const got = X.fromReports('おつかれさまです\n' + X.toReport(a) + '\n' + X.HEAD + '\r\n名前：見本B\r\n店販売上： 20');
  assert.deepEqual(got[0], a);
  assert.deepEqual([got.length, got[1].name, got[1].retail], [2, '見本B', '20']);
});
test('Shift_JISとUTF-8を読み分ける', () => {
  assert.equal(X.decode(Uint8Array.from([0x8e, 0x77, 0x96, 0xbc])), '指名');
  assert.equal(X.decode(new TextEncoder().encode('指名')), '指名');
});
test('CSVの引用符・改行・カンマ', () => assert.deepEqual(X.parseCsv('\ufeffa,b\r\n"1,000","x""\ny"\r\n\r\n'), [['a', 'b'], ['1,000', 'x"\ny']]));
test('題名の行を飛ばして見出しを見つける', () => assert.equal(X.findHeader([['売上明細'], ['会計日', 'スタッフ', '区分', '指名', '金額'], ['2030/01/01', 'A', '施術', '有', '1']]), 1));

const map = { mode: 'detail', tax: 'in', staff: 0, date: 1, amount: 2, kind: 3, shimei: 4, kinds: { 施術: 'tech', 店販: 'retail', 入金: 'skip' }, shimeis: { 有: 'nom', 無: 'free' } };
test('明細を、月・指名・フリー・店販に分けて税抜で集計。返金は引く', () => {
  const r = X.aggregate([['見本 A', '2030/1/5', '11,000', '施術', '有'], ['見本　A', '20300106', '-1,100', '施術', '有'], ['見本A', '2030-01-07', '5500', '施術', '無'],
    ['見本A', '2030年1月8日', '2200', '店販', '有'], ['見本A', '2030/1/9', '99', '入金', ''], ['見本A', '2030/02/01', '11000', '施術', '有']], map, '2030-01');
  assert.deepEqual(r.by, { 見本a: { name: '見本 A', nom: 9000, free: 5000, retail: 2000 } });
  assert.deepEqual([r.errors, r.used, r.otherMonth], [[], 5, 1]);
});
test('指名料とオプションは技術売上に入る', () => {
  assert.deepEqual(['施術', '指名料', 'オプション', '店販', '入金'].map(X.guessKind), ['tech', 'tech', 'tech', 'retail', '']);
});
test('読めない行は黙って飛ばさずエラーにする', () => {
  assert.equal(X.aggregate([['A', '2030/1/1', 'abc', '施術', '有'], ['A', '', '1', '施術', '有'], ['', '2030/1/1', '1', '施術', '有']], map, '2030-01').errors.length, 3);
});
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
  const f = (allTech, allOpt, nomTech, nomOpt) => X.fromCopied({ allTech, allOpt, nomTech, nomOpt });
  assert.deepEqual(f('1,000', '100', '700', '50'), { nom: 750, free: 350 });
  assert.deepEqual(f('1000', '', '0', ''), { nom: 0, free: 1000 });
  assert.ok(f('', '', '700', '').missing); assert.ok(f('1000', '', '', '').missing);
  for (const bad of [['100', '', '200', ''], ['100', '5', '50', '6'], ['x', '', '1', '']]) assert.ok(f(...bad).error);
});
test('スタッフ別の集計CSV', () => {
  const head = ['スタッフ名', '指名技術売上', 'フリー技術売上', '店販売上'];
  assert.deepEqual(['staff', 'nom', 'free', 'retail'].map(k => X.guessCol(head, k)), [0, 1, 2, 3]);
  const r = X.aggregate([['A', '100', '20', '3']], { mode: 'summary', tax: 'ex', date: -1, staff: 0, nom: 1, free: 2, retail: 3 }, '2030-01');
  assert.deepEqual(r.by.a, { name: 'A', nom: 100, free: 20, retail: 3 });
});
