import assert from 'node:assert/strict';
import test from 'node:test';
import { agreementFields, applyPreset, BACKUP_VERSION, blankItem, calculate, formatMoney, itemAmount, parseBackup, planDraft } from '../docs/model.js';
import { renderReport } from '../docs/report.js';
import { testCase } from './fixture.mjs';

test('雙方人傷分別扣抵保險、逐項套用範本與備份還原', () => {
  const claim = testCase();
  claim.items = [
    { ...blankItem(), name: '甲薪資', method: 'income', amount: 10000, timing: 'occurred' },
    { ...blankItem(), name: '乙薪資', method: 'income', group: 'otherInjury', amount: 8000, timing: 'occurred' },
    { ...blankItem(), name: '車損', group: 'own', amount: 3000, timing: 'future' },
  ];
  claim.insurance = 500;
  claim.otherInsurance = 1000;
  const draft = claim.settlement;
  draft.plan = 'selected';
  const plan = draft.plans.selected = planDraft(draft);
  applyPreset(claim, plan);
  assert.equal(Object.keys(plan.items).length, 2);
  for (let percent = 0; percent <= 100; percent++) {
    claim.liability = percent;
    const net = Math.max(0, 100 * percent - 500) - Math.max(0, 80 * (100 - percent) - 1000);
    assert.equal(agreementFields(claim).amount, Math.abs(net));
    assert.equal(agreementFields(claim).direction, net > 0 ? 'b-to-a' : net < 0 ? 'a-to-b' : 'none');
  }
  const restored = parseBackup({ version: BACKUP_VERSION, cases: [claim] })[0];
  assert.equal(restored.otherInsurance, 1000);
  assert.equal(restored.items[1].timing, 'occurred');
  const report = renderReport(restored, 'settlement');
  assert.match(report, /人身損害部分和解書/);
  assert.equal(report.match(/工作收入損失合計/g).length, 2);
  assert.doesNotMatch(report, /甲薪資|乙薪資/);
  draft.plan = 'advance';
  const advance = draft.plans.advance = planDraft(draft);
  applyPreset(claim, advance);
  assert.match(renderReport(claim, 'settlement'), /<h2>交通事故先行給付協議書/);
});

test('all 101 liability percentages offset property and other losses in reports', () => {
  const claim = testCase();
  claim.items = [
    { ...blankItem(), name: '機車維修', group: 'own', amount: 15150 },
    { ...blankItem(), name: '外套', group: 'own', amount: 1290 },
    { ...blankItem(), name: '對方車損', group: 'other', amount: 20927 },
    { ...blankItem(), name: '醫療', group: 'injury', amount: 3000 },
  ];
  claim.insurance = 500;
  claim.settlement.scope = 'civil';
  for (let percentage = 0; percentage <= 100; percentage++) {
    claim.liability = percentage;
    const result = calculate(claim);
    const toOther = Math.round(20927 * (100 - percentage) / 100);
    const property = Math.round(16440 * percentage / 100) - toOther;
    const net = Math.round(16440 * percentage / 100 + Math.max(0, 3000 * percentage / 100 - 500)) - toOther;
    assert.equal(result.propertyNet, property);
    assert.equal(result.net, net);
    for (const type of ['calculation', 'settlement']) {
      const html = renderReport(claim, type);
      assert.ok(html.includes(`16,440 × ${percentage}%`));
      assert.ok(html.includes(`20,927 × ${100 - percentage}%`));
      assert.ok(html.includes(formatMoney(Math.abs(net))));
    }
  }
});

test('calculates a lump sum and a daily income loss without monthly salary', () => {
  const claim = testCase();
  assert.equal(formatMoney(calculate(claim).net), '19,300');
  assert.equal(itemAmount(claim.items[3], claim), 1200);
  assert.equal(itemAmount(claim.items[4], claim), 2625);
  claim.liability = 90;
  const result = calculate(claim);
  assert.equal(formatMoney(result.net), '16,890');
  assert.equal(formatMoney(result.propertyNet), '10,320');
  assert.equal(formatMoney(result.injuryReceivable), '6,570');
});

test('insurance deductions are limited to the injury award and property can be net payable', () => {
  const claim = testCase();
  claim.insurance = 50000;
  claim.liability = 10;
  const result = calculate(claim);
  assert.equal(result.insuranceApplied, result.injuryBeforeInsurance);
  assert.equal(result.injuryReceivable, 0);
  assert.equal(formatMoney(result.net), '-3,120');
  assert.equal(formatMoney(-0.01), '0');
  assert.equal(formatMoney(0.5), '1');
});

test('settlement annex follows the selected scope and user input is escaped', () => {
  const claim = testCase();
  claim.settlement.aName = '<img src=x onerror=alert(1)>';
  const property = renderReport(claim, 'settlement');
  assert.match(property, /財物損害部分和解書/);
  assert.match(property, /保留雙方就本次事故所生人身傷害/);
  assert.match(property, /車輛維修/);
  assert.match(property, /&lt;img/);
  assert.doesNotMatch(property, /醫療支出|工作收入損失合計|<img/);
  claim.settlement.scope = 'injury';
  const injury = renderReport(claim, 'settlement');
  assert.match(injury, /醫療支出/);
  assert.doesNotMatch(injury, /車輛維修/);
});

test('PDF reports group income losses and omit private details by default', () => {
  const claim = testCase();
  claim.notes = '私用案件備註';
  const files = [{ name: '私人附件名稱.pdf' }];
  const standard = renderReport(claim, 'calculation', { files, includeExtras: false });
  assert.match(standard, /工作收入損失合計[\s\S]*4,100/);
  assert.doesNotMatch(standard, /私用|私人附件|750|2,625|1,475|3\.5/);
  const withExtras = renderReport(claim, 'calculation', { files, includeExtras: true });
  assert.match(withExtras, /私用案件備註[\s\S]*私人附件名稱/);
  assert.doesNotMatch(withExtras, /私用收入佐證|750|2,625|1,475|3\.5/);
  claim.settlement.scope = 'injury';
  const settlement = renderReport(claim, 'settlement');
  assert.match(settlement, /工作收入損失合計[\s\S]*4,100/);
  assert.doesNotMatch(settlement, /私用|750|2,625|1,475|3\.5/);
});

test('older backups convert wage entries without retaining salary fields', () => {
  const claim = { ...testCase(), salary: 45000, divisor: 30 };
  claim.items = [{ ...blankItem(), name: '舊版工作損失', method: 'wages', days: 3, wageLoss: 80 }];
  const [converted] = parseBackup({ version: 1, cases: [claim] });
  assert.equal(converted.items[0].method, 'income');
  assert.equal(converted.items[0].amount, 3600);
  assert.doesNotMatch(JSON.stringify(converted), /salary|divisor|wageLoss|45000/);
});

test('existing backups retain party and payment information when role fields are absent', () => {
  const claim = testCase();
  claim.settlement.aName = '原我方';
  claim.settlement.bName = '原對方';
  claim.settlement.direction = 'b-to-a';
  for (const key of ['ownRole', 'aPoliceRef', 'bPoliceRef', 'aAgent', 'bAgent', 'handlingRef', 'scopeItems', 'paymentDetails', 'insuranceTerms']) {
    delete claim.settlement[key];
  }
  delete claim.settlement.plan;
  delete claim.settlement.plans;
  const [restored] = parseBackup({ version: 2, cases: [claim] });
  const report = renderReport(restored, 'settlement');
  assert.equal(restored.settlement.ownRole, 'a');
  assert.equal(restored.settlement.scopeItems, '');
  assert.equal(restored.settlement.insuranceTerms, '');
  assert.match(report, /<td>原我方<\/td><td>原對方<\/td>/);
  assert.match(report, /乙方給付甲方/);
  assert.doesNotMatch(report, /警方資料當事人代號/);
});

test('plan backups keep separate terms and reject incompatible or missing damage entries', () => {
  const claim = testCase();
  const draft = claim.settlement;
  const [vehicle, , injury] = claim.items;
  draft.plan = 'vehicle';
  draft.plans.vehicle = {
    ...planDraft(draft), amount: 9500,
    items: { [vehicle.id]: { disposition: 'settled', amount: 9500, details: '<特定項目>' } },
  };
  draft.plan = 'advance';
  draft.plans.advance = {
    ...planDraft(draft), amount: 600,
    items: { [injury.id]: { disposition: 'advance', amount: 600, details: '指定期間' } },
  };
  const read = () => parseBackup({ version: BACKUP_VERSION, cases: [claim] })[0];
  assert.deepEqual(read().settlement.plans, draft.plans);
  const advance = renderReport(read(), 'settlement');
  assert.match(advance, /先行給付協議書[\s\S]*指定期間[\s\S]*先行給付[\s\S]*600/);
  assert.doesNotMatch(advance, /9,500|12,000|私用/);
  draft.plan = 'vehicle';
  const property = renderReport(read(), 'settlement');
  assert.match(property, /財物損害部分和解書[\s\S]*&lt;特定項目&gt;[\s\S]*9,500/);
  assert.doesNotMatch(property, /指定期間|<特定項目>/);
  draft.plans.vehicle.items[injury.id] = draft.plans.advance.items[injury.id];
  assert.match(renderReport(read(), 'settlement'), /部分和解及先行給付協議書/);
  draft.plans.vehicle.items[injury.id] = { disposition: 'invalid', amount: '', details: '' };
  assert.throws(read);
  delete draft.plans.vehicle.items[injury.id];
  claim.items.splice(2, 1);
  assert.throws(read);
});

test('plan annex rounds its selected losses and nets reciprocal liability payments', () => {
  const claim = testCase();
  const draft = claim.settlement;
  const [vehicle, other, , , wagesPerDay, wagesTotal] = claim.items;
  claim.liability = 70;
  claim.insurance = 1200;
  wagesTotal.amount = 1475.34;
  draft.plan = 'selected';
  draft.plans.selected = {
    ...planDraft(draft), paymentMode: 'fixed', amount: 8500,
    items: Object.fromEntries([vehicle, other, wagesPerDay, wagesTotal].map(({ id }) =>
      [id, { disposition: 'settled', amount: '', details: '' }])),
  };
  const html = renderReport(claim, 'settlement');
  const [, annex] = html.split('<section class="report-annex">');
  assert.match(annex, /工作收入損失合計[\s\S]*4,100<\/td>/);
  assert.match(annex, /甲方所列損害小計<\/th><td class="paper-num">16,100<\/td>/);
  assert.match(annex, /乙方所列損害小計<\/th><td class="paper-num">4,800<\/td>/);
  assert.match(annex, /甲方給付乙方<\/th><td class="paper-num">1,440/);
  assert.match(annex, /乙方給付甲方<\/th><td class="paper-num">11,270/);
  assert.match(annex, /抵銷後淨給付　乙方給付甲方<\/th><td class="paper-num">9,830/);
  assert.doesNotMatch(annex, /醫療支出|後續照護|8,500|20,900|我方|對方|\d\.\d/);
  assert.match(html, /約定金額　新臺幣 8,500 元整/);
});

test('backup validation rejects invalid dates, inactive money fields and duplicate IDs', () => {
  const claim = testCase();
  const backup = (...cases) => parseBackup({ version: BACKUP_VERSION, cases });
  assert.equal(backup(claim)[0].name, claim.name);
  assert.throws(() => backup(claim, claim));
  assert.throws(() => backup({ ...claim, date: '2026-02-30' }));
  assert.throws(() => backup({ ...claim, items: [blankItem()] }));
  claim.settlement.direction = 'none';
  claim.settlement.amount = 100;
  assert.throws(() => backup(claim));
});
test('settled property belonging to the fully liable party is marked self-funded', () => {
  const claim = testCase();
  const draft = claim.settlement;
  draft.plan = 'selected';
  const plan = draft.plans.selected = planDraft(draft);
  for (const item of claim.items) plan.items[item.id] = { disposition: 'settled', amount: '', details: '' };
  const report = () => renderReport(claim, 'settlement');
  for (const [role, percentage, owner] of [['b',100,'甲方'], ['a',100,'乙方'], ['b',0,'乙方']]) {
    draft.ownRole = role;
    claim.liability = percentage;
    const rows = report().match(/<tr>[^]*?<\/tr>/g).filter(row => row.includes('0（自行負擔）'));
    assert.equal(rows.length, 1);
    assert.ok(rows[0].includes(owner + '財物損害'));
  }
  plan.items[claim.items[0].id].amount = 123;
  assert.match(report(), /0（自行負擔）/);
  plan.paymentMode = 'fixed';
  assert.doesNotMatch(report(), /0（自行負擔）/);
  claim.liability = 90;
  assert.doesNotMatch(report(), /0（自行負擔）/);
});
test('report title follows actual scope, with separate confirmation for full settlement', () => {
  const claim = testCase();
  const draft = claim.settlement;
  draft.plan = 'full';
  const plan = draft.plans.full = planDraft(draft);
  const title = () => renderReport(claim, 'settlement').match(/<h2>(.*?)<\/h2>/)[1];
  assert.equal(title(), '交通事故民事部分和解書');
  const settle = item => plan.items[item.id] = { disposition: 'settled', amount: '', details: '' };
  settle(claim.items[0]);
  assert.equal(title(), '交通事故財物損害部分和解書');
  claim.items.forEach(settle);
  assert.equal(title(), '交通事故民事部分和解書');
  plan.fullConfirmed = true;
  assert.equal(title(), '交通事故民事和解書');
  delete plan.items[claim.items[0].id];
  assert.equal(title(), '交通事故民事部分和解書');
  draft.plan = '';
  draft.scope = 'civil';
  assert.equal(title(), '交通事故民事部分和解書');
  draft.fullConfirmed = true;
  assert.equal(title(), '交通事故民事和解書');
});
