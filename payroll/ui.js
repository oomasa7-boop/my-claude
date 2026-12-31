// スタッフ用の画面の部品
const $ = id => document.getElementById(id);
const yen = n => n.toLocaleString('ja-JP') + '円';
function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
function line(label, value, how = '') { return el('div', { className: 'line' }, el('span', {}, label, ...(how ? [' ', el('span', { className: 'keep', textContent: how })] : [])), el('span', { textContent: value })); } // how: 途中で改行しない式
// 金額の欄: 右に「円」を出し、入れ終わったら 1,234,567 の形で見せる。押したときには書き換えない(選んだ範囲が外れて、数字がつながってしまうため)
function money(i) {
  const box = el('span', { className: 'yen' });
  i.replaceWith(box); box.append(i);
  i.addEventListener('blur', () => { const n = Shared.parseNum(i.value); if (n !== null && !Number.isNaN(n)) i.value = n.toLocaleString('ja-JP'); });
}
// 配布用ファイルに入れたルール。なければ、管理用の画面で設定したルール、専用リンクのルールの順に使う
const RULES = (() => {
  if (window.PAYROLL_DATA) return window.PAYROLL_DATA;
  try {
    const own = JSON.parse(localStorage.getItem('payroll.v1') || '{}');
    if (Object.values(own).some(m => m.rules.ranks.some(r => r.name))) return own;
  } catch {}
  return window.PAYROLL_LINK || {};
})();
function defaultMonth() { // 25日以降は今月、それより前は先月
  const d = new Date(); if (d.getDate() < 25) d.setMonth(d.getMonth(), 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
