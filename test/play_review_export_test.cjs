const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadPlayReviewContext() {
  const elements = new Map();
  function makeEl(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: '',
        disabled: false,
        hidden: false,
        textContent: '',
        innerHTML: '',
        options: [],
        selectedOptions: [{ text: '手机 / 平板' }],
        files: [],
        children: [],
        classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
        insertAdjacentHTML() {},
        replaceChildren(...args) { this.options = args; this.children = args; },
        add(opt) { this.options.push(opt); },
        querySelector() { return makeEl(id + ':child'); },
      });
    }
    return elements.get(id);
  }
  const storage = new Map();
  const ctx = {
    $: (sel) => makeEl(sel),
    Option: function Option(text, value) { this.text = text; this.value = value; },
    localStorage: {
      getItem: (k) => storage.has(k) ? storage.get(k) : null,
      setItem: (k, v) => storage.set(k, String(v)),
    },
    createUniqueId: () => 'id-1',
    escapeHtml: (s) => String(s ?? ''),
    document: { createElement: () => makeEl('dyn') },
    window: { addEventListener() {} },
    console,
  };
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(__dirname, '../public/play-review.js'), 'utf8');
  vm.runInContext(src, ctx);
  return ctx;
}

test('computePlayReviewDiff detects size, DEX, permission, SDK and 16 KB deltas', () => {
  const ctx = loadPlayReviewContext();
  const baseline = {
    filename: 'app-v1.aab',
    package: 'com.demo.app',
    target: '35',
    billing: ['7.1.1'],
    dexBytes: 12000000,
    dexCount: 3,
    r8: { obfuscation: 30, optimization: 20, shrinking: 25 },
    native: [{ name: 'lib/arm64-v8a/liba.so', alignment: 4096, zip: '未对齐' }],
    permissions: [{ name: 'android.permission.CAMERA', category: '相机', advice: '核对用途' }],
    sdks: [{ name: 'Firebase', version: '32.0.0', source: 'DEX' }],
    sizes: { file: 20 * 1048576 },
  };
  const current = {
    filename: 'app-v2.aab',
    package: 'com.demo.app',
    target: '36',
    billing: ['8.0.0'],
    dexBytes: 13500000,
    dexCount: 4,
    r8: { obfuscation: 38.5, optimization: 25, shrinking: 25 },
    native: [{ name: 'lib/arm64-v8a/liba.so', alignment: 16384, zip: '已对齐' }],
    permissions: [
      { name: 'android.permission.CAMERA', category: '相机', advice: '核对用途' },
      { name: 'android.permission.ACCESS_FINE_LOCATION', category: '定位', advice: '核对定位' },
    ],
    sdks: [
      { name: 'Firebase', version: '33.1.0', source: 'DEX' },
      { name: 'Adjust', version: '5.0.0', source: 'DEX' },
    ],
    sizes: { file: 22 * 1048576 },
  };

  const diff = JSON.parse(JSON.stringify(ctx.computePlayReviewDiff(baseline, current)));
  assert.equal(diff.fileBytesDelta, 2 * 1048576);
  assert.equal(diff.dexBytesDelta, 1500000);
  assert.equal(diff.dexCountDelta, 1);
  assert.equal(diff.targetFrom, '35');
  assert.equal(diff.targetTo, '36');
  assert.equal(diff.nativeIssueDelta, -1);
  assert.deepEqual(diff.addedPermissions, ['android.permission.ACCESS_FINE_LOCATION']);
  assert.deepEqual(diff.removedPermissions, []);
  assert.deepEqual(diff.addedSdks, ['Adjust (5.0.0)']);
  assert.deepEqual(diff.updatedSdks, ['Firebase: 32.0.0 → 33.1.0']);

  const report = {
    generated: '2026-12-30T00:00:00Z',
    rules: '2026-12',
    platform: '手机 / 平板',
    category: '普通应用',
    rows: [{ name: 'targetSdk', value: '36', note: '已达到 API 36' }],
    source: { ...current, filename: '<script>alert(1)</script>.aab' },
    notes: '本地自查说明',
  };
  const md = ctx.buildPlayReviewMarkdown(report, diff);
  assert.match(md, /# Google Play 提审检查报告/);
  assert.match(md, /与基线版本对比/);
  assert.match(md, /ACCESS_FINE_LOCATION/);
  assert.match(md, /Adjust/);

  const html = ctx.buildPlayReviewHtml(report, diff);
  assert.match(html, /^<!doctype html>/i);
  assert.ok(!html.includes('<script>alert(1)</script>'), 'escapes untrusted filename in HTML report');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'contains escaped filename');
  assert.match(html, /与基线版本对比/);
});
