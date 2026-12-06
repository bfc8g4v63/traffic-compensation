import { blankItem, makeCase } from '../docs/model.js';

export function testCase() {
  const claim = makeCase('測試案件', '2025-04-11');
  claim.months = 4;
  claim.elapsed = 1;
  claim.items = [
    { name: '車輛維修', group: 'own', amount: 12000 },
    { name: '對方財物修理', group: 'other', amount: 4800 },
    { name: '醫療支出', amount: 2000 },
    { name: '後續照護', method: 'followup', cost: 200, visits: 2 },
    { name: '私用補充名稱甲', method: 'dayLoss', dayAmount: 750, days: 3.5, evidence: '私用收入佐證甲' },
    { name: '私用補充名稱乙', method: 'income', amount: 1475, evidence: '私用收入佐證乙' },
  ].map((item) => ({ ...blankItem(), ...item }));
  return claim;
}
