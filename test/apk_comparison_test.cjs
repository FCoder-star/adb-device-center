const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/android-tools.js'), 'utf8');
function render(a, b) {
  const result = { innerHTML: '', classList: { remove() {} } };
  const context = vm.createContext({ $: () => result, escapeHtml: (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char])) });
  vm.runInContext(source.slice(source.indexOf('function renderApkComparison('), source.indexOf('async function compareApkFiles(')), context);
  context.renderApkComparison(a, b);
  return result.innerHTML;
}
const base = { filename: 'a.apk', packageName: 'com.example.app', versionName: '1', versionCode: '9007199254740992', sizeBytes: 100, minSdk: '23', targetSdk: '35', signatures: ['abcd'], abis: ['arm64-v8a'], permissions: ['android.permission.INTERNET', 'android.permission.CAMERA'] };
test('compares long version codes exactly and highlights new and removed permissions', () => {
  const html = render(base, { ...base, versionCode: '9007199254740993', permissions: ['android.permission.INTERNET', 'android.permission.RECORD_AUDIO'] });
  assert.match(html, /B 的版本号更高/);
  assert.match(html, /新增 1 项 · 移除 1 项 · 共同 1 项/);
  assert.match(html, /apk-difference/);
});
test('different packages are not presented as upgrades and labels are escaped', () => {
  const html = render(base, { ...base, packageName: 'com.other.app', label: '<img onerror=alert(1)>', signatures: ['different'] });
  assert.match(html, /包名不同/);
  assert.match(html, /签名证书不同/);
  assert.ok(!html.includes('<img onerror'));
  assert.match(html, /&lt;img/);
});
