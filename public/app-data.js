// Read-only app inspection. Every render belongs to an exact target revision.
function memoryMb(value) { return value == null ? '未提供' : `${(Number(value) / 1024).toFixed(1)} MB`; }

async function loadAppMemory() {
  const request = beginTargetRequest('memory');
  const output = $('#memory-output');
  output.textContent = '正在读取内存…';
  if (!request.serial || !request.packageName) { output.textContent = '请先在页面顶部选择目标应用。'; return; }
  try {
    const item = await api(`/api/devices/${encodeURIComponent(request.serial)}/apps/${encodeURIComponent(request.packageName)}/memory`, { signal: request.signal });
    if (!request.current()) return;
    output.innerHTML = `<div class="result-grid">${resultField('PSS', memoryMb(item.totalPssKb))}${resultField('RSS', memoryMb(item.totalRssKb))}${resultField('Java Heap', memoryMb(item.javaHeapKb))}${resultField('Native Heap', memoryMb(item.nativeHeapKb))}${resultField('Graphics', memoryMb(item.graphicsKb))}${resultField('Stack', memoryMb(item.stackKb))}</div><pre>${escapeHtml(item.raw)}</pre>`;
  } catch (error) { if (request.current()) output.textContent = error.message; }
}

async function loadPreferences() {
  const request = beginTargetRequest('preferences');
  beginTargetRequest('preference-file');
  const output = $('#preferences-output');
  $('#preferences-detail').classList.add('hidden');
  $('#preferences-detail').textContent = '';
  output.textContent = '正在读取偏好设置…';
  if (!request.serial || !request.packageName) { output.textContent = '请先在页面顶部选择目标应用后刷新。'; return; }
  const base = `/api/devices/${encodeURIComponent(request.serial)}/apps/${encodeURIComponent(request.packageName)}/preferences`;
  try {
    const data = await api(base, { signal: request.signal });
    if (!request.current()) return;
    output.innerHTML = !data.available ? escapeHtml(data.reason) : (data.files.length
      ? data.files.map((file) => `<button class="button" data-pref-file="${escapeHtml(file)}">${escapeHtml(file)}</button>`).join(' ')
      : '未发现 SharedPreferences XML 文件。');
    output.querySelectorAll('[data-pref-file]').forEach((button) => button.onclick = async () => {
      if (!request.current()) return;
      const detail = $('#preferences-detail');
      const fileRequest = beginTargetRequest('preference-file');
      detail.classList.remove('hidden');
      detail.textContent = '正在读取…';
      try {
        const item = await api(`${base}/${encodeURIComponent(button.dataset.prefFile)}`, { signal: fileRequest.signal });
        if (!request.current() || !fileRequest.current()) return;
        detail.innerHTML = `<strong>${escapeHtml(item.file)}</strong><pre>${escapeHtml(item.xml)}</pre>`;
      } catch (error) { if (request.current() && fileRequest.current()) detail.textContent = error.message; }
    });
  } catch (error) { if (request.current()) output.textContent = error.message; }
}

onTargetChange(() => {
  for (const id of ['#memory-output', '#preferences-output', '#remote-file-list', '#output', '#parsed-output']) {
    const element = $(id);
    if (element) element.textContent = '目标已切换，请重新读取。';
  }
  const detail = $('#preferences-detail');
  if (detail) { detail.textContent = ''; detail.classList.add('hidden'); }
  $('#remote-file-browser')?.classList.add('hidden');
  const command = $('#run-command');
  if (command) command.disabled = !state.selectedSerial;
});
