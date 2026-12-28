const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../public/files.js'), 'utf8');
function fixture(api) {
  const elements = new Map();
  const state = { selectedSerial: 'phone-1', logPackage: '' };
  const device = { state: 'device', model: 'Phone', platform: 'android' };
  const context = vm.createContext({
    state, api, selectedDevice: () => device,
    isIosDevice: () => device.platform === 'ios',
    hasCapability: () => device.supported !== false,
    $: (selector) => {
      if (!elements.has(selector)) elements.set(selector, { textContent: '', disabled: false, classList: { add() {}, remove() {} } });
      return elements.get(selector);
    },
    setTimeout: () => 1, clearTimeout() {},
  });
  vm.runInContext(source.slice(source.indexOf('let filePushBusy ='), source.indexOf('async function downloadFile(')), context);
  return { context, elements, state, device };
}

test('multi-file upload preserves Unicode and pins the device for the entire batch', async () => {
  const calls = [];
  const f = fixture(async (url, options) => {
    calls.push({ url, options });
    f.state.selectedSerial = 'phone-2';
    return { remotePath: decodeURIComponent(options.headers['X-Remote-Path-Encoded']) };
  });
  await f.context.pushFiles([{ name: '中文 空格 100%.txt', size: 5 }, { name: 'second.txt', size: 2 }], '/sdcard/Download/');
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.url === '/api/devices/phone-1/files/push'));
  assert.equal(decodeURIComponent(calls[0].options.headers['X-Remote-Path-Encoded']), '/sdcard/Download/中文 空格 100%.txt');
  assert.match(f.elements.get('#transfer-output').textContent, /2 个成功，0 个失败/);
  assert.equal(f.elements.get('#push-form button[type="submit"]').disabled, false);
});

test('a failed file does not stop subsequent files; oversized files are rejected locally', async () => {
  let requests = 0;
  const f = fixture(async () => {
    requests++;
    if (requests === 1) throw new Error('device disconnected');
    return { remotePath: '/sdcard/Download/good.txt' };
  });
  await f.context.pushFiles([{ name: 'huge.bin', size: 1024 ** 3 + 1 }, { name: 'bad.txt', size: 1 }, { name: 'good.txt', size: 1 }], '');
  assert.equal(requests, 2);
  assert.match(f.elements.get('#transfer-output').textContent, /1 个成功，2 个失败/);
  assert.match(f.elements.get('#transfer-output').textContent, /device disconnected/);
});

test('unsupported and offline devices never receive upload requests', async () => {
  const f = fixture(async () => assert.fail('unexpected upload'));
  f.device.supported = false;
  await f.context.pushFiles([{ name: 'file.txt', size: 1 }], '/sdcard/Download');
  assert.match(f.elements.get('#file-push-notice').textContent, /不支持/);
  f.device.supported = true;
  f.device.state = 'offline';
  await f.context.pushFiles([{ name: 'file.txt', size: 1 }], '/sdcard/Download');
  assert.match(f.elements.get('#file-push-notice').textContent, /已连接/);
});

test('a concurrent drop is blocked until the current batch completes', async () => {
  let finish;
  let requests = 0;
  const f = fixture(() => { requests++; return new Promise((resolve) => { finish = resolve; }); });
  const running = f.context.pushFiles([{ name: 'first.txt', size: 1 }], '/sdcard/Download');
  await f.context.pushFiles([{ name: 'second.txt', size: 1 }], '/sdcard/Download');
  assert.equal(requests, 1);
  assert.match(f.elements.get('#file-push-notice').textContent, /等待/);
  finish({ remotePath: '/sdcard/Download/first.txt' });
  await running;
});

test('iOS sandbox transfer requires an app and retains its bundle ID', async () => {
  const calls = [];
  const f = fixture(async (url, options) => { calls.push(options); return { remotePath: 'Documents/file.txt' }; });
  f.device.platform = 'ios';
  await f.context.pushFiles([{ name: 'file.txt', size: 1 }], 'Documents');
  assert.equal(calls.length, 0);
  f.state.logPackage = 'com.example.app';
  await f.context.pushFiles([{ name: 'file.txt', size: 1 }], 'Documents');
  assert.equal(calls[0].headers['X-App-Bundle-Id'], 'com.example.app');
});
