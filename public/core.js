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

