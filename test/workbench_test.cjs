const test = require('node:test');
const assert = require('node:assert/strict');
const { browserFixture } = require('./browser_fixture.cjs');
const phone = { serial: 'demo', platform: 'android', state: 'device', model: 'Pixel' };
async function setup(t, data) {
  const { browser, page, url } = await browserFixture();
  t.after(() => browser.close());
  await page.route('**/api/**', r => r.fulfill({ json: data[new URL(r.request().url()).pathname] ?? [] }));
  await page.goto(url);
  await page.waitForSelector('#devices .empty, #devices .device', {state:'attached'});
  await page.waitForFunction(() => !document.querySelector('#devices').innerText.includes('正在读取设备'));
  return page;
}
test('detect attach, avoid retarget on detach and restore original phone', async t => {
  const data = {'/api/devices': []};
  const p = await setup(t, data);
  for (const [devices, serial] of [[[phone], 'demo'], [[{...phone,serial:'two'}], null], [[phone], 'demo']]) {
    data['/api/devices'] = devices;
    assert.equal(await p.evaluate(async () => { await checkConnections(); return state.selectedSerial; }), serial);
  }
});
test('当前页面 Activity', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{Activity:'demo.Main'}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('foreground'); });
  await p.locator('#app-tab-foreground').getByText('demo.Main', { exact:true }).first().waitFor({timeout:3000});
  assert.ok(await p.locator("#app-tab-foreground").isVisible());
});
