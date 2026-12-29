$('#app-debug-panel').insertAdjacentHTML('beforeend', `
  <section id="app-tab-play-review" class="app-debug-content hidden">
    <div class="tool-head"><strong>Google Play 提审检查</strong><button class="button" id="review-export" disabled>导出报告</button></div>
    <p class="description">新应用与版本更新 · 本地静态分析，无需连接设备。可直接拖入单个安装包。</p>
    <div class="bench-row">
      <label class="button primary">选择 APK / AAB<input hidden type="file" accept=".apk,.aab" id="review-file"></label>
      <select id="review-category" aria-label="应用分类"><option value="10">普通应用</option><option value="50">游戏</option></select>
      <select id="review-platform" aria-label="发布平台"><option value="36">手机 / 平板</option><option value="35">Wear OS / Automotive OS</option><option value="34">Android TV / XR</option></select>
    </div>
    <label id="review-v4" hidden>追加 V4 签名复验当前 APK <input type="file" accept=".idsig"></label>
    <p role="status" id="review-status"></p>
    <div id="review-results" class="bench-body"></div>
    <p class="description">规则快照 · 2026 年 12 月。2027 年 2 月 15 日起，普通应用 DEX 超过 10 MB、游戏超过 50 MB 时，各可用指标至少 25%。本地结果仅供自查，最终以 Play Console 为准。</p>
  </section>`);
const reviewFile = $('#review-file');
let reviewData = null;
let reviewBusy = false;
const v4Input = $('#review-v4 input');
let lastApk;
v4Input.onchange = () => {
  const sig = v4Input.files[0];
  if (sig && lastApk) reviewPlayFiles([lastApk],sig);
  v4Input.value = '';
};
async function reviewPlayFiles(files, sig = null) {
  if (reviewBusy) return;
  const file = files[0];
  const status = $('#review-status');
  lastApk = null;
  $('#review-v4').hidden = true;
  reviewData = null;
  $('#review-export').disabled = true;
  $('#review-results').replaceChildren();
  if (files.length !== 1 || !/\.(apk|aab)$/i.test(file.name) || !file.size || file.size > 1024**3) {
    status.textContent = '请选择一个不超过 1 GiB 的非空 APK 或 AAB';
    return;
  }
  if (sig && (!sig.size || sig.size > 16*1024*1024)) { status.textContent = '签名文件应在 16 MiB 以内且非空，请重新选择 APK'; return; }
  reviewBusy = reviewFile.disabled = true;
  status.textContent = '正在检查清单、R8 元数据与 DEX 文件…';
  try {
    const data = await api('/api/packages/play-review', {method:'POST',headers:{'X-File-Name':encodeURIComponent(file.name),'X-Idsig-Size':String(sig?.size || 0)},body:sig ? new Blob([sig,file]) : file});
    if (/\.apk$/i.test(file.name)) { lastApk = file; $('#review-v4').hidden = false; }
    reviewData = {...data,filename:file.name};
    renderPlayReview();
    status.textContent = [file.name,...data.warnings].join(' · ');
    $('#review-export').disabled = false;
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
  const hashes = data.signing?.facebookKeyHashes;
  if (hashes) {
    const card = document.createElement('section');
    card.className = 'review-group';
    card.innerHTML = '<strong>Facebook 登录 · Key Hash</strong><p class="description"></p>';
    const fields = Object.entries(hashes).map(([index,value]) => ['签名者 #' + index,value]);
    card.querySelector('p').textContent = fields.length
      ? '复制到 Facebook 开发者后台 Android 平台的 Key Hashes。Google Play 分发请使用实际下发的 APK。'
      : '未取得已验证的签名证书，请检查 APK 和签名验证结果。';
    benchFields(card,Object.fromEntries(fields));
    results.append(card);
  }
  const rows = [];
  function row(name, value, note, ok = null) {
    const element = document.createElement('div');
    element.className = 'bench-row';
    element.innerHTML = `<span>${escapeHtml(name)}</span><code>${escapeHtml(value ?? '—')}</code><small>${escapeHtml(note)}</small>`;
    if (ok != null) element.lastChild.style.color = ok ? '#82dfbb' : '#ff967f';
    results.append(element);
    rows.push({name,value,note});
  }
  row('应用包名',data.package,'AndroidManifest.xml');
  const apiLevel = Number(data.target);
  const targetOk = apiLevel >= target;
  row('targetSdk', data.target, !apiLevel ? '需核对清单' : (targetOk ? '已达到' : '低于') + ' API ' + target, apiLevel ? targetOk : null);
  const billing = data.billing || [];
  const major = billing.length === 1 && /^\d+\.\d+\.\d+$/.test(billing[0]) ? Number(billing[0].split('.')[0]) : null;
  const billingHint = major == null ? (data.permission ? '检测到结算权限，请核对依赖' : '未确认版本，请核对是否使用结算库') :
    major < 8 ? '版本已过期，需升级至 8 或更高' : major === 8 ? '8.x 提交截止 2027-08-31' : '达到 8+ 版本要求';
  row('Play Billing',billing.join(' / ') || '未识别',billingHint,major == null ? null : major >= 8);
  row('未压缩 DEX', (data.dexBytes/1e6).toFixed(2) + ' MB · ' + data.dexCount + ' 个文件',
    (over ? '超过 ' : '未超过 ') + limit + ' MB 门槛');
  const r8 = data.r8 || {};
  row('R8 配置',[r8.version,r8.mode].filter(Boolean).join(' · ') || '—',data.r8 ? '来自 AAB 的 r8.json' : '缺少 R8 构建统计');
  for (const [key,name] of Object.entries({obfuscation:'混淆比例',optimization:'优化比例',shrinking:'缩减比例'})) {
    const n = r8[key];
    row(name,n == null ? '—' : Number(n.toFixed(4)) + '%',
      n == null ? '不可判定，请核对 Play Console' : !over ? '未触发大小门槛' : n >= 25 ? '达到 25%' : '低于 25%',
      n == null || !over ? null : n >= 25);
  }
  if (data.mapped) row('映射表改名率', (100*data.renamed/data.mapped).toFixed(1)+'% · '+data.renamed+'/'+data.mapped,'proguard.map 中全限定类名改变的比例，含包名变化');
  if (data.classes) row('短类名占比', (100*data.short/data.classes).toFixed(1)+'% · '+data.short+'/'+data.classes,'辅助统计，不参与政策判断');
  renderPackageChecks(results, data);
  const hint = document.createElement('p');
  hint.className = 'description';
  hint.textContent = '混淆、优化、缩减比例按 R8 stats 中对应受限百分比的补数计算。短类名仅统计 DEX 定义中末段为 1–2 个英文字母的类，包含第三方库。结算版本取自清单 com.google.android.play.billingclient.version 声明，无法验证实际依赖。';
  results.append(hint);
  $('#review-export').onclick = () => {
    const report = {generated:new Date().toISOString(),rules:'2026-12',platform:$('#review-platform').selectedOptions[0].text,category:$('#review-category').selectedOptions[0].text,rows,source:data,notes:hint.textContent};
    saveBlobDownload(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'play-review.json');
  };
}
reviewFile.onchange = () => reviewPlayFiles([...reviewFile.files]);
$('#review-category').onchange = $('#review-platform').onchange = renderPlayReview;
$('[data-side-app-tab="play-review"]').onclick = () => {
  for (const id of ['welcome','device-command-home','command-panel','emulator-panel']) $('#' + id).classList.add('hidden');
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
