import { agreementFields, calculate, DIRECTIONS, formatDate, formatDetail, formatMoney, GROUPS, isIncomeLoss, INSURANCE_TERMS, itemAmount, itemBasis, ITEM_DISPOSITIONS, PARTY_FIELDS, planDraft, planItem, roundDollar, SCOPES, settlementParties } from './model.js';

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
    [`對方應賠我方財損（${formatDetail(result.groups.own)} × ${100 - result.ownLiability}%）`, result.ownPropertyReceivable],
    [`我方應賠對方財損（${formatDetail(result.groups.other)} × ${result.ownLiability}%）`, result.otherPropertyPayable],
    [directionLabel(result.propertyNet, '財損抵銷後淨'), Math.abs(result.propertyNet), true],
  ];
  const injury = [
    ['人身損害原始金額', result.groups.injury],
    [`按肇責計算後人傷賠償（${formatDetail(result.groups.injury)} × ${100 - result.ownLiability}%）`, result.injuryBeforeInsurance],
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

function itemTable(claim, scope, { includeEvidence = true, showTotals = false } = {}) {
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
      const basis = itemBasis(item, claim) + (includeEvidence && item.evidence ? `\n${item.evidence}` : '');
      rows.push([item.group, item.name, basis, itemAmount(item, claim)]);
    }
  }
  if (hasIncome) rows.push(['injury', '工作收入損失合計', '依當事人填報金額', incomeTotal]);
  const totals = showTotals ? itemTotals(rows) : '';
  return `<table aria-label="損害明細">
    <colgroup><col style="width:18%"><col style="width:24%"><col style="width:40%"><col style="width:18%"></colgroup>
    <thead><tr><th scope="col">類別</th><th scope="col">項目</th><th scope="col">${includeEvidence ? '計算依據與佐證' : '計算依據'}</th><th scope="col" class="paper-num">金額（元）</th></tr></thead>
    <tbody>${rows.map(([group, name, basis, amount]) =>
      `<tr><td>${GROUPS[group]}</td><td>${escapeHtml(name)}</td><td><p>${escapeHtml(basis)}</p></td><td class="paper-num">${formatDetail(amount)}</td></tr>`).join('')}</tbody>
    ${totals}</table>`;
}

function itemTotals(rows) {
  let own = 0;
  let other = 0;
  for (const [group, , , amount] of rows) {
    if (group === 'other') other += amount;
    else own += amount;
  }
  const bothSides = rows.some(([group]) => group === 'other') && rows.some(([group]) => group !== 'other');
  const subtotal = (label, amount) =>
    `<tr><th scope="row" colspan="3">${label}</th><td class="paper-num">${formatDetail(amount)}</td></tr>`;
  return `<tfoot>
    ${bothSides ? subtotal('我方所列損害小計', own) + subtotal('對方所列損害小計', other) : ''}
    <tr class="result-total"><th scope="row" colspan="3">所列項目試算總計</th><td class="paper-num">${formatDetail(own + other)}</td></tr>
  </tfoot>`;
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

function partyTable(draft, parties) {
  const fields = Object.entries(PARTY_FIELDS).filter(([key]) =>
    !['PoliceRef', 'Agent'].includes(key) || draft['a' + key] || draft['b' + key]);
  return `<table class="party-table" aria-label="立和解書人資料"><colgroup><col style="width:24%"><col style="width:38%"><col style="width:38%"></colgroup>
    <thead><tr><th scope="col">欄位</th>${parties.map(({ role }) => `<th scope="col">${role}</th>`).join('')}</tr></thead>
    <tbody>${fields.map(([key, label]) => `<tr><th scope="row">${label}</th>${parties.map(({ side }) => `<td>${field(draft[side + key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function paymentDirection(direction, parties) {
  if (!direction || direction === 'none') return DIRECTIONS[direction];
  const [payer, recipient] = direction.split('-to-');
  const roleFor = (side) => parties.find((party) => party.side === side).role;
  return `${roleFor(payer)}給付${roleFor(recipient)}`;
}

function settlementPlan(claim) {
  const draft = claim.settlement;
  const plan = planDraft(draft);
  const included = claim.items.filter((item) => planItem(plan, item).disposition !== 'reserved');
  const advances = included.filter((item) => planItem(plan, item).disposition === 'advance');
  const full = draft.plan === 'full' && included.length > 0 && included.length === claim.items.length;
  const title = full ? '交通事故民事和解書'
    : draft.plan === 'vehicle' ? SCOPES.property.title
      : advances.length ? '交通事故部分和解及先行給付協議書' : '交通事故部分和解書';
  const publicName = (item) => isIncomeLoss(item) ? '工作收入損失' : item.name;
  const reserved = new Set(claim.items.filter((item) => planItem(plan, item).disposition === 'reserved').map(publicName));
  const amountLabel = ({ amount, disposition }) => amount !== '' ? formatMoney(amount)
    : disposition === 'settled' && plan.amount !== '' ? '併入約定總額' : '待約定';
  const table = included.length ? `<table aria-label="本次和解與給付明細">
      <colgroup><col style="width:58%"><col style="width:18%"><col style="width:24%"></colgroup>
      <thead><tr><th scope="col">類別、項目及範圍</th><th scope="col">處理方式</th><th scope="col" class="paper-num">約定金額（元）</th></tr></thead>
      <tbody>${included.map((item) => {
        const entry = planItem(plan, item);
        return `<tr><td><p>${GROUPS[item.group]}　${escapeHtml(publicName(item))}${entry.details ? `\n${escapeHtml(entry.details)}` : ''}</p></td>
          <td>${ITEM_DISPOSITIONS[entry.disposition]}</td><td class="paper-num">${amountLabel(entry)}</td></tr>`;
      }).join('')}</tbody></table>` : '<p>本次處理項目　＿＿＿＿＿＿</p>';
  const coverage = `<p>本次結清及先行給付的範圍，以本書逐項記載為準。</p>${table}
      ${advances.length ? '<p>先行給付之款項列入日後結算。相關差額與後續損害之請求權，均予保留。</p>' : ''}
      ${full ? '<p>雙方就上表所列損害達成民事和解。其餘約定依本書所載。</p>'
        : '<p>未列為「本次結清」的財物及人身損害，其請求權均予保留，得另行協商。</p>'}
      ${reserved.size ? `<p>已列明的保留項目　${[...reserved].map(escapeHtml).join('、')}</p>` : ''}`;
  const annex = draft.attachSchedule && included.length ? `<section class="report-annex">
      ${reportHeader('附件　所列項目試算參考', '依所列損害的原始金額加總。實際給付與結清範圍依和解書正文。')}
      ${itemTable({ ...claim, items: included }, 'civil', { includeEvidence: false, showTotals: true })}
    </section>` : '';
  return { title, coverage, annex };
}

function settlement(claim) {
  const draft = agreementFields(claim.settlement);
  const parties = settlementParties(draft);
  const scope = SCOPES[draft.scope];
  const plan = draft.plan ? settlementPlan(claim) : null;
  const amount = draft.amount === '' ? '＿＿＿＿＿＿' : formatMoney(draft.amount);
  const date = (value) => value ? `西元 ${formatDate(value)}` : '西元＿＿年＿＿月＿＿日';
  const payment = draft.direction === 'none' ? `<p>${DIRECTIONS.none}。</p>` : `
      <p>付款方向　${field(paymentDirection(draft.direction, parties))}　　約定金額　新臺幣 ${amount} 元整</p>
      <p>給付方式　${field(draft.method)}　　給付期限　${date(draft.paymentDate)}</p>
      ${draft.paymentDetails || draft.method.includes('分期') ? `<p>匯款及分期細節　${field(draft.paymentDetails)}</p>` : ''}`;
  const annex = !plan && draft.attachSchedule ? `<section class="report-annex">
      ${reportHeader('附件　和解範圍試算明細', '約定金額及結清範圍依和解書正文')}
      ${itemTable(claim, draft.scope)}
      <h3>範圍內試算結果（新臺幣元）</h3>${resultTable(calculate(claim), draft.scope)}
      <p class="report-note">依我方 ${100 - claim.liability}%、對方 ${claim.liability}% 之肇責條件試算。合計由未取整金額四捨五入至元。</p>
    </section>` : '';
  return `${reportHeader(plan?.title ?? scope.title, '和解書稿')}
    <h3>一、立和解書人</h3>${partyTable(draft, parties)}
    <h3>二、事故事實</h3>
    <div class="accident-details">
      <p>事故日期　${date(claim.date)}　　事故時間　${field(draft.accidentTime)}</p>
      <p>事故地點　${field(draft.accidentPlace)}</p>
      ${draft.handlingRef ? `<p>處理機關及案號　${field(draft.handlingRef)}</p>` : ''}
    </div>
    <p>事實及經過　${field(draft.facts)}</p>
    <div class="paper-terms${plan ? ' planned-terms' : ''}">
      <h3>三、和解範圍與保留權利</h3>
      ${plan?.coverage ?? `<p>${scope.covered} ${scope.reserved}</p>
      <p>納入和解的項目　${field(draft.scopeItems)}</p>`}
      <h3>四、給付及保險約定</h3>
      ${payment}
      <p>強制險給付約定　${field(INSURANCE_TERMS[draft.insuranceTerms])}</p>
      <h3>五、履行及其他約定</h3>
      <p>${plan ? '本書所列義務履行完畢後，雙方就明列為「本次結清」的項目結清。'
        : '本書所列義務履行完畢後，雙方就約定範圍結清。'}刑事告訴、保險請求及第三人權利依相關法令辦理。</p>
      <p>保留事項及其他約定　${field(draft.terms)}</p><p>本書一式兩份，由雙方各執一份。</p>
    </div>
    <div class="signature-grid">
      ${parties.map(({ role, side }) => `<section><h3>${role}簽名或蓋章</h3><p>${field(draft[side + 'Name'])}　簽章　＿＿＿＿</p>
      ${draft[side + 'Agent'] ? `<p>代理人　${field(draft[side + 'Agent'])}　簽章　＿＿＿＿</p>` : ''}</section>`).join('')}
      <section class="signature-other"><p>見證人　${field(draft.witness)}　簽章　＿＿＿＿</p>
      <p>簽署日期　${date(draft.signDate)}　　簽署地點　${field(draft.signPlace)}</p></section>
    </div>${plan?.annex ?? annex}`;
}

export function renderReport(claim, type, options = { files: [], includeExtras: false }) {
  return type === 'settlement' ? settlement(claim) : calculation(claim, options);
}
