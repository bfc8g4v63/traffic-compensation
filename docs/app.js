import * as drive from './drive.js';
import { allowedFile, canPreview, listFiles, packFile, removeFiles, restoreFiles, saveFiles } from './attachments.js';
import { canConfirmFull, agreedOffset, agreementFields, BACKUP_VERSION, blankItem, calculate, formatDate, formatDetail, formatMoney, GROUPS, groupLabel, groupSide, isIncomeLoss, INSURANCE_TERMS, itemAmount, itemBasis, ITEM_DISPOSITIONS, liabilityByRole, makeCase, METHODS, parseBackup, PARTY_FIELDS, partyRoles, partyText, paymentDirection, applyPreset, categories, categoryOf, isInjury, planDraft, planItem, SCOPES, SETTLEMENT_PLANS, settlementParties, STORAGE_KEY } from './model.js';
import { breakdown, directionLabel, escapeHtml as h, renderReport } from './report.js';

const $ = (id) => document.getElementById(id);
const settings = $('settings-form');
const caseForm = $('case-form');
const itemForm = $('item-form');
const draftForm = $('settlement-form');
const range = $('liability-range');
const headings = { calculator: '損害賠償試算', documents: '佐證與和解', cases: '案件管理' };
let cases = [];
let activeId;
let view = 'calculator';
let storageReadFailed = false;
let caseEditId;
let itemEditId;
let pendingDelete;
let previewUrl;
let currentFiles = [];
let activeReport = 0;
const current = () => cases.find((claim) => claim.id === activeId);
const options = (values) => Object.entries(values).map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
const action = (id, label, key = '', extra = '') => `<button type="button" class="button compact ${extra}" data-action="${id}" data-id="${h(key)}">${label}</button>`;
const normalize = (text) => String(text).normalize('NFKC').toLocaleLowerCase('zh-TW').trim();

for (const [id, { name }] of Object.entries(SETTLEMENT_PLANS)) draftForm.elements.plan.add(new Option(name, id));
$('plan-comparison').innerHTML = Object.entries(SETTLEMENT_PLANS).map(([id, { name, description }]) =>
  `<div><dt>${name}</dt><dd>${description}</dd><dd class="plan-comparison-amount" data-plan-summary="${id}"></dd></div>`).join('');

function notice(message, error = false) {
  const display = $('notice');
  display.hidden = !message;
  display.textContent = message;
  display.toggleAttribute('data-error', error);
}

let syncing = false;
let syncTimer;
let revision = 0;
let queue = Promise.resolve();
let knownVersion;
const driveStatus = message => { $('drive-status').textContent = message; };
function scheduleSync() {
  revision++;
  if (!syncing) return;
  driveStatus('有變更待同步。');
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runDrive(uploadCases), 1500);
}

function storeCases(next = cases) {
  if (storageReadFailed) {
    notice('原有的瀏覽器資料無法讀取。匯出目前案件備份後，再處理原儲存資料。', true);
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: BACKUP_VERSION, activeId, cases: next }));
    scheduleSync();
    return true;
  } catch {
    notice('瀏覽器儲存失敗。請匯出目前案件備份。', true);
    return false;
  }
}

function loadCases(raw) {
  if (raw === null) {
    cases = [makeCase('未命名案件')];
    cases[0].settlement.plan = 'custom';
    activeId = cases[0].id;
    return false;
  }
  const data = JSON.parse(raw);
  cases = parseBackup(data);
  activeId = cases.some((claim) => claim.id === data.activeId) ? data.activeId : cases[0]?.id;
  return true;
}

try {
  if (!loadCases(localStorage.getItem(STORAGE_KEY))) storeCases();
} catch {
  storageReadFailed = true;
  notice('無法讀取此瀏覽器的案件資料。', true);
}

function touch(claim) {
  claim.updatedAt = new Date().toISOString();
  storeCases();
}

function refreshLiability(claim) {
  const { first, second } = liabilityByRole(claim);
  $('liability-a').value = first;
  $('liability-b').value = second;
  range.value = first;
  range.style.setProperty('--range-fill', `${first}%`);
}

function refreshSummary() {
  const claim = current();
  const result = calculate(claim);
  const roles = partyRoles(claim.settlement);
  refreshLiability(claim);
  $('net-label').textContent = `抵銷後淨給付　${directionLabel(result.net, roles)}`;
  $('net-amount').textContent = formatMoney(Math.abs(result.net));
  $('result-breakdown').innerHTML = breakdown(result, roles).map(([label, value, emphasis]) =>
    `<div${emphasis ? ' class="emphasis"' : ''}><dt>${label}</dt><dd>${formatMoney(value)}</dd></div>`).join('');
}

const roleOrder = (group, roles) => Number(roles[groupSide(group)] === '乙方');

function refreshRoleLabels(claim) {
  const draft = claim.settlement;
  const roles = partyRoles(draft);
  const groups = Object.keys(GROUPS).sort((a, b) => roleOrder(a, roles) - roleOrder(b, roles));
  const markup = groups.map((key) => `<option value="${key}">${groupLabel(key, roles)}</option>`).join('');
  const filter = $('group-filter');
  const previous = filter.value;
  filter.innerHTML = '<option value="">全部類別</option>' + markup;
  filter.value = previous;
  itemForm.elements.group.innerHTML = markup;
  $('insurance-role').textContent = roles.a;
  $('otherInsurance-role').textContent = roles.b;
  for (const { role, side } of settlementParties(draft)) {
    const party = $(`party-${side}`);
    $(`party-${side}-heading`).textContent = role;
    if (role === '甲方' && party !== party.parentElement.firstElementChild) party.parentElement.prepend(party);
  }
  const direction = draftForm.elements.direction;
  for (const value of ['a-to-b', 'b-to-a']) {
    const option = direction.querySelector(`[value="${value}"]`);
    option.textContent = paymentDirection(value, roles);
    if (option.textContent.startsWith('甲方')) direction.insertBefore(option, direction.options[1]);
  }
}

function refreshItems() {
  const claim = current();
  const roles = partyRoles(claim.settlement);
  const query = normalize($('item-search').value);
  const group = $('group-filter').value;
  const found = claim.items.filter((item) =>
    (!group || item.group === group) && normalize(`${partyText(item.name, roles)} ${partyText(item.evidence, roles)} ${categoryOf(item)} ${groupLabel(item.group, roles)}`).includes(query))
    .sort((a, b) => roleOrder(a.group, roles) - roleOrder(b.group, roles));
  $('item-count').textContent = `${found.length} 筆`;
  $('item-table').innerHTML = !found.length
    ? `<p class="empty">${claim.items.length ? '查無符合的項目。' : '尚未新增損害項目。'}</p>`
    : `<table class="records item-records" aria-label="損害明細"><colgroup><col><col><col><col></colgroup>
      <thead><tr><th scope="col">項目及類別</th><th scope="col">計算依據與佐證</th><th scope="col" class="amount-cell">金額（元）</th><th scope="col" class="action-cell">操作</th></tr></thead>
      <tbody>${found.map((item) => `<tr>
      <td><span class="record-name">${h(partyText(item.name, roles))}</span><span class="record-meta">${groupLabel(item.group, roles)} · ${categoryOf(item)}</span></td>
      <td class="secondary-cell">${itemBasis(item, claim)}${item.evidence ? `<span class="record-meta">${h(partyText(item.evidence, roles))}</span>` : ''}</td>
      <td class="amount-cell">${formatMoney(itemAmount(item, claim))}</td>
      <td class="action-cell"><div class="actions">${action('edit-item', '編輯', item.id)}${action('delete-item', '刪除', item.id, 'text-danger')}</div></td></tr>`).join('')}</tbody></table>`;
}

function refreshCases() {
  const query = normalize($('case-search').value);
  const found = cases.filter((claim) => normalize([
    claim.name, claim.date, formatDate(claim.date), claim.notes,
    ...claim.items.flatMap((item) => [partyText(item.name, partyRoles(claim.settlement)), item.evidence]),
  ].join(' ')).includes(query)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  $('case-count').textContent = `${found.length} 筆`;
  $('case-table').innerHTML = !found.length
    ? `<p class="empty">${cases.length ? '查無符合的案件。' : '尚未建立案件。'}</p>`
    : `<table class="records case-records" aria-label="案件清單"><colgroup><col><col><col><col></colgroup>
      <thead><tr><th scope="col">案件名稱</th><th scope="col">事故日期</th><th scope="col" class="amount-cell">預估淨額（元）</th><th scope="col" class="action-cell">操作</th></tr></thead>
      <tbody>${found.map((claim) => {
        const { net } = calculate(claim);
        return `<tr><td><span class="record-name">${h(claim.name)}</span>${claim.notes ? `<span class="record-meta">${h(claim.notes)}</span>` : ''}</td>
          <td class="secondary-cell">${formatDate(claim.date)}</td>
          <td class="amount-cell"><span class="record-meta">${directionLabel(net, partyRoles(claim.settlement))}</span>${formatMoney(Math.abs(net))}</td>
          <td class="action-cell"><div class="actions">${action('open-case', '開啟', claim.id)}${action('delete-case', '刪除', claim.id, 'text-danger')}</div></td></tr>`;
      }).join('')}</tbody></table>`;
  document.querySelector('[data-action="export"]').disabled = !cases.length;
}

async function refreshFiles() {
  const id = activeId;
  const list = $('attachments-list');
  list.textContent = '讀取附件中。';
  try {
    const files = await listFiles(id);
    if (id !== activeId || view !== 'documents') return;
    currentFiles = files;
    list.innerHTML = files.length ? files.map((file) => `<div class="attachment-row">
      <div><span class="record-name">${h(file.name)}</span><span class="record-meta">${formatDetail(file.blob.size / 1024)} KB</span></div>
      <div class="actions">${canPreview(file.name) ? action('preview-file', '預覽', file.id) : ''}${action('download-file', '下載', file.id)}${action('delete-file', '刪除', file.id, 'text-danger')}</div></div>`).join('')
      : '<p class="empty">尚未上傳附件。</p>';
  } catch {
    if (id === activeId) list.textContent = '無法讀取此瀏覽器的附件。';
  }
}

function fillForm(form, values) {
  for (const control of form.elements) {
    if (!control.name || !Object.hasOwn(values, control.name)) continue;
    if (control.type === 'checkbox') control.checked = values[control.name];
    else control.value = values[control.name];
    control.removeAttribute('aria-invalid');
  }
}

function refreshDraft() {
  const draft = current().settlement;
  const plan = draft.plan ? planDraft(draft) : null;
  const offset = agreedOffset(current(), plan);
  const payment = offset ?? plan ?? draft;
  const noPayment = payment.direction === 'none';
  const confirmation = $('full-confirmed');
  confirmation.disabled = !canConfirmFull(current());
  confirmation.checked = !confirmation.disabled && (plan ?? draft).fullConfirmed === true;
  $('full-confirm-note').textContent = confirmation.disabled
    ? '逐項方案須將全部已列項目設為本次結清；自行填寫時須選擇財物及人身損害民事和解。'
    : '請另行確認雙方同意結清全部民事損害，包括尚未登錄的項目。';
  const selections = plan ? Object.values(plan.items) : [];
  const advances = selections.filter((entry) => entry.disposition === 'advance');
  const control = draftForm.elements;
  control.direction.querySelector('[value="none"]').disabled = advances.length > 0;
  control.direction.disabled = Boolean(offset);
  control.amount.disabled = Boolean(offset) || noPayment;
  control.amount.value = payment.amount;
  control.direction.value = payment.direction;
  control.method.disabled = noPayment;
  control.paymentDate.disabled = noPayment;
  control.paymentDetails.disabled = noPayment;
  $('scope-note').textContent = SCOPES[draft.scope].reserved;
  $('scope-fields').hidden = Boolean(plan);
  $('plan-editor').hidden = !plan;
  control.paymentMode.value = (plan ?? draft).paymentMode ?? 'ratio';
  $('plan-all-actions').hidden = !plan || draft.plan === 'custom' || !current().items.length;
  $('plan-all-actions').querySelector('button').textContent = draft.plan === 'full'
    ? '將所有已列項目設為本次結清' : '套用範本';
  $('plan-note').textContent = plan ? SETTLEMENT_PLANS[draft.plan].description : '';
  for (const summary of $('plan-comparison').querySelectorAll('[data-plan-summary]')) {
    const saved = draft.plans[summary.dataset.planSummary];
    const total = saved && (agreedOffset(current(), saved) ?? saved).amount;
    const amount = total != null && total !== '' ? `${formatMoney(total)} 元` : '待約定';
    summary.textContent = `處理 ${Object.keys(saved?.items ?? {}).length} 筆・約定實付 ${amount}`;
  }
  $('plan-status').textContent = plan && current().items.length
    ? `本次結清 ${selections.length - advances.length} 筆，先行給付 ${advances.length} 筆，保留另議 ${current().items.length - selections.length} 筆。${advances.some(({ amount }) => amount === '') ? '請填寫先行給付的約定金額。' : ''}`
    : '';
}

function refreshPlanItems(claim) {
  const draft = claim.settlement;
  if (!draft.plan) {
    $('plan-items').replaceChildren();
    return;
  }
  const plan = planDraft(draft);
  const roles = partyRoles(draft);
  const items = [...claim.items].sort((a, b) => roleOrder(a.group, roles) - roleOrder(b.group, roles));
  $('plan-items').innerHTML = items.map((item) => {
    const { disposition, amount, details } = planItem(plan, item);
    const disabled = disposition === 'reserved' ? ' disabled' : '';
    return `<div class="plan-item" data-item-id="${h(item.id)}" role="group" aria-labelledby="plan-item-${h(item.id)}">
      <div class="plan-item-heading"><strong id="plan-item-${h(item.id)}">${h(partyText(item.name, roles))}</strong>
        <span class="record-meta">${groupLabel(item.group, roles)} · ${categoryOf(item)} · ${item.timing === 'occurred' ? '已發生' : item.timing === 'future' ? '預估' : '未確認'} · 原始試算 ${formatMoney(itemAmount(item, claim))} 元</span></div>
      <div class="dispositions" role="radiogroup" aria-label="本次處理">
        ${['settled', 'advance', 'reserved'].map(state =>
          `<label><input type="radio" name="choice-${h(item.id)}" data-plan-field="disposition" value="${state}"${state === disposition ? ' checked' : ''}>${ITEM_DISPOSITIONS[state]}</label>`).join('')}
      </div>
        <label>個別約定金額（肇責分攤前，元）<input type="number" min="0" max="999999999999" step="1" data-plan-field="amount" value="${h(amount)}"${disabled}></label>
        <label class="plan-item-details">約定期間或範圍<input type="text" maxlength="200" data-plan-field="details" value="${h(details)}"${disabled}></label>
      </div>`;
  }).join('') || '<p class="empty">請在「案件試算」新增損害項目。</p>';
}

function clearPlanItem(draft, id) {
  draft.fullConfirmed = false;
  for (const plan of Object.values(draft.plans)) {
    delete plan.items[id];
    plan.fullConfirmed = false;
  }
}

function editPlan(draft) {
  return draft.plans[draft.plan] ??= planDraft(draft);
}

function savePlanItem(claim, target) {
  const draft = claim.settlement;
  const row = target.closest('[data-item-id]');
  const item = claim.items.find(({ id }) => id === row.dataset.itemId);
  const plan = editPlan(draft);
  const key = target.dataset.planField;
  const value = key === 'amount' && target.value !== '' ? target.valueAsNumber : target.value;
  const entry = { ...planItem(plan, item), [key]: value };
  if (entry.disposition === 'reserved') delete plan.items[item.id];
  else plan.items = { ...plan.items, [item.id]: entry };

  if (key === 'disposition') {
    plan.fullConfirmed = false;
    for (const control of row.querySelectorAll('input:not([type="radio"])')) {
      control.value = planItem(plan, item)[control.dataset.planField];
      control.disabled = entry.disposition === 'reserved';
      control.removeAttribute('aria-invalid');
    }
    if (entry.disposition === 'advance' && plan.direction === 'none') {
      plan.direction = '';
      plan.amount = '';
      fillForm(draftForm, agreementFields(claim));
    }
  }
  refreshDraft();
  touch(claim);
}

function renderView() {
  const claim = current();
  for (const name of Object.keys(headings)) {
    $(`${name}-view`).hidden = name !== view || (!claim && name !== 'cases');
    const nav = document.querySelector(`[data-view="${name}"]`);
    if (name === view) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  $('view-title').textContent = headings[view];
  $('no-case').hidden = Boolean(claim) || view === 'cases';
  $('top-report').hidden = !claim || view === 'cases';
  $('view-subtitle').textContent = view === 'calculator' ? '金額單位為新臺幣。'
    : view === 'documents' ? (claim?.name ?? '') : '備份檔包含案件資料、計算細節與附件。';
  if (view === 'cases') refreshCases();
  if (!claim) return;
  refreshRoleLabels(claim);
  if (view === 'calculator') {
    $('current-case').textContent = claim.name;
    $('current-date').textContent = `事故日期　${formatDate(claim.date)}`;
    fillForm(settings, claim);
    settings.elements.ownRole.value = claim.settlement.ownRole;
    settings.elements.elapsed.max = claim.months;
    refreshSummary();
    refreshItems();
  }
  if (view === 'documents') {
    currentFiles = [];
    fillForm(draftForm, agreementFields(claim));
    refreshPlanItems(claim);
    refreshDraft();
    void refreshFiles();
  }
}

function navigate(page) {
  if (page !== view) {
    view = page;
    notice('');
    window.scrollTo(0, 0);
  }
  renderView();
}

function openCaseDialog(id) {
  caseEditId = id;
  caseForm.reset();
  if (id) fillForm(caseForm, current());
  $('case-dialog-title').textContent = id ? '編輯案件' : '新增案件';
  $('case-dialog').showModal();
}

caseForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(caseForm);
  const name = data.get('name').trim();
  if (!name) {
    caseForm.elements.name.setCustomValidity('請填寫案件名稱。');
    caseForm.reportValidity();
    return;
  }
  const date = data.get('date');
  const notes = data.get('notes').trim();
  if (caseEditId) Object.assign(current(), { name, date, notes });
  else {
    const claim = makeCase(name, date, notes);
    claim.settlement.plan = 'custom';
    cases.push(claim);
    activeId = claim.id;
  }
  $('case-dialog').close();
  $('item-search').value = '';
  $('group-filter').value = '';
  navigate('calculator');
  touch(current());
});

function refreshMethod(category = itemForm.elements.category.value) {
  const control = itemForm.elements;
  const fixedOnly = !isInjury(control.group.value);
  const choices = categories(control.group.value);
  control.category.replaceChildren(...choices.map(label => new Option(label, label)));
  if (choices.includes(category)) control.category.value = category;
  if (fixedOnly) control.method.value = 'fixed';
  control.method.disabled = fixedOnly;
  $('income-note').hidden = !isIncomeLoss({ method: control.method.value });
  $('item-amount-label').textContent = control.method.value === 'income' ? '實際收入損失總額（元）' : '金額（元）';
  for (const label of itemForm.querySelectorAll('[data-method]')) {
    label.hidden = !label.dataset.method.split(' ').includes(control.method.value);
    label.querySelector('input').disabled = label.hidden;
  }
}

function openItemDialog(item) {
  const initial = item ?? blankItem();
  itemEditId = initial.id;
  itemForm.reset();
  fillForm(itemForm, initial);
  refreshMethod(categoryOf(initial));
  $('item-dialog-title').textContent = item ? '編輯項目' : '新增項目';
  $('item-dialog').showModal();
}

itemForm.addEventListener('change', ({ target }) => {
  const fields = itemForm.elements;
  if (target === fields.category) {
    if (target.value === '工作收入損失') fields.method.value = 'income';
    else if (target.value !== '醫療相關費用' || fields.method.value !== 'followup') fields.method.value = 'fixed';
  }
  if (target === fields.method) {
    if (isIncomeLoss({ method: target.value })) fields.category.value = '工作收入損失';
    else if (target.value === 'followup') {
      fields.category.value = '醫療相關費用';
      fields.timing.value = 'future';
    } else if (fields.category.value === '工作收入損失') fields.category.value = '未分類';
  }
  refreshMethod();
});
itemForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = itemForm.elements;
  const name = fields.name.value.trim();
  if (!name) {
    fields.name.setCustomValidity('請填寫項目名稱。');
    itemForm.reportValidity();
    return;
  }
  const claim = current();
  const item = {
    id: itemEditId, name, group: fields.group.value, method: fields.method.value,
    category: fields.category.value, timing: fields.timing.value,
    amount: fields.amount.disabled ? 0 : Number(fields.amount.value),
    cost: fields.cost.disabled ? 0 : Number(fields.cost.value), visits: fields.visits.disabled ? 1 : Number(fields.visits.value),
    days: fields.days.disabled ? 0 : Number(fields.days.value), dayAmount: fields.dayAmount.disabled ? 0 : Number(fields.dayAmount.value),
    evidence: fields.evidence.value.trim(),
  };
  const index = claim.items.findIndex((record) => record.id === item.id);
  if (index < 0) {
    for (const plan of Object.values(claim.settlement.plans)) plan.fullConfirmed = false;
    claim.settlement.fullConfirmed = false;
    claim.items.push(item);
    $('item-search').value = '';
    $('group-filter').value = '';
  } else {
    if (claim.items[index].group !== item.group) clearPlanItem(claim.settlement, item.id);
    claim.items[index] = item;
  }
  $('item-dialog').close();
  touch(claim);
  refreshSummary();
  refreshItems();
});

function handleSetting(input) {
  if (!input.validity.valid) {
    input.setAttribute('aria-invalid', 'true');
    return;
  }
  input.removeAttribute('aria-invalid');
  const claim = current();
  if (input.name === 'ownRole') {
    claim.settlement.ownRole = input.value;
    refreshRoleLabels(claim);
  } else if (input.id === 'liability-a' || input.id === 'liability-b' || input === range) {
    const first = input.id === 'liability-b' ? 100 - input.valueAsNumber : input.valueAsNumber;
    claim.liability = claim.settlement.ownRole === 'b' ? first : 100 - first;
  } else claim[input.name] = input.valueAsNumber;
  if (input.name === 'months') {
    const elapsed = settings.elements.elapsed;
    elapsed.max = claim.months;
    if (claim.elapsed > claim.months) {
      elapsed.value = claim.elapsed = claim.months;
      elapsed.removeAttribute('aria-invalid');
    }
  }
  touch(claim);
  refreshSummary();
  refreshItems();
}

settings.addEventListener('input', ({ target }) => handleSetting(target));
settings.addEventListener('submit', (event) => event.preventDefault());
settings.addEventListener('focusout', ({ target }) => {
  if (target.getAttribute('aria-invalid') === 'true') {
    fillForm(settings, current());
    refreshLiability(current());
    target.removeAttribute('aria-invalid');
  }
});

draftForm.addEventListener('submit', (event) => event.preventDefault());
draftForm.addEventListener('input', ({ target }) => {
  if (target.id === 'full-confirmed') {
    const claim = current();
    const draft = claim.settlement;
    (draft.plan ? editPlan(draft) : draft).fullConfirmed = canConfirmFull(claim) && target.checked;
    touch(claim);
    return;
  }
  if (!target.name && !target.dataset.planField) return;
  if (!target.validity.valid) {
    target.setAttribute('aria-invalid', 'true');
    return;
  }
  const claim = current();
  const draft = claim.settlement;
  target.removeAttribute('aria-invalid');
  if (target.dataset.planField) {
    savePlanItem(claim, target);
    return;
  }
  const destination = draft.plan && target.hasAttribute('data-plan-payment') ? editPlan(draft) : draft;
  destination[target.name] = target.type === 'checkbox' ? target.checked
    : target.type === 'number' && target.value !== '' ? target.valueAsNumber : target.value;
  if (target.name === 'direction' && destination.direction === 'none') {
    Object.assign(destination, { amount: 0, method: '', paymentDate: '' });
    fillForm(draftForm, agreementFields(claim));
  }
  if (target.name === 'scope' || target.name === 'scopeItems') draft.fullConfirmed = false;
  if (target.name === 'ownRole') refreshRoleLabels(claim);
  if (target.name === 'plan' || target.name === 'ownRole') {
    fillForm(draftForm, agreementFields(claim));
    refreshPlanItems(claim);
  }
  refreshDraft();
  touch(claim);
});
draftForm.addEventListener('focusout', ({ target }) => {
  if (target.getAttribute('aria-invalid') !== 'true') return;
  const claim = current();
  if (target.dataset.planField) {
    const id = target.closest('[data-item-id]').dataset.itemId;
    target.value = planItem(planDraft(claim.settlement), { id })[target.dataset.planField];
    target.removeAttribute('aria-invalid');
  } else fillForm(draftForm, agreementFields(claim));
});

for (const form of [caseForm, itemForm]) {
  form.elements.name.addEventListener('input', () => form.elements.name.setCustomValidity(''));
}

function confirmDelete(title, name, perform) {
  pendingDelete = perform;
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = `確定刪除「${name}」？`;
  $('confirm-dialog').showModal();
}

$('confirm-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('confirm-dialog').close();
  try {
    await pendingDelete();
  } catch {
    notice('附件作業失敗，請稍後重試。', true);
  }
});

function download(name, content) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function previewAttachment(file) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file.blob);
  $('attachment-title').textContent = file.name;
  $('attachment-preview').alt = file.name;
  $('attachment-preview').src = previewUrl;
  $('attachment-dialog').showModal();
}

$('attachment-dialog').addEventListener('close', () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  $('attachment-preview').removeAttribute('src');
});

$('attachment-file').addEventListener('change', async ({ target }) => {
  const claim = current();
  const incoming = [...target.files];
  target.value = '';
  const accepted = incoming.filter((file) => allowedFile(file.name, file.size));
  try {
    if (accepted.length) {
      await saveFiles(accepted.map((blob) => ({ id: crypto.randomUUID(), caseId: claim.id, name: blob.name, blob })));
      touch(claim);
    }
    if (claim.id === activeId) {
      await refreshFiles();
      notice(`已加入 ${accepted.length} 個附件。${accepted.length < incoming.length ? '部分檔案格式或大小超出限制。' : ''}`, accepted.length < incoming.length);
    }
  } catch {
    notice('附件儲存失敗。請確認瀏覽器可使用本機儲存空間。', true);
  }
});

async function backupData() {
  const snapshots = structuredClone(cases);
  const ids = new Set(snapshots.map(c => c.id));
  const files = await Promise.all((await listFiles()).filter(f => ids.has(f.caseId)).map(packFile));
  return { version: BACKUP_VERSION, cases: snapshots, activeId, files };
}

function runDrive(action) {
  queue = queue.then(action).catch(error => {
    syncing = false;
    clearTimeout(syncTimer);
    driveStatus(error.message || '雲端操作未完成，請重新連接。');
  });
}
function version(file) { return file ? file.id + '/' + file.modifiedTime : ''; }

async function uploadCases() {
  if (!syncing) return;
  if (storageReadFailed) throw new Error('請先復原本機案件資料。');
  if (knownVersion !== version(await drive.latest())) throw new Error('雲端已有其他裝置的更新。請先匯出本機備份，再開啟最新雲端案件。');
  const start = revision;
  const backup = await backupData();
  if (revision !== start) return;
  const uploaded = await drive.write(backup);
  knownVersion = version(uploaded);
  driveStatus(revision === start ? '案件與附件已同步至 Google 雲端硬碟。' : '有變更待同步。');
}

$('drive-connect').onclick = () => runDrive(async () => {
  syncing = false;
  $('drive-open').disabled = $('drive-save').disabled = true;
  await drive.connect();
  knownVersion = version(await drive.latest());
  $('drive-open').disabled = !knownVersion;
  $('drive-save').disabled = false;
  driveStatus(knownVersion ? '已連接，可開啟最新雲端案件。' : '已連接。首次同步請選「同步此裝置的案件與附件」。');
});
$('drive-save').onclick = () => runDrive(async () => {
  if (knownVersion && !syncing && !confirm('將此裝置全部案件設為最新雲端版本？')) return;
  syncing = true;
  await uploadCases();
});
$('drive-open').onclick = () => runDrive(async () => {
  if (!confirm('將本機案件清單換成最新雲端版本？如需保留本機修改，請先匯出備份。')) return;
  syncing = false;
  const start = revision;
  const file = await drive.latest();
  if (!file) throw new Error('尚無雲端案件。');
  const data = await drive.read(file.id);
  const next = parseBackup(data);
  const originals = new Map(next.map(c => [c.id, crypto.randomUUID()]));
  const files = restoreFiles(data.files, new Set(originals.keys()));
  const previousFiles = await listFiles();
  for (const f of files) f.caseId = originals.get(f.caseId);
  for (const c of next) c.id = originals.get(c.id);
  await saveFiles(files);
  const previousId = activeId;
  activeId = originals.get(data.activeId) ?? next[0]?.id;
  if (revision !== start || !storeCases(next)) {
    activeId = previousId;
    await removeFiles(files.map(f => f.id));
    throw new Error('本機資料已變更或無法儲存，請重試。');
  }
  cases = next;
  refreshCases();
  knownVersion = version(file);
  syncing = true;
  await removeFiles(previousFiles.map(f => f.id));
  driveStatus('已開啟雲端案件，後續變更會自動同步。');
});

async function exportBackup() {
  try {
    download('交通事故案件備份.json', new Blob([JSON.stringify(await backupData())], { type: 'application/json' }));
    notice('已匯出案件與附件備份。');
  } catch {
    download('交通事故案件備份（僅案件）.json', new Blob([JSON.stringify({ version: BACKUP_VERSION, cases, files: [] })], { type: 'application/json' }));
    notice('附件備份失敗，已匯出案件資料。', true);
  }
}

$('backup-file').addEventListener('change', async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file) return;
  let restored = [];
  try {
    const data = JSON.parse(await file.text());
    const imported = parseBackup(data);
    const ids = new Set(cases.map(({ id }) => id));
    const added = imported.filter(({ id }) => !ids.has(id));
    const newIds = new Set(added.map(({ id }) => id));
    const files = restoreFiles(data.files ?? [], new Set(imported.map(({ id }) => id))).filter(({ caseId }) => newIds.has(caseId));
    if (files.length) {
      await saveFiles(files);
      restored = files;
    }
    const next = [...cases, ...added];
    const previous = activeId;
    activeId ??= next[0]?.id;
    if (!storeCases(next)) {
      activeId = previous;
      throw new Error('無法儲存匯入資料。');
    }
    cases = next;
    refreshCases();
    notice(`已匯入 ${added.length} 筆案件與 ${files.length} 個附件。${added.length < imported.length ? '已略過瀏覽器現有案件。' : ''}`);
  } catch (error) {
    if (restored.length) await removeFiles(restored.map(({ id }) => id)).catch(() => {});
    notice(error instanceof SyntaxError ? '無法讀取備份檔案。' : '匯入失敗，請確認備份格式與儲存空間。', true);
  }
});

const siteTitle = document.title;
async function refreshReport() {
  const revision = ++activeReport;
  const claim = current();
  const type = $('report-type').value;
  const orientation = $('report-orientation').value === 'landscape' ? 'landscape' : 'portrait';
  $('report-extra-field').hidden = type !== 'calculation';
  const includeExtras = type === 'calculation' && $('report-extra').checked;
  const files = includeExtras ? await listFiles(claim.id).catch(() => []) : [];
  if (revision !== activeReport) return;
  const markup = renderReport(claim, type, { files, includeExtras });
  const print = $('print-report');
  print.dataset.orientation = orientation;
  print.innerHTML = markup;
  document.title = print.querySelector('.paper-header h2')?.textContent || siteTitle;
  $('page-size').textContent = `@page { size: A4 ${orientation}; margin: 12mm; }`;
  $('report-preview').innerHTML = `<article class="paper" data-orientation="${orientation}">${markup}</article>`;
  $('report-preview').scrollTop = 0;
}

async function previewSettlement() {
  $('report-type').value = 'settlement';
  $('report-extra').checked = false;
  await refreshReport();
  if (!$('report-dialog').open) $('report-dialog').showModal();
}

$('report-dialog').addEventListener('close', () => {
  activeReport++;
  document.title = siteTitle;
});
$('report-type').addEventListener('change', refreshReport);
$('report-orientation').addEventListener('change', refreshReport);
$('report-extra').addEventListener('change', refreshReport);
$('item-search').addEventListener('input', refreshItems);
$('group-filter').addEventListener('change', refreshItems);
$('case-search').addEventListener('input', refreshCases);

function handleClick(event) {
  const button = event.target.closest('button[data-action], button[data-view]');
  if (!button) return;
  if (button.dataset.view) {
    navigate(button.dataset.view);
    return;
  }
  const id = button.dataset.id;
  switch (button.dataset.action) {
    case 'close': button.closest('dialog').close(); break;
    case 'new-case': openCaseDialog(); break;
    case 'edit-case': openCaseDialog(activeId); break;
    case 'open-case':
      activeId = id;
      $('item-search').value = '';
      $('group-filter').value = '';
      navigate('calculator');
      storeCases();
      break;
    case 'delete-case': {
      const claim = cases.find((record) => record.id === id);
      confirmDelete('刪除案件與附件', claim.name, async () => {
        const files = await listFiles(id);
        const previous = activeId;
        const next = cases.filter((record) => record.id !== id);
        if (id === activeId) activeId = next[0]?.id;
        if (!storeCases(next)) {
          activeId = previous;
          return;
        }
        cases = next;
        refreshCases();
        if (files.length) await removeFiles(files.map((file) => file.id));
        notice('已刪除案件與附件。');
      });
      break;
    }
    case 'new-item': openItemDialog(); break;
    case 'edit-item': openItemDialog(current().items.find((item) => item.id === id)); break;
    case 'delete-item': {
      const claim = current();
      const item = claim.items.find((record) => record.id === id);
      confirmDelete('刪除損害項目', item.name, () => {
        claim.items = claim.items.filter((record) => record.id !== id);
        clearPlanItem(claim.settlement, id);
        touch(claim);
        refreshItems();
        refreshSummary();
      });
      break;
    }
    case 'settle-all': {
      const claim = current();
      const plan = editPlan(claim.settlement);
      if (Object.keys(plan.items).length && !window.confirm('重新套用將重設本方案的逐項選擇，並清除改為保留的項目金額與範圍。確定套用？')) break;
      applyPreset(claim, plan);
      refreshPlanItems(claim);
      refreshDraft();
      touch(claim);
      break;
    }
    case 'report': void previewSettlement(); break;
    case 'print': void refreshReport().then(() => window.print()); break;
    case 'upload': $('attachment-file').click(); break;
    case 'preview-file': previewAttachment(currentFiles.find((file) => file.id === id)); break;
    case 'download-file': {
      const file = currentFiles.find((record) => record.id === id);
      download(file.name, file.blob);
      break;
    }
    case 'delete-file': {
      const file = currentFiles.find((record) => record.id === id);
      confirmDelete('刪除佐證附件', file.name, async () => {
        await removeFiles([id]);
        scheduleSync();
        await refreshFiles();
        notice('已刪除附件。');
      });
      break;
    }
    case 'export': void exportBackup(); break;
    case 'import': $('backup-file').click(); break;
  }
}

document.addEventListener('click', handleClick);
let wheelDistance = 0;
let lastWheel = 0;
let lastStep = -Infinity;
document.addEventListener('focusin', () => { wheelDistance = 0; lastWheel = 0; lastStep = -Infinity; });
document.addEventListener('wheel', (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || document.activeElement !== input ||
      !['number', 'date', 'time'].includes(input.type) || input.disabled || input.readOnly ||
      event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  event.preventDefault();
  const now = performance.now();
  const pixels = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 100 : 1);
  if (now - lastWheel > 220 || Math.sign(pixels) !== Math.sign(wheelDistance)) wheelDistance = 0;
  lastWheel = now;
  wheelDistance += Math.max(-100, Math.min(100, pixels));
  if (Math.abs(wheelDistance) < 80 || now - lastStep < 115) return;
  const before = input.value;
  const count = input.type === 'number' && input.step === '.01' ? 100 : 1;
  const up = wheelDistance < 0;
  wheelDistance = 0;
  lastStep = now;
  if (!before && input.type !== 'number') return;
  if (up) input.stepUp(count);
  else input.stepDown(count);
  if (before !== input.value) input.dispatchEvent(new Event('input', { bubbles: true }));
}, { passive: false });

itemForm.elements.method.innerHTML = options(METHODS);
draftForm.elements.insuranceTerms.insertAdjacentHTML('beforeend', options({
  ...INSURANCE_TERMS, included: '和解金額含強制險給付',
}));
for (const party of ['a', 'b']) {
  $(`party-${party}`).insertAdjacentHTML('beforeend', Object.entries(PARTY_FIELDS).map(([key, label]) =>
    `<label>${label}${key === 'Agent' ? '（如有）' : ''}<input name="${party + key}" ${key === 'Phone' ? 'type="tel"' : ''} maxlength="${key === 'Address' ? 200 : key === 'PoliceRef' ? 50 : 100}"></label>`).join(''));
}
renderView();
