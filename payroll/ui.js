// スタッフ用の画面の部品
const $ = id => document.getElementById(id);
const yen = n => n.toLocaleString('ja-JP') + '円';
function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
function line(label, value, cls = '') { return el('div', { className: 'line ' + cls }, el('span', { textContent: label }), el('span', { textContent: value })); }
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
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, first = Object.keys(RULES).sort()[0];
  return first && ym < first ? first : ym;
}
