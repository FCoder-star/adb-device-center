{
  const page = localTool('cert-viewer','签名文件查看','SIGNING CERTIFICATES',`
    <p class="description">选择或拖入 JKS、Keystore、P12、PFX 或 X.509 证书。仅在本机读取，最大 8 MiB。</p>
    <form class="bench-row" autocomplete="off">
      <label class="button">选择签名文件<input type="file" hidden accept=".jks,.keystore,.p12,.pfx,.pem,.cer,.crt,.der"></label>
      <code>尚未选择</code>
      <input type="password" placeholder="密钥库密码（证书留空）" aria-label="密钥库密码" autocomplete="off">
      <button class="button primary" type="submit">读取证书</button>
    </form>
    <div role="status"></div>
    <div class="bench-body" data-certs></div>`);
  benchButton(page.querySelector('form'),'APK · Facebook Key Hash', () => {
    $('[data-side-app-tab="play-review"]').click();
    $('#review-file').click();
  });
  const form = page.querySelector('form');
  const [picker,password] = form.querySelectorAll('input');
  const name = form.querySelector('code');
  const status = page.querySelector('[role=status]');
  const output = page.querySelector('[data-certs]');
  benchButton($('#app-tab-play-review .tool-head'),'查看签名文件',()=>openLocalPage('cert-viewer'));
  let file, request;
  function choose(selected) {
    request?.abort();
    form.inert = false;
    file = selected;
    output.replaceChildren();
    name.title = name.textContent = file?.name || '尚未选择';
    status.textContent = password.value = '';
    if (file && (!file.size || file.size > 8*1024*1024)) {
      status.textContent = '请选择非空且不超过 8 MiB 的文件';
      file = null;
    }
  }
  picker.onchange = () => { choose(picker.files[0]); picker.value = ''; };
  page.addEventListener('pageleave', () => choose(null));
  const visible = () => page.getClientRects().length > 0;
  // A dropped signing file must never fall through to the device upload handler.
  document.addEventListener('drop',event => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length || (!visible() && !files.some(item => /\.(jks|keystore|p12|pfx|pem|cer|crt|der)$/i.test(item.name)))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    resetFileDrag();
    if (!visible() && !$('dialog[open]')) openLocalPage('cert-viewer');
    if (!visible()) return;
    choose(files.length === 1 ? files[0] : null);
    if (files.length !== 1) status.textContent = '请一次只选择一个签名文件';
  }, true);
  form.onsubmit = async event => {
    event.preventDefault();
    if (!file) { status.textContent = '请先选择文件'; return; }
    const secret = new TextEncoder().encode(password.value);
    password.value = '';
    if (secret.length > 4096) { status.textContent = '密码过长'; return; }
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0,secret.length);
    const body = new Blob([length,secret,file],{type:'application/octet-stream'});
    secret.fill(0);
    const controller = request = new AbortController();
    form.inert = true;
    status.textContent = '正在读取…';
    output.replaceChildren();
    try {
      const entries = await api('/api/local/certificates',{method:'POST',headers:{'X-Device-Center-Local':'1'},body,signal:controller.signal});
      if (controller.signal.aborted) return;
      const hashes = entries.pop();
      status.textContent = '';
      const select = document.createElement('select');
      select.setAttribute('aria-label','证书别名');
      entries.forEach(([alias,type],i) => select.add(new Option((i+1)+' / '+entries.length+' · '+(alias || '独立证书')+' · '+type,i)));
      const compact = document.createElement('label');
      compact.innerHTML = '<input type="checkbox"> 去掉冒号并转小写';
      const details = document.createElement('div');
      details.className = 'bench-body';
      const raw = document.createElement('details');
      raw.innerHTML = '<summary>文件哈希 · 用于核对整个文件</summary><div class="bench-body"></div>';
      const controls = document.createElement('div');
      controls.className = 'cert-controls';
      controls.append(select, compact);
      output.append(controls, details, raw);
      select.onchange = compact.onchange = () => {
        const [alias,type,sha1,md5,sha256,sha512,subject,issuer,serial,start,end,algorithm,key,valid] = entries[select.selectedIndex];
        const format = s => compact.firstChild.checked ? s.replaceAll(':','').toLowerCase() : s;
        details.replaceChildren();
        benchFields(details,{'SHA-1':format(sha1),MD5:format(md5),'SHA-256':format(sha256),'SHA-512':format(sha512),
          '别名':alias || '无','类型 / 链序号':type,'日期状态':({InDate:'在有效期内',Expired:'已过期',NotYetValid:'尚未生效'})[valid],
          '生效时间 UTC':start,'到期时间 UTC':end,'主体':subject,'颁发者':issuer,'序列号':serial,'签名算法':algorithm,'公钥算法':key});
        const hex = sha1.replaceAll(':','');
        if (/^[0-9a-f]{40}$/i.test(hex) && (!type.includes('/') || type.includes(' 1/'))) {
          const binary = hex.match(/../g).map(pair => String.fromCharCode(parseInt(pair,16))).join('');
          benchFields(details,{'Facebook Key Hash':btoa(binary)});
        }
        raw.lastChild.replaceChildren();
        benchFields(raw.lastChild,{'SHA-1':format(hashes[0]),MD5:format(hashes[1]),'SHA-256':format(hashes[2])});
      };
      select.onchange();
    } catch (error) { if (!controller.signal.aborted) status.textContent = error.message; }
    finally { if (controller === request) form.inert = false; }
  };
}
