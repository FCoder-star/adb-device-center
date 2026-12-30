$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-ipa-review" class="app-debug-content hidden">
    <div class="tool-head">
      <strong>iOS IPA 离线体检</strong>
      <div class="app-toolbar" style="margin:0">
        <button class="button" type="button" id="ipa-copy-md" disabled>复制 Markdown</button>
        <button class="button" type="button" id="ipa-export-json" disabled>导出 JSON</button>
      </div>
    </div>
    <p class="description">离线解析 .ipa 安装包（无需连接手机）：检查 Info.plist、描述文件有效期、分发类型、UDID 测试设备白名单、隐私权限与包体积分布。</p>
    <div class="app-toolbar">
      <label class="button primary">选择 .ipa 安装包<input hidden type="file" accept=".ipa" id="ipa-file"></label>
      <input id="ipa-udid-search" type="search" placeholder="输入设备 UDID 快速核对是否在白名单中" style="min-width:240px;flex:1" disabled />
    </div>
    <p role="status" id="ipa-status"></p>
    <div id="ipa-results" class="bench-body"></div>
  </section>`);

let ipaData = null;
let ipaBusy = false;

function buildIpaMarkdown(data) {
  const app = data.app || {};
  const prov = data.provision;
  const lines = [
    '# iOS IPA 离线体检报告',
    '',
    `- **文件**：\`${data.filename || 'app.ipa'}\``,
    `- **Bundle ID**：\`${app.bundleId || '—'}\``,
    `- **应用名称**：${app.displayName || '—'}`,
    `- **版本 / Build**：\`${app.version || '—'}\` (\`${app.build || '—'}\`)`,
    `- **最低 iOS 版本**：\`${app.minOsVersion || '—'}\``,
    `- **支持设备**：${(app.deviceFamilies || []).join(' / ') || '—'}`,
    `- **ATS 明文放行 (NSAllowsArbitraryLoads)**：${app.allowsArbitraryLoads ? '⚠ 是（建议核对）' : '否'}`,
  ];
  if (prov) {
    lines.push(
      '',
      '## 描述文件与签名 (embedded.mobileprovision)',
      '',
      `- **分发类型**：${prov.distributionType}`,
      `- **Profile 名称**：${prov.name || '—'}`,
      `- **开发团队**：${prov.teamName || '—'} (\`${prov.teamId || '—'}\`)`,
      `- **App ID**：\`${prov.applicationIdentifier || '—'}\``,
      `- **过期时间**：${prov.expirationDate || '—'}${prov.daysRemaining != null ? `（${prov.expired ? '已过期' : '剩余 ' + prov.daysRemaining + ' 天'}）` : ''}`,
      `- **内置测试设备数**：${prov.deviceCount}`,
    );
  }
  if ((data.privacyPermissions || []).length) {
    lines.push('', `## 隐私权限描述（${data.privacyPermissions.length} 项）`, '');
    for (const p of data.privacyPermissions) {
      lines.push(`- \`${p.key}\`：${p.description || '（空文案）'}`);
    }
  }
  if (data.sizes?.packed) {
    const fmt = (n) => n >= 1048576 ? (n / 1048576).toFixed(2) + ' MiB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KiB' : n + ' B';
    lines.push('', `## 包体积分析（总计 ${fmt(data.sizes.file)}）`, '');
    for (const [k, v] of Object.entries(data.sizes.packed.groups || {})) {
      lines.push(`- ${k}：${fmt(v)}（${(100 * v / (data.sizes.packed.total || 1)).toFixed(1)}%）`);
    }
  }
  return lines.join('\n') + '\n';
}

function renderIpaReport() {
  const results = $('#ipa-results');
  results.replaceChildren();
  if (!ipaData) return;
  const app = ipaData.app || {};
  const prov = ipaData.provision;

  const coreCard = document.createElement('section');
  coreCard.className = 'review-group';
  coreCard.innerHTML = '<strong>应用基础信息 (Info.plist)</strong>';
  benchFields(coreCard, {
    'Bundle ID': app.bundleId,
    '应用名称': app.displayName,
    '版本号 / Build': `${app.version || '—'} (${app.build || '—'})`,
    '最低 iOS 版本': app.minOsVersion,
    '支持设备': (app.deviceFamilies || []).join(' / ') || '—',
    '构建 SDK': app.sdkName,
    'URL Schemes': (app.urlSchemes || []).join(', ') || '无',
    'ATS 允许明文 HTTP': app.allowsArbitraryLoads ? '⚠ 已开启 NSAllowsArbitraryLoads，提审前请核对' : '未全局放行',
  });
  results.append(coreCard);

  if (prov) {
    const provCard = document.createElement('section');
    provCard.className = 'review-group';
    const expiryLabel = prov.daysRemaining == null
      ? (prov.expirationDate || '—')
      : prov.expired
        ? `${prov.expirationDate}（已过期 ${Math.abs(prov.daysRemaining)} 天）`
        : `${prov.expirationDate}（剩余 ${prov.daysRemaining} 天）`;
    provCard.innerHTML = `<strong>描述文件 · ${escapeHtml(prov.distributionType || '未知')}</strong>`;
    const expiryStatus = document.createElement('p');
    expiryStatus.className = 'description';
    expiryStatus.style.color = prov.expired ? 'var(--red)' : (prov.daysRemaining != null && prov.daysRemaining <= 30 ? 'var(--amber)' : 'var(--green)');
    expiryStatus.textContent = '有效期：' + expiryLabel;
    provCard.append(expiryStatus);
    benchFields(provCard, {
      'Profile 名称': prov.name,
      '开发团队': `${prov.teamName || '—'} (${prov.teamId || '—'})`,
      'Application ID': prov.applicationIdentifier,
      '创建时间': prov.creationDate,
      '内置测试设备': `${prov.deviceCount} 台`,
      ...Object.fromEntries(Object.entries(prov.entitlements || {}).map(([k, v]) => ['Entitlement · ' + k, v])),
    });
    results.append(provCard);

    if (Array.isArray(prov.devices) && prov.devices.length) {
      const udidQuery = $('#ipa-udid-search').value.trim().toLowerCase();
      const matched = udidQuery ? prov.devices.filter((u) => u.toLowerCase().includes(udidQuery)) : prov.devices;
      const udidDetails = document.createElement('details');
      udidDetails.className = 'review-group';
      udidDetails.open = Boolean(udidQuery);
      const summary = document.createElement('summary');
      summary.textContent = udidQuery
        ? `测试设备 UDID 白名单　匹配 ${matched.length} / ${prov.devices.length} 台`
        : `测试设备 UDID 白名单　共 ${prov.devices.length} 台`;
      if (udidQuery) summary.style.color = matched.length ? '#82dfbb' : '#ff967f';
      udidDetails.append(summary);
      if (!matched.length) {
        const empty = document.createElement('p');
        empty.className = 'description';
        empty.style.color = '#ff967f';
        empty.textContent = `未找到匹配 "${$('#ipa-udid-search').value.trim()}" 的设备 UDID，该设备可能无法安装此包。`;
        udidDetails.append(empty);
      } else {
        for (const udid of matched) {
          const row = document.createElement('div');
          row.className = 'bench-row';
          row.innerHTML = `<code>${escapeHtml(udid)}</code><button class="button" type="button">复制</button>`;
          row.querySelector('button').onclick = async (e) => {
            try { await copyTextToClipboard(udid); e.currentTarget.textContent = '已复制'; } catch (_) {}
          };
          udidDetails.append(row);
        }
      }
      results.append(udidDetails);
    }
  }

  const perms = ipaData.privacyPermissions || [];
  const permDetails = document.createElement('details');
  permDetails.className = 'review-group';
  permDetails.open = perms.length > 0 && perms.length <= 12;
  permDetails.innerHTML = `<summary>隐私权限描述 (NS*UsageDescription)　共 ${perms.length} 项</summary>`;
  if (!perms.length) {
    const p = document.createElement('p');
    p.className = 'description';
    p.textContent = 'Info.plist 中未声明隐私权限描述键。';
    permDetails.append(p);
  } else {
    for (const item of perms) {
      const row = document.createElement('div');
      row.className = 'bench-row';
      row.innerHTML = `<code>${escapeHtml(item.key)}</code><small>${escapeHtml(item.description || '⚠ 描述文案为空')}</small>`;
      if (!item.description) row.lastChild.style.color = '#ff967f';
      permDetails.append(row);
    }
  }
  results.append(permDetails);

  if (ipaData.sizes) {
    renderPackageChecks(results, { sizes: ipaData.sizes });
  }
}

async function inspectIpaFiles(files) {
  if (ipaBusy) return;
  const file = files[0];
  const status = $('#ipa-status');
  ipaData = null;
  $('#ipa-copy-md').disabled = true;
  $('#ipa-export-json').disabled = true;
  $('#ipa-udid-search').disabled = true;
  $('#ipa-results').replaceChildren();
  if (!file || files.length !== 1 || !/\.ipa$/i.test(file.name) || !file.size || file.size > 1024 ** 3) {
    status.textContent = '请选择一个不超过 1 GiB 的非空 .ipa 文件';
    return;
  }
  ipaBusy = $('#ipa-file').disabled = true;
  status.textContent = '正在离线解析 IPA 清单、描述文件与包体积…';
  try {
    const data = await api('/api/packages/ipa-inspect', {
      method: 'POST',
      headers: { 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
    });
    ipaData = { ...data, filename: file.name };
    $('#ipa-udid-search').value = '';
    $('#ipa-udid-search').disabled = !(data.provision?.devices?.length);
    $('#ipa-copy-md').disabled = false;
    $('#ipa-export-json').disabled = false;
    renderIpaReport();
    status.textContent = [file.name, ...(data.warnings || [])].join(' · ');
  } catch (error) {
    status.textContent = error.message;
  } finally {
    ipaBusy = $('#ipa-file').disabled = false;
    $('#ipa-file').value = '';
  }
}

$('#ipa-file').onchange = () => inspectIpaFiles([...$('#ipa-file').files]);
$('#ipa-udid-search').oninput = renderIpaReport;
$('#ipa-copy-md').onclick = async () => {
  if (!ipaData) return;
  try {
    await copyTextToClipboard(buildIpaMarkdown(ipaData));
    $('#ipa-status').textContent = '已复制 IPA 体检 Markdown 报告';
  } catch (_) { $('#ipa-status').textContent = '复制失败'; }
};
$('#ipa-export-json').onclick = () => {
  if (!ipaData) return;
  saveBlobDownload(new Blob([JSON.stringify(ipaData, null, 2)], { type: 'application/json' }), 'ipa-review.json');
};

function openIpaReviewPage() {
  for (const id of ['welcome', 'device-command-home', 'command-panel', 'emulator-panel']) $('#' + id).classList.add('hidden');
  $('#app-debug-panel').classList.remove('hidden');
  $('#app-debug-device').textContent = '本地分析 · 无需设备';
  selectAppTab('ipa-review');
}
$('[data-side-app-tab="ipa-review"]').onclick = openIpaReviewPage;
