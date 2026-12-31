// 実行: node --test payroll/calc.test.js
// 公開リポジトリのため、数字はすべて架空のもの
const test = require('node:test');
const assert = require('node:assert');
const { calc, parseNum } = require('./calc.js');

const R = {
  tax: 'ex', free: '10', holidayRate: '10', absent: '3000', late: '1000',
  ranks: [{ name: '固定', fixed: '100000', comm: '' }, { name: '歩合', fixed: '110000', comm: 'yes' }],
  nom: [{ from: '', rate: '20' }, { from: '1000000', rate: '30' }],
  retail: [{ from: '', rate: '5' }, { from: '10000', rate: '8' }],
  roles: [{ name: '役職', rate: '0.5' }]
};
const run = (row, r) => calc({ ...R, ...r }, row);

test('固定のランクは、固定給に店販歩合を足す', () => {
  assert.equal(run({ rank: '固定', nom: '9000000', retail: '9999' }).total, 100500);
  assert.equal(run({ rank: '固定', retail: '10000' }).total, 100800);
});
test('歩合のランクは、保証額と技術歩合の高いほう', () => {
  const low = run({ rank: '歩合', nom: '500000', free: '50000', retail: '10000' });
  assert.deepEqual([low.useFixed, low.total], [true, 110800]);
  const high = run({ rank: '歩合', nom: '999999', free: '100000' });
  assert.deepEqual([high.useFixed, high.total], [false, 210000]);
});
test('境目ちょうどから上の率を全体にかける', () => assert.equal(run({ rank: '歩合', nom: '1,000,000' }).total, 300000));
test('税込入力は税抜に直してから境目を判定', () => {
  assert.equal(run({ rank: '歩合', nom: '1100000' }, { tax: 'in' }).total, 300000);
  assert.equal(run({ rank: '歩合', nom: '1099990' }, { tax: 'in' }).nomRate, 20);
});
test('手当と控除', () => {
  const r = run({ rank: '固定', role: '役職', roleSales: '2000000', family: '1000', holidaySales: '20000', adj: '7000',
    absent: '1', late: '1', early: '1', trip: '500' });
  assert.deepEqual([r.rolePay, r.gross, r.deduct, r.total], [10000, 120000, 5000, 114500]);
});
test('休日手当は固定のランクだけ。税込なら税抜に直す', () => {
  assert.equal(run({ rank: '固定', holidaySales: '11000' }, { tax: 'in' }).holiday, 1000);
  const r = run({ rank: '歩合', nom: '0', holidaySales: '10000' });
  assert.deepEqual([r.holiday, r.notes.length], [0, 1]);
  assert.ok(run({ rank: '固定', holidaySales: '1' }, { holidayRate: '' }).errors.length);
});
test('ライフカルテは店販と合算して率を決め、合計にかける', () => {
  const r = run({ rank: '固定', retail: '6000', lifeSales: '4000' });
  assert.deepEqual([r.retail, r.lifeSales, r.retailRate, r.retailPay, r.total], [6000, 4000, 8, 800, 100800]);
  assert.equal(run({ rank: '固定', retail: '6000', lifeSales: '3999' }).total, 100500);
  assert.equal(run({ rank: '固定', lifeSales: '11000' }, { tax: 'in' }).total, 100800);
  assert.equal(run({ rank: '歩合', nom: '0', lifeSales: '10000' }).total, 110800);
});
test('間違った入力やルール不足は計算せずエラー', () => {
  for (const [row, r] of [
    [{ rank: 'ない' }], [{ rank: '歩合', nom: 'abc' }], [{ rank: '歩合', nom: '-1' }], [{ rank: '固定', late: '0.5' }],
    [{ rank: '固定', absent: '99' }], [{ rank: '固定', role: 'ない' }], [{ rank: '固定', late: '1' }, { late: '' }],
    [{ rank: '歩合', nom: '1' }, { free: '' }], [{ rank: '歩合', nom: '1' }, { nom: [{ from: '', rate: '101' }] }],
    [{ rank: '歩合', nom: '1' }, { nom: [{ from: '', rate: '1' }, { from: '0', rate: '2' }] }]
  ]) {
    const c = run(row, r);
    assert.ok(c.errors.length, JSON.stringify(row)); assert.equal(c.total, undefined);
  }
});
test('未入力なら計算しない。売上0なら保証額', () => {
  assert.ok(run({}).empty); assert.ok(run({ rank: '歩合', nom: '' }).empty);
  assert.equal(run({ rank: '歩合', nom: '0' }).total, 110000);
});
test('全角やカンマも読める', () => assert.equal(parseNum('１，２３４円'), 1234));
