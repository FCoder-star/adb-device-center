const initialState = { devices: [], selectedSerial: null, catalog: [], selectedCommand: null, screenshots: [], recordings: [], transferSerial: null, apps: [], logLines: [], logcatSource: null, logRenderTimer: null, logDropped: 0, logReceived: 0, logPackage: '', logMeta: null, logFollow: true, logReconnects: 0, hardwareOverview: {} };
// A target revision also invalidates A → B → A transitions.
let targetRevision = 0;
const targetRequestScopes = new Map();
const targetListeners = new Set();
const state = new Proxy(initialState, {
  set(object, key, value) {
    const changed = ['selectedSerial', 'logPackage'].includes(key) && object[key] !== value;
    object[key] = value;
    if (changed) {
      targetRevision += 1;
      for (const request of targetRequestScopes.values()) request.controller.abort();
      targetRequestScopes.clear();
      for (const listener of targetListeners) listener();
    }
    return true;
  },
});
function beginTargetRequest(scope, { serial = state.selectedSerial, packageName = state.logPackage } = {}) {
  targetRequestScopes.get(scope)?.controller.abort();
  const revision = targetRevision;
  const controller = new AbortController();
  const request = {
    serial, packageName, controller, signal: controller.signal,
    current: () => revision === targetRevision && targetRequestScopes.get(scope) === request,
  };
  targetRequestScopes.set(scope, request);
  return request;
}
function onTargetChange(listener) { targetListeners.add(listener); }

const $ = (selector) => document.querySelector(selector);
const selectedDevice = () => state.devices.find((device) => device.serial === state.selectedSerial) || null;
const isIosDevice = () => selectedDevice()?.platform === 'ios';
const isIosPhysicalDevice = () => selectedDevice()?.platform === 'ios' && selectedDevice()?.kind === 'physical';
const hasCapability = (name) => selectedDevice()?.capabilities?.[name] !== false;

async function readErrorMessage(response, fallback = `请求失败（HTTP ${response.status}）`) {
  try {
    const data = await response.json();
    return data?.error || fallback;
  } catch (_) {
    return fallback;
  }
}

async function api(path, options = {}) {
  const defaultHeaders = options.body instanceof Blob ? {} : { 'Content-Type': 'application/json' };
  const response = await fetch(path, { ...options, headers: { ...defaultHeaders, ...(options.headers || {}) } });
  let data;
  try { data = await response.json(); }
  catch (_) { throw new Error(`服务返回了无效响应（HTTP ${response.status}）`); }
  if (!response.ok) throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
  return data;
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' }[char])); }

function createUniqueId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  const nativeCopy = window.webkit?.messageHandlers?.deviceCenterCopy;
  if (nativeCopy && typeof nativeCopy.postMessage === 'function') {
    nativeCopy.postMessage({ text: value });
    return;
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (_) {
      // Fall through to execCommand fallback for WKWebView / non-secure loopback.
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.append(textarea);
  textarea.focus();
  textarea.select();
  const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
  textarea.remove();
  if (!ok) throw new Error('复制失败');
}

function saveBlobDownload(blob, filename) {
  const safeName = String(filename || 'download.bin').replace(/[/\\]/g, '_');
  const nativeDownload = window.webkit?.messageHandlers?.deviceCenterDownload;
  if (nativeDownload && typeof nativeDownload.postMessage === 'function' && blob.size <= 64 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        const dataBase64 = comma >= 0 ? result.slice(comma + 1) : '';
        nativeDownload.postMessage({ filename: safeName, mimeType: blob.type || 'application/octet-stream', dataBase64 });
        resolve();
      };
      reader.onerror = () => reject(new Error('读取下载数据失败'));
      reader.readAsDataURL(blob);
    });
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return Promise.resolve();
}


const deviceProfilesKey = 'device-center.profiles.v1';
const deviceProfiles = new Map();
try {
  for (const entry of JSON.parse(localStorage.getItem(deviceProfilesKey) || '[]')) {
    if (typeof entry.serial === 'string' && typeof entry.alias === 'string') deviceProfiles.set(entry.serial, entry);
  }
} catch (_) { /* Local storage can be unavailable in a private session. */ }
function displayDeviceName(device) {
  const profile = deviceProfiles.get(device.serial);
  return (profile?.favorite ? '★ ' : '') + (profile?.alias || device.deviceName || device.avdName || device.model || device.serial);
}
function orderDevices(devices) {
  return [...devices].sort((a,b) => Number(Boolean(deviceProfiles.get(b.serial)?.favorite)) - Number(Boolean(deviceProfiles.get(a.serial)?.favorite)));
}
