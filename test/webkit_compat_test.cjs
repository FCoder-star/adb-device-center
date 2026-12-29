const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const rootDir = path.resolve(__dirname, '..');
const coreSource = fs.readFileSync(path.join(rootDir, 'public/core.js'), 'utf8');
const stylesSource = fs.readFileSync(path.join(rootDir, 'public/styles.css'), 'utf8');

function loadCore(overrides = {}) {
  const context = {
    window: {},
    navigator: {},
    document: {
      querySelector: () => null,
      createElement: () => ({
        style: {},
        setAttribute() {},
        focus() {},
        select() {},
        click() {},
        remove() {},
      }),
      body: { append() {} },
      execCommand: () => true,
    },
    URL: {
      createObjectURL: () => 'blob:fake',
      revokeObjectURL() {},
    },
    setTimeout,
    clearTimeout,
    ...overrides,
  };
  vm.createContext(context);
  vm.runInContext(coreSource, context);
  return context;
}

test('createUniqueId works when crypto.randomUUID is unavailable (older macOS WebKit)', () => {
  const ctxWithGetRandomValues = loadCore({
    crypto: {
      getRandomValues(arr) {
        for (let i = 0; i < arr.length; i += 1) arr[i] = i + 1;
        return arr;
      },
    },
  });
  const uuid = ctxWithGetRandomValues.createUniqueId();
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  const ctxNoCrypto = loadCore({ crypto: undefined });
  const fallback = ctxNoCrypto.createUniqueId();
  assert.ok(fallback.startsWith('id-'));
});

test('copyTextToClipboard prefers WKWebView native bridge and falls back cleanly', async () => {
  const nativeMessages = [];
  const nativeCtx = loadCore({
    window: {
      webkit: {
        messageHandlers: {
          deviceCenterCopy: { postMessage: (msg) => nativeMessages.push(msg) },
        },
      },
    },
  });
  await nativeCtx.copyTextToClipboard('adb devices');
  assert.deepEqual(JSON.parse(JSON.stringify(nativeMessages)), [{ text: 'adb devices' }]);

  let execCommandCalled = false;
  const fallbackCtx = loadCore({
    navigator: {
      clipboard: {
        writeText: async () => { throw new Error('blocked in loopback'); },
      },
    },
    document: {
      querySelector: () => null,
      createElement: () => ({
        value: '',
        style: {},
        setAttribute() {},
        focus() {},
        select() {},
        remove() {},
      }),
      body: { append() {} },
      execCommand(cmd) {
        execCommandCalled = cmd === 'copy';
        return true;
      },
    },
  });
  await fallbackCtx.copyTextToClipboard('fallback text');
  assert.equal(execCommandCalled, true);
});

test('saveBlobDownload routes through WKWebView native bridge when available', async () => {
  const messages = [];
  class FakeFileReader {
    readAsDataURL() {
      this.result = 'data:text/plain;base64,aGVsbG8=';
      this.onload();
    }
  }
  const nativeCtx = loadCore({
    FileReader: FakeFileReader,
    window: {
      webkit: {
        messageHandlers: {
          deviceCenterDownload: { postMessage: (msg) => messages.push(msg) },
        },
      },
    },
  });
  await nativeCtx.saveBlobDownload({ size: 5, type: 'text/plain' }, '../unsafe/name.txt');
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{
    filename: '.._unsafe_name.txt',
    mimeType: 'text/plain',
    dataBase64: 'aGVsbG8=',
  }]);

  let clickedLink = null;
  const browserCtx = loadCore({
    document: {
      querySelector: () => null,
      createElement: () => {
        const el = {
          href: '',
          download: '',
          click() { clickedLink = el; },
          remove() {},
        };
        return el;
      },
      body: { append() {} },
    },
  });
  await browserCtx.saveBlobDownload({ size: 5, type: 'text/plain' }, 'report.json');
  assert.equal(clickedLink.download, 'report.json');
  assert.equal(clickedLink.href, 'blob:fake');
});

test('styles.css includes older WebKit fallbacks for backdrop-filter and 100dvh', () => {
  const lines = stylesSource.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*backdrop-filter:/.test(lines[i])) {
      assert.match(
        lines[i - 1] || '',
        /^\s*-webkit-backdrop-filter:/,
        `missing -webkit-backdrop-filter before line ${i + 1}`,
      );
    }
    if (/^\s*(?:max-)?height:\s*calc\(100dvh/.test(lines[i])) {
      assert.match(
        lines[i - 1] || '',
        /^\s*(?:max-)?height:\s*calc\(100vh/,
        `missing 100vh fallback before 100dvh on line ${i + 1}`,
      );
    }
  }
});
