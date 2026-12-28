const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readPublic(file) {
  return fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
}

test('formatManualDeviceTime pads omitted :00 seconds and keeps explicit seconds', () => {
  const source = readPublic('app.js');
  const start = source.indexOf('function formatManualDeviceTime(');
  const end = source.indexOf("$('#apply-manual-time').onclick", start);
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, end), context);
  assert.equal(context.formatManualDeviceTime('2026-12-28T13:05'), '20261228.130500');
  assert.equal(context.formatManualDeviceTime('2026-12-28T13:05:42'), '20261228.130542');
  assert.equal(context.formatManualDeviceTime(''), '');
});

test('hardwareSummary handles missing kernel uptime and non-numeric battery readings', () => {
  const context = vm.createContext({
    document: { querySelector: () => null },
    AbortController,
    Blob,
    URLSearchParams,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });
  vm.runInContext(readPublic('core.js'), context);
  vm.runInContext(readPublic('device-tools.js'), context);
  const kernel = context.hardwareSummary('kernel', { exitCode: 0, stdout: 'Linux 6.1\n4096\n' });
  assert.match(kernel, /运行时间：未提供/);
  assert.doesNotMatch(kernel, /0 天 0 小时/);
  const battery = context.hardwareSummary('battery', {
    exitCode: 0,
    stdout: 'level: 80\nstatus: 2\ntemperature: N/A\nvoltage: bad\nhealth: 2\n',
  });
  assert.match(battery, /温度：未提供/);
  assert.match(battery, /电压：未提供/);
  assert.doesNotMatch(battery, /NaN/);
});

test('renderLogcat slices before HTML-escaping and avoids embedding full stack traces in attributes', () => {
  const elements = new Map();
  const makeEl = () => ({
    value: '',
    innerHTML: '',
    textContent: '',
    scrollTop: 0,
    clientHeight: 200,
    scrollHeight: 200,
    classList: { toggle() {}, add() {}, remove() {} },
    querySelectorAll: () => [],
  });
  const context = vm.createContext({
    document: {
      querySelector: (selector) => {
        if (!elements.has(selector)) elements.set(selector, makeEl());
        return elements.get(selector);
      },
    },
    AbortController,
    Blob,
    URLSearchParams,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout,
    clearTimeout,
  });
  vm.runInContext(readPublic('core.js'), context);
  vm.runInContext(readPublic('logs.js'), context);
  const message = `${'x'.repeat(178)}<script>"alert"</script>`;
  context._testLine = `12-28 13:00:00.000  100  100 E AndroidRuntime: FATAL EXCEPTION: ${message}`;
  vm.runInContext('state.logLines = [parseLogLine(_testLine)]; renderLogcat();', context);
  const html = elements.get('#logcat-list').innerHTML;
  assert.doesNotMatch(html, /data-copy-log-event=/);
  assert.match(html, /data-copy-log-index="0"/);
  assert.doesNotMatch(html, /&(?!amp;|lt;|gt;|quot;|#039;)[a-z#0-9]*/i);
});

test('renderApkComparison tolerates missing sizeBytes and versionCode', () => {
  const result = { innerHTML: '', classList: { remove() {} } };
  const source = readPublic('android-tools.js');
  const context = vm.createContext({
    $: () => result,
    escapeHtml: (value) =>
      String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char])),
  });
  vm.runInContext(
    source.slice(source.indexOf('function renderApkComparison('), source.indexOf('async function compareApkFiles(')),
    context,
  );
  context.renderApkComparison(
    { filename: 'a.apk', packageName: 'com.example.app', versionCode: null, sizeBytes: null, signatures: ['aa'] },
    { filename: 'b.apk', packageName: 'com.example.app', versionCode: null, sizeBytes: undefined, signatures: ['aa'] },
  );
  assert.match(result.innerHTML, /无法比较版本号/);
  assert.match(result.innerHTML, /未知/);
});
