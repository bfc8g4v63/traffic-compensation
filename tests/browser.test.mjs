import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { BACKUP_VERSION, blankItem, STORAGE_KEY } from '../docs/model.js';
import { testCase } from './fixture.mjs';
import { serve } from './server.mjs';

const dimensions = [
  ['桌機', 1440, 1000], ['平板', 768, 1024], ['手機', 390, 844], ['窄手機', 320, 740],
];
const artifacts = new URL('../test-results/', import.meta.url);
let server;
let url;
let browser;

before(async () => {
  ({ server, url } = await serve());
  browser = await chromium.launch(process.env.CLAIM_BROWSER_PATH
    ? { executablePath: process.env.CLAIM_BROWSER_PATH }
    : { channel: 'chrome' });
  await mkdir(artifacts, { recursive: true });
});
after(async () => {
  await browser?.close();
  await new Promise((resolve) => server ? server.close(resolve) : resolve());
});

async function screen(page) {
  const issues = await page.evaluate(() => {
    const errors = [];
    const dialog = document.querySelector('dialog[open]');
    const root = dialog || document;
    if (document.documentElement.scrollWidth > innerWidth) errors.push('頁面有橫向溢出');
    if (dialog && dialog.scrollWidth > dialog.clientWidth + 1) errors.push('對話框有橫向溢出');
    const topbar = document.querySelector('.topbar').getBoundingClientRect();
    const topActions = document.querySelector('.top-actions').getBoundingClientRect();
    if (!dialog && innerWidth <= 680 && (Math.abs(topbar.left - topActions.left) > 1 ||
        Math.abs(topbar.right - topActions.right) > 1)) errors.push('手機頁首按鈕群組未置中');
    for (const frame of root.querySelectorAll('.paper table, .paper .signature-grid section')) {
      const box = frame.getBoundingClientRect();
      if (!box.width) continue;
      const style = getComputedStyle(frame);
      const paper = frame.closest('.paper').getBoundingClientRect();
      if (style.borderLeftWidth !== '2px' || style.borderRightWidth !== style.borderLeftWidth ||
          style.borderRightColor !== style.borderLeftColor ||
          (frame.matches('table') && style.borderCollapse !== 'separate') ||
          box.left < paper.left - 1 || box.right > paper.right + 1) errors.push('A4 報表兩側框線不完整或粗細不一致');
    }
    for (const row of root.querySelectorAll('.plan-item')) {
      const box = row.getBoundingClientRect();
      if (!box.width) continue;
      for (const control of row.querySelectorAll('input, select')) {
        const field = control.getBoundingClientRect();
        if (field.left < box.left + 7 || field.right > box.right - 7 ||
            field.top < box.top || field.bottom > box.bottom) errors.push('逐項和解欄位超出容器或間距不足');
      }
    }
    for (const button of root.querySelectorAll('button')) {
      const box = button.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const css = getComputedStyle(button);
      const line = document.createRange();
      line.selectNodeContents(button);
      const textBox = line.getBoundingClientRect();
      const tag = button.textContent.trim();
      if (css.justifyContent !== 'center' || css.alignItems !== 'center' ||
          Math.abs(textBox.left + textBox.width / 2 - box.left - box.width / 2) > 1.5 ||
          Math.abs(textBox.top + textBox.height / 2 - box.top - box.height / 2) > 1.5) {
        errors.push(`${tag} 按鈕文字未置中`);
      }
      const container = button.closest('.card, dialog, nav, .topbar');
      if (!container) continue;
      const parent = container.getBoundingClientRect();
      const inset = container.matches('.topbar, nav') ? 0 : 7;
      if (box.left - parent.left < inset - 1 || parent.right - box.right < inset - 1 ||
          box.left < 0 || box.right > innerWidth + 1 || box.height < 44) {
        errors.push(`${tag} 按鈕超出容器或間距不足`);
      }
      if (!container.matches('dialog') && (box.top < parent.top - 1 || box.bottom > parent.bottom + 1)) {
        errors.push(`${tag} 按鈕超出容器上下邊界`);
      }
      const planActions = button.closest('.plan-actions');
      if (planActions) {
        const intended = planActions.getBoundingClientRect();
        if (Math.abs(box.x + box.width / 2 - intended.x - intended.width / 2) > 1.5 ||
            box.left < intended.left - 1 || box.right > intended.right + 1) errors.push(`${tag} 方案操作未在容器中置中`);
      }
      if (parent.bottom >= 0 && box.top >= 1 && box.bottom <= innerHeight - 1 &&
          !button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))) {
        errors.push(`${tag} 按鈕被遮住`);
      }
    }
    return errors;
  });
  assert.deepEqual(issues, []);
}

async function fresh(options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (error) => assert.fail(error.message));
  await page.goto(url);
  await page.locator('#current-case').waitFor();
  return { context, page };
}

async function seedCase(page, claim) {
  await page.evaluate(({ key, claim, version }) => localStorage.setItem(key, JSON.stringify({ version, cases: [claim] })), { key: STORAGE_KEY, claim, version: BACKUP_VERSION });
  await page.reload();
}

for (const [name, width, height] of dimensions) {
  test(`${name}的卡片、導覽、編輯、附件與報表按鈕對齊`, async () => {
    const { page, context } = await fresh({ viewport: { width, height }, hasTouch: width < 900 });
    try {
      await seedCase(page, testCase());
      await page.getByText('車輛維修', { exact: true }).waitFor();
      await screen(page);
      await page.screenshot({ path: fileURLToPath(new URL(`layout-${width}.png`, artifacts)), fullPage: true });
      await page.getByRole('button', { name: '新增項目' }).click();
      await page.locator('#item-form [name="method"]').selectOption('dayLoss');
      await page.getByLabel('每日實際損失（元）', { exact: true }).waitFor();
      await screen(page);
      await page.getByRole('button', { name: '取消' }).click();
      await page.getByRole('button', { name: '預覽和解書' }).click();
      await screen(page);
      await page.locator('#report-orientation').selectOption('landscape');
      await page.locator('#report-preview [data-orientation="landscape"]').waitFor();
      await screen(page);
      await page.getByRole('button', { name: '關閉' }).click();
      await page.getByRole('button', { name: '佐證與和解' }).click();
      await screen(page);
      await page.getByText('比較五種方案', { exact: true }).click();
      await page.getByLabel('和解範本').selectOption('full');
      const all = page.getByRole('button', { name: '將所有已列項目設為本次結清' });
      await all.scrollIntoViewIfNeeded();
      await all.click();
      await screen(page);
      await page.locator('#plan-editor').screenshot({ path: fileURLToPath(new URL(`plan-layout-${width}.png`, artifacts)) });
      await page.getByRole('button', { name: '預覽和解書' }).click();
      await page.locator('#report-preview').getByRole('table', { name: '本次和解與給付明細' }).waitFor();
      await screen(page);
      await page.getByRole('button', { name: '關閉' }).click();
      await page.locator('#attachment-file').setInputFiles({ name: '維修估價.txt', mimeType: 'text/plain', buffer: Buffer.from('1500') });
      await page.getByRole('button', { name: '下載', exact: true }).waitFor();
      await screen(page);
      await page.getByRole('button', { name: '案件管理' }).click();
      await screen(page);
      await page.getByRole('button', { name: '新增案件' }).click();
      await screen(page);
    } finally {
      await context.close();
    }
  });
}

test('案件、明細、日期滾輪、附件與備份可在瀏覽器操作', async () => {
  const { page, context } = await fresh({ acceptDownloads: true });
  try {
    assert.equal(await page.locator('#net-amount').textContent(), '0');
    assert.equal(await page.locator('input[name="salary"]').count(), 0);
    const liability = page.getByRole('spinbutton', { name: '甲方肇事責任' });
    await liability.fill('90');
    assert.equal(await page.locator('#liability-b').inputValue(), '10');
    await page.locator('#liability-b').fill('27');
    assert.equal(await liability.inputValue(), '73');
    assert.equal(await page.locator('#liability-range').inputValue(), '73');
    await page.reload();
    assert.equal(await page.locator('#liability-b').inputValue(), '27');
    assert.equal(await liability.inputValue(), '73');
    await liability.fill('90');
    assert.equal(await page.locator('#net-amount').textContent(), '0');
    await liability.dispatchEvent('wheel', { deltaY: -120 });
    assert.equal(await liability.inputValue(), '91');
    await liability.dispatchEvent('wheel', { deltaY: -120 });
    assert.equal(await liability.inputValue(), '91');
    await page.getByRole('heading', { name: '損害賠償試算' }).click();
    await liability.dispatchEvent('wheel', { deltaY: -120 });
    assert.equal(await liability.inputValue(), '91');
    await page.getByRole('button', { name: '新增案件' }).click();
    await page.getByLabel('案件名稱').fill('道路事故測試案');
    const date = page.getByLabel('事故日期', { exact: true });
    await date.fill('2025-08-14');
    await date.dispatchEvent('wheel', { deltaY: -120 });
    assert.equal(await date.inputValue(), '2025-08-15');
    await page.getByRole('button', { name: '儲存案件' }).click();
    await page.getByRole('button', { name: '新增項目' }).click();
    await page.getByLabel('項目名稱').fill('拖吊費');
    await page.locator('#item-form [name="group"]').selectOption('own');
    await page.locator('#item-form [name="amount"]').fill('2300');
    await page.getByRole('button', { name: '儲存項目' }).click();
    assert.equal(await page.locator('#net-amount').textContent(), '2,300');
    await page.getByRole('button', { name: '編輯', exact: true }).click();
    await page.locator('#item-form [name="amount"]').fill('2500');
    await page.getByRole('button', { name: '儲存項目' }).click();
    await page.getByRole('searchbox', { name: '查詢項目' }).fill('不存在');
    await page.getByText('查無符合的項目。').waitFor();
    await page.getByRole('searchbox', { name: '查詢項目' }).fill('');
    await page.getByRole('button', { name: '佐證與和解' }).click();
    const sample = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1kAAAAASUVORK5CYII=', 'base64');
    await page.locator('#attachment-file').setInputFiles({ name: '照片.png', mimeType: 'image/png', buffer: sample });
    await page.getByRole('button', { name: '預覽', exact: true }).click();
    await page.getByRole('dialog', { name: '照片.png' }).waitFor();
    await page.getByRole('button', { name: '關閉' }).click();
    await page.getByLabel('事故時間').fill('16:40');
    await page.getByLabel('事故地點').fill('中山路口');
    await page.getByLabel('處理機關及案號').fill('測試分局／測試案件 01');
    await page.locator('#party-a [name="aName"]').fill('我方測試姓名');
    await page.locator('#party-b [name="bName"]').fill('對方測試姓名');
    await page.getByRole('region', { name: '甲方', exact: true }).getByLabel('警方資料當事人代號').fill('B');
    await page.locator('#party-b [name="bPoliceRef"]').fill('A');
    await page.locator('#settlement-form').getByLabel('主要求償人稱謂').selectOption('b');
    await page.getByRole('heading', { name: '乙方', exact: true }).waitFor();
    assert.equal(await page.locator('#party-a [name="aName"]').inputValue(), '我方測試姓名');
    await page.getByLabel('和解範本').selectOption('');
    await page.getByLabel('金額計算方式').selectOption('fixed');
    await page.getByLabel('付款方向').selectOption('b-to-a');
    await page.getByLabel('約定和解金額').fill('2000');
    await page.getByLabel('納入和解的項目').fill('車輛修復費用');
    await page.getByLabel('匯款及分期細節').fill('兩期各給付新臺幣 1,000 元');
    await page.getByLabel('強制險給付約定').selectOption('separate');
    await page.getByRole('button', { name: '預覽和解書' }).click();
    assert.match(await page.locator('#report-preview').innerText(), /16:40[\s\S]*2,000/);
    const parties = page.locator('#report-preview').getByRole('table', { name: '立和解書人資料' });
    assert.deepEqual(await parties.getByRole('row', { name: /姓名或名稱/ }).getByRole('cell').allTextContents(), ['對方測試姓名', '我方測試姓名']);
    assert.deepEqual(await parties.getByRole('row', { name: /警方資料當事人代號/ }).getByRole('cell').allTextContents(), ['A', 'B']);
    assert.match(await page.locator('#report-preview').innerText(), /甲方給付乙方[\s\S]*甲方簽名或蓋章[\s\S]*對方測試姓名[\s\S]*乙方簽名或蓋章[\s\S]*我方測試姓名/);
    assert.match(await page.locator('#report-preview').innerText(), /測試分局[\s\S]*車輛修復費用[\s\S]*兩期各給付新臺幣 1,000 元[\s\S]*強制汽車責任保險給付另計/);
    await page.getByRole('button', { name: '關閉' }).click();
    await page.reload();
    await page.getByRole('button', { name: '案件管理' }).click();
    await page.getByRole('searchbox', { name: '查詢案件' }).fill('拖吊');
    await page.getByRole('row', { name: /道路事故測試案/ }).waitFor();
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: '匯出備份' }).click();
    const backup = await (await pending).path();
    const contents = JSON.parse(await readFile(backup, 'utf8'));
    const restoredDraft = contents.cases.find((claim) => claim.name === '道路事故測試案').settlement;
    assert.equal(restoredDraft.ownRole, 'b');
    assert.equal(restoredDraft.aPoliceRef, 'B');
    assert.equal(restoredDraft.bPoliceRef, 'A');
    assert.equal(restoredDraft.insuranceTerms, 'separate');
    assert.equal(restoredDraft.scopeItems, '車輛修復費用');
    assert.equal(contents.files.length, 1);
    assert.equal(contents.files[0].content, sample.toString('base64'));
    const other = await fresh();
    try {
      await other.page.getByRole('button', { name: '案件管理' }).click();
      await other.page.locator('#backup-file').setInputFiles({ name: '備份.json', mimeType: 'application/json', buffer: await readFile(backup) });
      const row = other.page.getByRole('row', { name: /道路事故測試案/ });
      await row.getByRole('button', { name: '開啟' }).click();
      assert.equal(await other.page.locator('#net-amount').textContent(), '2,500');
      await other.page.getByRole('button', { name: '刪除', exact: true }).click();
      await other.page.getByRole('button', { name: '確認刪除' }).click();
      assert.equal(await other.page.locator('#net-amount').textContent(), '0');
      await other.page.getByRole('button', { name: '佐證與和解' }).click();
      await other.page.getByRole('heading', { name: '乙方', exact: true }).waitFor();
      assert.equal(await other.page.locator('#party-a [name="aPoliceRef"]').inputValue(), 'B');
      await other.page.getByRole('button', { name: '刪除', exact: true }).click();
      await other.page.getByRole('button', { name: '確認刪除' }).click();
      await other.page.getByText('尚未上傳附件。').waitFor();
      await other.page.getByRole('button', { name: '案件管理' }).click();
      await row.getByRole('button', { name: '刪除' }).click();
      await other.page.getByRole('button', { name: '確認刪除' }).click();
      await row.waitFor({ state: 'detached' });
    } finally {
      await other.context.close();
    }
  } finally {
    await context.close();
  }
});

test('窄螢幕雙方人傷、範本與逐項調整同步到和解書', async () => {
  const { page, context } = await fresh({ viewport: { width: 320, height: 740 } });
  try {
    await page.locator('#liability-a').fill('40');
    await page.locator('[name="otherInsurance"]').fill('300');
    for (const [group, name, timing] of [['injury', '甲方看診', 'future'], ['otherInjury', '乙方看診', 'occurred']]) {
      await page.getByRole('button', { name: '新增項目' }).click();
      const form = page.locator('#item-form');
      await form.locator('[name="name"]').fill(name);
      await form.locator('[name="group"]').selectOption(group);
      await form.getByLabel('損害細項').selectOption('醫療相關費用');
      await form.getByLabel('發生狀態').selectOption(timing);
      await form.locator('[name="amount"]').fill('5000');
      await screen(page);
      await form.getByRole('button', { name: '儲存項目' }).click();
    }
    await page.reload();
    await page.getByRole('button', { name: '佐證與和解' }).click();
    const template = page.getByLabel('和解範本');
    assert.equal(await template.inputValue(), 'custom');
    assert.equal(await page.getByRole('radio', { name: '保留另議', checked: true }).count(), 2);
    await template.selectOption('selected');
    await page.getByRole('button', { name: '套用範本' }).click();
    assert.equal(await page.getByLabel('約定和解金額').inputValue(), '1700');
    const row = page.getByRole('group', { name: '甲方看診', exact: true });
    await row.getByLabel('本次結清').check();
    assert.equal(await page.getByLabel('約定和解金額').inputValue(), '1300');
    await page.getByRole('button', { name: '預覽和解書' }).click();
    for (const orientation of ['portrait', 'landscape']) {
      await page.locator('#report-orientation').selectOption(orientation);
      await page.locator(`#report-preview [data-orientation="${orientation}"]`).waitFor();
      assert.match(await page.locator('#report-preview .paper-payment').innerText(), /乙方給付甲方.*1,300 元整/);
      await screen(page);
    }
  } finally {
    await context.close();
  }
});

test('公用版可輸入兩種工作收入損失，A4 僅列合計', async () => {
  const { page, context } = await fresh();
  try {
    assert.equal(await page.locator('#current-case').textContent(), '未命名案件');
    for (const entry of [
      { method: 'dayLoss', name: '需隱藏的按日項目', amountField: 'dayAmount', amount: '825', days: '2.5' },
      { method: 'income', name: '需隱藏的總額項目', amountField: 'amount', amount: '1400' },
    ]) {
      await page.getByRole('button', { name: '新增項目' }).click();
      await page.locator('#item-form [name="name"]').fill(entry.name);
      await page.locator('#item-form [name="method"]').selectOption(entry.method);
      await page.locator(`#item-form [name="${entry.amountField}"]`).fill(entry.amount);
      if (entry.days) await page.locator('#item-form [name="days"]').fill(entry.days);
      await page.locator('#item-form [name="evidence"]').fill('需隱藏的個人備註');
      await page.getByRole('button', { name: '儲存項目' }).click();
    }
    assert.equal(await page.locator('#net-amount').textContent(), '3,463');
    const storage = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY));
    assert.equal(storage.cases.length, 1);
    assert.doesNotMatch(JSON.stringify(storage), /salary|divisor|wageLoss/);
    await page.getByRole('button', { name: '預覽和解書' }).click();
    await page.locator('#report-type').selectOption('calculation');
    const report = page.locator('#report-preview');
    await report.getByText('工作收入損失合計').waitFor();
    assert.match(await report.innerText(), /工作收入損失合計\s+依當事人填報金額\s+3,463/);
    assert.doesNotMatch(await report.innerText(), /需隱藏|825|2,062\.5|1,400/);
  } finally {
    await context.close();
  }
});

test('報表兩種方向與車損部分和解書可輸出為 PDF，明細可跨頁', async () => {
  const { page, context } = await fresh();
  try {
    const path = (file) => join(process.cwd(), 'test-results', file);
    await seedCase(page, testCase());
    await page.getByRole('button', { name: '佐證與和解' }).click();
    await page.locator('#settlement-form').getByLabel('主要求償人稱謂').selectOption('b');
    await page.locator('#party-a [name="aPoliceRef"]').fill('B');
    await page.locator('#party-b [name="bPoliceRef"]').fill('A');
    await page.getByLabel('納入和解的項目').fill('本次事故車輛修復費用');
    await page.getByLabel('強制險給付約定').selectOption('separate');
    await page.getByRole('button', { name: '案件試算' }).click();
    await page.getByRole('button', { name: '預覽和解書' }).click();
    for (const type of ['calculation', 'settlement']) {
      await page.locator('#report-type').selectOption(type);
      await page.locator('#report-preview').getByRole('heading', { name: type === 'calculation'
        ? '交通事故損害賠償試算表' : '交通事故財物損害部分和解書', exact: true }).waitFor();
      assert.equal(await page.title(), await page.locator('#report-preview .paper-header h2').first().innerText());
      for (const orientation of ['portrait', 'landscape']) {
        await page.locator('#report-orientation').selectOption(orientation);
        await page.locator(`#report-preview [data-orientation="${orientation}"]`).waitFor();
        const pdf = await page.pdf({ path: path(`${type}-${orientation}.pdf`), preferCSSPageSize: true, printBackground: true });
        const box = pdf.toString('latin1').match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
        const [width, height] = box.slice(1).map(Number);
        const expected = orientation === 'portrait' ? [595, 842] : [842, 595];
        assert.ok(Math.abs(width - expected[0]) < 2 && Math.abs(height - expected[1]) < 2);
        if (type === 'settlement') {
          assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length, 2);
        }
      }
    }
    await page.getByRole('button', { name: '關閉', exact: true }).click();
    await page.waitForFunction(() => document.title === '車禍損害賠償試算');
    const claim = testCase();
    for (let i = 1; i <= 55; i++) claim.items.push({ ...blankItem(), name: `跨頁驗證項目 ${i}`, amount: i });
    await seedCase(page, claim);
    await page.getByRole('button', { name: '預覽和解書' }).click();
    await page.locator('#report-type').selectOption('calculation');
    await page.locator('#report-preview').getByText('跨頁驗證項目 55', { exact: true }).waitFor();
    const pdf = await page.pdf({ path: path('multipage-test.pdf'), preferCSSPageSize: true, printBackground: true });
    assert.ok((pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0) > 1);
  } finally {
    await context.close();
  }
});

test('和解範本各自保存選定項目與付款，單案可輸出兩種 A4 方向', async () => {
  const { page, context } = await fresh({ viewport: { width: 980, height: 900 }, acceptDownloads: true });
  try {
    const claim = testCase();
    claim.settlement.ownRole = 'b';
    claim.items.push({ ...blankItem(), name: '其他財物損失', group: 'own', amount: 1200, evidence: '個人佐證文字' });
    await seedCase(page, claim);
    await page.getByRole('button', { name: '佐證與和解' }).click();
    const template = page.getByLabel('和解範本');
    const total = page.getByLabel('約定和解金額');
    const vehicle = page.getByRole('group', { name: '車輛維修', exact: true });
    const medical = page.getByRole('group', { name: '醫療支出', exact: true });
    const other = page.getByRole('group', { name: '其他財物損失', exact: true });
    const disposition = (row) => row.locator('input[type=radio]:checked');
    await template.selectOption('vehicle');
    assert.equal(await disposition(vehicle).inputValue(), 'reserved');
    await vehicle.locator('input[value="settled"]').check();
    assert.equal(await disposition(other).inputValue(), 'reserved');
    assert.equal(await disposition(medical).inputValue(), 'reserved');
    await page.getByLabel('金額計算方式').selectOption('fixed');
    await total.fill('9000');
    await page.getByLabel('給付方式').selectOption('分期給付（另列約定）');
    await page.getByLabel('匯款及分期細節').fill('第一期 4500 元，第二期 4500 元');
    await template.selectOption('selected');
    await medical.locator('input[value="settled"]').check();
    await medical.getByLabel('約定期間或範圍').fill('僅限已發生之支出');
    await template.selectOption('advance');
    assert.equal(await total.inputValue(), '');
    await vehicle.locator('input[value="settled"]').check();
    await vehicle.getByLabel('個別約定金額').fill('0');
    await medical.locator('input[value="advance"]').check();
    await medical.getByLabel('個別約定金額').fill('25654');
    await medical.getByLabel('約定期間或範圍').fill('截至指定日期之醫療支出');
    assert.equal(await total.isDisabled(), true);
    await template.selectOption('vehicle');
    assert.equal(await total.inputValue(), '9000');
    assert.equal(await disposition(vehicle).inputValue(), 'settled');
    assert.equal(await page.getByLabel('給付方式').inputValue(), '分期給付（另列約定）');
    await template.selectOption('selected');
    assert.equal(await medical.getByLabel('約定期間或範圍').inputValue(), '僅限已發生之支出');
    await template.selectOption('advance');
    await page.reload();
    await page.getByRole('button', { name: '佐證與和解' }).click();
    assert.equal(await template.inputValue(), 'advance');
    assert.equal(await total.inputValue(), '25654');
    assert.equal(await medical.getByLabel('個別約定金額').inputValue(), '25654');
    await page.getByText('比較五種方案', { exact: true }).click();
    assert.match(await page.locator('#plan-comparison').innerText(), /財物損害先行和解[\s\S]*約定實付 9,000 元[\s\S]*部分和解及先行給付[\s\S]*約定實付 25,654 元/);
    await page.getByRole('button', { name: '預覽和解書' }).click();
    const preview = page.locator('#report-preview');
    const table = preview.getByRole('table', { name: '本次和解與給付明細' });
    assert.match(await table.innerText(), /醫療支出[\s\S]*先行給付[\s\S]*25,654/);
    assert.doesNotMatch(await table.innerText(), /其他財物損失|乙方財物修理/);
    assert.match(await preview.innerText(), /款項列入日後結算[\s\S]*已列明的保留項目[\s\S]*其他財物損失[\s\S]*25,654/);
    assert.doesNotMatch(await preview.innerText(), /私用|個人佐證文字|第一期 4500/);
    assert.match(await table.locator('tfoot').innerText(), /按肇責抵銷小計\s+甲方給付乙方\s+25,654[\s\S]*本次約定給付總額\s+甲方給付乙方\s+25,654/);
    assert.match(await preview.locator('.paper-payment').innerText(), /約定金額　新臺幣 25,654 元整/);
    const settlementMarkup = await page.locator('#print-report').innerHTML();
    const annexTotals = preview.locator('.report-annex').getByRole('table', { name: '賠償試算結果' }).locator('tfoot');
    assert.match(await annexTotals.innerText(), /抵銷後淨給付\s+甲方給付乙方\s+14,000/);
    assert.doesNotMatch(await annexTotals.innerText(), /25,654/);
    for (const orientation of ['portrait', 'landscape']) {
      await page.locator('#report-orientation').selectOption(orientation);
      await page.locator(`#report-preview [data-orientation="${orientation}"]`).waitFor();
      const pdf = await page.pdf({ path: join(process.cwd(), 'test-results', `settlement-plan-${orientation}.pdf`), preferCSSPageSize: true });
      const printed = pdf.toString('latin1');
      const match = printed.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
      const [width, height] = match.slice(1).map(Number);
      assert.ok(orientation === 'portrait' ? width < height : width > height);
      assert.ok(Math.abs(Math.min(width, height) - 595) < 2 && Math.abs(Math.max(width, height) - 842) < 2);
      assert.equal(printed.match(/\/Type \/Page\b/g)?.length, 2);
    }
    await page.getByRole('button', { name: '關閉' }).click();
    await page.getByRole('button', { name: '案件試算' }).click();
    await page.getByRole('button', { name: '預覽和解書' }).click();
    assert.equal(await page.locator('#report-type').inputValue(), 'settlement');
    assert.equal(await page.locator('#print-report').innerHTML(), settlementMarkup);
    await page.getByRole('button', { name: '關閉' }).click();
    await page.getByRole('button', { name: '案件管理' }).click();
    const download = page.waitForEvent('download');
    await page.locator('[data-action="export"]').click();
    const { cases: [saved] } = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(saved.settlement.plans.vehicle.amount, 9000);
    assert.equal(saved.settlement.plans.advance.items[claim.items[2].id].amount, 25654);
    assert.equal(saved.settlement.plans.selected.items[claim.items[2].id].disposition, 'settled');
  } finally {
    await context.close();
  }
});

test('甲乙方兩個肇責範例在頁面與和解書一致，約定金額隨肇責更新', async () => {
  const { page, context } = await fresh({ viewport: { width: 390, height: 844 } });
  try {
    const claim = testCase();
    claim.settlement.ownRole = 'b';
    claim.items = [
      { ...blankItem(), name: '我方車損', group: 'own', amount: 36000 },
      { ...blankItem(), name: '對方車損', group: 'other', amount: 10000 },
    ];
    for (const [percentage, bLoss, aLoss, aPayment, bPayment, direction, net] of [
      [90, 36000, 10000, '32,400', '1,000', '甲方給付乙方', '31,400'],
      [30, 15000, 20000, '4,500', '14,000', '乙方給付甲方', '9,500'],
    ]) {
      claim.items[0].amount = bLoss;
      claim.items[1].amount = aLoss;
      await seedCase(page, claim);
      await page.getByRole('spinbutton', { name: '甲方肇事責任' }).fill(String(percentage));
      assert.equal(await page.getByLabel('乙方肇事責任').inputValue(), String(100 - percentage));
      assert.equal(await page.locator('#net-amount').innerText(), net);
      assert.match(await page.locator('#net-label').innerText(), new RegExp(direction));
      assert.match(await page.locator('#result-breakdown').innerText(), new RegExp(`甲方給付乙方小計\\s+${aPayment}[\\s\\S]*乙方給付甲方小計\\s+${bPayment}`));
      assert.match(await page.locator('#item-table').innerText(), /甲方車損[\s\S]*乙方車損/);
      await page.getByRole('button', { name: '佐證與和解' }).click();
      await page.getByLabel('和解範本').selectOption('full');
      await page.getByRole('button', { name: '將所有已列項目設為本次結清' }).click();
      await page.getByRole('button', { name: '預覽和解書' }).click();
      const preview = page.locator('#report-preview');
      const body = preview.getByRole('table', { name: '本次和解與給付明細' });
      await body.waitFor();
      assert.match(await body.locator('tfoot').innerText(), new RegExp(`本次約定給付總額\\s+${direction}\\s+${net}`));
      const result = preview.locator('.report-annex').getByRole('table', { name: '賠償試算結果' });
      assert.match(await result.innerText(), new RegExp(`甲方給付乙方\\s+${aPayment}[\\s\\S]*乙方給付甲方\\s+${bPayment}[\\s\\S]*${direction}\\s+${net}`));
      assert.doesNotMatch(await preview.innerText(), /我方|對方/);
      await screen(page);
      await page.getByRole('button', { name: '關閉' }).click();
    }
  } finally {
    await context.close();
  }
});

test('Google Drive backups carry case edits and attachments across independent browsers', async () => {
  let saved;
  let version = 0;
  async function device() {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.google = { accounts: { oauth2: {
        initTokenClient: ({ callback }) => ({ requestAccessToken: () => callback({ access_token: 'mock', expires_in: 1000 }) }),
        hasGrantedAllScopes: () => true,
      } } };
    });
    await context.route('https://www.googleapis.com/**', async route => {
      const req = route.request();
      const meta = () => ({ id: 'test-id', modifiedTime: String(version) });
      let json;
      if (req.method() === 'POST' || req.method() === 'PATCH') {
        const body = req.postData();
        saved = JSON.parse(req.method() === 'PATCH' ? body : body.split('\r\n').find(line => line.startsWith('{"version"')));
        version++;
        json = meta();
      } else json = req.url().includes('alt=media') ? saved : { files: version ? [meta()] : [] };
      await route.fulfill({ json });
    });
    const page = await context.newPage();
    page.on('dialog', dialog => dialog.accept());
    await page.goto(url);
    return { page, context };
  }
  const first = await device();
  const second = await device();
  try {
    await seedCase(first.page, testCase());
    await first.page.getByRole('button', { name: '佐證與和解' }).click();
    await first.page.locator('#attachment-file').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('receipt') });
    await first.page.getByText('receipt.txt', { exact: true }).waitFor();
    await first.page.getByRole('button', { name: '案件管理' }).click();
    await first.page.locator('#drive-connect').click();
    await first.page.locator('#drive-save').click();
    await first.page.getByText('案件與附件已同步至 Google 雲端硬碟。').waitFor();
    await first.page.getByRole('button', { name: '案件試算' }).click();
    await first.page.locator('#liability-b').fill('17');
    await first.page.waitForFunction(() => document.querySelector('#drive-status').textContent.includes('已同步'));
    await second.page.getByRole('button', { name: '案件管理' }).click();
    await second.page.locator('#drive-connect').click();
    await second.page.locator('#drive-open').click();
    await second.page.getByText('已開啟雲端案件，後續變更會自動同步。').waitFor();
    await second.page.getByRole('button', { name: '案件試算' }).click();
    assert.equal(await second.page.locator('#liability-b').inputValue(), '17');
    await second.page.getByRole('button', { name: '佐證與和解' }).click();
    await second.page.getByText('receipt.txt', { exact: true }).waitFor();
  } finally {
    await Promise.all([first.context.close(), second.context.close()]);
  }
});
