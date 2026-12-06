import { calculate, DIRECTIONS, formatDate, formatDetail, formatMoney, GROUPS, isIncomeLoss, itemAmount, itemBasis, PARTY_FIELDS, roundDollar, SCOPES } from './model.js';

export const escapeHtml = (input) => String(input ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

export function directionLabel(net, label = '預估淨') {
  const rounded = roundDollar(net);
  if (!rounded) return label + '額';
  return label + (rounded < 0 ? '付款' : '收款');
}

export function breakdown(result, scope = 'civil') {
  const vehicle = [
    ['對方應賠我方財損', result.ownPropertyReceivable],
    ['我方應賠對方財損', result.otherPropertyPayable],
    [directionLabel(result.propertyNet, '財損抵銷後淨'), Math.abs(result.propertyNet), true],
  ];
  const injury = [
    ['人身損害原始金額', result.groups.injury],
    ['按肇責計算後人傷賠償', result.injuryBeforeInsurance],
    ['實際抵扣強制險給付', result.insuranceApplied],
    ['抵扣後人傷賠償', result.injuryReceivable, true],
  ];
  if (scope === 'property') return vehicle;
  if (scope === 'injury') return injury;
  return [['原始求償總額', result.original], ...vehicle, ...injury];
}

function reportHeader(title, subtitle) {
  return `<header class="paper-header"><h2>${title}</h2><p class="report-subheading">${subtitle}</p></header>`;
}

function itemTable(claim, scope) {
  const items = claim.items.filter((item) => scope === 'civil' || (scope === 'injury' ? item.group === 'injury' : item.group !== 'injury'));
  if (!items.length) return '<p>尚無損害項目。</p>';
  const rows = [];
  let hasIncome = false;
  let incomeTotal = 0;
  for (const item of items) {
    if (isIncomeLoss(item)) {
      hasIncome = true;
      incomeTotal += itemAmount(item, claim);
    } else {
      const basis = itemBasis(item, claim) + (item.evidence ? `\n${item.evidence}` : '');
      rows.push([item.group, item.name, basis, itemAmount(item, claim)]);
    }
  }
  if (hasIncome) rows.push(['injury', '工作收入損失合計', '依當事人填報金額', incomeTotal]);
  return `<table aria-label="損害明細">
    <colgroup><col style="width:18%"><col style="width:24%"><col style="width:40%"><col style="width:18%"></colgroup>
    <thead><tr><th scope="col">類別</th><th scope="col">項目</th><th scope="col">計算依據與佐證</th><th scope="col" class="paper-num">金額（元）</th></tr></thead>
    <tbody>${rows.map(([group, name, basis, amount]) =>
      `<tr><td>${GROUPS[group]}</td><td>${escapeHtml(name)}</td><td><p>${escapeHtml(basis)}</p></td><td class="paper-num">${formatDetail(amount)}</td></tr>`).join('')}</tbody></table>`;
}

function resultTable(result, scope) {
  const lines = breakdown(result, scope);
  if (scope === 'civil') lines.push([directionLabel(result.net), Math.abs(result.net), true]);
  return `<table aria-label="賠償試算結果"><colgroup><col style="width:72%"><col style="width:28%"></colgroup>
    <tbody>${lines.map(([label, number, emphasized]) => `<tr${emphasized ? ' class="result-total"' : ''}><th scope="row">${label}</th><td class="paper-num">${formatMoney(number)}</td></tr>`).join('')}</tbody></table>`;
}

function calculation(claim, { files, includeExtras }) {
  const result = calculate(claim);
  const fileList = files.length ? `<h3>佐證附件清單</h3><ol class="attachment-index">${files.map((file) => `<li>${escapeHtml(file.name)}</li>`).join('')}</ol>` : '';
  return `${reportHeader('交通事故損害賠償試算表', escapeHtml(claim.name))}
    <div class="report-meta"><p>事故日期　${formatDate(claim.date)}</p><p>肇事責任　我方 ${result.ownLiability}%／對方 ${claim.liability}%</p>
    <p>治療期間　共 ${claim.months} 個月、已納入 ${claim.elapsed} 個月</p>
    <p>填報強制險抵扣金額　${formatDetail(claim.insurance)} 元</p></div>
    <h3>一、損害明細</h3>${itemTable(claim, 'civil')}
    <section class="result-section"><h3>二、賠償試算結果（新臺幣元）</h3>${resultTable(result, 'civil')}
    <p class="report-note">財損淨額依雙方同意抵銷之情境計算。人傷先依肇責計算，再抵扣強制險給付，最低為零。明細顯示至小數第二位，合計由未取整金額四捨五入至元。</p></section>
    ${includeExtras && claim.notes ? `<h3>案件備註</h3><p>${escapeHtml(claim.notes)}</p>` : ''}${includeExtras ? fileList : ''}`;
}

const field = (value) => value ? escapeHtml(value) : '＿＿＿＿＿＿';

function partyTable(draft) {
  return `<table aria-label="立和解書人資料"><colgroup><col style="width:24%"><col style="width:38%"><col style="width:38%"></colgroup>
    <thead><tr><th scope="col">欄位</th><th scope="col">甲方（我方）</th><th scope="col">乙方（對方）</th></tr></thead>
    <tbody>${Object.entries(PARTY_FIELDS).map(([key, label]) => `<tr><th scope="row">${label}</th><td>${field(draft['a' + key])}</td><td>${field(draft['b' + key])}</td></tr>`).join('')}</tbody></table>`;
}

function settlement(claim) {
  const draft = claim.settlement;
  const scope = SCOPES[draft.scope];
  const amount = draft.amount === '' ? '＿＿＿＿＿＿' : formatMoney(draft.amount);
  const date = (value) => value ? formatDate(value) : '＿＿年＿＿月＿＿日';
  const annex = draft.attachSchedule ? `<section class="report-annex">
      ${reportHeader('附件　和解範圍試算明細', '約定給付金額依和解書正文')}
      ${itemTable(claim, draft.scope)}
      <h3>範圍內試算結果（新臺幣元）</h3>${resultTable(calculate(claim), draft.scope)}
      <p class="report-note">依我方 ${100 - claim.liability}%、對方 ${claim.liability}% 之肇責條件試算。合計由未取整金額四捨五入至元。</p>
    </section>` : '';
  return `${reportHeader(scope.title, '和解書稿')}
    <h3>一、立和解書人</h3>${partyTable(draft)}
    <h3>二、事故事實</h3>
    <p>事故日期　${date(claim.date)}　　事故時間　${field(draft.accidentTime)}</p>
    <p>事故地點　${field(draft.accidentPlace)}</p><p>事實及經過　${field(draft.facts)}</p>
    <div class="paper-terms">
      <h3>三、和解範圍與保留權利</h3>
      <p>${scope.covered} ${scope.reserved}</p>
      <p>雙方保留依法行使之刑事程序權利及向保險人請求給付之權利。第三人權利及各項法定期間依相關法令辦理。</p>
      <h3>四、約定給付</h3>
      <p>付款方向　${field(DIRECTIONS[draft.direction])}　　約定金額　新臺幣 ${amount} 元整</p>
      <p>給付方式　${field(draft.method)}　　給付期限　${date(draft.paymentDate)}</p>
      <h3>五、和解項目及補充約定</h3>
      <p>${field(draft.terms)}</p><p>本書一式兩份，由雙方各執一份。</p>
    </div>
    <div class="signature-grid">
      <section><h3>甲方簽名或蓋章</h3><p>${field(draft.aName)}　簽章　＿＿＿＿</p></section>
      <section><h3>乙方簽名或蓋章</h3><p>${field(draft.bName)}　簽章　＿＿＿＿</p></section>
      <section class="signature-other"><p>見證人　${field(draft.witness)}　簽章　＿＿＿＿</p>
      <p>簽署日期　${date(draft.signDate)}　　簽署地點　${field(draft.signPlace)}</p></section>
    </div>${annex}`;
}

export function renderReport(claim, type, options = { files: [], includeExtras: false }) {
  return type === 'settlement' ? settlement(claim) : calculation(claim, options);
}
