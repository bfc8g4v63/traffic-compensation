import { isInjury, settlementInsurance, canConfirmFull, agreedOffset, agreementFields, calculate, formatDate, formatMoney, groupLabel, groupSide, isIncomeLoss, INSURANCE_TERMS, itemAmount, itemBasis, ITEM_DISPOSITIONS, liabilityByRole, PARTY_FIELDS, partyRoles, partyText, paymentDirection, planDraft, planItem, SCOPES, settlementParties } from './model.js';

export const escapeHtml = (input) => String(input ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

export function directionLabel(net, roles) {
  return paymentDirection(net === 0 ? 'none' : net < 0 ? 'a-to-b' : 'b-to-a', roles);
}

function reciprocalPayments(result, roles) {
  const payments = [
    [`${roles.a}給付${roles.b}`, result.payableToOther],
    [`${roles.b}給付${roles.a}`, result.payableToClaimant],
  ];
  return roles.a === '甲方' ? payments : payments.reverse();
}

export function breakdown(result, roles) {
  const vehicle = [
    [`${roles.a}給付${roles.b}財損（${formatMoney(result.groups.other)} × ${result.ownLiability}%）`, result.otherPropertyPayable],
    [`${roles.b}給付${roles.a}財損（${formatMoney(result.groups.own)} × ${100 - result.ownLiability}%）`, result.ownPropertyReceivable],
  ];
  if (roles.a === '乙方') vehicle.reverse();
  const injury = [
    [`${roles.a}人身損害原始金額`, result.groups.injury],
    [`${roles.b}給付${roles.a}人傷（${formatMoney(result.groups.injury)} × ${100 - result.ownLiability}%）`, result.injuryBeforeInsurance],
    [`${roles.a}人傷抵扣強制險`, result.insuranceApplied],
  ];
  if (result.groups.otherInjury) injury.push(
    [`${roles.b}人身損害原始金額`, result.groups.otherInjury],
    [`${roles.a}給付${roles.b}人傷（${formatMoney(result.groups.otherInjury)} × ${result.ownLiability}%）`, result.otherInjuryBeforeInsurance],
    [`${roles.b}人傷抵扣強制險`, result.otherInsuranceApplied],
  );
  return [...vehicle, ...injury, ...reciprocalPayments(result, roles).map(([label, amount]) => [`${label}小計`, amount, true])];
}

function reportHeader(title, subtitle) {
  return `<header class="paper-header"><h2>${title}</h2><p class="report-subheading">${subtitle}</p></header>`;
}

function itemTable(claim, { includeEvidence = true, showSubtotals = false } = {}) {
  const { items } = claim;
  if (!items.length) return '<p>尚無損害項目。</p>';
  const roles = partyRoles(claim.settlement);
  const rows = [];
  const incomeTotals = new Map();
  for (const item of items) {
    if (isIncomeLoss(item)) {
      incomeTotals.set(item.group, (incomeTotals.get(item.group) ?? 0) + itemAmount(item, claim));
    } else {
      const basis = itemBasis(item, claim) + (includeEvidence && item.evidence ? `\n${partyText(item.evidence, roles)}` : '');
      rows.push([item.group, partyText(item.name, roles), basis, itemAmount(item, claim)]);
    }
  }
  for (const [group, total] of incomeTotals) rows.push([group, '工作收入損失合計', '依當事人填報金額', total]);
  rows.sort(([a], [b]) => Number(roles[groupSide(a)] === '乙方') - Number(roles[groupSide(b)] === '乙方'));
  const totals = showSubtotals ? itemSubtotals(claim) : '';
  return `<table aria-label="損害明細">
    <colgroup><col style="width:18%"><col style="width:24%"><col style="width:40%"><col style="width:18%"></colgroup>
    <thead><tr><th scope="col">類別</th><th scope="col">項目</th><th scope="col">${includeEvidence ? '計算依據與佐證' : '計算依據'}</th><th scope="col" class="paper-num">金額（元）</th></tr></thead>
    <tbody>${rows.map(([group, name, basis, amount]) =>
      `<tr><td>${groupLabel(group, roles)}</td><td>${escapeHtml(name)}</td><td><p>${escapeHtml(basis)}</p></td><td class="paper-num">${formatMoney(amount)}</td></tr>`).join('')}</tbody>
    ${totals}</table>`;
}

function itemSubtotals(claim) {
  const { groups } = calculate(claim);
  const amounts = { a: groups.own + groups.injury, b: groups.other + groups.otherInjury };
  const sides = new Set(claim.items.map(({ group }) => groupSide(group)));
  return `<tfoot>${settlementParties(claim.settlement).filter(({ side }) => sides.has(side)).map(({ role, side }) =>
    totalRow(`${role}所列損害小計`, formatMoney(amounts[side]), 3, false)).join('')}</tfoot>`;
}

function totalRow(label, amount, columns, emphasis = true) {
  return `<tr${emphasis ? ' class="result-total"' : ''}><th scope="row" colspan="${columns}">${label}</th><td class="paper-num">${amount}</td></tr>`;
}

function resultTable(result, roles, compact = false) {
  const lines = compact ? reciprocalPayments(result, roles) : breakdown(result, roles);
  return `<table aria-label="賠償試算結果"><colgroup><col style="width:72%"><col style="width:28%"></colgroup>
    <tbody>${lines.map(([label, number, emphasized]) => totalRow(label, formatMoney(number), 1, emphasized ?? false)).join('')}</tbody>
    <tfoot>${totalRow(`抵銷後淨給付　${directionLabel(result.net, roles)}`, formatMoney(Math.abs(result.net)), 1)}</tfoot></table>`;
}

function liabilityText(claim) {
  const { first, second } = liabilityByRole(claim);
  return `甲方 ${first}%／乙方 ${second}%`;
}

const roundingNote = '金額四捨五入至元。雙向給付分別取整後計算抵銷淨額。';

function calculation(claim, { files, includeExtras }) {
  const result = calculate(claim);
  const roles = partyRoles(claim.settlement);
  const fileList = files.length ? `<h3>佐證附件清單</h3><ol class="attachment-index">${files.map((file) => `<li>${escapeHtml(file.name)}</li>`).join('')}</ol>` : '';
  return `${reportHeader('交通事故損害賠償試算表', escapeHtml(claim.name))}
    <div class="report-meta"><p>事故日期　${formatDate(claim.date)}</p><p>肇事責任試算　${liabilityText(claim)}</p>
    <p>治療期間　共 ${claim.months} 個月、已納入 ${claim.elapsed} 個月</p>
    <p>強制險抵扣　${roles.a} ${formatMoney(claim.insurance)} 元、${roles.b} ${formatMoney(claim.otherInsurance)} 元</p></div>
    <h3>一、損害明細</h3>${itemTable(claim, { showSubtotals: true })}
    <section class="result-section"><h3>二、賠償試算結果（新臺幣元）</h3>${resultTable(result, roles)}
    <p class="report-note">${roundingNote} 人傷按肇責計算後扣除填報的強制險給付，最低為零。</p></section>
    ${includeExtras && claim.notes ? `<h3>案件備註</h3><p>${escapeHtml(partyText(claim.notes, roles))}</p>` : ''}${includeExtras ? fileList : ''}`;
}

const field = (value) => value ? escapeHtml(value) : '＿＿＿＿＿＿';

function partyTable(draft, parties) {
  const fields = Object.entries(PARTY_FIELDS).filter(([key]) =>
    !['PoliceRef', 'Agent'].includes(key) || draft['a' + key] || draft['b' + key]);
  return `<table class="party-table" aria-label="立和解書人資料"><colgroup><col style="width:24%"><col style="width:38%"><col style="width:38%"></colgroup>
    <thead><tr><th scope="col">欄位</th>${parties.map(({ role }) => `<th scope="col">${role}</th>`).join('')}</tr></thead>
    <tbody>${fields.map(([key, label]) => `<tr><th scope="row">${label}</th>${parties.map(({ side }) => `<td>${field(draft[side + key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function settlementAnnex(claim, items, draft, legacy = false) {
  const insurance = settlementInsurance(claim, items, draft);
  const scopedClaim = { ...claim, items, ...insurance };
  const result = calculate(scopedClaim);
  const roles = partyRoles(draft);
  const note = [
    ['injury', 'insurance', result.insuranceApplied],
    ['otherInjury', 'otherInsurance', result.otherInsuranceApplied],
  ].map(([group, field, applied]) => {
    const role = roles[groupSide(group)];
    if (applied > 0) return ` ${role}人傷已抵扣強制險給付 ${formatMoney(applied)} 元。`;
    return claim[field] && !insurance[field] && items.some(item => item.group === group)
      ? ` ${role}人傷的強制險給付另行核對。` : '';
  }).join('');
  return `<section class="report-annex">
      ${reportHeader(legacy ? '附件　和解範圍試算明細' : '附件　所列項目試算參考', '約定給付與結清範圍依和解書正文。')}
      ${itemTable(scopedClaim, { includeEvidence: legacy, showSubtotals: true })}
      <section class="result-section"><h3>肇責分攤與抵銷試算（新臺幣元）</h3>
      <p>肇責比例試算　${liabilityText(claim)}</p>
      ${resultTable(result, partyRoles(draft), !legacy || draft.scope !== 'civil')}
      <p class="report-note">${roundingNote}${note}</p></section>
    </section>`;
}

function agreedTotals(claim, plan, roles) {
  const offset = agreedOffset(claim, plan);
  const payment = offset ?? plan;
  const totalText = payment.amount === '' ? '待約定' : formatMoney(payment.amount);
  const direction = payment.amount === '' || !payment.direction ? '' : `　${paymentDirection(payment.direction, roles)}`;
  const enteredLabel = '按肇責抵銷小計';
  return `<tfoot>
    ${offset?.count ? totalRow(`${enteredLabel}　${paymentDirection(offset.direction, roles)}`, formatMoney(offset.amount), 2, false) : ''}
    ${totalRow(`本次約定給付總額${direction}`, totalText, 2)}
    </tfoot>`;
}

function settlementPlan(claim) {
  const draft = claim.settlement;
  const roles = partyRoles(draft);
  const plan = planDraft(draft);
  const included = settlementParties(draft).flatMap(({ side }) =>
    claim.items.filter((item) => groupSide(item.group) === side && planItem(plan, item).disposition !== 'reserved'));
  const advances = included.filter((item) => planItem(plan, item).disposition === 'advance');
  const full = plan.fullConfirmed === true && canConfirmFull(claim);
  let title = '交通事故民事部分和解書';
  if (full) title = SCOPES.civil.title;
  else if (advances.length && advances.length === included.length) title = '交通事故先行給付協議書';
  else if (advances.length) title = '交通事故部分和解及先行給付協議書';
  else if (included.length && included.every(item => !isInjury(item.group))) title = SCOPES.property.title;
  else if (included.length && included.every(item => isInjury(item.group))) title = SCOPES.injury.title;
  const publicName = (item) => isIncomeLoss(item) ? '工作收入損失' : partyText(item.name, roles);
  const reservedItems = claim.items.filter(item => planItem(plan, item).disposition === 'reserved');
  const reserved = new Set(reservedItems.map(item => roles[groupSide(item.group)] + publicName(item)));
  const hasEntered = included.some(item => planItem(plan, item).amount !== '');
  function amountLabel(item, { amount, disposition }) {
    const auto = plan.paymentMode !== 'fixed';
    const owner = groupSide(item.group);
    const payer = owner === 'a' ? 'b' : 'a';
    const payerShare = payer === 'b' ? claim.liability : 100 - claim.liability;
    if (disposition === 'settled' && !isInjury(item.group) && payerShare === 0 && (auto || amount === '' || amount === 0)) {
      return '0（自行負擔）';
    }
    if (auto && (amount !== '' || disposition === 'settled')) {
      const base = amount === '' ? itemAmount(item, claim) : amount;
      return `${formatMoney(base)} × ${payerShare}%`;
    }
    if (amount !== '') return formatMoney(amount);
    return disposition === 'settled' && !hasEntered && plan.amount !== '' ? '併入約定總額' : '待約定';
  }
  const table = `<table aria-label="本次和解與給付明細">
      <colgroup><col style="width:58%"><col style="width:18%"><col style="width:24%"></colgroup>
      <thead><tr><th scope="col">類別、項目及範圍</th><th scope="col">處理方式</th><th scope="col" class="paper-num">約定金額（元）</th></tr></thead>
      <tbody>${included.length ? included.map((item) => {
        const entry = planItem(plan, item);
        return `<tr><td><p>${groupLabel(item.group, roles)}　${escapeHtml(publicName(item))}${entry.details ? `\n${escapeHtml(partyText(entry.details, roles))}` : ''}</p></td>
          <td>${ITEM_DISPOSITIONS[entry.disposition]}</td><td class="paper-num">${amountLabel(item, entry)}</td></tr>`;
      }).join('') : '<tr><td colspan="3">本次處理項目　＿＿＿＿＿＿</td></tr>'}</tbody>
      ${agreedTotals(claim, plan, roles)}</table>`;
  const reservation = full ? '雙方另行確認，本次約定履行完畢後，本次事故所生全部民事損害均結清。'
    : advances.length ? '先行給付之款項列入日後結算，屆時扣除已實際給付之金額。先行給付項目的餘額及未列明結清之損害，均保留請求權，得另行協商。'
      : '未列為「本次結清」的財物及人身損害，其請求權均予保留，得另行協商。';
  const advanceOnly = advances.length > 0 && advances.length === included.length;
  const coverage = `<p>${advanceOnly ? '本次僅約定先行給付，各項損害均未結清。' : full ? '雙方已確認全部民事損害均結清。' : '本次結清範圍限於表中標示「本次結清」之項目。'}雙方應付之淨額以「本次約定給付總額」欄所載為準。</p>${table}
      <p>${reservation}</p>
      ${reserved.size ? `<p>已列明的保留項目　${[...reserved].map(escapeHtml).join('、')}</p>` : ''}`;
  const annex = draft.attachSchedule && included.length ? settlementAnnex(claim, included, agreementFields(claim)) : '';
  const medicalReserved = reservedItems.some(item => isInjury(item.group) && (item.method === 'followup' || /醫療|醫藥|復健|診療/.test(item.name)));
  return { title, coverage, advanceOnly, annex, medicalReserved, full };
}

function settlement(claim) {
  const draft = agreementFields(claim);
  const roles = partyRoles(draft);
  const parties = settlementParties(draft);
  const scope = SCOPES[draft.scope];
  const plan = draft.plan ? settlementPlan(claim) : null;
  const medicalReserved = plan ? plan.medicalReserved : draft.scope === 'property';
  const insuranceNote = draft.insuranceTerms === 'separate' && medicalReserved
    ? `。各方得就保留之醫療費用另行申請強制險給付。日後結算相關人身損害賠償時，已實際領取之強制險給付依法列入計算。` : '';
  const manualFull = !plan && draft.fullConfirmed === true && canConfirmFull(claim);
  const title = plan?.title ?? (draft.scope === 'civil' && !manualFull ? '交通事故民事部分和解書' : scope.title);
  const amount = draft.amount === '' ? '＿＿＿＿＿＿' : formatMoney(draft.amount);
  const date = (value) => value ? `西元 ${formatDate(value)}` : '西元＿＿年＿＿月＿＿日';
  const payment = draft.direction === 'none' ? `<p>${paymentDirection(draft.direction, roles)}。約定金額　新臺幣 0 元整</p>` : `
      <p>付款方向　${field(paymentDirection(draft.direction, roles))}　　約定金額　新臺幣 ${amount} 元整</p>
      <p>給付方式　${field(draft.method)}　　給付期限　${date(draft.paymentDate)}</p>
      ${draft.paymentDetails || draft.method.includes('分期') ? `<p class="payment-details">匯款及分期細節　${field(partyText(draft.paymentDetails, roles))}</p>` : ''}`;
  const annex = !plan && draft.attachSchedule
    ? settlementAnnex(claim, claim.items.filter((item) =>
      draft.scope === 'civil' || (draft.scope === 'injury') === isInjury(item.group)), draft, true) : '';
  return `${reportHeader(title, '和解書稿')}
    <h3>一、立和解書人</h3>${partyTable(draft, parties)}
    <h3>二、事故事實</h3>
    <div class="accident-details">
      <p>事故日期　${date(claim.date)}　　事故時間　${field(draft.accidentTime)}</p>
      <p>事故地點　${field(draft.accidentPlace)}</p>
      ${draft.handlingRef ? `<p>處理機關及案號　${field(draft.handlingRef)}</p>` : ''}
    </div>
    <p>事實及經過　${field(partyText(draft.facts, roles))}</p>
    <div class="paper-terms${plan ? ' planned-terms' : ''}">
      <h3>三、和解範圍與保留權利</h3>
      <p>雙方同意，本次和解所列項目以肇責比例 ${liabilityText(claim)} 作為協商計算基礎。</p>
      ${plan?.coverage ?? `<p>${manualFull ? '雙方另行確認，本次約定履行完畢後，本次事故所生全部民事損害均結清。' : scope.covered + ' ' + scope.reserved}</p>
      <p>納入和解的項目　${field(partyText(draft.scopeItems, roles))}</p>
      <p>本次約定給付總額　${draft.amount === '' ? '待約定' : `新臺幣 ${amount} 元`}</p>`}
      <h3>四、給付及保險約定</h3>
      <div class="paper-payment">${payment}
      <p>強制險給付約定　${field(INSURANCE_TERMS[draft.insuranceTerms])}${insuranceNote}</p></div>
      <h3>五、履行及其他約定</h3>
      <p>${plan?.advanceOnly ? '本次款項僅作日後結算扣抵。' : plan?.full || manualFull ? '本書所列義務履行完畢後，本次事故所生全部民事損害均結清。' : plan ? '本書所列義務履行完畢後，雙方就明列為「本次結清」的項目結清。'
        : '本書所列義務履行完畢後，雙方就約定範圍結清。'}刑事告訴、保險請求及第三人權利依相關法令辦理。</p>
      <p>保留事項及其他約定　${field(partyText(draft.terms, roles))}</p><p>本書一式兩份，由雙方各執一份。</p>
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
