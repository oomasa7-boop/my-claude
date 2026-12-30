// 実行: node --test payroll/calc.test.js
const test = require('node:test');
const assert = require('node:assert');
const { calc, parseNum } = require('./calc.js');

const S = { tax: 'ex', method: 'whole', guarantee: '', tiers: [{ from: '', rate: '30' }, { from: '500000', rate: '40' }] };
const run = (row, s) => calc({ ...S, ...s }, row);

test('全体方式: 境目ちょうどから上の率', () => {
  assert.equal(run({ sales: '499999' }).total, 150000);
  assert.equal(run({ sales: '500,000' }).total, 200000);
});
test('超過分方式: 超えた分だけ上の率', () => {
  assert.equal(run({ sales: '800000' }, { method: 'slice' }).total, 270000);
  assert.equal(run({ sales: '500000' }, { method: 'slice' }).total, 150000);
});
test('税込の売上は税抜に直して計算', () => {
  const r = run({ sales: '1100000' }, { tax: 'in' });
  assert.equal(r.base, 1000000);
  assert.equal(r.total, 400000);
});
test('個別の歩合率が歩合表より優先', () => {
  assert.equal(run({ sales: '1000000', rate: '42.5' }).total, 425000);
  assert.equal(run({ sales: '1000000', rate: '45' }, { tiers: [{ from: '', rate: '' }] }).total, 450000);
});
test('歩合が保障給に届かなければ差額を足す', () => {
  const r = run({ sales: '300000', hours: '160' }, { guarantee: '1200' });
  assert.deepEqual([r.comm, r.topUp, r.total], [90000, 102000, 192000]);
  assert.equal(run({ sales: '1000000', hours: '160' }, { guarantee: '1200' }).topUp, 0);
});
test('割増: 残業25%・60時間超50%・深夜25%・休日35%', () => {
  const p = row => run({ sales: '1000000', hours: '200', ...row }).premium; // 1時間2000円
  assert.equal(p({ ot: '20' }), 10000);
  assert.equal(p({ ot: '70' }), 40000);
  assert.equal(p({ night: '10' }), 5000);
  assert.equal(p({ holiday: '10' }), 7000);
});
test('間違った入力は計算せずエラー', () => {
  for (const [row, s] of [
    [{ sales: 'abc' }], [{ sales: '-1' }], [{ sales: '1', rate: '101' }],
    [{ sales: '1', ot: '5' }], [{ sales: '1', hours: '10', ot: '11' }],
    [{ sales: '1' }, { tiers: [{ from: '', rate: '' }] }],
    [{ sales: '1' }, { tiers: [{ from: '', rate: '30' }, { from: '0', rate: '40' }] }]
  ]) {
    const r = run(row, s);
    assert.ok(r.errors.length); assert.equal(r.total, undefined);
  }
});
test('売上が空なら未入力、0なら0円', () => {
  assert.ok(run({ sales: '' }).empty);
  assert.equal(run({ sales: '0' }).total, 0);
});
test('全角やカンマも読める', () => assert.equal(parseNum('１，２３４円'), 1234));
