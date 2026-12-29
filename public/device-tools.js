// Feature functions; shared state and requests are defined in core.js.
function hardwareSummary(id, result) {
  if (result.exitCode !== 0) return '读取失败，点击查看兼容回退与原始输出';
  const output = result.stdout || '';
  if (id === 'architecture') { const prop = (key) => new RegExp(`^\\[${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]: \\[(.*)\\]$`, 'm').exec(output)?.[1] || ''; const abi64 = prop('ro.product.cpu.abilist64'); const abi32 = prop('ro.product.cpu.abilist32'); const primary = prop('ro.product.cpu.abi') || prop('ro.product.cpu.abilist'); return [`主 ABI：${primary || '未提供'}`, `64 位 ABI：${abi64 || '不支持或未提供'}`, `32 位 ABI：${abi32 || '不支持或未提供'}`, `系统：${abi64 ? '支持 64 位' : '仅检测到 32 位 ABI'}`].join('\n'); }
  if (id === 'cpu') { const processors = (output.match(/^processor\s*:/gm) || []).length; const model = cpuValue(output, 'model name') || cpuValue(output, 'Hardware') || cpuValue(output, 'Processor') || '未提供型号'; const features = cpuValue(output, 'Features') || cpuValue(output, 'flags') || ''; return [`型号：${model}`, `逻辑核心：${processors || '未提供'}`, features ? `特性：${features.split(/\s+/).slice(0, 5).join(' ')}` : '特性：未提供'].join('\n'); }
  if (id === 'memory') { const total = memoryKb(output, 'MemTotal'); const available = memoryKb(output, 'MemAvailable'); const cached = memoryKb(output, 'Cached'); const swap = memoryKb(output, 'SwapTotal'); return [`总内存：${formatKb(total)}`, `可用内存：${formatKb(available)}`, `文件缓存：${formatKb(cached)}`, `Swap：${formatKb(swap)}`].join('\n'); }
  if (id === 'display') { const size = /Physical size:\s*([^\n]+)/.exec(output)?.[1] || /Override size:\s*([^\n]+)/.exec(output)?.[1] || /mStableDisplaySize=Point\((\d+),\s*(\d+)\)/.exec(output)?.slice(1).join(' x ') || /real\s+(\d+)\s+x\s+(\d+)/.exec(output)?.slice(1).join(' x ') || '未提供'; const density = /Physical density:\s*([^\n]+)/.exec(output)?.[1] || /Override density:\s*([^\n]+)/.exec(output)?.[1] || /density\s+(\d+)\s*\(/.exec(output)?.[1] || '未提供'; const refresh = /mActiveSfDisplayMode=.*?refreshRate=([\d.]+)/s.exec(output)?.[1] || /fps=([\d.]+)/.exec(output)?.[1] || '未提供'; const hdr = /mSupportedHdrTypes=\[\]/.test(output) ? 'HDR：不支持' : /mSupportedHdrTypes=\[[^\]]+\]/.test(output) ? 'HDR：支持' : 'HDR：未提供'; const gamut = /supportedColorModes\s*\[0\]/.test(output) ? '广色域：未提供' : /wide.?color.?gamut|wideColorGamut/i.test(output) ? '广色域：支持线索' : '广色域：未提供'; const modes = [...output.matchAll(/fps=([\d.]+)/g)].map((item) => item[1]).filter((value, index, list) => list.indexOf(value) === index).slice(0, 3); return [`分辨率：${size}`, `密度：${density}`, `当前刷新率：${refresh === '未提供' ? refresh : `${refresh} Hz`}${modes.length ? ` · 支持 ${modes.join('/')} Hz` : ''}`, `${hdr} · ${gamut}`].join('\n'); }
  if (id === 'battery') { const level = batteryValue(output, 'level'); const status = batteryStatus(batteryValue(output, 'status')); const temp = batteryValue(output, 'temperature'); const voltage = batteryValue(output, 'voltage'); const health = batteryHealth(batteryValue(output, 'health')); return [`电量：${level == null ? '未提供' : `${level}%`} · ${status}`, `健康：${health}`, `温度：${temp && !Number.isNaN(Number(temp)) ? `${(Number(temp) / 10).toFixed(1)}°C` : '未提供'}`, `电压：${voltage && !Number.isNaN(Number(voltage)) ? `${(Number(voltage) / 1000).toFixed(2)} V` : '未提供'}`].join('\n'); }
  if (id === 'thermal') { const sensors = thermalSensors(output); const hottest = sensors.sort((a, b) => b.value - a.value)[0]; return hottest ? [`最高温：${hottest.name} ${hottest.value.toFixed(1)}°C`, `热状态：${thermalStatus(hottest.status)}`, `可读传感器：${sensors.length} 个`].join('\n') : '未提供可读取的温度传感器'; }
  if (id === 'kernel') { const lines = output.trim().split('\n'); const uptimeToken = (lines[2] || '').trim().split(/\s+/)[0]; const uptime = uptimeToken ? Number(uptimeToken) : Number.NaN; const load = (lines[3] || '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join(' / '); return [`内核：${lines[0] || '未提供'}`, `页大小：${lines[1] ? `${lines[1]} B` : '未提供'}`, `运行时间：${Number.isFinite(uptime) ? `${Math.floor(uptime / 86400)} 天 ${Math.floor(uptime % 86400 / 3600)} 小时` : '未提供'}`, `负载：${load || '未提供'} · Governor：${lines[4] || '未提供'}`].join('\n'); }
  if (id === 'identity') { const prop = (key) => new RegExp(`^\\[${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]: \\[(.*)\\]$`, 'm').exec(output)?.[1] || '未提供'; return [`${prop('ro.product.manufacturer')} · ${prop('ro.product.model')}`, `代号：${prop('ro.product.device')} · 产品：${prop('ro.product.name')}`, `Android ${prop('ro.build.version.release')} · API ${prop('ro.build.version.sdk')}`, `安全补丁：${prop('ro.build.version.security_patch')}\n基带：${prop('gsm.version.baseband')}`].join('\n'); }
  if (id === 'storage') { const capacity = output.split('---FILESYSTEM---')[0]; const data = capacity.split('\n').find((line) => /\s\/data(?:\s|$)/.test(line)); const sdcard = capacity.split('\n').find((line) => /\s\/(?:storage\/emulated|sdcard)(?:\s|$)/.test(line)); const crypto = output.split('---CRYPTO---')[1]?.trim().split('\n').filter(Boolean) || []; return [`/data：${data || '未提供或不可见'}`, `/sdcard：${sdcard || '未提供或不可见'}`, `加密状态：${crypto[0] || '未提供'}${crypto[1] ? ` · ${crypto[1]}` : ''}`, '点击查看全部分区、文件系统类型与原始输出'].join('\n'); }
  return '已读取，点击查看详细信息';
}

async function loadHardwareOverview() {
  if (!state.selectedSerial || !state.catalog.length) return;
  const request = beginTargetRequest('hardware');
  const serial = request.serial;
  const summaryTarget = (id) => $(`[data-summary="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id}"]`);
  state.catalog.forEach((command) => { const target = summaryTarget(command.id); if (target) target.textContent = '正在读取设备信息…'; });
  let sharedGetprop = null;
  const runOne = (id) => {
    if (id === 'architecture' || id === 'identity') {
      sharedGetprop ??= api('/api/commands/execute', { method: 'POST', signal: request.signal, body: JSON.stringify({ id: 'architecture', serial }) });
      return sharedGetprop;
    }
    return api('/api/commands/execute', { method: 'POST', signal: request.signal, body: JSON.stringify({ id, serial }) });
  };
  const results = await Promise.all(state.catalog.map(async (command) => {
    try { return [command.id, await runOne(command.id)]; }
    catch (error) { return [command.id, { exitCode: -1, stdout: '', error: error.message }]; }
  }));
  if (!request.current()) return;
  state.hardwareOverview = Object.fromEntries(results);
  results.forEach(([id, result]) => { const target = summaryTarget(id); if (target) target.textContent = hardwareSummary(id, result); });
}

function renderCommand() {
  beginTargetRequest('command');
  const command = state.catalog.find((item) => item.id === state.selectedCommand);
  if (!command) return;
  markWorkspaceNav('#show-device-home');
  $('#command-list').querySelectorAll('.command-item').forEach((button) => {
    const selected = button.dataset.id === command.id;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-current', selected ? 'page' : 'false');
  });
  $('#welcome').classList.add('hidden'); $('#device-command-home').classList.add('hidden'); $('#emulator-panel').classList.add('hidden'); $('#app-debug-panel').classList.add('hidden'); collapseSidebarGroups(); $('#command-panel').classList.remove('hidden');
  setTopbarBreadcrumb(isIosDevice() ? '设备信息' : '硬件检测', command.title);
  $('#command-category').textContent = command.category; $('#command-title').textContent = command.title; $('#command-description').textContent = command.description;
  $('#command-text').value = command.displayCommand; $('#command-state').textContent = state.selectedSerial ? '准备就绪' : '等待选择设备';
  $('#run-command').disabled = !state.selectedSerial;
  $('#parameter-body').innerHTML = command.parameters.map((parameter) => `<tr><td>${escapeHtml(parameter.token)}</td><td>${escapeHtml(parameter.meaning)}</td><td>${escapeHtml(parameter.rule)}</td></tr>`).join('');
  $('#fallback-list').innerHTML = command.fallbacks.map((item, index) => `<div class="fallback">${index === 0 ? '首选回退' : `回退 ${index + 1}`}<br>${escapeHtml(item)}</div>`).join('');
  $('#parsed-output').textContent = '执行后将在这里显示结构化解读。';
  $('#output').textContent = '尚未执行';
}

async function runCommand() {
  if (!state.selectedSerial) return;
  const request = beginTargetRequest('command');
  const command = state.selectedCommand;
  const current = () => request.current() && state.selectedCommand === command;
  const button = $('#run-command'); button.disabled = true; $('#command-state').textContent = '执行中…'; $('#output').textContent = '正在等待 ADB 返回…';
  try {
    const result = await api('/api/commands/execute', { method: 'POST', signal: request.signal, body: JSON.stringify({ id: command, serial: request.serial }) });
    if (!current()) return;
    $('#command-state').textContent = result.exitCode === 0 ? `执行成功 · ${result.durationMs} ms` : `执行结束 · exit ${result.exitCode}`;
    renderResultSummary(result);
    $('#output').textContent = `${result.stdout || ''}${result.stderr ? `\n[stderr]\n${result.stderr}` : ''}\n\n退出码: ${result.exitCode} · 耗时: ${result.durationMs} ms`;
    selectTab('output');
  } catch (error) { if (current()) { $('#command-state').textContent = '执行失败'; $('#parsed-output').textContent = '无法生成结果解读。'; $('#output').textContent = error.message; selectTab('output'); } }
  finally { if (current()) button.disabled = false; }
}

function resultField(label, value) {
  return `<div class="result-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || '未提供')}</strong></div>`;
}

function cpuValue(block, key) {
  const match = block.match(new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*(.+)$`, 'm'));
  return match?.[1]?.trim() || null;
}

function memoryKb(output, key) {
  const match = output.match(new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*(\\d+)\\s*kB$`, 'm'));
  return match ? Number(match[1]) : null;
}

function formatKb(value) {
  if (value === null || Number.isNaN(value)) return '未提供';
  return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(2)} GiB` : `${Math.round(value / 1024)} MiB`;
}

function batteryValue(output, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = output.match(new RegExp(`^\\s*${escaped}:\\s*(.+)$`, 'mi'));
  return match?.[1]?.trim() || null;
}

function batteryStatus(value) {
  return ({ '1':'未知', '2':'充电中', '3':'放电中', '4':'已充满', '5':'未充电' })[value] || `未知状态 (${value || '-'})`;
}

function batteryHealth(value) {
  return ({ '1':'未知', '2':'健康', '3':'过热', '4':'电池损坏', '5':'过压', '6':'异常温度', '7':'冷却过度' })[value] || `未知健康度 (${value || '-'})`;
}

function thermalStatus(value) {
  return ({ '0':'无热限制', '1':'轻微限制', '2':'中等限制', '3':'严重限制', '4':'临界限制', '5':'紧急限制', '6':'即将关机' })[value] || `未知状态 (${value || '-'})`;
}

function thermalSensors(output) {
  const section = output.split('Current temperatures from HAL:')[1]?.split('Current cooling devices from HAL:')[0] || output;
  return [...section.matchAll(/Temperature\{mValue=([-\d.]+), mType=(\d+), mName=([^,}]+), mStatus=(\d+)\}/g)].map((match) => ({ value: Number(match[1]), type: Number(match[2]), name: match[3].trim(), status: match[4] }));
}

function hottestSensor(sensors, types, namePattern) {
  const candidates = sensors.filter((sensor) => types.includes(sensor.type) || namePattern.test(sensor.name));
  return candidates.sort((a, b) => b.value - a.value)[0] || null;
}

function renderResultSummary(result) {
  const target = $('#parsed-output');
  if (result.exitCode !== 0) {
    target.textContent = '命令未成功执行，请查看下方 stderr 和退出码。';
    return;
  }
  const currentDevice = state.devices.find((device) => device.serial === state.selectedSerial);
  if (state.selectedCommand === 'memory') {
    const total = memoryKb(result.stdout, 'MemTotal');
    const available = memoryKb(result.stdout, 'MemAvailable');
    const free = memoryKb(result.stdout, 'MemFree');
    const cached = memoryKb(result.stdout, 'Cached');
    const swapTotal = memoryKb(result.stdout, 'SwapTotal');
    const swapFree = memoryKb(result.stdout, 'SwapFree');
    const availablePercent = total && available !== null ? `${(available / total * 100).toFixed(1)}%` : '未提供';
    const swapUsed = swapTotal !== null && swapFree !== null ? Math.max(0, swapTotal - swapFree) : null;
    const note = currentDevice?.isEmulator
      ? '这是 AVD 当前配置和分配给 Android 虚拟机的内存，不是 Mac 的物理总内存。MemAvailable 包含可回收缓存，是判断可用内存的首选指标。'
      : 'MemAvailable 包含可回收缓存，是判断设备可用内存的首选指标；MemFree 仅表示完全空闲的页面。';
    target.innerHTML = `<div class="result-note">${escapeHtml(note)}</div><div class="result-grid">${resultField('系统可见总内存', formatKb(total))}${resultField('当前可用内存', `${formatKb(available)} · ${availablePercent}`)}${resultField('完全空闲内存', formatKb(free))}${resultField('文件缓存', formatKb(cached))}${resultField('Swap 已使用', swapUsed === null ? '未提供' : `${formatKb(swapUsed)} / ${formatKb(swapTotal)}`)}${resultField('内存判断依据', 'MemAvailable（推荐）')}</div>`;
    return;
  }
  if (state.selectedCommand === 'battery') {
    const level = batteryValue(result.stdout, 'level');
    const scale = batteryValue(result.stdout, 'scale');
    const voltage = batteryValue(result.stdout, 'voltage');
    const temperature = batteryValue(result.stdout, 'temperature');
    const status = batteryValue(result.stdout, 'status');
    const health = batteryValue(result.stdout, 'health');
    const technology = batteryValue(result.stdout, 'technology');
    const sources = ['AC powered', 'USB powered', 'Wireless powered', 'Dock powered']
      .filter((source) => batteryValue(result.stdout, source) === 'true')
      .map((source) => source.replace(' powered', ''));
    const percent = level && scale && Number(scale) > 0 ? `${(Number(level) / Number(scale) * 100).toFixed(0)}%` : '未提供';
    const formattedVoltage = voltage && !Number.isNaN(Number(voltage)) ? `${(Number(voltage) / 1000).toFixed(2)} V` : '未提供';
    const formattedTemperature = temperature && !Number.isNaN(Number(temperature)) ? `${(Number(temperature) / 10).toFixed(1)} °C` : '未提供';
    const note = currentDevice?.isEmulator
      ? '这是 Android Emulator 的虚拟电池状态。电量、温度、电压和 Charge counter 用于模拟测试，不代表宿主机或物理电池。'
      : '温度原始单位通常是 0.1°C，电压原始单位通常是 mV；充电来源由系统 Battery Service 报告。';
    target.innerHTML = `<div class="result-note">${escapeHtml(note)}</div><div class="result-grid">${resultField('当前电量', percent)}${resultField('充电状态', batteryStatus(status))}${resultField('电池健康度', batteryHealth(health))}${resultField('电池温度', formattedTemperature)}${resultField('电池电压', formattedVoltage)}${resultField('供电来源', sources.length ? sources.join('、') : '未连接外部电源')}${resultField('电池技术', technology || '未提供')} ${resultField('电池存在', batteryValue(result.stdout, 'present') === 'true' ? '是' : '否')}</div>`;
    return;
  }
  if (state.selectedCommand === 'thermal') {
    const sensors = thermalSensors(result.stdout);
    const cpu = hottestSensor(sensors, [1], /cpu|soc|little|big/i);
    const gpu = hottestSensor(sensors, [5], /gpu/i);
    const battery = hottestSensor(sensors, [2], /battery/i);
    const skin = hottestSensor(sensors, [3], /skin|surface|device/i);
    const highestStatus = sensors.reduce((highest, sensor) => Math.max(highest, Number(sensor.status)), 0);
    const temperature = (sensor) => sensor ? `${sensor.value.toFixed(1)} °C · ${sensor.name}` : '系统未提供';
    const note = currentDevice?.isEmulator
      ? '当前 AVD 只暴露了 battery 和 skin 传感器，因此 CPU/GPU 温度显示为“系统未提供”。真机是否可见取决于厂商 Thermal HAL 和系统权限。'
      : 'CPU/GPU 温度优先按 Android 标准 mType 分类，并以同类传感器中的最高值展示；原始传感器名称保留在数值后。';
    target.innerHTML = `<div class="result-note">${escapeHtml(note)}</div><div class="result-grid">${resultField('CPU 温度', temperature(cpu))}${resultField('GPU 温度', temperature(gpu))}${resultField('电池温度（Thermal HAL）', temperature(battery))}${resultField('机身/表面温度', temperature(skin))}${resultField('当前热状态', thermalStatus(String(highestStatus)))}${resultField('已发现传感器', sensors.length ? `${sensors.length} 个` : '未提供')}</div>`;
    return;
  }
  if (state.selectedCommand !== 'cpu') {
    target.textContent = result.exitCode === 0 ? '该命令当前保留原始输出。后续可为更多检测项增加结构化解析。' : '命令未成功执行，请查看下方 stderr 和退出码。';
    return;
  }
  const blocks = result.stdout.trim().split(/\n\s*\n/).filter(Boolean);
  const first = blocks[0] || '';
  const model = cpuValue(first, 'model name') || cpuValue(result.stdout, 'Hardware') || cpuValue(result.stdout, 'Processor');
  const vendor = cpuValue(first, 'vendor_id');
  const reportedMhz = cpuValue(first, 'cpu MHz');
  const cache = cpuValue(first, 'cache size');
  const flags = cpuValue(first, 'flags') || '';
  const logicalCount = blocks.filter((block) => cpuValue(block, 'processor') !== null).length;
  const architecture = currentDevice?.abi?.includes('x86_64') || flags.split(/\s+/).includes('lm') ? 'x86-64（64 位）' : currentDevice?.abi || '未确定';
  const emulatorNote = currentDevice?.isEmulator
    ? '这是 Android 模拟器暴露的虚拟 CPU 信息。型号和缓存来自宿主机或虚拟层，不代表真实 Android 手机 SoC。'
    : '这是设备内核公开的 CPU 信息；厂商可能省略型号、频率或拓扑字段。';
  const frequency = reportedMhz === '0.001' || reportedMhz === '0' ? '未可信报告（模拟器占位值）' : reportedMhz ? `${reportedMhz} MHz` : '未提供';
  target.innerHTML = `<div class="result-note">${escapeHtml(emulatorNote)}</div><div class="result-grid">${resultField('CPU 架构', architecture)}${resultField('可见逻辑处理器', logicalCount ? `${logicalCount} 个 vCPU` : '未识别')}${resultField('报告的 CPU 型号', model || '未提供')}${resultField('CPU 厂商', vendor || '未提供')}${resultField('当前频率', frequency)}${resultField('报告缓存', cache || '未提供')}</div>`;
}

function selectTab(tab) { document.querySelectorAll('.tab').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab)); ['docs','fallbacks','output'].forEach((name) => $(`#tab-${name}`).classList.toggle('hidden', name !== tab)); }

