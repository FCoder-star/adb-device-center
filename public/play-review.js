$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-play-review" class="app-debug-content hidden">
    <div class="tool-head"><strong>Google Play 提审检查</strong><button class="button" id="review-export" disabled>导出 JSON</button></div>
    <p class="description">新应用与版本更新 · 本地静态分析，无需连接设备。可直接拖入单个安装包。</p>
    <div class="bench-row">
      <label class="button primary">选择 APK / AAB<input hidden type="file" accept=".apk,.aab" id="review-file"></label>
      <select id="review-category" aria-label="应用分类"><option value="10">普通应用</option><option value="50">游戏</option></select>
      <select id="review-platform" aria-label="发布平台"><option value="36">手机 / 平板</option><option value="35">Wear OS / Automotive OS</option><option value="34">Android TV / XR</option></select>
    </div>
    <div class="app-toolbar review-share-bar">
      <select id="review-baseline-select" aria-label="历史基线版本"><option value="">版本对比：不对比</option></select>
      <label class="button">导入基线 JSON<input hidden type="file" accept=".json,application/json" id="review-baseline-file"></label>
      <button class="button" type="button" id="review-copy-md" disabled>复制 Markdown</button>
      <button class="button" type="button" id="review-export-md" disabled>导出 Markdown</button>
      <button class="button" type="button" id="review-export-html" disabled>导出 HTML 报告</button>
    </div>
    <label id="review-v4" hidden>追加 V4 签名复验当前 APK <input type="file" accept=".idsig"></label>
    <p role="status" id="review-status"></p>
    <div id="review-results" class="bench-body"></div>
    <p class="description">规则快照 · 2026 年 12 月。2027 年 2 月 15 日起，普通应用 DEX 超过 10 MB、游戏超过 50 MB 时，各可用指标至少 25%。本地结果仅供自查，最终以 Play Console 为准。</p>
  </section>`);
const reviewFile = $('#review-file');
const reviewHistoryKey = 'device-center.play-review-history.v1';
let reviewData = null;
let reviewBaseline = null;
let reviewBusy = false;
const v4Input = $('#review-v4 input');
let lastApk;

function formatReviewBytes(n) {
  if (n == null || Number.isNaN(Number(n))) return '—';
  const abs = Math.abs(n);
  if (abs >= 1048576) return (n / 1048576).toFixed(2) + ' MiB';
  if (abs >= 1024) return (n / 1024).toFixed(1) + ' KiB';
  return n + ' B';
}
function formatSignedDelta(n, formatter) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n === 0) return '无变化';
  return (n > 0 ? '+' : '') + formatter(n);
}
function loadReviewHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(reviewHistoryKey) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}
function saveReviewHistorySnapshot(source) {
  if (!source) return;
  const compact = {
    id: createUniqueId(),
    savedAt: new Date().toISOString(),
    label: (source.filename || source.package || '安装包') + ' · ' + new Date().toLocaleTimeString(),
    source: {
      filename: source.filename,
      package: source.package,
      target: source.target,
      billing: source.billing,
      dexBytes: source.dexBytes,
      dexCount: source.dexCount,
      r8: source.r8,
      native: source.native,
      permissions: source.permissions,
      sdks: source.sdks,
      sizes: source.sizes ? { file: source.sizes.file } : null,
      manifest: source.manifest,
    },
  };
  const next = [compact, ...loadReviewHistory()].slice(0, 6);
  try { localStorage.setItem(reviewHistoryKey, JSON.stringify(next)); } catch (_) {}
  refreshBaselineOptions();
}
function refreshBaselineOptions(customLabel = '') {
  const select = $('#review-baseline-select');
  if (!select) return;
  const prev = select.value;
  select.replaceChildren(new Option('版本对比：不对比', ''));
  if (reviewBaseline && reviewBaseline.id === '__imported__') {
    select.add(new Option('已导入：' + (customLabel || reviewBaseline.label), '__imported__'));
  }
  for (const item of loadReviewHistory()) {
    select.add(new Option(item.label, item.id));
  }
  if (reviewBaseline && [...select.options].some((o) => o.value === reviewBaseline.id)) {
    select.value = reviewBaseline.id;
  } else if ([...select.options].some((o) => o.value === prev)) {
    select.value = prev;
  }
}
function countNativeIssues(data) {
  if (!Array.isArray(data?.native)) return null;
  return data.native.filter((n) => n.alignment == null || n.alignment < 16384 || ['未知', '未对齐'].includes(n.zip)).length;
}
function computePlayReviewDiff(baseline, current) {
  if (!baseline || !current) return null;
  const baseFile = baseline.sizes?.file;
  const currFile = current.sizes?.file;
  const basePerms = new Set((baseline.permissions || []).map((p) => p.name));
  const currPerms = new Set((current.permissions || []).map((p) => p.name));
  const baseSdks = new Map((baseline.sdks || []).map((s) => [s.name, s.version || '']));
  const currSdks = new Map((current.sdks || []).map((s) => [s.name, s.version || '']));
  const addedSdks = [];
  const updatedSdks = [];
  for (const [name, version] of currSdks) {
    if (!baseSdks.has(name)) addedSdks.push(version ? `${name} (${version})` : name);
    else if (baseSdks.get(name) !== version) updatedSdks.push(`${name}: ${baseSdks.get(name) || '未知'} → ${version || '未知'}`);
  }
  const removedSdks = [...baseSdks.keys()].filter((name) => !currSdks.has(name));
  const r8Deltas = {};
  for (const key of ['obfuscation', 'optimization', 'shrinking']) {
    const a = baseline.r8?.[key];
    const b = current.r8?.[key];
    r8Deltas[key] = a != null && b != null ? Number((b - a).toFixed(2)) : null;
  }
  const baseNative = countNativeIssues(baseline);
  const currNative = countNativeIssues(current);
  return {
    baselineName: baseline.filename || baseline.package || '基线版本',
    fileBytesDelta: baseFile != null && currFile != null ? currFile - baseFile : null,
    dexBytesDelta: baseline.dexBytes != null && current.dexBytes != null ? current.dexBytes - baseline.dexBytes : null,
    dexCountDelta: baseline.dexCount != null && current.dexCount != null ? current.dexCount - baseline.dexCount : null,
    targetFrom: baseline.target ?? null,
    targetTo: current.target ?? null,
    billingFrom: (baseline.billing || []).join(' / ') || '未识别',
    billingTo: (current.billing || []).join(' / ') || '未识别',
    r8Deltas,
    addedPermissions: [...currPerms].filter((name) => !basePerms.has(name)),
    removedPermissions: [...basePerms].filter((name) => !currPerms.has(name)),
    addedSdks,
    removedSdks,
    updatedSdks,
    nativeIssueDelta: baseNative != null && currNative != null ? currNative - baseNative : null,
  };
}
function buildPlayReviewMarkdown(report, diff) {
  const lines = [
    `# Google Play 提审检查报告`,
    '',
    `- **安装包**：\`${report.source.filename || '未知'}\``,
    `- **包名**：\`${report.source.package || '—'}\``,
    `- **应用分类 / 平台**：${report.category} · ${report.platform}`,
    `- **检查时间**：${report.generated}（规则快照 ${report.rules}）`,
    '',
    '## 核心检查项',
    '',
    '| 检查项 | 结果 | 说明 |',
    '| --- | --- | --- |',
    ...report.rows.map((r) => `| ${r.name} | \`${String(r.value ?? '—').replace(/\|/g, '\\|')}\` | ${String(r.note || '').replace(/\|/g, '\\|')} |`),
  ];
  if (diff) {
    lines.push(
      '',
      `## 与基线版本对比（${diff.baselineName}）`,
      '',
      `- **安装包体积变化**：${formatSignedDelta(diff.fileBytesDelta, formatReviewBytes)}`,
      `- **未压缩 DEX 变化**：${formatSignedDelta(diff.dexBytesDelta, (n) => (n / 1e6).toFixed(2) + ' MB')}${diff.dexCountDelta ? `（DEX 文件 ${diff.dexCountDelta > 0 ? '+' : ''}${diff.dexCountDelta}）` : ''}`,
      `- **targetSdk**：${diff.targetFrom || '—'} → ${diff.targetTo || '—'}`,
      `- **Play Billing**：${diff.billingFrom} → ${diff.billingTo}`,
      `- **16 KB 需排查 SO 变化**：${formatSignedDelta(diff.nativeIssueDelta, (n) => n + ' 个')}`,
      `- **新增敏感权限**：${diff.addedPermissions.length ? diff.addedPermissions.map((p) => '`' + p + '`').join('、') : '无'}`,
      `- **移除敏感权限**：${diff.removedPermissions.length ? diff.removedPermissions.map((p) => '`' + p + '`').join('、') : '无'}`,
      `- **新增第三方 SDK**：${diff.addedSdks.length ? diff.addedSdks.join('、') : '无'}`,
      `- **移除第三方 SDK**：${diff.removedSdks.length ? diff.removedSdks.join('、') : '无'}`,
    );
    if (diff.updatedSdks.length) lines.push(`- **SDK 版本变化**：${diff.updatedSdks.join('；')}`);
  }
  const src = report.source;
  if (Array.isArray(src.native) && src.native.length) {
    const issues = src.native.filter((n) => n.alignment == null || n.alignment < 16384 || ['未知', '未对齐'].includes(n.zip));
    lines.push('', `## 16 KB 页面兼容性（${src.native.length} 个 SO，${issues.length} 个需排查）`, '');
    for (const item of (issues.length ? issues : src.native.slice(0, 10))) {
      lines.push(`- \`${item.name}\`：对齐 ${item.alignment ?? '未知'} B · ZIP ${item.zip}`);
    }
  }
  if (Array.isArray(src.permissions) && src.permissions.length) {
    lines.push('', `## 敏感权限声明（${src.permissions.length} 项）`, '');
    for (const p of src.permissions) {
      lines.push(`- \`${p.name}\`（${p.category}）：${p.advice}`);
    }
  }
  if (Array.isArray(src.sdks) && src.sdks.length) {
    lines.push('', `## 第三方 SDK（${src.sdks.length} 个）`, '');
    for (const s of src.sdks) {
      lines.push(`- **${s.name}** ${s.version ? '`' + s.version + '`' : '（版本未知）'} — ${s.source}`);
    }
  }
  if (src.sizes?.packed) {
    lines.push('', `## 包体积分析（总计 ${formatReviewBytes(src.sizes.file)}）`, '');
    for (const [group, bytes] of Object.entries(src.sizes.packed.groups || {})) {
      const pct = (100 * bytes / (src.sizes.packed.total || 1)).toFixed(1);
      lines.push(`- ${group}：${formatReviewBytes(bytes)}（${pct}%）`);
    }
  }
  lines.push('', `> ${report.notes}`);
  return lines.join('\n') + '\n';
}
function buildPlayReviewHtml(report, diff) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const src = report.source;
  const rowsHtml = report.rows.map((r) => `<tr><td>${esc(r.name)}</td><td><code>${esc(r.value ?? '—')}</code></td><td>${esc(r.note)}</td></tr>`).join('');
  const diffHtml = !diff ? '' : `
    <section class="card">
      <h2>与基线版本对比（${esc(diff.baselineName)}）</h2>
      <div class="grid">
        <div class="stat"><span>包体积变化</span><strong>${esc(formatSignedDelta(diff.fileBytesDelta, formatReviewBytes))}</strong></div>
        <div class="stat"><span>DEX 变化</span><strong>${esc(formatSignedDelta(diff.dexBytesDelta, (n) => (n / 1e6).toFixed(2) + ' MB'))}</strong></div>
        <div class="stat"><span>targetSdk</span><strong>${esc((diff.targetFrom || '—') + ' → ' + (diff.targetTo || '—'))}</strong></div>
        <div class="stat"><span>16 KB 问题数</span><strong>${esc(formatSignedDelta(diff.nativeIssueDelta, (n) => n + ' 个'))}</strong></div>
      </div>
      <ul>
        <li><strong>新增敏感权限：</strong>${diff.addedPermissions.length ? diff.addedPermissions.map((p) => `<code>${esc(p)}</code>`).join('、') : '无'}</li>
        <li><strong>移除敏感权限：</strong>${diff.removedPermissions.length ? diff.removedPermissions.map((p) => `<code>${esc(p)}</code>`).join('、') : '无'}</li>
        <li><strong>新增 SDK：</strong>${diff.addedSdks.length ? esc(diff.addedSdks.join('、')) : '无'}</li>
        <li><strong>移除 SDK：</strong>${diff.removedSdks.length ? esc(diff.removedSdks.join('、')) : '无'}</li>
      </ul>
    </section>`;
  const permsHtml = (src.permissions || []).length ? `<section class="card"><h2>敏感权限（${src.permissions.length}）</h2><ul>${src.permissions.map((p) => `<li><code>${esc(p.name)}</code> <b>${esc(p.category)}</b> — ${esc(p.advice)}</li>`).join('')}</ul></section>` : '';
  const sdksHtml = (src.sdks || []).length ? `<section class="card"><h2>第三方 SDK（${src.sdks.length}）</h2><ul>${src.sdks.map((s) => `<li><b>${esc(s.name)}</b> <code>${esc(s.version || '版本未知')}</code> — ${esc(s.source)}</li>`).join('')}</ul></section>` : '';
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Google Play 提审检查报告 · ${esc(src.filename || src.package || '')}</title>
<style>
  body{margin:0;padding:28px 20px;font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#101011;color:#dedad3}
  main{max-width:960px;margin:0 auto;display:grid;gap:16px}
  h1{margin:0;font-size:22px;color:#fbf8f2} h2{margin:0 0 10px;font-size:16px;color:#ffc16c}
  .meta{color:#aaa69f;font-size:13px}
  .card{background:#19191b;border:1px solid #303031;border-radius:12px;padding:16px}
  table{width:100%;border-collapse:collapse} th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #2b2a2a;vertical-align:top}
  th{color:#aaa69f;font-weight:600} code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#ffca82;word-break:break-all}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px}
  .stat{background:#121214;border:1px solid #2c2b2a;border-radius:8px;padding:10px}
  .stat span{display:block;font-size:12px;color:#aaa69f} .stat strong{font-size:15px;color:#fbf8f2}
  ul{margin:6px 0 0;padding-left:20px} li{margin:4px 0}
  @media print{body{background:#fff;color:#111}.card,.stat{background:#fff;border-color:#ddd}h1,h2,.stat strong,code{color:#111}}
</style></head><body><main>
  <header><h1>Google Play 提审检查报告</h1><div class="meta">${esc(src.filename || '')} · ${esc(src.package || '—')} · ${esc(report.category)} / ${esc(report.platform)} · ${esc(report.generated)}</div></header>
  ${diffHtml}
  <section class="card"><h2>核心检查项</h2><table><thead><tr><th>检查项</th><th>结果</th><th>说明</th></tr></thead><tbody>${rowsHtml}</tbody></table></section>
  ${permsHtml}${sdksHtml}
  <p class="meta">${esc(report.notes)}</p>
</main></body></html>`;
}

v4Input.onchange = () => {
  const sig = v4Input.files[0];
  if (sig && lastApk) reviewPlayFiles([lastApk], sig);
  v4Input.value = '';
};
async function reviewPlayFiles(files, sig = null) {
  if (reviewBusy) return;
  const file = files[0];
  const status = $('#review-status');
  lastApk = null;
  $('#review-v4').hidden = true;
  reviewData = null;
  for (const id of ['#review-export', '#review-copy-md', '#review-export-md', '#review-export-html']) $(id).disabled = true;
  $('#review-results').replaceChildren();
  if (files.length !== 1 || !/\.(apk|aab)$/i.test(file.name) || !file.size || file.size > 1024 ** 3) {
    status.textContent = '请选择一个不超过 1 GiB 的非空 APK 或 AAB';
    return;
  }
  if (sig && (!sig.size || sig.size > 16 * 1024 * 1024)) { status.textContent = '签名文件应在 16 MiB 以内且非空，请重新选择 APK'; return; }
  reviewBusy = reviewFile.disabled = true;
  status.textContent = '正在检查清单、R8 元数据与 DEX 文件…';
  try {
    const data = await api('/api/packages/play-review', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name), 'X-Idsig-Size': String(sig?.size || 0) }, body: sig ? new Blob([sig, file]) : file });
    if (/\.apk$/i.test(file.name)) { lastApk = file; $('#review-v4').hidden = false; }
    reviewData = { ...data, filename: file.name };
    const history = loadReviewHistory();
    if (!reviewBaseline && history.length) {
      const samePkg = history.find((item) => item.source?.package && item.source.package === reviewData.package);
      if (samePkg) reviewBaseline = samePkg;
    }
    saveReviewHistorySnapshot(reviewData);
    renderPlayReview();
    status.textContent = [file.name, ...data.warnings].join(' · ');
    for (const id of ['#review-export', '#review-copy-md', '#review-export-md', '#review-export-html']) $(id).disabled = false;
  } catch (error) { status.textContent = error.message; }
  finally { reviewBusy = reviewFile.disabled = false; reviewFile.value = ''; }
}
function renderPlayReview() {
  const data = reviewData;
  if (!data) return;
  const results = $('#review-results');
  results.replaceChildren();
  const target = Number($('#review-platform').value);
  const limit = Number($('#review-category').value);
  const over = data.dexBytes > limit * 1e6;
  const diff = computePlayReviewDiff(reviewBaseline?.source, data);
  if (diff) {
    const diffCard = document.createElement('section');
    diffCard.className = 'review-group review-diff-card';
    diffCard.innerHTML = `<strong>版本对比摘要（基线：${escapeHtml(diff.baselineName)}）</strong>`;
    const items = [
      ['安装包体积变化', formatSignedDelta(diff.fileBytesDelta, formatReviewBytes), diff.fileBytesDelta == null ? null : diff.fileBytesDelta <= 0],
      ['未压缩 DEX 变化', formatSignedDelta(diff.dexBytesDelta, (n) => (n / 1e6).toFixed(2) + ' MB'), diff.dexBytesDelta == null ? null : diff.dexBytesDelta <= 0],
      ['targetSdk', (diff.targetFrom || '—') + ' → ' + (diff.targetTo || '—'), null],
      ['16 KB 需排查 SO', formatSignedDelta(diff.nativeIssueDelta, (n) => n + ' 个'), diff.nativeIssueDelta == null ? null : diff.nativeIssueDelta <= 0],
      ['新增敏感权限', diff.addedPermissions.length ? diff.addedPermissions.join('、') : '无', diff.addedPermissions.length === 0],
      ['移除敏感权限', diff.removedPermissions.length ? diff.removedPermissions.join('、') : '无', null],
      ['新增第三方 SDK', diff.addedSdks.length ? diff.addedSdks.join('、') : '无', null],
      ['移除第三方 SDK', diff.removedSdks.length ? diff.removedSdks.join('、') : '无', null],
    ];
    for (const [k, v, good] of items) {
      const el = document.createElement('div');
      el.className = 'bench-row';
      el.innerHTML = `<span>${escapeHtml(k)}</span><code>${escapeHtml(v)}</code>`;
      if (good != null) el.lastChild.style.color = good ? '#82dfbb' : '#ff967f';
      diffCard.append(el);
    }
    results.append(diffCard);
  }
  const hashes = data.signing?.facebookKeyHashes;
  if (hashes) {
    const card = document.createElement('section');
    card.className = 'review-group';
    card.innerHTML = '<strong>Facebook 登录 · Key Hash</strong><p class="description"></p>';
    const fields = Object.entries(hashes).map(([index, value]) => ['签名者 #' + index, value]);
    card.querySelector('p').textContent = fields.length
      ? '复制到 Facebook 开发者后台 Android 平台的 Key Hashes。Google Play 分发请使用实际下发的 APK。'
      : '未取得已验证的签名证书，请检查 APK 和签名验证结果。';
    benchFields(card, Object.fromEntries(fields));
    results.append(card);
  }
  const rows = [];
  function row(name, value, note, ok = null) {
    const element = document.createElement('div');
    element.className = 'bench-row';
    element.innerHTML = `<span>${escapeHtml(name)}</span><code>${escapeHtml(value ?? '—')}</code><small>${escapeHtml(note)}</small>`;
    if (ok != null) element.lastChild.style.color = ok ? '#82dfbb' : '#ff967f';
    results.append(element);
    rows.push({ name, value, note });
  }
  row('应用包名', data.package, 'AndroidManifest.xml');
  const apiLevel = Number(data.target);
  const targetOk = apiLevel >= target;
  row('targetSdk', data.target, !apiLevel ? '需核对清单' : (targetOk ? '已达到' : '低于') + ' API ' + target, apiLevel ? targetOk : null);
  const billing = data.billing || [];
  const major = billing.length === 1 && /^\d+\.\d+\.\d+$/.test(billing[0]) ? Number(billing[0].split('.')[0]) : null;
  const billingHint = major == null ? (data.permission ? '检测到结算权限，请核对依赖' : '未确认版本，请核对是否使用结算库') :
    major < 8 ? '版本已过期，需升级至 8 或更高' : major === 8 ? '8.x 提交截止 2027-08-31' : '达到 8+ 版本要求';
  row('Play Billing', billing.join(' / ') || '未识别', billingHint, major == null ? null : major >= 8);
  row('未压缩 DEX', (data.dexBytes / 1e6).toFixed(2) + ' MB · ' + data.dexCount + ' 个文件',
    (over ? '超过 ' : '未超过 ') + limit + ' MB 门槛');
  const r8 = data.r8 || {};
  row('R8 配置', [r8.version, r8.mode].filter(Boolean).join(' · ') || '—', data.r8 ? '来自 AAB 的 r8.json' : '缺少 R8 构建统计');
  for (const [key, name] of Object.entries({ obfuscation: '混淆比例', optimization: '优化比例', shrinking: '缩减比例' })) {
    const n = r8[key];
    row(name, n == null ? '—' : Number(n.toFixed(4)) + '%',
      n == null ? '不可判定，请核对 Play Console' : !over ? '未触发大小门槛' : n >= 25 ? '达到 25%' : '低于 25%',
      n == null || !over ? null : n >= 25);
  }
  if (data.mapped) row('映射表改名率', (100 * data.renamed / data.mapped).toFixed(1) + '% · ' + data.renamed + '/' + data.mapped, 'proguard.map 中全限定类名改变的比例，含包名变化');
  if (data.classes) row('短类名占比', (100 * data.short / data.classes).toFixed(1) + '% · ' + data.short + '/' + data.classes, '辅助统计，不参与政策判断');
  renderPackageChecks(results, data);
  const hint = document.createElement('p');
  hint.className = 'description';
  hint.textContent = '混淆、优化、缩减比例按 R8 stats 中对应受限百分比的补数计算。短类名仅统计 DEX 定义中末段为 1–2 个英文字母的类，包含第三方库。结算版本取自清单 com.google.android.play.billingclient.version 声明，无法验证实际依赖。';
  results.append(hint);
  const makeReport = () => ({
    generated: new Date().toISOString(),
    rules: '2026-12',
    platform: $('#review-platform').selectedOptions[0].text,
    category: $('#review-category').selectedOptions[0].text,
    rows,
    source: data,
    notes: hint.textContent,
  });
  $('#review-export').onclick = () => {
    saveBlobDownload(new Blob([JSON.stringify(makeReport(), null, 2)], { type: 'application/json' }), 'play-review.json');
  };
  $('#review-copy-md').onclick = async () => {
    try {
      await copyTextToClipboard(buildPlayReviewMarkdown(makeReport(), diff));
      $('#review-status').textContent = '已复制 Markdown 提审评审单';
    } catch (_) { $('#review-status').textContent = '复制失败，请改用「导出 Markdown」'; }
  };
  $('#review-export-md').onclick = () => {
    const md = buildPlayReviewMarkdown(makeReport(), diff);
    saveBlobDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'play-review-report.md');
  };
  $('#review-export-html').onclick = () => {
    const html = buildPlayReviewHtml(makeReport(), diff);
    saveBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), 'play-review-report.html');
  };
}
$('#review-baseline-select').onchange = (event) => {
  const id = event.target.value;
  if (!id) { reviewBaseline = null; renderPlayReview(); return; }
  if (id === '__imported__') { renderPlayReview(); return; }
  reviewBaseline = loadReviewHistory().find((item) => item.id === id) || null;
  renderPlayReview();
};
$('#review-baseline-file').onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const source = parsed?.source && typeof parsed.source === 'object' ? parsed.source : parsed;
    if (!source || typeof source !== 'object' || (source.dexBytes == null && !source.package && !source.sizes)) {
      throw new Error('不是有效的 play-review.json 报告');
    }
    reviewBaseline = { id: '__imported__', label: file.name, source: { ...source, filename: source.filename || file.name } };
    refreshBaselineOptions(file.name);
    $('#review-baseline-select').value = '__imported__';
    renderPlayReview();
    $('#review-status').textContent = '已载入对比基线：' + file.name;
  } catch (error) {
    $('#review-status').textContent = '导入基线失败：' + error.message;
  }
};
refreshBaselineOptions();
reviewFile.onchange = () => reviewPlayFiles([...reviewFile.files]);
$('#review-category').onchange = $('#review-platform').onchange = renderPlayReview;
$('[data-side-app-tab="play-review"]').onclick = () => {
  for (const id of ['welcome', 'device-command-home', 'command-panel', 'emulator-panel']) $('#' + id).classList.add('hidden');
  $('#app-debug-panel').classList.remove('hidden');
  $('#app-debug-device').textContent = '本地分析 · 无需设备';
  selectAppTab('play-review');
};

function renderPackageChecks(results, data) {
  function section(title, summary, lines) {
    const details = document.createElement('details');
    details.className = 'review-group';
    const header = document.createElement('summary');
    header.textContent = title + '　' + summary;
    details.append(header);
    for (const [name,value,advice] of lines) {
      const item = document.createElement('div');
      item.className = 'bench-row';
      item.innerHTML = `<code>${escapeHtml(name)}</code><b>${escapeHtml(value)}</b><small>${escapeHtml(advice)}</small>`;
      details.append(item);
    }
    results.append(details);
    return details;
  }
  if (data.native) {
    const issues = data.native.filter(n => n.alignment == null || n.alignment < 16384 || ['未知','未对齐'].includes(n.zip));
    section('16 KB 页面兼容性',data.native.length ? `${data.native.length} 个 SO · ${issues.length} 个需排查` : '未发现 SO',
      data.native.map(n => [n.name,n.alignment == null ? 'ELF 未知' : n.alignment >= 16384 ? 'ELF 已对齐' : 'ELF 不兼容',
        (n.alignment ? '最小 LOAD 对齐 ' + n.alignment + ' B · ' : '') + 'ZIP ' + n.zip]));
  }
  if (data.permissions) {
    section('敏感权限',data.permissions.length + ' 项声明 · 请核对实际用途',
      data.permissions.map(p => [p.name + (p.max ? ' · ≤ API ' + p.max : ''),p.category,p.advice]));
  }
  if (data.sdks) {
    section('第三方 SDK',data.sdks.length ? data.sdks.length + ' 个组件' : '未找到已知特征',
      data.sdks.map(s => [s.name,s.version || '版本未知',s.source]));
  }
  if (data.sizes) {
    const bytes = n => n >= 1048576 ? (n/1048576).toFixed(2)+' MiB' : n >= 1024 ? (n/1024).toFixed(1)+' KiB' : n+' B';
    const details = section('包体积分析',bytes(data.sizes.file),[]);
    const select = document.createElement('select');
    select.setAttribute('aria-label','体积统计方式');
    select.add(new Option('包内占用','packed'));
    select.add(new Option('解压后大小','size'));
    const chart = document.createElement('div');
    details.append(select,chart);
    select.onchange = () => {
      const {groups,largest,total} = data.sizes[select.value];
      chart.replaceChildren();
      const colors = ['#ffc071','#8ed0ff','#8eddb4','#bfabff','#ff9797','#9da6ae'];
      const bar = document.createElement('div');
      bar.style.cssText = 'display:flex;height:16px;border-radius:8px;overflow:hidden;margin:16px 0';
      chart.append(bar);
      Object.entries(groups).forEach(([name,n],i) => {
        const pct = 100*n/(total || 1);
        const color = colors[i%colors.length];
        const segment = document.createElement('div');
        segment.style.background = color;
        segment.style.width = pct+'%';
        bar.append(segment);
        const line = document.createElement('p');
        line.textContent = '●  '+name+'　'+bytes(n)+'　'+pct.toFixed(1)+'%';
        line.style.color = color;
        segment.title = line.textContent;
        chart.append(line);
      });
      const list = document.createElement('ol');
      for (const file of largest) {
        const li = document.createElement('li');
        li.textContent = bytes(file.bytes)+'　'+file.name;
        li.style.overflowWrap = 'anywhere';
        list.append(li);
      }
      chart.append('最大文件 Top 10 · 总大小 '+bytes(total),list);
    };
    select.onchange();
  }
  if (data.signing) {
    const s = data.signing;
    const lines = Object.entries(s.schemes || {}).map(([key,value]) => [key,value,'APK 签名方案']);
    (s.certificates || []).forEach((cert,i) => {
      for (const [label,value] of Object.entries(cert)) lines.push(['证书 '+(i+1)+' · '+label,value,'']);
    });
    section('签名证书',s.status,lines);
  }
  if (data.manifest) {
    section('Manifest 配置',data.manifest.filter(m => m.review).length + ' 项需复核',
      data.manifest.map(m => [m.key,m.value,(m.review ? '⚠ ' : '')+m.note]));
  }
}
