const { test } = require('node:test');
const assert = require('node:assert/strict');
const { browserFixture } = require('./browser_fixture.cjs');

test('unified permission page binds targets, confirms mutations and isolates data reset', async () => {
  const { browser, page, url } = await browserFixture();
  try {
    const errors = [], writes = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let permissions = [
      { name: 'android.permission.CAMERA', granted: true, flags: ['USER_SET'], editable: true, reason: '' },
      { name: 'android.permission.READ_MEDIA_IMAGES', granted: false, flags: ['USER_FIXED'], editable: true, reason: '' },
      { name: 'android.permission.POST_NOTIFICATIONS', granted: false, flags: ['POLICY_FIXED'], editable: false, reason: '由系统或管理策略固定，请在设备设置中查看' },
    ];
    let devices = [{ serial: 'demo-phone', model: '测试手机', platform: 'android', state: 'device', capabilities: {} }, { serial: 'second-phone', model: '第二台手机', platform: 'android', state: 'device', capabilities: {} }];
    let holdApps = false, pendingApps;
    let pendingRead, holdRead = false, failApps = false, failPermissions = false, holdMutation = false, pendingMutation;
    const snapshot = (packageName, serial = 'demo-phone') => ({ serial, package: packageName, userId: 0, targetSdk: 35, permissions });
    await page.route('**/api/**', async (route) => {
      const request = route.request(), url = new URL(request.url()), pathname = url.pathname;
      let data = {};
      if (request.method() === 'POST') writes.push({ path: pathname, body: request.postDataJSON() });
      if (pathname === '/api/health') data = { ready: true, platforms: { android: { ready: true } } };
      else if (pathname === '/api/devices') data = devices;
      else if (pathname === '/api/catalog') data = { commands: [] };
      else if (pathname.endsWith('/apps')) {
        if (failApps) return route.fulfill({ status: 500, json: { error: '测试读取失败' } });
        if (holdApps && pathname.includes('/demo-phone/')) { holdApps = false; await new Promise((resolve) => { pendingApps = resolve; }); }
        data = (pathname.includes('/second-phone/') ? ['com.second.app'] : ['com.example.app', 'com.example.other']).map((packageName) => ({ packageName, versionName: '1.0' }));
      } else if (pathname.endsWith('/permissions')) {
        const packageName = pathname.split('/')[5];
        if (request.method() === 'GET') {
          if (holdRead) { holdRead = false; await new Promise((resolve) => { pendingRead = resolve; }); }
          if (failPermissions) return route.fulfill({ status: 500, json: { error: '设备离线' } });
          data = snapshot(packageName);
        } else {
          const body = request.postDataJSON();
          if (holdMutation) { holdMutation = false; await new Promise((resolve) => { pendingMutation = resolve; }); }
          permissions = permissions.map((p) => body.permission === p.name ? { ...p, granted: body.action === 'grant', flags: body.action === 'reset' ? [] : p.flags } : p);
          data = { success: true, snapshot: snapshot(packageName), results: [{ permission: body.permission, success: true, steps: [{ command: body.action, success: true, output: '' }] }] };
        }
      } else if (pathname.endsWith('/reset-test')) data = { success: true, message: '已停止、清除数据并重新启动应用。', steps: [{ step: '清除数据', success: true, output: 'Success' }] };
      else if (pathname === '/api/settings-open') data = { success: true };
      else if (pathname === '/api/reproductions') data = [];
      await route.fulfill({ json: data });
    });
    await page.goto(url);
    await page.locator('#connection-status.online').waitFor();
    await page.locator('#show-app-debug').click();
    await page.locator('#app-target-package option[value="com.example.app"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#app-tab-apps #test-reset-panel').count(), 0);
    assert.equal(await page.locator('[data-app-action="clearData"]').count(), 0);
    assert.equal(await page.locator('#app-tab-settings [data-system-setting="permissions"]').count(), 0);
    await page.locator('#show-app-data').click();
    assert.equal(await page.locator('#show-app-data').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#show-app-debug').getAttribute('aria-expanded'), 'false');
    await page.getByRole('button', { name: '权限与重置', exact: true }).click();
    assert.equal(await page.locator('#test-reset').isDisabled(), true);
    for (const setting of ['notifications', 'app']) {
      await page.locator(`[data-permission-setting="${setting}"]`).click();
      assert.match(await page.locator('#permissions-shortcut-status').textContent(), /请先.*目标应用/);
      assert.equal(await page.locator('#app-target-package').evaluate((el) => el === document.activeElement), true);
      assert.equal(writes.length, 0);
    }
    await page.locator('#app-target-package').selectOption('com.example.app');
    await page.locator('#permissions-list .permission-row').first().waitFor();
    assert.equal(await page.locator('#permissions-list .permission-row').count(), 3);
    assert.equal(await page.locator('#permissions-list .permission-row').last().locator('button').count(), 0);
    assert.equal(await page.locator('#test-reset-output').isVisible(), false);
    assert.equal(await page.locator('.topbar #app-target-package').count(), 1);
    assert.equal(await page.locator('#app-debug-panel #app-target-package').count(), 0);
    assert.equal(await page.locator('#breadcrumb-section').textContent(), '应用数据');
    assert.equal(await page.locator('#breadcrumb-page').textContent(), '权限与重置');
    await page.screenshot({ path: '/tmp/device-center-permissions.png', fullPage: true, animations: 'disabled' });
    assert.equal(await page.locator('#show-app-data').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#app-debug-menu').isVisible(), false);
    await page.locator('#show-app-data').click();
    assert.equal(await page.locator('#app-data-menu').isVisible(), false);
    assert.equal(await page.locator('#app-tab-permissions').isVisible(), true);
    await page.locator('#show-app-data').click();
    await page.locator('#permissions-list .permission-row').first().waitFor();
    page.once('dialog', (dialog) => dialog.dismiss());
    await page.locator('[data-permission="android.permission.CAMERA"][data-permission-action="revoke"]').click();
    assert.equal(writes.length, 0);
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('[data-permission="android.permission.CAMERA"][data-permission-action="reset"]').click();
    await page.getByText('权限操作完成，已读取并验证最新状态。', { exact: true }).waitFor();
    assert.equal(writes[0].body.action, 'reset');
    assert.equal(writes[0].body.userId, 0);
    assert.equal(writes.some((r) => r.path.endsWith('/reset-test')), false);
    assert.equal(await page.locator('[data-permission="android.permission.CAMERA"][data-permission-action="grant"]').count(), 1);
    await page.locator('#permissions-settings').click();
    await page.getByText('已打开设备权限设置。操作完成后点击「刷新权限」。', { exact: true }).waitFor();
    assert.equal(writes.at(-1).body.target, 'permissions');
    for (const [setting, message] of [['notifications', '已打开当前应用的通知设置。'], ['app', '已打开当前应用的应用详情。'], ['advertisingId', '已打开 Google 广告 ID 设置。']]) {
      await page.locator(`[data-permission-setting="${setting}"]`).click();
      await page.getByText(message, { exact: true }).waitFor();
      assert.deepEqual(writes.at(-1), { path: '/api/settings-open', body: { serial: 'demo-phone', packageName: setting === 'advertisingId' ? '' : 'com.example.app', target: setting } });
    }
    page.once('dialog', (dialog) => { assert.match(dialog.message(), /永久清除/); dialog.accept(); });
    await page.locator('#test-reset').click();
    await page.getByText('已停止、清除数据并重新启动应用。', { exact: true }).waitFor();
    assert.equal(writes.at(-1).body.confirmClearData, true);
    assert.equal(await page.locator('#test-reset-output').isVisible(), false);
    await page.waitForFunction(() => !document.querySelector('#permissions-refresh').disabled);
    holdRead = true;
    await page.locator('#permissions-refresh').click();
    while (!pendingRead) await new Promise((resolve) => setTimeout(resolve, 10));
    await page.locator('#app-target-package').selectOption('com.example.other');
    await page.locator('#permissions-list .permission-row').first().waitFor();
    pendingRead();
    await page.waitForLoadState('networkidle');
    assert.match(await page.locator('#permissions-target').textContent(), /com.example.other/);
    holdMutation = true;
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('[data-permission="android.permission.CAMERA"][data-permission-action="grant"]').click();
    while (!pendingMutation) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(await page.locator('#test-reset').isDisabled(), true);
    await page.locator('#app-target-package').selectOption('com.example.app');
    pendingMutation();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#permissions-operation-details').isVisible(), false);
    failPermissions = true;
    await page.locator('#permissions-refresh').click();
    await page.getByText(/读取失败：.*设备离线/).waitFor();
    assert.equal(await page.locator('#permissions-reset-all').isDisabled(), true);
    assert.equal(await page.locator('#permissions-settings').isEnabled(), true);
    failApps = true;
    await page.locator('#permissions-refresh-apps').click();
    await page.locator('#app-target-package').getByText('读取应用失败，点击刷新应用重试').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#test-reset').isDisabled(), true);
    assert.equal(await page.locator('#permissions-list .permission-row').count(), 0);
    await page.locator('[data-permission-setting="advertisingId"]').click();
    await page.getByText('已打开 Google 广告 ID 设置。', { exact: true }).waitFor();
    assert.equal(writes.at(-1).body.packageName, '');
    await page.locator('[data-permission-setting="notifications"]').click();
    assert.match(await page.locator('#permissions-shortcut-status').textContent(), /请先.*目标应用/);
    failApps = false; failPermissions = false;
    await page.locator('#global-refresh-apps').click();
    await page.locator('#app-target-package option[value="com.example.app"]').waitFor({ state: 'attached' });
    await page.locator('#app-target-package').selectOption('com.example.app');
    holdApps = true;
    await page.locator('#global-refresh-apps').click();
    while (!pendingApps) await new Promise((resolve) => setTimeout(resolve, 10));
    await page.locator('#global-device').selectOption('second-phone');
    await page.locator('#app-target-package option[value="com.second.app"]').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#app-target-package').inputValue(), '');
    assert.equal(await page.locator('#test-reset').isDisabled(), true);
    assert.equal(await page.locator('#app-tab-permissions').isVisible(), true);
    assert.equal(await page.locator('#breadcrumb-page').textContent(), '权限与重置');
    pendingApps();
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('#app-target-package option[value="com.example.app"]').count(), 0);
    assert.equal(await page.locator('#global-device').inputValue(), 'second-phone');
    await page.locator('#global-device').selectOption('demo-phone');
    await page.locator('#app-target-package option[value="com.example.app"]').waitFor({ state: 'attached' });
    await page.locator('#show-app-debug').click();
    await page.locator('#app-target-package option[value="com.example.app"]').waitFor({ state: 'attached' });
    await page.screenshot({ path: '/tmp/device-center-apps-theme.png', fullPage: true, animations: 'disabled' });
    await page.locator('[data-side-app-tab="logcat"]').click();
    await page.screenshot({ path: '/tmp/device-center-logs-theme.png', fullPage: true, animations: 'disabled' });
    await page.locator('#show-system-files').click();
    await page.locator('[data-side-app-tab="settings"]').click();
    await page.screenshot({ path: '/tmp/device-center-settings-theme.png', fullPage: true, animations: 'disabled' });
    await page.setViewportSize({ width: 600, height: 950 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    devices = [];
    await page.locator('#refresh-devices').click();
    await page.waitForFunction(() => document.querySelector('#device-caption').textContent === '连接设备');
    assert.equal(await page.locator('#app-target-package').isDisabled(), true);
    assert.equal(await page.locator('#app-target-package').inputValue(), '');
    await page.selectOption('#global-device', '@connections');
    assert.equal(await page.locator('#app-tab-wireless').isVisible(), true);
    assert.equal(await page.locator('#breadcrumb-section').textContent(), 'USB / 无线连接');
    await page.screenshot({ path: '/tmp/device-center-topbar-mobile.png', fullPage: true, animations: 'disabled' });
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
  }
});
