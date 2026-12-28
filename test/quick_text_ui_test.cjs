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
    await page.locator('#show-device-controls').click();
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
    await page.locator('#quick-text-reload').click();
    await page.locator('#quick-text-edit').click();
    await page.setViewportSize({ width: 600, height: 950 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.locator('#quick-text-cancel').click();
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
