const test = require('node:test');
const assert = require('node:assert/strict');
const { browserFixture } = require('./browser_fixture.cjs');
const phone = { serial: 'demo', platform: 'android', state: 'device', model: 'Pixel' };
let sharedBrowser;
test.after(async () => sharedBrowser?.close());
async function setup(t, data) {
  data['/api/catalog'] = { commands: [] };
  const { browser, page, url } = await browserFixture(sharedBrowser);
  sharedBrowser = browser;
  t.after(() => page.context().close());
  await page.route('**/api/**', r => r.fulfill({ json: data[new URL(r.request().url()).pathname] ?? [] }));
  page.on('pageerror', e => console.error(e.message));
  await page.route('**/screenshot', r => r.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')}));
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#device-caption').innerText.includes('正在读取设备'));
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
  const p = await setup(t, {'/api/devices/demo/apps':[{packageName:'com.demo'}],'/api/devices':[phone], '/api/workbench':{Activity:'demo.Main'}});
  await p.evaluate(() => { showAppDebug(); state.logPackage='com.demo'; selectAppTab('foreground'); });
  await p.locator('#app-tab-foreground').getByText('demo.Main', { exact:true }).first().waitFor({timeout:3000});
  assert.ok(await p.locator("#app-tab-foreground").isVisible());
});
test('应用详情与提取', async t => {
  const p = await setup(t, {'/api/devices/demo/apps':[{packageName:'com.demo'}],'/api/devices':[phone], '/api/workbench':{fields:{版本:'2.0'},paths:['/data/app/demo/base.apk']}});
  await p.evaluate(() => { showAppDebug(); state.logPackage='com.demo'; selectAppTab('apk-info'); });
  await p.locator('#app-tab-apk-info').getByText('提取 APK', { exact:true }).first().waitFor({timeout:3000});
  assert.ok(await p.locator("#app-tab-apk-info").isVisible());
});
test('文件管理器', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{entries:[{name:'Download',isDirectory:true,path:'/sdcard/Download'}]}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('explorer'); });
  await p.locator('#app-tab-explorer').getByText('▸ Download', { exact:true }).first().waitFor({timeout:3000});
  await p.fill('#app-tab-explorer input[type=search]', 'missing');
  assert.match(await p.innerText('#app-tab-explorer'), /无匹配/);
});
test('ADB 端口转发', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':[{mode:'forward',from:'8080',to:'80'}]});
  await p.evaluate(() => { showAppDebug(); selectAppTab('ports'); });
  await p.locator('#app-tab-ports').getByText('移除', { exact:true }).first().waitFor({timeout:3000});
  assert.match(await p.innerText('#app-tab-ports'), /8080 → 80/);
});
test('系统参数快捷调节', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':[{key:'font_scale',label:'字体比例',choices:['1','1.3'],current:'1'}]});
  await p.evaluate(() => { showAppDebug(); selectAppTab('tuning'); });
  await p.locator('#app-tab-tuning').getByText('字体比例', { exact:true }).first().waitFor({timeout:3000});
  await p.selectOption('#app-tab-tuning select','1.3');
  assert.ok(await p.getByRole('button',{name:'应用',exact:true}).isEnabled());
});
test('Wi-Fi 与网络诊断', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{SSID:'Studio WiFi'}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('network'); });
  await p.locator('#app-tab-network').getByText('Studio WiFi', { exact:true }).first().waitFor({timeout:3000});
  const request = p.waitForRequest(r => r.url().endsWith('/workbench'));
  await p.getByText('检测 IP 与域名连通性').click();
  assert.equal((await request).postDataJSON().probe,true);
});
test('全局搜索', async t => {
  const p = await setup(t, {'/api/devices':[phone],'/api/workbench':[]});
  await p.click('.topbar #open-feature-search');
  assert.ok(await p.locator('#feature-search input').isVisible());
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+k');
  await p.fill('#feature-search input','端口');
  await p.keyboard.press('Enter');
  assert.ok(await p.locator('#app-tab-ports').isVisible());
});
test('开发者工具箱', async t => {
  const p = await setup(t, {});
  await p.click('[data-local-tool=utilities]');
  assert.ok(await p.isVisible('.workspace #utilities'));
  assert.equal(await p.locator('dialog[open]').count(), 0);
  assert.equal(await p.textContent('#breadcrumb-section'), '开发者工具箱');
  await p.click('#show-device-home');
  assert.equal(await p.isVisible('#utilities'), false);
  await p.keyboard.press('Control+k');
  await p.fill('#feature-search input', '开发者工具箱');
  await p.keyboard.press('Enter');
  assert.ok(await p.isVisible('.workspace #utilities'));
  const input = p.locator('#utilities textarea').first();
  const output = p.locator('#utilities textarea').last();
  assert.equal(await p.locator('#utilities select').count(), 0);
  assert.equal(await p.locator('#utilities input[type=radio]').count(), 8);
  await p.setViewportSize({width:375, height:640});
  assert.ok(await p.locator('#utilities').evaluate(el => el.scrollWidth <= el.clientWidth));
  for (const [mode,value] of [['base','手机📱'],['unbase',null]]) {
    const s = value ?? await output.inputValue();
    await p.click(`#utilities input[value="${mode}"] + span`);
    assert.equal(await output.inputValue(), '');
    await input.fill(s);
    await p.click('#utilities .primary');
  }
  assert.equal(await output.inputValue(),'手机📱');
});
test('应用设置中心', async t => {
  const p = await setup(t, {});
  await p.click('[data-local-tool=center-preferences]');
  await p.selectOption('#center-preferences select','0');
  await p.check('[name=compact]');
  await p.click('#center-preferences .primary');
  await p.reload();
  assert.equal(await p.evaluate(() => discoveryTimer), null);
  assert.ok(await p.locator('body.compact-sidebar').count());
  await p.click('[data-local-tool=center-preferences]');
  await p.getByText('恢复默认',{exact:true}).click();
  assert.ok(await p.evaluate(() => discoveryTimer > 0));
});
test('实时性能监测', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{cpu:12,memory:48,temperature:33,battery:60}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('performance'); });
  await p.locator('#app-tab-performance').getByText('12.0%', { exact:true }).first().waitFor({timeout:3000});
  await p.getByText('暂停采样').click();
  assert.ok(await p.getByText('继续采样').isVisible());
});
test('自动化测试', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{ok:true}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('automation'); });
  await p.locator('#app-tab-automation').getByText('回放', { exact:true }).first().waitFor({timeout:3000});
  await p.locator('#app-tab-automation img').waitFor({state:'attached',timeout:4000});
  await p.getByText('主页键',{exact:true}).click();
  await p.locator('#app-tab-automation li').waitFor({timeout:3000});
  assert.equal(await p.locator('#app-tab-automation li').innerText(),'主页');
});
test('UI 布局检查器', async t => {
  const p = await setup(t, {'/api/devices':[phone], '/api/workbench':{xml:'<hierarchy><node text="提交" bounds="[0,0][1,1]" class="Button"/></hierarchy>'}});
  await p.evaluate(() => { showAppDebug(); selectAppTab('layout'); });
  await p.locator('#app-tab-layout').getByText('1 · 提交', { exact:true }).first().waitFor({timeout:3000});
  assert.equal(await p.locator('#app-tab-layout canvas').count(),1);
});
test('截图标注与对比', async t => {
  const p = await setup(t, {});
  await p.evaluate(() => {
    const c = document.createElement('canvas');
    state.screenshots = ['a','b'].map((id,i) => {
      const ctx = c.getContext('2d');
      ctx.fillStyle = i ? 'black' : 'white';
      ctx.fillRect(0,0,300,150);
      return {id,url:c.toDataURL(),serial:'demo',time:new Date(),size:300};
    });
    renderScreenshotGallery();
    document.querySelector('[data-edit-shot]').click();
  });
  await p.selectOption('.shot-editor select[aria-label=对比截图]','b');
  await p.locator('.shot-editor input[type=range]').waitFor({timeout:4000});
  assert.deepEqual(await p.locator('.shot-editor canvas').evaluate(c => [5,250].map(x=>c.getContext('2d').getImageData(x,50,1,1).data[0])),[255,0]);
});
test('设备别名与收藏', async t => {
  const p = await setup(t, {'/api/devices':[phone,{...phone,serial:'phone-2'}]});
  await p.selectOption('#global-device', '@profiles');
  const row = p.locator('#device-profiles form').last();
  await row.locator('[aria-label=别名]').fill('测试机');
  await row.locator('[type=checkbox]').check();
  await row.locator('button').first().click();
  await p.reload();
  await p.locator('#device-options option').first().waitFor({state:'attached',timeout:4000});
  assert.match(await p.locator('#device-options option').first().textContent(), /★ 测试机/);
  assert.equal(await p.locator('#global-device option').nth(1).getAttribute('value'),'phone-2');
});
test('Play review distinguishes absent R8 scores and ignores short names for compliance', async t => {
  const p = await setup(t, {'/api/packages/play-review':{warnings:[],package:'demo',target:'35',billing:['8.1.0'],dexBytes:45900000,dexCount:5,r8:{obfuscation:41,shrinking:0},classes:50,short:49}});
  await p.click('#rail-debug');
  await p.click('[data-side-app-tab=play-review]');
  await p.setInputFiles('#review-file',{name:'demo.aab',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')});
  await p.getByText('41%',{exact:true}).waitFor({timeout:5000});
  const results = p.locator('#review-results');
  assert.match(await results.innerText(),/低于 API 36/);
  assert.match(await results.innerText(),/不可判定/);
  assert.match(await results.innerText(),/低于 25%/);
  await p.selectOption('#review-category','50');
  assert.doesNotMatch(await results.innerText(),/低于 25%/);
});
test('Play review displays six package checks and changes size basis', async t => {
  const data = {warnings:[],dexCount:1,dexBytes:1024,native:[{name:'libdemo.so',alignment:4096,zip:'未对齐'}],
    permissions:[{name:'CAMERA',category:'相机',advice:'按需申请'}],sdks:[{name:'Firebase',source:'DEX'}],
    sizes:{file:150,packed:{groups:{图片:100,其他:50},total:150,largest:[]},size:{groups:{图片:300},total:300,largest:[]}},
    signing:{status:'APK 验签通过',schemes:{V4:'未提供 .idsig'}},manifest:[{key:'debuggable',value:'true',review:true,note:'检查'}]};
  const p=await setup(t,{'/api/packages/play-review':data});
  await p.click('#rail-debug');
  await p.click('[data-side-app-tab=play-review]');
  await p.setInputFiles('#review-file',{name:'sample.apk',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')});
  await p.waitForSelector('#review-results details');
  const groups=p.locator('#review-results details');
  assert.equal(await groups.count(),6);
  await p.getByText(/^包体积分析/).click();
  await p.selectOption('[aria-label=体积统计方式]','size');
  assert.match(await groups.nth(3).innerText(),/300 B/);
  assert.match(await groups.last().textContent(),/debuggable/);
});
test('certificate viewer separates hashes, switches aliases and clears secrets',async t=>{
  const cert = alias => [alias,'JKS 1/1','AB:CD','EF:01','AA:BB','11:22','CN=Test','CN=Demo','123','start','end','SHA256withRSA','RSA','InDate'];
  const p = await setup(t,{'/api/local/certificates':[cert('alpha'),cert('beta'),['22:33','11:00','AA:00']]});
  await p.click('[data-local-tool=cert-viewer]');
  const dialog = p.locator('.workspace #cert-viewer');
  assert.equal(await p.locator('dialog[open]').count(), 0);
  await dialog.locator('[type=file]').setInputFiles({name:'fixture.jks',mimeType:'application/octet-stream',buffer:Buffer.from('sample')});
  await dialog.locator('[type=password]').fill('test-password');
  await dialog.locator('[type=submit]').click();
  await dialog.locator('select').selectOption('1');
  assert.equal(await dialog.locator('[type=password]').inputValue(),'');
  await dialog.locator('[type=checkbox]').check();
  assert.ok(await dialog.getByText('abcd',{exact:true}).isVisible());
  assert.ok(await dialog.getByText('beta',{exact:true}).isVisible());
  await dialog.locator('summary').click();
  assert.ok(await dialog.getByText('2233',{exact:true}).isVisible());
  await dialog.locator('[type=password]').fill('discard-me');
  await p.click('#show-device-home');
  await p.click('[data-local-tool=cert-viewer]');
  assert.equal(await dialog.locator('[type=password]').inputValue(), '');
  await dialog.locator('select').waitFor({state:'detached'});
});
test('Facebook Key Hash shows verified APK signers and clears on replacement', async t => {
  const hash = 'OARk5l1i7cuZ4NPTDmYYzQunhuU=';
  const data = {'/api/packages/play-review':{warnings:[],dexCount:1,dexBytes:20,signing:{facebookKeyHashes:{1:hash},status:'APK 验签通过'}}};
  const p = await setup(t,data);
  await p.click('[data-local-tool=cert-viewer]');
  await p.getByText('APK · Facebook Key Hash',{exact:true}).click();
  const fixture = {name:'demo.apk',mimeType:'application/octet-stream',buffer:Buffer.from('fixture')};
  await p.setInputFiles('#review-file',fixture);
  await p.getByText(hash,{exact:true}).waitFor({timeout:5000});
  data['/api/packages/play-review'].signing = {facebookKeyHashes:{},status:'验签失败'};
  await p.setInputFiles('#review-file',fixture);
  await p.getByText(/未取得已验证/).waitFor({timeout:5000});
  assert.equal(await p.getByText(hash,{exact:true}).count(),0);
});
test('top bar device dropdown preserves target during emulator management', async t => {
  const p = await setup(t, {'/api/devices':[phone, {...phone, serial:'two', state:'offline'}]});
  assert.equal(await p.locator('.sidebar .device-shelf').count(), 0);
  assert.equal(await p.locator('.brand + .device-picker #global-device').count(), 1);
  assert.equal(await p.locator('#device-options option[value=two]').isDisabled(), true);
  await p.selectOption('#global-device', '@emulators');
  assert.equal(await p.locator('#emulator-panel').isVisible(), true);
  assert.equal(await p.inputValue('#global-device'), 'demo');
});
test('review controls align and the themed picker supports mouse and keyboard', async t => {
  const p = await setup(t, {'/api/devices':[phone]});
  await p.click('#rail-debug');
  await p.click('[data-side-app-tab=play-review]');
  const row = p.locator('#app-tab-play-review > .bench-row > *');
  assert.deepEqual(await row.evaluateAll(items => items.map(item => item.offsetHeight)), [32, 32, 32]);
  await p.click('#review-platform');
  const selected = p.locator('.select-menu [aria-selected=true]');
  assert.equal(await selected.textContent(), '手机 / 平板');
  assert.equal(await selected.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(81, 58, 36)');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  assert.equal(await p.inputValue('#review-platform'), '35');
  await p.keyboard.press('Space');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.select-menu').count(), 0);
  await p.click('#review-category');
  await p.locator('.select-menu button').last().click();
  assert.equal(await p.inputValue('#review-category'), '50');
  await p.click('#global-device');
  await p.locator('.select-menu button', {hasText:'模拟器管理'}).click();
  assert.equal(await p.inputValue('#global-device'), 'demo');
  assert.ok(await p.isVisible('#emulator-panel'));
});
test('signing files open in the workspace from a drop or Play review', async t => {
  const p = await setup(t, {});
  await p.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['fixture'], 'demo.jks'));
    document.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true, cancelable:true}));
  });
  assert.equal(await p.innerText('#cert-viewer form code'), 'demo.jks');
  await p.click('#rail-debug');
  await p.click('[data-side-app-tab=play-review]');
  await p.click('#app-tab-play-review .tool-head button:has-text("查看签名文件")');
  assert.ok(await p.isVisible('.workspace #cert-viewer'));
  assert.equal(await p.innerText('#cert-viewer form code'), '尚未选择');
  assert.equal(await p.locator('dialog[open]').count(), 0);
});
test('屏幕投屏 keeps an empty state for iOS and disconnected devices', async t => {
  const data = {'/api/devices':[], '/api/scrcpy/health':{ready:true}};
  const p = await setup(t, data);
  await p.click('#rail-controls');
  await p.click('[data-side-app-tab=scrcpy]');
  assert.equal(await p.innerText('#mirror-empty h2'), '无可用 Android 设备');
  assert.ok(await p.isVisible('#mirror-empty svg'));
  const ios = {...phone, serial:'ios', platform:'ios', model:'iPhone'};
  for (const kind of ['simulator','physical']) {
    data['/api/devices'] = [{...ios,kind}];
    await p.evaluate(() => refreshDevices());
    assert.ok(await p.isVisible('[data-side-app-tab=scrcpy]'));
    assert.ok(await p.isVisible('#mirror-empty'));
    assert.equal(await p.isVisible('#scrcpy-start'), false);
  }
  data['/api/devices'].push(phone);
  await p.evaluate(() => refreshDevices());
  assert.equal(await p.innerText('#mirror-empty h2'), '请选择 Android 设备');
  await p.selectOption('#global-device', 'demo');
  await p.waitForSelector('#scrcpy-start:enabled', {timeout:5000});
  data['/api/devices'] = [];
  await p.evaluate(() => refreshDevices());
  assert.ok(await p.isVisible('#mirror-empty'));
  await p.click('#mirror-emulators');
  assert.ok(await p.isVisible('#emulator-panel'));
});
for (const platform of ['android', 'ios']) {
  test('推送目录快捷选择与设备浏览 ' + platform, async t => {
    const ios = platform === 'ios';
    const root = ios ? 'Library/Caches' : '/sdcard';
    const path = root + '/测试';
    const listing = '/api/devices/demo/files/list';
    const data = {'/api/devices':[{...phone, platform}], '/api/devices/demo/apps':[{packageName:'com.demo'}],
      [listing]:{path:root, entries:[{isDirectory:true, name:'测试', path}, {name:'demo.txt', path:root+'/demo.txt'}]}};
    const p = await setup(t, data);
    await p.evaluate(() => openFilePush());
    if (ios) {
      await p.click('#browse-push');
      assert.match(await p.innerText('#transfer-output'), /选择目标应用/);
      await p.selectOption('#app-target-package','com.demo');
    }
    await p.locator('#push-presets button').nth(1).click();
    assert.equal(await p.inputValue('#push-directory'), ios ? root : '/sdcard/Documents');
    const pending = p.waitForRequest(r => r.url().includes(listing));
    await p.click('#browse-push');
    assert.equal(new URL((await pending).url()).searchParams.get('path'),root);
    await p.waitForSelector('#remote-file-list [data-directory]', {timeout:4000});
    assert.equal(await p.locator('#remote-file-list [data-file]').count(),0);
    data[listing] = {path, parent:root, entries:[]};
    await p.click('#remote-file-list [data-directory]');
    await p.click('#use-directory');
    assert.equal(await p.inputValue('#push-directory'),path);
    assert.equal(await p.isVisible('#remote-file-browser'),false);
    data[listing] = {path:root, entries:[{name:'demo.txt', path:root+'/demo.txt'}]};
    await p.click('#open-file-browser');
    await p.click('#remote-file-list [data-file]');
    assert.equal(await p.inputValue('#pull-path'),root+'/demo.txt');
    assert.equal(await p.inputValue('#push-directory'),path);
  });
}
test('分类切换、功能收藏与列表收起', async t => {
  const p = await setup(t, {'/api/devices':[phone]});
  await p.click('#rail-debug');
  const feature = p.locator('[data-side-app-tab=play-review]');
  await feature.hover();
  await p.click('[aria-label="收藏Google Play 提审检查"]');
  await p.reload();
  await p.click('#rail-saved');
  await p.click('#saved-tools button:first-child');
  assert.ok(await p.isVisible('#app-tab-play-review'));
  await p.click('#fold-pane');
  assert.equal(await p.isVisible('#feature-pane'), false);
  await p.click('#rail-controls');
  assert.ok(await p.isVisible('[data-side-app-tab=scrcpy]'));
  assert.ok(await p.isVisible('#app-tab-play-review'));
  await p.click('#rail-saved');
  await p.click('#saved-tools .pin-tool');
  assert.equal(await p.locator('#saved-tools button').count(), 0);
});
test('分类栏键盘导航和小窗口适配', async t => {
  const p = await setup(t, {'/api/devices':[phone]});
  await p.focus('#rail-home');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowRight');
  assert.ok(await p.isVisible('[data-side-app-tab=apps]'));
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  assert.ok(await p.isVisible('#app-tab-play-review'));
  await p.keyboard.press('ArrowLeft');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'rail-debug');
  for (const width of [1280, 800, 390]) {
    await p.setViewportSize({width, height:720});
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await p.locator('#feature-pane').evaluate(el => el.scrollWidth <= el.clientWidth));
  }
});
