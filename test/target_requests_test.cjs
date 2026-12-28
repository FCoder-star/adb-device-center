const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  const elements = new Map();
  const pending = [];
  const element = (id) => {
    if (!elements.has(id)) {
      const el = { value: '', disabled: false, classList: { add() {}, remove() {} }, buttons: [] };
      let content = '';
      Object.defineProperties(el, {
        textContent: { get: () => content, set: (v) => { content = v; el.buttons = []; } },
        innerHTML: { get: () => content, set: (v) => {
          content = v;
          el.buttons = [...v.matchAll(/data-pref-file="([^"]*)"/g)].map((m) => ({ dataset: { prefFile: m[1] } }));
        } },
      });
      el.querySelectorAll = () => el.buttons;
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const context = vm.createContext({
    document: { querySelector: element }, AbortController, Blob, URLSearchParams,
    fetch: (url, options) => new Promise((resolve, reject) => pending.push({ url, options, resolve: (data) => resolve({ ok: true, json: async () => data }), reject })),
    setTimeout, clearTimeout,
  });
  for (const file of ['core.js', 'app-data.js', 'device-tools.js', 'files.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), context);
  }
  vm.runInContext("state.selectedSerial = 'phone-a'; state.logPackage = 'com.example.a'; state.transferSerial = 'phone-a';", context);
  return { context, pending, element, run: (code) => vm.runInContext(code, context) };
}

test('memory reads discard old success after device switch and switch back', async () => {
  const f = fixture();
  const old = f.context.loadAppMemory();
  f.run("state.selectedSerial = 'phone-b'; state.selectedSerial = 'phone-a';");
  const fresh = f.context.loadAppMemory();
  f.pending[1].resolve({ raw: 'fresh data' });
  await fresh;
  f.pending[0].resolve({ raw: 'old secret data' });
  await old;
  assert.equal(f.pending[0].options.signal.aborted, true);
  assert.match(f.element('#memory-output').innerHTML, /fresh data/);
  assert.doesNotMatch(f.element('#memory-output').innerHTML, /old secret/);
});

test('newest refresh wins and stale errors cannot replace its result', async () => {
  const f = fixture();
  const first = f.context.loadAppMemory();
  const second = f.context.loadAppMemory();
  f.pending[1].resolve({ raw: 'latest' });
  await second;
  f.pending[0].reject(new Error('old error'));
  await first;
  assert.match(f.element('#memory-output').innerHTML, /latest/);
});

test('preferences are pinned to their app and stale detail responses are hidden', async () => {
  const f = fixture();
  const listing = f.context.loadPreferences();
  f.pending[0].resolve({ available: true, files: ['settings.xml'] });
  await listing;
  const button = f.element('#preferences-output').buttons[0];
  const detail = button.onclick();
  assert.match(f.pending[1].url, /phone-a\/apps\/com.example.a\/preferences\/settings.xml$/);
  f.run("state.logPackage = 'com.example.b';");
  f.pending[1].resolve({ file: 'settings.xml', xml: 'old app secrets' });
  await detail;
  assert.equal(f.element('#preferences-detail').textContent, '');
  const before = f.pending.length;
  await button.onclick();
  assert.equal(f.pending.length, before, 'detached old button cannot query another app');
});

test('directory responses cannot replace a newer navigation or another device', async () => {
  const f = fixture();
  const first = f.context.loadRemoteDirectory('/sdcard');
  const second = f.context.loadRemoteDirectory('/sdcard/Download');
  f.pending[1].resolve({ parent: null, entries: [{ name: 'latest.txt', path: '/sdcard/Download/latest.txt', isDirectory: false }] });
  await second;
  f.pending[0].resolve({ parent: null, entries: [{ name: 'old.txt', path: '/sdcard/old.txt', isDirectory: false }] });
  await first;
  assert.match(f.element('#remote-file-list').innerHTML, /latest.txt/);
  assert.doesNotMatch(f.element('#remote-file-list').innerHTML, /old.txt/);
  const third = f.context.loadRemoteDirectory('/sdcard');
  f.run("state.selectedSerial = 'phone-b';");
  f.pending[2].reject(new Error('old failure'));
  await third;
  assert.doesNotMatch(f.element('#remote-file-list').innerHTML, /old failure/);
});

test('completed command cannot display data beneath a different selected command', async () => {
  const f = fixture();
  f.run("state.selectedCommand = 'cpu';");
  const running = f.context.runCommand();
  f.run("state.selectedCommand = 'memory';");
  f.pending[0].resolve({ stdout: 'old cpu data', exitCode: 0 });
  await running;
  assert.doesNotMatch(f.element('#output').textContent, /old cpu data/);
});
