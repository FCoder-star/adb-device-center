const { test } = require('node:test');
const assert = require('node:assert/strict');
const { browserFixture } = require('./browser_fixture.cjs');

test('local presets can be edited and sensitive values remain masked during input', async () => {
  const { browser, page, url } = await browserFixture();
  try {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let groups = [{ category: '测试', title: '测试分组', fields: [{ label: '密码', value: 'synthetic-test-only', sensitive: true }] }];
    let saves = 0;
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      let data = { success: true };
      if (pathname === '/api/local/quick-text') {
        assert.equal(request.headers()['x-device-center-local'], '1');
        if (request.method() === 'POST') { groups = request.postDataJSON().groups; saves++; }
        data = { groups, success: true };
      } else if (pathname === '/api/health') data = { ready: true, platforms: { android: { ready: true } } };
      else if (pathname === '/api/devices') data = [{ serial: 'test-phone', model: '测试手机', platform: 'android', state: 'device', capabilities: {} }];
      else if (pathname === '/api/catalog') data = { commands: [] };
      else if (pathname.endsWith('/apps')) data = [{ packageName: 'com.example.test' }];
      else if (pathname.endsWith('/input-text')) data = { success: true, command: 'synthetic-test-only', stdout: 'synthetic-test-only', method: 'test' };
      else if (pathname === '/api/scrcpy/sessions' || pathname === '/api/reproductions') data = [];
      await route.fulfill({ json: data });
    });
    await page.goto(url);
    await page.locator('[data-side-app-tab="text-input"]').click();
    await page.locator('#quick-text-grid [data-field]').waitFor();
    assert.doesNotMatch(await page.locator('#quick-text-grid').innerHTML(), /synthetic-test-only/);
    await page.locator('#quick-text-grid [data-field]').click();
    assert.equal(await page.locator('#device-input-text').getAttribute('type'), 'password');
    await page.locator('#device-input-text').fill('synthetic-test-only-edited');
    assert.equal(await page.locator('#device-input-text').getAttribute('type'), 'password');
    await page.locator('#text-input-form button[type="submit"]').click();
    await page.getByText('敏感内容已发送到当前焦点输入框。', { exact: true }).waitFor();
    assert.doesNotMatch(await page.locator('#text-input-output').textContent(), /synthetic-test-only/);
    await page.locator('#quick-text-edit').click();
    const existing = page.locator('.quick-text-edit-group').first();
    await existing.locator('[data-key="title"]').fill('已修改分组');
    await page.locator('#quick-text-add-group').click();
    const added = page.locator('.quick-text-edit-group').last();
    await added.locator('[data-key="category"]').fill('回归');
    await added.locator('[data-key="title"]').fill('新分组');
    await added.locator('[data-add-field]').click();
    await added.locator('[data-key="label"]').fill('示例');
    await added.locator('[data-key="value"]').fill('example-value');
    await page.locator('#quick-text-editor button[type="submit"]').click();
    await page.getByText('已保存到本机。', { exact: true }).waitFor();
    assert.equal(saves, 1);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].fields[0].sensitive, true);
    assert.equal(await page.locator('#quick-text-edit-groups').textContent(), '');
    assert.equal(await page.locator('#device-input-text').inputValue(), '');
    await page.fill('#device-input-text', 'demo@example.com');
    await page.check('#quick-text-sensitive');
    await page.click('#favorite-add');
    await page.fill('#favorite-name', '演示邮箱');
    await page.click('#favorite-form button[type="submit"]');
    await page.getByText('已保存到本机「常用输入」。').waitFor();
    assert.equal(saves, 2);
    assert.equal(groups.length, 3);
    assert.deepEqual(groups[0].fields[0], { label: '演示邮箱', value: 'demo@example.com', sensitive: true });
    await page.fill('#device-input-text', '');
    await page.locator('#quick-text-reload').click();
    await page.locator('#quick-text-grid button').filter({ hasText: '演示邮箱' }).click();
    assert.equal(await page.inputValue('#device-input-text'), 'demo@example.com');
    assert.equal(await page.getAttribute('#device-input-text', 'type'), 'password');
    assert.doesNotMatch(await page.innerHTML('#quick-text-grid'), /demo@example/);
    await page.locator('#quick-text-edit').click();
    await page.setViewportSize({ width: 600, height: 950 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('#quick-text-cancel').click();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('top-level ADB menu sends single-line text to the selected Android device only', async () => {
  const { browser, page, url } = await browserFixture();
  try {
    const sent = [];
    const devices = ['android', 'android', 'ios'].map((platform, i) => ({
      serial: 'phone-' + i, platform, state: 'device', capabilities: { apps: false },
    }));
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      let data = [];
      if (path === '/api/devices') data = devices;
      if (path === '/api/health') data = { ready: true };
      if (path === '/api/catalog') data = { commands: [] };
      if (path === '/api/local/quick-text') data = { groups: [] };
      if (path.endsWith('/input-text')) {
        sent.push([path, request.method(), request.postDataJSON()]);
        data = sent.length === 1 ? { success: true } : { requiresAdbKeyboard: true };
      }
      await route.fulfill({ json: data });
    });
    await page.goto(url);
    const field = page.locator('#device-input-text');
    const text = " a b & ' $ ;  ";
    await page.click('#show-adb-input');
    assert.equal(await field.evaluate((el) => document.activeElement === el), true);
    assert.equal(await page.locator('[data-sidebar-group="system"] + #show-adb-input.active').count(), 1);
    assert.equal(await page.locator('#breadcrumb-section').textContent(), 'ADB 输入');
    assert.equal(await page.locator('.sidebar-group > nav:not(.hidden)').count(), 0);
    await field.fill(text);
    await field.press('Enter');
    await page.getByText('已发送，请在手机上确认输入结果。').waitFor();
    assert.equal(await field.inputValue(), '');
    await field.fill('draft');
    await page.selectOption('#global-device', 'phone-1');
    assert.equal(await field.inputValue(), '');
    await page.click('#show-adb-input');
    await field.fill('你好 👋');
    await page.click('#text-input-form button[type="submit"]');
    await page.getByText(/请在手机上安装、启用并切换/).waitFor();
    assert.equal(await field.inputValue(), '你好 👋');
    await page.selectOption('#global-device', 'phone-2');
    await page.locator('#show-adb-input').waitFor({ state: 'hidden' });
    assert.deepEqual(sent, [
      ['/api/devices/phone-0/input-text', 'POST', { text }],
      ['/api/devices/phone-1/input-text', 'POST', { text: '你好 👋' }],
    ]);
  } finally { await browser.close(); }
});
