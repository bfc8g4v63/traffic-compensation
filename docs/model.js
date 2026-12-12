export const STORAGE_KEY = 'traffic-claim.public.tw.v2';
export const BACKUP_VERSION = 3;
export const GROUPS = {
  own: '財物損害',
  other: '財物損害',
  injury: '人身損害',
  otherInjury: '人身損害',
};
export const groupSide = group => ['other', 'otherInjury'].includes(group) ? 'b' : 'a';
export const isInjury = group => group === 'injury' || group === 'otherInjury';
export const categories = group => isInjury(group)
  ? ['未分類', '其他損害', '醫療相關費用', '工作收入損失', '生活必要支出', '勞動能力減損', '精神慰撫金']
  : ['未分類', '其他財物損害', '車輛損害', '其他損害'];
export function categoryOf(item) {
  if (isIncomeLoss(item)) return '工作收入損失';
  if (item.method === 'followup') return '醫療相關費用';
  return item.category || categories(item.group)[0];
}
export const groupLabel = (group, roles) => roles[groupSide(group)] + GROUPS[group];
export const partyText = (text, roles) => text.replace(/我方|對方/g, (word) => roles[word === '我方' ? 'a' : 'b']);
export const METHODS = {
  fixed: '固定金額',
  followup: '後續醫療費用',
  income: '工作收入損失（直接填總額）',
  dayLoss: '工作收入損失（按日估算）',
};
export const isIncomeLoss = (item) => item.method === 'income' || item.method === 'dayLoss';

const decimals = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
export const formatDetail = (value) => decimals.format(value || 0);
export const roundDollar = (value) => Math.round(Number(Math.abs(value).toFixed(8))) * Math.sign(value) || 0;
export const formatMoney = (value) => whole.format(roundDollar(value));
export const formatDate = (date) => date ? date.replaceAll('-', '/') : '未填寫';
export const blankItem = () => ({ id: crypto.randomUUID(), name: '', group: 'injury', method: 'fixed', amount: 0, cost: 0, visits: 1, days: 0, dayAmount: 0, evidence: '' });
export const PARTY_FIELDS = { Name: '姓名或名稱', Id: '身分證字號或統編', Phone: '聯絡電話', Address: '地址', Plate: '車牌號碼', PoliceRef: '警方資料當事人代號', Agent: '代理人姓名' };
export const SCOPES = {
  property: {
    title: '交通事故財物損害部分和解書',
    covered: '甲乙雙方僅就本次事故中明列之車輛及其他財物損害達成和解。',
    reserved: '本和解保留雙方就本次事故所生人身傷害及其衍生損害之權利，包含既有症狀加重、後續醫療、復健、交通費、薪資損失、勞動能力減損、後遺症及精神慰撫金等，得依法另行主張。',
  },
  injury: {
    title: '交通事故人身損害部分和解書',
    covered: '甲乙雙方僅就本次事故中明列之人身損害達成和解。',
    reserved: '本和解保留雙方就本次事故所生財物損害依法另行主張之權利。其餘保留項目依本書所載約定。',
  },
  civil: {
    title: '交通事故民事和解書',
    covered: '甲乙雙方就本次事故中明列之財物損害與人身損害達成民事和解。',
    reserved: '本和解之效力以本書明列的民事賠償項目及範圍為限。其餘保留項目依本書所載約定。',
  },
};
export const DIRECTIONS = { 'b-to-a': ['b', 'a'], 'a-to-b': ['a', 'b'], none: [] };
export function paymentDirection(direction, roles) {
  if (!direction) return '';
  if (direction === 'none') return '雙方無須另行給付';
  const [payer, recipient] = DIRECTIONS[direction];
  return `${roles[payer]}給付${roles[recipient]}`;
}
export const INSURANCE_TERMS = {
  included: '和解金額包含強制汽車責任保險給付',
  separate: '強制汽車責任保險給付另計',
  written: '依其他約定欄所載',
};
export const SETTLEMENT_PLANS = {
  vehicle: { name: '財物損害先行和解', description: '套用後結清雙方財物損害，人身損害保留另議。' },
  selected: { name: '已發生損害先行和解', description: '僅結清標為已發生的項目，預估或未確認的項目保留另議。' },
  advance: { name: '部分和解及先行給付', description: '已發生的財損結清，已發生的人身損害先行給付，請逐筆填寫給付金額。' },
  full: { name: '全部民事損害和解', description: '將全部項目列為結清後，仍須另行確認全部民事損害均結清。' },
  custom: { name: '自訂和解範圍', description: '新增項目預設保留另議。請逐項選擇處理方式及約定範圍。' },
};
export const ITEM_DISPOSITIONS = {
  reserved: '保留另議',
  settled: '本次結清',
  advance: '先行給付',
};
const RESERVED_ITEM = { disposition: 'reserved', amount: '', details: '' };
const PAYMENT_DEFAULTS = {
  paymentMode: 'ratio', direction: '', amount: '', method: '', paymentDate: '', paymentDetails: '',
  insuranceTerms: '', terms: '',
};
const DRAFT_DEFAULTS = {
  ownRole: 'a', aPoliceRef: '', bPoliceRef: '', aAgent: '', bAgent: '',
  handlingRef: '', scopeItems: '', paymentDetails: '', insuranceTerms: '',
  plan: '', fullConfirmed: false,
};

export function applyPreset(claim, plan) {
  const key = claim.settlement.plan;
  const entries = [];
  for (const item of claim.items) {
    const property = !isInjury(item.group);
    const occurred = item.timing === 'occurred';
    const include = key === 'full' || (key === 'vehicle' && property) ||
      (occurred && ['selected', 'advance'].includes(key));
    if (!include) continue;
    const disposition = key === 'advance' && !property ? 'advance' : 'settled';
    const previous = planItem(plan, item);
    entries.push([item.id, { disposition, details: previous.details,
      amount: previous.disposition === disposition ? previous.amount : '' }]);
  }
  plan.fullConfirmed = false;
  plan.items = Object.fromEntries(entries);
  if (plan.direction === 'none' && entries.some(([, entry]) => entry.disposition === 'advance')) {
    plan.direction = '';
    plan.amount = '';
  }
}

export function planDraft(draft) {
  return draft.plans[draft.plan] ?? { ...PAYMENT_DEFAULTS, items: {} };
}

export function planItem(plan, item) {
  return Object.hasOwn(plan.items, item.id) ? plan.items[item.id] : RESERVED_ITEM;
}

export function canConfirmFull(claim) {
  const draft = claim.settlement;
  if (!draft.plan) return draft.scope === 'civil';
  const plan = planDraft(draft);
  return claim.items.length > 0 && claim.items.every(item => planItem(plan, item).disposition === 'settled');
}

export function agreedOffset(claim, plan, draft = claim.settlement) {
  const settings = plan ?? draft;
  if (settings.paymentMode === 'fixed') return null;
  const items = [];
  for (const item of claim.items) {
    if (!plan) {
      if (draft.scope === 'civil' || (draft.scope === 'injury') === isInjury(item.group)) items.push(item);
      continue;
    }
    const entry = planItem(plan, item);
    if (entry.disposition === 'reserved' || (entry.disposition === 'advance' && entry.amount === '')) continue;
    items.push(entry.amount === '' ? item : { ...item, method: 'fixed', amount: entry.amount });
  }
  if (!items.length) return { count: 0, amount: '', direction: '' };
  const net = calculate({ ...claim, items, ...settlementInsurance(claim, items, settings) }).net;
  return { count: items.length, amount: Math.abs(net), direction: net > 0 ? 'b-to-a' : net < 0 ? 'a-to-b' : 'none' };
}

export function settlementInsurance(claim, items, payment) {
  const ids = new Set(items.map(item => item.id));
  const included = group => payment.insuranceTerms !== 'separate' &&
    claim.items.every(item => item.group !== group || ids.has(item.id));
  return {
    insurance: included('injury') ? claim.insurance : 0,
    otherInsurance: included('otherInjury') ? claim.otherInsurance ?? 0 : 0,
  };
}

export function agreementFields(claim) {
  const draft = claim.settlement;
  const plan = draft.plan ? planDraft(draft) : null;
  const payment = plan ? Object.fromEntries(Object.keys(PAYMENT_DEFAULTS).map(key => [key, plan[key]])) : draft;
  const offset = agreedOffset(claim, plan);
  return offset ? { ...draft, ...payment, amount: offset.amount, direction: offset.direction } : { ...draft, ...payment };
}

// Keep the stored sides independent of the displayed contract roles for existing backups.
export const partyRoles = ({ ownRole }) => ownRole === 'b' ? { a: '乙方', b: '甲方' } : { a: '甲方', b: '乙方' };
export function settlementParties(draft) {
  const { ownRole } = draft;
  return [
    { role: '甲方', side: ownRole === 'b' ? 'b' : 'a' },
    { role: '乙方', side: ownRole === 'b' ? 'a' : 'b' },
  ];
}

export function liabilityByRole(claim) {
  const first = claim.settlement.ownRole === 'b' ? claim.liability : 100 - claim.liability;
  return { first, second: 100 - first };
}

export function blankSettlement() {
  const parties = {};
  for (const prefix of ['a', 'b']) for (const field of Object.keys(PARTY_FIELDS)) parties[prefix + field] = '';
  return { ...parties, ...DRAFT_DEFAULTS, ...PAYMENT_DEFAULTS, plans: {}, scope: 'property', accidentTime: '', accidentPlace: '', facts: '', signDate: '', signPlace: '', witness: '', attachSchedule: true };
}

export function makeCase(name = '新案件', date = '', notes = '') {
  return { id: crypto.randomUUID(), name, date, notes, liability: 100, months: 0, elapsed: 0, insurance: 0, otherInsurance: 0, items: [], settlement: blankSettlement(), updatedAt: new Date().toISOString() };
}

export function itemAmount(item, claim) {
  switch (item.method) {
    case 'followup': return item.cost * item.visits * Math.max(0, claim.months - claim.elapsed);
    case 'dayLoss': return item.dayAmount * item.days;
    default: return item.amount;
  }
}

export function itemBasis(item, claim) {
  switch (item.method) {
    case 'followup': return `每次 ${formatMoney(item.cost)} 元 × 每月 ${item.visits} 次 × ${Math.max(0, claim.months - claim.elapsed)} 個月`;
    case 'dayLoss': return `每日實際損失 ${formatMoney(item.dayAmount)} 元 × ${formatDetail(item.days)} 天`;
    case 'income': return '依填報的工作收入損失總額';
    default: return '固定金額';
  }
}

export function calculate(claim) {
  const groups = { own: 0, other: 0, injury: 0, otherInjury: 0 };
  for (const item of claim.items) groups[item.group] += itemAmount(item, claim);
  const liability = claim.liability / 100;
  const ownLiability = 100 - claim.liability;
  const ownPropertyReceivable = groups.own * liability;
  const otherPropertyPayable = groups.other * ownLiability / 100;
  const injuryBeforeInsurance = groups.injury * liability;
  const insuranceApplied = Math.min(claim.insurance, injuryBeforeInsurance);
  const injuryReceivable = injuryBeforeInsurance - insuranceApplied;
  const payableToClaimant = roundDollar(ownPropertyReceivable + injuryReceivable);
  const otherInjuryBeforeInsurance = groups.otherInjury * ownLiability / 100;
  const otherInsuranceApplied = Math.min(claim.otherInsurance ?? 0, otherInjuryBeforeInsurance);
  const payableToOther = roundDollar(otherPropertyPayable + (otherInjuryBeforeInsurance - otherInsuranceApplied));
  const propertyNet = roundDollar(ownPropertyReceivable) - roundDollar(otherPropertyPayable);
  return {
    groups, ownLiability, ownPropertyReceivable, otherPropertyPayable, propertyNet,
    otherInjuryBeforeInsurance, otherInsuranceApplied,
    injuryBeforeInsurance, insuranceApplied, injuryReceivable,
    original: groups.own + groups.injury,
    payableToClaimant, payableToOther, net: payableToClaimant - payableToOther,
  };
}

const validText = (value, max) => typeof value === 'string' && value.length <= max;
const validNumber = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const validInteger = (value, min, max) => Number.isInteger(value) && validNumber(value, min, max);
const validId = (id) => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
const validAmount = (value) => validNumber(value, 0, 999999999);
const validAgreedAmount = (value) => value === '' || validInteger(value, 0, 999999999999);
const isRecord = (value) => value && typeof value === 'object' && !Array.isArray(value);
const paymentLimits = { terms: 1200, paymentDetails: 600 };
const distinctIds = (entries) => new Set(entries.map(({ id }) => id)).size === entries.length;

function validItem(item) {
  return item && validId(item.id) && validText(item.name, 100) && item.name.trim() &&
    Object.hasOwn(GROUPS, item.group) && Object.hasOwn(METHODS, item.method) &&
    (item.category === '' || categories(item.group).includes(item.category)) &&
    ['', 'occurred', 'future'].includes(item.timing ?? '') &&
    (isInjury(item.group) || item.method === 'fixed') && validNumber(item.amount, 0, 999999999999) &&
    validAmount(item.cost) && validInteger(item.visits, 0, 1000) && validNumber(item.days, 0, 366) &&
    validAmount(item.dayAmount) && validText(item.evidence, 500);
}

function validDate(date) {
  if (date === '') return true;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

function validPayment(draft) {
  return Object.keys(PAYMENT_DEFAULTS).every((key) => (key === 'paymentMode' ? draft.paymentMode === undefined || ['ratio', 'fixed'].includes(draft.paymentMode) : key === 'amount' || validText(draft[key], paymentLimits[key] ?? 200))) &&
    validAgreedAmount(draft.amount) &&
    (draft.insuranceTerms === '' || Object.hasOwn(INSURANCE_TERMS, draft.insuranceTerms)) &&
    (draft.direction === '' || Object.hasOwn(DIRECTIONS, draft.direction)) &&
    (draft.direction !== 'none' || draft.amount === '' || draft.amount === 0) &&
    validDate(draft.paymentDate);
}

function validPlans(plans, items) {
  if (!isRecord(plans)) return false;
  const byId = new Map(items.map((item) => [item.id, item]));
  return Object.entries(plans).every(([key, plan]) =>
    Object.hasOwn(SETTLEMENT_PLANS, key) && isRecord(plan) && validPayment(plan) && isRecord(plan.items) &&
    Object.keys(plan).every((field) => field === 'items' || (field === 'fullConfirmed' && typeof plan.fullConfirmed === 'boolean') || Object.hasOwn(PAYMENT_DEFAULTS, field)) &&
    Object.entries(plan.items).every(([id, entry]) => {
      const item = byId.get(id);
      return item && isRecord(entry) && entry.disposition !== 'reserved' &&
        ['settled', 'advance'].includes(entry.disposition) &&
        (entry.disposition !== 'advance' || plan.direction !== 'none') &&
        validAgreedAmount(entry.amount) && validText(entry.details, 200) &&
        Object.keys(entry).every((field) => ['disposition', 'amount', 'details'].includes(field));
    })
  );
}

function validSettlement(draft, items) {
  if (!draft || !Object.hasOwn(SCOPES, draft.scope)) return false;
  const textFields = Object.keys(blankSettlement()).filter((key) => !['plans', 'attachSchedule', 'fullConfirmed'].includes(key) && !Object.hasOwn(PAYMENT_DEFAULTS, key));
  const limits = { facts: 1000, scopeItems: 600, aPoliceRef: 50, bPoliceRef: 50 };
  return textFields.every((key) => validText(draft[key], limits[key] ?? 200)) &&
    (draft.accidentTime === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(draft.accidentTime)) &&
    ['a', 'b'].includes(draft.ownRole) &&
    (draft.plan === '' || Object.hasOwn(SETTLEMENT_PLANS, draft.plan)) &&
    typeof draft.fullConfirmed === 'boolean' && validPlans(draft.plans, items) && validPayment(draft) &&
    validDate(draft.signDate) && typeof draft.attachSchedule === 'boolean';
}

export function parseBackup(data) {
  if (!data || ![1, 2, BACKUP_VERSION].includes(data.version) || !Array.isArray(data.cases)) throw new Error('檔案不是有效的案件備份。');
  const validCase = (claim) => claim && validId(claim.id) && validText(claim.name, 100) && claim.name.trim() &&
    validDate(claim.date) && validText(claim.notes, 2000) &&
    validInteger(claim.liability, 0, 100) && validInteger(claim.months, 0, 120) &&
    validInteger(claim.elapsed, 0, claim.months) && validAmount(claim.insurance) && validAmount(claim.otherInsurance ?? 0) &&
    typeof claim.updatedAt === 'string' && Number.isFinite(Date.parse(claim.updatedAt)) &&
    Array.isArray(claim.items) && claim.items.every(validItem) && distinctIds(claim.items) &&
    validSettlement(claim.settlement, claim.items);

  const claims = data.cases.map((claim) => normalizeCase(claim, data.version));
  if (!claims.every(validCase) || !distinctIds(claims)) throw new Error('備份內有無效或重複的案件資料。');
  return claims;
}

function normalizeCase(claim, version) {
  if (!claim || !Array.isArray(claim.items)) return null;
  const { id, name, date, notes, liability, months, elapsed, insurance, updatedAt } = claim;
  const items = claim.items.map((item) => {
    if (!item) return null;
    const { id, name, group, cost, visits, days, evidence } = item;
    if (version === 1 && item.method === 'wages') {
      if (!validAmount(claim.salary) || !validInteger(claim.divisor, 1, 366) ||
          !validNumber(days, 0, 366) || !validInteger(item.wageLoss, 0, 100)) return null;
      const amount = Math.round(claim.salary / claim.divisor * days * item.wageLoss) / 100;
      return { id, name, group, category: '工作收入損失', timing: '', method: 'income', amount, cost, visits, days: 0, dayAmount: 0, evidence };
    }
    const dayAmount = version === 1 ? 0 : item.dayAmount;
    return { id, name, group, category: item.category ?? '', timing: item.timing ?? '', method: item.method, amount: item.amount, cost, visits, days, dayAmount, evidence };
  });
  const defaults = blankSettlement();
  const savedDraft = { ...DRAFT_DEFAULTS, plans: {}, ...claim.settlement };
  const settlement = claim.settlement === undefined && version === 1 ? defaults
    : Object.fromEntries(Object.keys(defaults).map((key) => [key, savedDraft[key]]));
  return { id, name, date, notes, liability, months, elapsed, insurance, otherInsurance: claim.otherInsurance ?? 0, items, settlement, updatedAt };
}
