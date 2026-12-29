/* MAT Tool - DRS + Bulk Close worker module
 * مستقل عن core.js. يضيف سير عمل: إنشاء/تعبئة DRS ثم إغلاقه ثم Bulk Close (Return To Client).
 */
(function () {
  'use strict';
  if (window.__MAT_DRS_BULK_CLOSE_V1__) return;
  window.__MAT_DRS_BULK_CLOSE_V1__ = true;

  const MODULE_NAME = 'DRS Bulk Close';
  const PERMISSION_FIELD = 'drsBulkCloseUsers';
  const FIREBASE_STATUS_URL = 'https://matrix-tool-admin-default-rtdb.firebaseio.com/systemStatus.json';
  const ENTRY_ID = 'mat-drs-bulk-close-entry';

  const ORIGIN = location.origin;
  const DRS_PAGE = '/Pages/Courier/Activity/Add_DRS_v1.aspx/';
  const POD_PATH = '/Pages/Courier/DRS/PodApi.ashx';
  const MF_PATH = '/Pages/Courier/Transfer/ManifestApi.ashx';
  const BULK_PATH = '/Pages/Courier/DRS/BulkCloseApi.ashx';

  const DEST_CAIRO = 1;
  const SHIPMENT_PERSONAL = 5;
  const DRS_TYPE_OFD = 5;
  const STATUS_OFD = 5;
  const STATUS_REATTEMPT = 28;
  const STATUS_RETURN_TO_CLIENT = 26;

  const LS_KEY = 'mat_drs_bulk_close_v1';

  function lsGet() { try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) { return {}; } }
  function lsSet(v) { try { localStorage.setItem(LS_KEY, JSON.stringify(v || {})); } catch (e) {} }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]; }); }
  function pad(n) { return String(n).padStart(2, '0'); }
  function nowLocalDT() { const d=new Date(); return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes()); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function parseAwbs(text) {
    const seen = new Set(); const out = [];
    String(text || '').split(/[^0-9A-Za-z]+/).map(s => s.trim()).filter(Boolean).forEach(a => {
      if (!/^\d{6,}$/.test(a)) return;
      if (seen.has(a)) return; seen.add(a); out.push(a);
    });
    return out;
  }

  async function readJson(res) {
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    if (!json) {
      if (/\/account\/login/i.test(res.url) || (/login/i.test(text||'') && /__VIEWSTATE/.test(text||''))) {
        throw new Error('انتهت الجلسة. سجل دخول Matrix مرة أخرى.');
      }
      throw new Error('رد غير متوقع من السيرفر (HTTP ' + res.status + ').');
    }
    return { json, status: res.status, text };
  }

  async function postPage(method, body) {
    const res = await fetch(ORIGIN + DRS_PAGE + method, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify(body || {})
    });
    const { json } = await readJson(res);
    return json.d !== undefined ? json.d : json;
  }

  async function podGet(action, query) {
    const p = new URLSearchParams({ action });
    Object.keys(query||{}).forEach(k => { if (query[k] != null) p.set(k, query[k]); });
    const res = await fetch(ORIGIN + POD_PATH + '?' + p.toString(), { credentials:'same-origin', cache:'no-store', headers:{accept:'application/json'} });
    const { json } = await readJson(res);
    return json;
  }
  async function podPost(action, body) {
    const p = new URLSearchParams({ action });
    const res = await fetch(ORIGIN + POD_PATH + '?' + p.toString(), {
      method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json','X-POD-Request':'1', accept:'application/json'},
      body: JSON.stringify(body || {})
    });
    const { json } = await readJson(res);
    return json;
  }

  async function mfGet(action, query) {
    const p = new URLSearchParams({ action });
    Object.keys(query||{}).forEach(k => { if (query[k] != null) p.set(k, query[k]); });
    const res = await fetch(ORIGIN + MF_PATH + '?' + p.toString(), { credentials:'same-origin', cache:'no-store', headers:{accept:'application/json'} });
    const { json } = await readJson(res);
    return json;
  }
  async function mfPost(action, body) {
    const p = new URLSearchParams({ action });
    const res = await fetch(ORIGIN + MF_PATH + '?' + p.toString(), {
      method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json','X-Manifest-Request':'1', accept:'application/json'},
      body: JSON.stringify(body || {})
    });
    const { json } = await readJson(res);
    return json;
  }

  async function bulkApi(action, body) {
    const res = await fetch(ORIGIN + BULK_PATH + '?action=' + encodeURIComponent(action), {
      method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json','X-BulkClose-Request':'1'},
      body: JSON.stringify(body || {})
    });
    const { json } = await readJson(res);
    return json;
  }

  function normalizeRole() {
    return Array.isArray(window.adelUserRoles) && window.adelUserRoles.length ? window.adelUserRoles : ['guest'];
  }
  function hasAdminOverride() { return normalizeRole().indexOf('admin') >= 0; }

  function mwDeviceId() {
    try { return String(window.myDeviceId || localStorage.getItem('adel_device_id') || window.currentPCId || localStorage.getItem('adel_pc_id') || '').trim(); } catch (e) { return ''; }
  }
  function mwUserName() {
    try {
      var el = document.querySelector('.erp-profile-name');
      if (el && String(el.innerText || '').trim() !== '') return String(el.innerText).trim();
    } catch (e) {}
    try { return String(window.currentUser || localStorage.getItem('adel_user_name') || '').trim(); } catch (e) { return ''; }
  }
  function hasPermission(config, field) {
    var list = config && Array.isArray(config[field]) ? config[field] : [];
    var dev = mwDeviceId().toLowerCase();
    var usr = mwUserName().toLowerCase();
    return list.some(function (v) {
      var ss = String(v == null ? '' : v).trim().toLowerCase();
      return !!ss && ((!!dev && ss === dev) || (!!usr && ss === usr));
    });
  }

  const state = {
    permLoaded: false, allowed: false,
    running: false, log: [], lastRun: null,
    courierId: null, courierName: '',
    courierMatches: [],
  };

  function log(msg, type) {
    const row = { at: new Date().toLocaleTimeString('en-GB'), msg: String(msg||''), type: type||'info' };
    state.log.unshift(row);
    if (state.log.length > 300) state.log.length = 300;
    renderLog();
  }

  function readInjectedConfig() {
    try {
      const cfg = window.adelServerConfig;
      if (cfg && typeof cfg === 'object' && (Array.isArray(cfg[PERMISSION_FIELD]) || Array.isArray(cfg['manifestBuilderUsers']))) return cfg;
    } catch (e) {}
    return null;
  }

  let _ownBridge = null;
  function getBridgeFrame() {
    const existing = window.__MAT_HIDDEN_BRIDGE && window.__MAT_HIDDEN_BRIDGE.frame;
    if (existing && existing.contentWindow) return existing;
    if (_ownBridge && _ownBridge.contentWindow) return _ownBridge;
    try {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none;';
      f.src = 'https://adelabdelrahman.github.io/bridge.html';
      (document.body || document.documentElement).appendChild(f);
      _ownBridge = f;
      return f;
    } catch (e) { return null; }
  }

  function bridgeGetStatus() {
    return new Promise(function (resolve, reject) {
      const frame = getBridgeFrame();
      if (!frame || !frame.contentWindow) { reject(new Error('no bridge')); return; }
      const id = 'mat-dbc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
      const origin = 'https://adelabdelrahman.github.io';
      let done = false;
      const timer = setTimeout(function () { finish(new Error('bridge timeout')); }, 15000);
      function onMsg(event) {
        if (event.origin !== origin) return;
        const data = event.data || {};
        if (data.id !== id) return;
        if (data.type === 'MAT_BRIDGE_RESPONSE') {
          if (data.status >= 200 && data.status < 300) { try { finish(null, JSON.parse(data.body)); } catch (e) { finish(e); } }
          else finish(new Error('HTTP ' + data.status));
        } else if (data.type === 'MAT_BRIDGE_ERROR') finish(new Error(data.error || 'bridge error'));
      }
      function finish(err, cfg) {
        if (done) return; done = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        if (err) reject(err); else resolve(cfg);
      }
      window.addEventListener('message', onMsg);
      function send() {
        try { frame.contentWindow.postMessage({ type: 'MAT_BRIDGE_REQUEST', id, url: FIREBASE_STATUS_URL, method: 'GET', headers: {}, body: null }, origin); }
        catch (e) { finish(e); }
      }
      if (frame.contentDocument && /bridge.html/i.test(frame.contentDocument.location ? '' : '')) { /* ignore */ }
      send();
      // retry shortly in case iframe was still loading
      setTimeout(function () { if (!done) send(); }, 1200);
    });
  }

  async function fetchStatusConfig() {
    // Prefer fresh bridge read so admin grant/revoke is reflected on every poll.
    try { return { cfg: await bridgeGetStatus(), source: 'hiddenBridge' }; } catch (e) {}
    const inj = readInjectedConfig();
    if (inj) return { cfg: inj, source: 'adelServerConfig' };
    try {
      const res = await fetch(FIREBASE_STATUS_URL, { cache: 'no-store' });
      if (res.ok) return { cfg: await res.json() || {}, source: 'fetch' };
    } catch (e) {}
    return { cfg: null, source: 'none' };
  }

  async function refreshPermission() {
    const got = await fetchStatusConfig();
    if (got.cfg) {
      // Strict: ONLY admins can grant access via drsBulkCloseUsers. No fallback fields.
      state.allowed = hasPermission(got.cfg, PERMISSION_FIELD);
      state.permLoaded = true;
      state.permSource = got.source;
    } else {
      state.permLoaded = false;
      state.allowed = false;
      state.permSource = 'none';
    }
    applyEntryVisibility();
    renderStatus();
  }

  function applyEntryVisibility() {
    const el = document.getElementById(ENTRY_ID);
    const folder = document.getElementById(FOLDER_ID);
    const show = !!(state.permLoaded && state.allowed);
    if (el) {
      el.style.display = show ? '' : 'none';
      el.setAttribute('aria-hidden', show ? 'false' : 'true');
      el.setAttribute('data-mat-permission-hidden', show ? 'false' : 'true');
    }
    if (folder) {
      folder.style.display = show ? '' : 'none';
      folder.setAttribute('data-mat-permission-empty', show ? 'false' : 'true');
    }
  }

  const FOLDER_ID = 'mat-drs-bulk-folder';
  const FOLDER_HEAD_ID = 'mat-drs-bulk-folder-head';
  const FOLDER_OPEN_KEY = 'mat_drs_bulk_folder_open_v1';

  function folderOpen() { try { return localStorage.getItem(FOLDER_OPEN_KEY) !== '0'; } catch (e) { return true; } }
  function setFolderOpen(v) { try { localStorage.setItem(FOLDER_OPEN_KEY, v ? '1' : '0'); } catch (e) {} }

  function ensureOwnFolder() {
    const ui = document.querySelector('#mat-v19-folder-ui') || document.querySelector('#mode-list');
    if (!ui) return null;
    let folder = document.getElementById(FOLDER_ID);
    if (folder && folder.parentElement) return folder.querySelector('.mat-v19-folder-body');

    folder = document.createElement('section');
    folder.id = FOLDER_ID;
    folder.className = 'mat-v19-folder';
    folder.setAttribute('data-folder', 'drs-bulk');

    const head = document.createElement('button');
    head.id = FOLDER_HEAD_ID;
    head.type = 'button';
    head.className = 'mat-v19-folder-head';
    head.tabIndex = 0;
    head.setAttribute('role', 'button');
    head.setAttribute('aria-expanded', folderOpen() ? 'true' : 'false');
    head.innerHTML =
      '<span class="mat-v19-folder-left"><span class="mat-v19-folder-mark"></span>' +
      '<span><strong>DRS / Bulk Close</strong><small>إضافة على DRS + Close + Return To Client</small></span></span>' +
      '<span class="mat-v19-folder-chevron">⌄</span>';

    const body = document.createElement('div');
    body.className = 'mat-v19-folder-body';
    body.setAttribute('data-body', 'drs-bulk');
    if (!folderOpen()) body.setAttribute('hidden', '');

    function toggle() {
      const open = head.getAttribute('aria-expanded') === 'false';
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) body.removeAttribute('hidden'); else body.setAttribute('hidden','');
      setFolderOpen(open);
    }
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); e.stopPropagation(); toggle(); } });

    folder.appendChild(head);
    folder.appendChild(body);

    const manifestFolder = ui.querySelector('.mat-v19-folder[data-folder="manifest"]');
    if (manifestFolder && manifestFolder.nextSibling) ui.insertBefore(folder, manifestFolder.nextSibling);
    else ui.appendChild(folder);
    return body;
  }

  function ensureEntry() {
    if (document.getElementById(ENTRY_ID)) { applyEntryVisibility(); return true; }
    const parent = ensureOwnFolder();
    if (!parent) return false;
    const el = document.createElement('div');
    el.id = ENTRY_ID;
    el.className = 'mode-btn';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.innerHTML = '<span style="display:flex;align-items:center"><span class="mw-entry-name">DRS + Bulk Close</span></span><span class="mat-v19-entry-tag">AUTO</span>';
    function activate() {
      if (!state.permLoaded || !state.allowed) { refreshPermission(); return; }
      openPanel();
    }
    el.addEventListener('click', function(e){ e.stopPropagation(); activate(); });
    el.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); e.stopPropagation(); activate(); } });
    parent.appendChild(el);
    applyEntryVisibility();
    return true;
  }

  function installWatcher() {
    ensureEntry();
    setInterval(function(){ try{ ensureEntry(); }catch(e){} }, 800);
    refreshPermission();
    setInterval(function(){ refreshPermission(); }, 3500);
  }

  function toast(msg, err) {
    const t = hostEl && hostEl.shadowRoot && hostEl.shadowRoot.getElementById('dbc-toast');
    if (!t) return;
    t.textContent = msg;
    t.style.background = err ? '#991b1b' : '#14532d';
    t.style.display = 'block';
    clearTimeout(t._h);
    t._h = setTimeout(() => { t.style.display = 'none'; }, 3200);
  }

  let hostEl = null;
  function $(id) { return hostEl && hostEl.shadowRoot ? hostEl.shadowRoot.getElementById(id) : null; }

  function openPanel() {
    if (!hostEl) buildUI();
    hostEl.style.display = 'block';
    renderStatus();
    renderLog();
  }
  function closePanel() { if (hostEl) hostEl.style.display = 'none'; }

  function setBusy(on, label) {
    state.running = !!on;
    const b = $('dbc-run');
    if (b) { b.disabled = !!on; b.textContent = on ? (label || 'جاري التنفيذ...') : 'تشغيل السير الكامل (DRS + Close + Bulk Close)'; }
    const s = $('dbc-stopnote');
    if (s) s.style.display = on ? 'block' : 'none';
  }

  function renderStatus() {
    const el = $('dbc-status');
    if (!el) return;
    const r = state.lastRun;
    if (!r) { el.innerHTML = '<span style="color:#64748b">جاهز.</span>'; return; }
    el.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <span class="dbc-pill">DRS: <b>${esc(r.drsId || '-')}</b></span>
        <span class="dbc-pill ok">أضيف للـ DRS: <b>${r.addedToDrs||0}</b></span>
        <span class="dbc-pill bad">فشل DRS: <b>${r.failedDrs||0}</b></span>
        <span class="dbc-pill ${r.closed?'ok':'warn'}">إغلاق DRS: <b>${r.closed?'تم':'لم يتم'}</b></span>
        <span class="dbc-pill ok">Bulk Close: <b>${r.bulkOk||0}</b></span>
        <span class="dbc-pill bad">فشل Bulk: <b>${r.bulkFail||0}</b></span>
      </div>`;
  }

  function renderLog() {
    const el = $('dbc-log');
    if (!el) return;
    el.innerHTML = state.log.slice(0, 200).map(r => `<div style="padding:3px 0;border-bottom:1px solid #f1f5f9;color:${r.type==='err'?'#b91c1c':r.type==='ok'?'#166534':'#334155'}"><span style="color:#94a3b8">${esc(r.at)}</span> — ${esc(r.msg)}</div>`).join('') || '<div style="color:#94a3b8">لا يوجد سجل بعد.</div>';
  }

  function buildUI() {
    hostEl = document.createElement('div');
    hostEl.id = 'mat-drs-bulk-close-host';
    hostEl.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:none;font-family:Tahoma,Arial,sans-serif;';
    const shadow = hostEl.attachShadow({mode:'open'});
    const saved = lsGet();
    shadow.innerHTML = `
      <style>
        .back{position:absolute;inset:0;background:rgba(2,6,23,.45);backdrop-filter:blur(2px);}
        .panel{position:absolute;top:28px;left:50%;transform:translateX(-50%);width:min(1180px,calc(100vw - 32px));max-height:calc(100vh - 56px);background:#f8fafc;border:1px solid #cbd5e1;border-radius:16px;box-shadow:0 24px 70px rgba(0,0,0,.35);display:flex;flex-direction:column;overflow:hidden;}
        .head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:linear-gradient(135deg,#0f172a,#1e3a5f 55%,#0f766e);color:#fff;}
        .title{font-weight:800;font-size:15px;letter-spacing:.2px;}
        .sub{font-size:11px;opacity:.9;margin-top:3px;}
        .body{padding:14px 16px;overflow:auto;flex:1;}
        .grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;}
        .field label{display:block;font-size:11px;color:#334155;margin-bottom:4px;font-weight:700;}
        .field input,.field select,.field textarea{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-size:12px;background:#fff;color:#0f172a;outline:none;}
        .field input:focus,.field select:focus,.field textarea:focus{border-color:#0f766e;box-shadow:0 0 0 3px rgba(15,118,110,.08);}
        .field textarea{min-height:180px;resize:vertical;font-family:Consolas,monospace;line-height:1.55;}
        .span2{grid-column:span 2;} .span4{grid-column:span 4;}
        .btn{border:0;border-radius:10px;padding:10px 14px;font-weight:700;cursor:pointer;font-size:12px;transition:.15s ease;}
        .btn:hover{transform:translateY(-1px);}
        .btn-primary{background:#0f766e;color:#fff;box-shadow:0 6px 16px rgba(15,118,110,.22);}
        .btn-ghost{background:#e2e8f0;color:#0f172a;}
        .btn:disabled{opacity:.6;cursor:not-allowed;transform:none;}
        .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
        .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:12px;}
        .dbc-pill{display:inline-flex;gap:6px;align-items:center;padding:6px 10px;border-radius:999px;background:#eef2ff;color:#1e3a8a;font-size:12px;font-weight:600;}
        .dbc-pill.ok{background:#ecfdf5;color:#166534;} .dbc-pill.bad{background:#fef2f2;color:#991b1b;} .dbc-pill.warn{background:#fffbeb;color:#92400e;}
        #dbc-log{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:10px;max-height:260px;overflow:auto;font-size:11px;line-height:1.7;}
        #dbc-toast{display:none;position:fixed;bottom:18px;left:18px;color:#fff;padding:10px 14px;border-radius:10px;font-size:12px;z-index:2147483647;box-shadow:0 8px 24px rgba(0,0,0,.25);}
        .matches{margin-top:6px;max-height:160px;overflow:auto;border:1px solid #e2e8f0;border-radius:10px;background:#fff;display:none;}
        .match{padding:8px 10px;cursor:pointer;border-bottom:1px solid #f1f5f9;font-size:12px;}
        .match:hover{background:#f0fdfa;}
        .muted{font-size:11px;color:#64748b;}
        .topnote{background:#ecfeff;border:1px solid #bae6fd;color:#155e75;border-radius:10px;padding:8px 10px;font-size:11px;margin-bottom:10px;}
      </style>
      <div class="back"></div>
      <div class="panel">
        <div class="head">
          <div>
            <div class="title">DRS / Bulk Close</div>
            <div class="sub">إضافة الشحنات للـ DRS (Cairo + Personal ثابتة) → حل المشاكل → Close DRS → Bulk Close #26</div>
          </div>
          <button id="dbc-close" class="btn btn-ghost">إغلاق</button>
        </div>
        <div class="body">
          <div class="topnote">التشغيل: اختر الكورير → الصق الشحنات → حدد تاريخ DRS + تاريخ/سبب الـ Bulk Close → اضغط تشغيل. (الصلاحية مطلوبة)</div>
          <div class="grid">
            <div class="field span2">
              <label>الكورير (اكتب الاسم ثم Enter/بحث)</label>
              <div class="row" style="gap:6px">
                <input id="dbc-courier-q" type="text" placeholder="اسم الكورير..." style="flex:1" value="${esc(saved.courierName||'')}" />
                <button id="dbc-courier-search" class="btn btn-ghost" style="padding:8px 10px">بحث</button>
              </div>
              <div id="dbc-courier-matches" class="matches"></div>
              <div class="muted" id="dbc-courier-picked">المختار: ${saved.courierId ? esc(saved.courierName)+' (#'+esc(saved.courierId)+')' : 'لم يتم الاختيار'}</div>
            </div>
            <div class="field">
              <label>تاريخ DRS</label>
              <input id="dbc-drs-date" type="datetime-local" value="${esc(saved.drsDate||'2026-12-20T09:00')}" />
            </div>
            <div class="field">
              <label>نوع DRS</label>
              <select id="dbc-drs-type">
                <option value="5" ${(String(saved.drsType||'5')==='5')?'selected':''}>5 - Out For Delivery With Courier</option>
                <option value="6" ${(String(saved.drsType||'5')==='6')?'selected':''}>6 - Forward to Courier</option>
                <option value="7" ${(String(saved.drsType||'5')==='7')?'selected':''}>7 - Out for Return To Client</option>
              </select>
            </div>

            <div class="field span2">
              <label>أرقام الشحنات (AWBs)</label>
              <textarea id="dbc-awbs" placeholder="الصق أرقام الشحنات هنا..."></textarea>
              <div class="muted" id="dbc-awb-count">0 شحنة</div>
            </div>
            <div class="field">
              <label>Bulk Close - تاريخ المحاولة</label>
              <input id="dbc-bulk-date" type="datetime-local" value="${esc(saved.bulkDate||nowLocalDT())}" />
            </div>
            <div class="field">
              <label>Bulk Close - السبب</label>
              <input id="dbc-bulk-reason" type="text" placeholder="مرتدات" value="${esc(saved.bulkReason||'مرتدات')}" />
              <div class="muted" style="margin-top:8px">ثابت: Cairo (1) / Personal (5) / الحالة 26 Return To Client</div>
            </div>

            <div class="field span4">
              <div class="row">
                <button id="dbc-run" class="btn btn-primary">تشغيل (DRS → Close → Bulk Close)</button>
                <button id="dbc-clear-log" class="btn btn-ghost">مسح السجل</button>
                <span id="dbc-stopnote" class="muted" style="display:none;color:#b45309">جاري التنفيذ... لا تغلق الصفحة.</span>
              </div>
            </div>

            <div class="field span4">
              <label>الملخص</label>
              <div id="dbc-status" class="card"></div>
            </div>
            <div class="field span4">
              <label>السجل</label>
              <div id="dbc-log"></div>
            </div>
          </div>
        </div>
      </div>
      <div id="dbc-toast"></div>
    `;
    shadow.querySelector('.back').addEventListener('click', closePanel);
    $('dbc-close').addEventListener('click', closePanel);
    $('dbc-clear-log').addEventListener('click', function(){ state.log=[]; renderLog(); });
    $('dbc-awbs').addEventListener('input', function(){ $('dbc-awb-count').textContent = parseAwbs($('dbc-awbs').value).length + ' شحنة'; persistForm(); });
    $('dbc-courier-search').addEventListener('click', searchCouriers);
    $('dbc-courier-q').addEventListener('keydown', function(e){ if(e.key==='Enter'){ e.preventDefault(); searchCouriers(); } });
    ['dbc-drs-date','dbc-drs-type','dbc-bulk-date','dbc-bulk-reason','dbc-courier-q'].forEach(id=>{ const el=$(id); if(el) el.addEventListener('change', persistForm); });
    $('dbc-run').addEventListener('click', runWorkflow);
    document.body.appendChild(hostEl);

    if (saved.courierId) { state.courierId = Number(saved.courierId); state.courierName = saved.courierName || ''; }
  }

  function persistForm() {
    const prev = lsGet();
    lsSet({
      courierId: state.courierId || prev.courierId || null,
      courierName: state.courierName || prev.courierName || '',
      drsDate: $('dbc-drs-date') ? $('dbc-drs-date').value : (prev.drsDate||''),
      drsType: $('dbc-drs-type') ? $('dbc-drs-type').value : (prev.drsType||'5'),
      bulkDate: $('dbc-bulk-date') ? $('dbc-bulk-date').value : (prev.bulkDate||''),
      bulkReason: $('dbc-bulk-reason') ? $('dbc-bulk-reason').value : (prev.bulkReason||'مرتدات'),
    });
  }

  async function searchCouriers() {
    const q = ($('dbc-courier-q').value||'').trim();
    if (!q) { toast('اكتب اسم الكورير أولاً', true); return; }
    try {
      const d = await postPage('SearchCouriers', { query: q, limit: 20 });
      const list = Array.isArray(d) ? d : (d && d.items) || [];
      state.courierMatches = list;
      const box = $('dbc-courier-matches');
      if (!list.length) { box.style.display='block'; box.innerHTML = '<div class="match" style="cursor:default;color:#991b1b">لا توجد نتائج</div>'; return; }
      box.style.display='block';
      box.innerHTML = list.map((c,i)=>`<div class="match" data-i="${i}">${esc(c.Name || c.name || '')} <span style="color:#64748b">(#${esc(c.Id ?? c.id)})</span></div>`).join('');
      box.querySelectorAll('.match[data-i]').forEach(el => el.addEventListener('click', function(){
        const c = state.courierMatches[Number(this.getAttribute('data-i'))];
        if (!c) return;
        state.courierId = Number(c.Id ?? c.id);
        state.courierName = String(c.Name || c.name || '');
        $('dbc-courier-picked').textContent = 'المختار: ' + state.courierName + ' (#' + state.courierId + ')';
        $('dbc-courier-q').value = state.courierName;
        box.style.display='none';
        persistForm();
      }));
      if (list.length === 1) {
        const c = list[0]; state.courierId = Number(c.Id ?? c.id); state.courierName = String(c.Name||c.name||'');
        $('dbc-courier-picked').textContent = 'المختار: ' + state.courierName + ' (#' + state.courierId + ')';
        $('dbc-courier-q').value = state.courierName; persistForm();
      }
    } catch (e) {
      toast('فشل البحث عن الكورير: ' + (e.message||e), true);
    }
  }
  /* ----------------------- workflow helpers ----------------------- */

  function getPodRow(r) { return r && (r.row || (r.rows && r.rows[0])) || null; }
  function parseBillDate(v) { if (!v) return null; const m=/\/Date\((\d+)/.exec(String(v)); if(m) return new Date(Number(m[1])); const d=new Date(v); return isNaN(d.getTime())?null:d; }
  function fmtDateTime(d, timePart) {
    const hhmm = timePart || (pad(d.getHours())+':'+pad(d.getMinutes()));
    return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+hhmm;
  }
  function holidaysSet() {
    return new Set(["29/1/2026","7/1/2026","20/3/2026","21/3/2026","22/3/2026","13/4/2026","25/4/2026","7/5/2026","25/5/2026","26/5/2026","27/5/2026","28/5/2026","29/5/2026","30/5/2026","18/6/2026","2/7/2026","23/7/2026","27/8/2026"]);
  }
  function isHol(d, hol) { return hol.has(d.getDate()+'/'+(d.getMonth()+1)+'/'+d.getFullYear()); }
  function returnsPodDate(billMs) {
    const hol = holidaysSet();
    const now = new Date(); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const bd = parseBillDate(billMs);
    let target;
    if (!bd) target = new Date(today);
    else { target = new Date(bd.getFullYear(), bd.getMonth(), bd.getDate()); target.setDate(target.getDate()+14); if (target>today) target=new Date(today); }
    while (target.getDay()===5 || isHol(target, hol)) target.setDate(target.getDate()-1);
    return target;
  }
  function parseRange(msg) {
    const m = /(\d{4})-(\d{2})-(\d{2})[\s\S]{0,40}?(\d{4})-(\d{2})-(\d{2})/.exec(String(msg||''));
    if (!m) return null;
    const a = new Date(+m[1], +m[2]-1, +m[3]); const b = new Date(+m[4], +m[5]-1, +m[6]);
    return a<=b ? {start:a,end:b} : {start:b,end:a};
  }
  function safeTimeFor(d, wanted) {
    const now=new Date();
    const same = d.getFullYear()===now.getFullYear() && d.getMonth()===now.getMonth() && d.getDate()===now.getDate();
    if (!same) return wanted;
    const hm = pad(now.getHours())+':'+pad(now.getMinutes());
    return wanted > hm ? hm : wanted;
  }

  async function convertOfdTo28(row, awb) {
    const hol = holidaysSet();
    const preferred = returnsPodDate(row && row.billDate || null);
    const tried = {};
    const tryDate = async (dt) => {
      if (tried[dt]) return {ok:false,skip:true};
      tried[dt]=true;
      const j = await podPost('updateStatus', {
        ID: row.ID, StatusID: String(STATUS_REATTEMPT), Rec_Name:'', Rec_RelationID:'1', Receiver_IDNo:'', Rec_Department:'', Rec_Phone:'', Rec_DateTime: dt
      });
      if (j && j.ok) return {ok:true, dt};
      return {ok:false, msg:(j && (j.message||j.error)) || 'failed'};
    };
    let r = await tryDate(fmtDateTime(preferred, safeTimeFor(preferred,'09:00')));
    if (r.ok) return {ok:true, date:r.dt};
    const range = parseRange(r.msg||'');
    if (range) {
      const cands=[]; for (let d=new Date(range.end),n=0; d>=range.start && n<40; d.setDate(d.getDate()-1), n++) cands.push(new Date(d));
      const good=cands.filter(x=>x.getDay()!==5 && !isHol(x,hol)); const bad=cands.filter(x=>x.getDay()===5 || isHol(x,hol));
      for (const d of good.concat(bad)) { const rr = await tryDate(fmtDateTime(d, safeTimeFor(d,'09:00'))); if (rr.ok) return {ok:true,date:rr.dt,adjusted:true}; }
    }
    const now=new Date(); const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    for (let i=0;i<=20;i++){ const d=new Date(today); d.setDate(d.getDate()-i); if(d.getDay()===5||isHol(d,hol)) continue; const rr=await tryDate(fmtDateTime(d,safeTimeFor(d,'09:00'))); if(rr.ok) return {ok:true,date:rr.dt,adjusted:true}; }
    return {ok:false, msg:r.msg||'تعذر تحويل الحالة إلى 28'};
  }
  async function trackAwb(awb) {
    const j = await mfGet('track', { awb });
    const t = j.track || {};
    const open = (t.manifests||[]).filter(m => m.line && m.line.open).map(m => ({
      mid: m.manifest.id, number: m.manifest.number,
      from: m.manifest.from, to: m.manifest.to,
      toLoc: m.manifest.toLoc, toSec: m.manifest.toSec,
      fromLoc: m.manifest.fromLoc, fromSec: m.manifest.fromSec,
      status: m.manifest.status, statusCode: m.manifest.statusCode
    }));
    return { loc:t.location, sec:t.section, locId:t.locationId, secId:t.sectionId, manifestStatus:t.manifestStatus, open };
  }

  async function receiveOne(mid, awb) {
    const j = await mfPost('receive', { id: mid, awb, condition:'OK', note:'', clientRef: uid(), typed:false, lite:true });
    return { ok: !!(j && j.ok), msg: (j && (j.message||j.error)) || '', j };
  }

  async function ensureReceivedToMohandessin(awb) {
    // Try to resolve "in transit on transfer" by receiving open manifest(s).
    let tr = await trackAwb(awb);
    let guard = 0;
    while (guard++ < 6) {
      const open = tr.open || [];
      if (!open.length) return { ok:false, reason:'لا يوجد منافيست مفتوح', track:tr };
      const m = open[0];
      let rec = await receiveOne(m.mid, awb);
      if (!rec.ok && /not open for receiving/i.test(rec.msg||'')) {
        const ro = await mfPost('reopen', { id: m.mid, reason: 'إعادة فتح لاستلام شحنة لإضافتها إلى DRS (MAT Tool)' });
        log('Reopen ' + m.number + ': ' + ((ro&&ro.ok)?'تم':'فشل - '+((ro&&(ro.message||ro.error))||'')), (ro&&ro.ok)?'ok':'err');
        if (ro && ro.ok) rec = await receiveOne(m.mid, awb);
      }
      if (!rec.ok) return { ok:false, reason:'فشل استلام من '+m.number+': '+rec.msg, track:tr, manifest:m.number };
      log(awb + ' تم استلامه من ' + m.number, 'ok');
      tr = await trackAwb(awb);
      // if now at Mohandessin main, done
      if (String(tr.loc||'').indexOf('المهندسين') >= 0) return { ok:true, track:tr, manifest:m.number };
      // received at another branch -> transfer back to Mohandessin (loc 1 sec 1) then receive
      const fromLoc = tr.locId || m.toLoc;
      const fromSec = tr.secId || m.toSec || 1;
      if (!fromLoc) return { ok:false, reason:'تم الاستلام لكن موقع الشحنة غير معروف للإرجاع', track:tr };
      const c = await mfPost('create', { fromLoc, fromSec, toLoc:1, toSec:1, type:2, toUserId:'', notes:'إرجاع للمهندسين لإضافة الشحنة إلى DRS (MAT Tool)' });
      const h = c && c.manifest && c.manifest.header;
      if (!c || !c.ok || !h) return { ok:false, reason:'فشل إنشاء منافيست إرجاع: '+((c&&(c.message||c.error))||'') , track:tr };
      const a = await mfPost('add', { id: h.id, awbs: awb, move:false });
      const added = a && (a.added||[]).map(x=>String(x.billId||x));
      if (!a || !a.ok || !added.includes(awb)) { try { await mfPost('cancel',{id:h.id, reason:'فشل إضافة'}); } catch(e){} return { ok:false, reason:'فشل إضافة الشحنة لمنفيست الإرجاع '+h.number+': '+((a&&(a.message||(a.errors&&a.errors[0]&&a.errors[0].message)))||''), track:tr }; }
      const d = await mfPost('dispatch', { id: h.id });
      if (!d || !d.ok) return { ok:false, reason:'فشل إرسال منافيست الإرجاع '+h.number+': '+((d&&(d.message||d.error))||''), track:tr };
      const rec2 = await receiveOne(h.id, awb);
      if (!rec2.ok) return { ok:false, reason:'فشل استلام منافيست الإرجاع '+h.number+': '+rec2.msg, track:tr };
      log(awb + ' تم إرجاعه للمهندسين عبر ' + h.number, 'ok');
      tr = await trackAwb(awb);
      if (String(tr.loc||'').indexOf('المهندسين') >= 0) return { ok:true, track:tr, manifest:h.number };
      // loop in case still in transit oddly
    }
    return { ok:false, reason:'تجاوز حد محاولات معالجة المنفيست', track: await trackAwb(awb) };
  }

  async function addOneToDrs(awb, drsId, header) {
    const res = await fetch(ORIGIN + DRS_PAGE + 'ProcessBulkScan', {
      method:'POST', credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json; charset=utf-8','X-Requested-With':'XMLHttpRequest'},
      body: JSON.stringify({ header, rawInput: awb, drsId })
    });
    const text = await res.text();
    let j=null; try{ j=JSON.parse(text); }catch(e){}
    const d = j && (j.d || j);
    if (res.status === 200 && d) {
      const added = (d.AddedRows||[]).map(x=>String(x.BillId));
      const errs = (d.Errors||[]).map(e=>e.Message||e.message||JSON.stringify(e));
      const blocked = (d.BlockedByOpenDrs||[]);
      if (added.includes(awb)) return { ok:true };
      if (blocked.length) return { ok:false, type:'blocked_open_drs', msg: JSON.stringify(blocked).slice(0,300) };
      if (errs.length) return { ok:false, type:'error', msg: errs.join(' | ') };
      return { ok:false, type:'noadd', msg: d.Message || 'لم تتم الإضافة' };
    }
    const msg = (d && (d.Message||d.message)) || text.slice(0,300);
    return { ok:false, type:'http_'+res.status, msg };
  }
  async function runWorkflow() {
    if (state.running) return;
    const awbs = parseAwbs($('dbc-awbs').value);
    const drsDate = ($('dbc-drs-date').value || '').trim();
    const drsTypeId = Number($('dbc-drs-type').value || DRS_TYPE_OFD);
    const bulkDate = ($('dbc-bulk-date').value || '').trim();
    const bulkReason = ($('dbc-bulk-reason').value || '').trim();

    if (!state.courierId) { toast('اختر الكورير أولاً (اكتب الاسم واضغط بحث ثم اختر).', true); return; }
    if (!drsDate) { toast('حدد تاريخ الـ DRS.', true); return; }
    if (!awbs.length) { toast('الصق أرقام الشحنات أولاً.', true); return; }
    if (!bulkDate) { toast('حدد تاريخ محاولة Bulk Close.', true); return; }
    if (!bulkReason) { toast('اكتب سبب Bulk Close.', true); return; }

    persistForm();
    state.log = [];
    state.lastRun = { drsId:null, addedToDrs:0, failedDrs:0, closed:false, bulkOk:0, bulkFail:0, total:awbs.length, errors:[] };
    renderLog(); renderStatus();
    setBusy(true, 'جاري التنفيذ...');

    const header = { CourierId: state.courierId, DestinationId: DEST_CAIRO, ShipmentTypeId: SHIPMENT_PERSONAL, DrsTypeId: drsTypeId, Notes: '', DrsDate: drsDate };
    log('بدء التشغيل: ' + awbs.length + ' شحنة | الكورير: ' + state.courierName + ' (#' + state.courierId + ') | تاريخ DRS: ' + drsDate, 'info');

    try {
      // 1) Scan PODs
      log('فحص حالات الشحنات...', 'info');
      const scan = [];
      let idx = 0;
      const workers = Array.from({length: Math.min(12, awbs.length)}, async () => {
        while (idx < awbs.length) {
          const awb = awbs[idx++];
          try {
            const j = await podGet('search', { awb });
            const row = getPodRow(j);
            const bill = j && j.bill || {};
            scan.push({ awb, ok: !!j && j.ok !== false, status: row ? Number(row.StatusID) : null, name: row ? (row.StatusName||'') : (bill.StatusName||''), id: row ? row.ID : null, billDate: bill.BillDate || null, row });
          } catch (e) {
            scan.push({ awb, ok:false, err: String(e&&e.message||e) });
          }
        }
      });
      await Promise.all(workers);
      const scanByAwb = new Map(scan.map(x=>[x.awb,x]));
      const ofd = scan.filter(x=>x.status===STATUS_OFD && x.id);
      log('تم الفحص. OFD=' + ofd.length + ' | بدون POD row=' + scan.filter(x=>x.status==null).length, 'info');

      // 2) Convert OFD -> 28
      for (let i=0;i<ofd.length;i++) {
        const it = ofd[i];
        try {
          const r = await convertOfdTo28(it.row || {ID:it.id, billDate:it.billDate}, it.awb);
          if (r.ok) { log('OFD→28: ' + it.awb + ' (' + r.date + ')', 'ok'); it.status = STATUS_REATTEMPT; }
          else { log('فشل تحويل OFD→28: ' + it.awb + ' — ' + (r.msg||''), 'err'); state.lastRun.errors.push({awb:it.awb, stage:'convert_ofd', msg:r.msg||''}); }
        } catch(e) { log('خطأ تحويل OFD→28: ' + it.awb + ' — ' + (e.message||e), 'err'); state.lastRun.errors.push({awb:it.awb, stage:'convert_ofd', msg:String(e.message||e)}); }
      }

      // 3) Create DRS with first AWB
      let drsId = null;
      let drsNumber = null;
      let starter = null;
      for (const awb of awbs) {
        const s = scanByAwb.get(awb);
        // prefer non-OFD originally? but we converted; just try in order
        try {
          const res = await fetch(ORIGIN + DRS_PAGE + 'ProcessBulkScan', {
            method:'POST', credentials:'same-origin', cache:'no-store',
            headers:{'Content-Type':'application/json; charset=utf-8','X-Requested-With':'XMLHttpRequest'},
            body: JSON.stringify({ header, rawInput: awb, drsId: null })
          });
          const text = await res.text(); let j=null; try{ j=JSON.parse(text); }catch(e){}
          const d = j && (j.d||j);
          if (d && d.DrsId && (d.AddedRows||[]).length) {
            drsId = d.DrsId; drsNumber = d.DrsNumber || null; starter = awb;
            state.lastRun.drsId = drsId;
            log('تم إنشاء DRS #' + drsId + (drsNumber? ' ('+drsNumber+')':'') + ' وأول شحنة: ' + awb, 'ok');
            break;
          } else {
            const msg = (d && (d.Message|| (d.Errors||[]).map(x=>x.Message).join(' | '))) || text.slice(0,250);
            // if blocked by open DRS, stop
            if (/open\s+drs/i.test(String(msg)) || /DRS مفتوح/i.test(String(msg))) {
              throw new Error('لا يمكن إنشاء DRS: ' + msg);
            }
            log('لم تصلح كبداية DRS: ' + awb + ' — ' + msg, 'err');
            // continue to next awb as starter
          }
        } catch(e) {
          if (/لا يمكن إنشاء DRS/.test(String(e.message||e))) throw e;
          log('خطأ محاولة إنشاء DRS بـ ' + awb + ': ' + (e.message||e), 'err');
        }
      }
      if (!drsId) throw new Error('فشل إنشاء DRS (لم تُقبل أي شحنة كبداية).');

      // 4) Add remaining
      state.lastRun.addedToDrs = 1; // starter
      const remaining = awbs.filter(a => a !== starter);
      for (let i=0; i<remaining.length; i++) {
        const awb = remaining[i];
        let r = await addOneToDrs(awb, drsId, header);
        if (r.ok) { state.lastRun.addedToDrs++; }
        else {
          const msg = String(r.msg||'');
          // try to solve manifest-in-transit issue
          if (/في الطريق على التحويل|in\s*transit|Manifest is not open/i.test(msg) || /التحويل/i.test(msg)) {
            log(awb + ' يحتاج معالجة منافيست: ' + msg.slice(0,120), 'info');
            try {
              const fix = await ensureReceivedToMohandessin(awb);
              if (fix.ok) {
                const r2 = await addOneToDrs(awb, drsId, header);
                if (r2.ok) { state.lastRun.addedToDrs++; log(awb + ' تمت إضافته بعد معالجة المنفيست', 'ok'); r = r2; }
                else { state.lastRun.failedDrs++; state.lastRun.errors.push({awb, stage:'add_after_manifest_fix', msg:r2.msg||''}); log(awb + ' فشل بعد معالجة المنفيست: ' + (r2.msg||''), 'err'); continue; }
              } else {
                state.lastRun.failedDrs++; state.lastRun.errors.push({awb, stage:'manifest_fix', msg:fix.reason||''}); log(awb + ' فشل حل المنفيست: ' + (fix.reason||''), 'err'); continue;
              }
            } catch(e) {
              state.lastRun.failedDrs++; state.lastRun.errors.push({awb, stage:'manifest_fix', msg:String(e.message||e)}); log(awb + ' خطأ حل المنفيست: ' + (e.message||e), 'err'); continue;
            }
          } else {
            state.lastRun.failedDrs++; state.lastRun.errors.push({awb, stage:'add_drs', msg});
            log(awb + ' فشل إضافة للـ DRS: ' + msg.slice(0,180), 'err');
          }
        }
        if ((i+1) % 25 === 0) { renderStatus(); await sleep(50); }
      }
      log('انتهت إضافة DRS. تمت الإضافة: ' + state.lastRun.addedToDrs + ' / فشل: ' + state.lastRun.failedDrs, 'info');
      renderStatus();

      // 5) Verify LoadDrs
      try {
        const drs = await postPage('LoadDrs', { drsId });
        const ships = (drs && drs.Shipments) || [];
        log('تحقق LoadDrs: عدد الشحنات على DRS #' + drsId + ' = ' + ships.length, 'info');
        state.lastRun.drsCount = ships.length;
      } catch(e) { log('تعذر التحقق من LoadDrs: ' + (e.message||e), 'err'); }

      // 6) Close DRS
      try {
        const closed = await postPage('CloseDrs', { drsId });
        // CloseDrs may return object or bool
        const okClose = closed === true || (closed && closed.ok !== false && closed.Success !== false);
        state.lastRun.closed = !!okClose;
        log(okClose ? ('تم إغلاق DRS #' + drsId) : ('فشل/استجابة غير واضحة عند إغلاق DRS: ' + JSON.stringify(closed).slice(0,200)), okClose?'ok':'err');
      } catch(e) {
        state.lastRun.closed = false;
        log('فشل إغلاق DRS #' + drsId + ': ' + (e.message||e), 'err');
      }
      renderStatus();

      // 7) Bulk Close
      log('بدء Bulk Close (Return To Client / 26) للتاريخ ' + bulkDate + ' السبب: ' + bulkReason, 'info');
      try {
        const preview = await bulkApi('preview', { statusId: STATUS_RETURN_TO_CLIENT, billIds: awbs, attemptDate: bulkDate });
        if (!preview || !preview.ok) throw new Error((preview && preview.message) || 'فشل فحص Bulk Close');
        const rows = preview.rows || [];
        const ready = rows.filter(r => r.Verdict === 'ready' || r.Verdict === 'billonly');
        const blocked = rows.filter(r => !(r.Verdict === 'ready' || r.Verdict === 'billonly'));
        log('Bulk preview: ready=' + ready.length + ' blocked=' + blocked.length + ' total=' + rows.length, blocked.length?'err':'info');
        if (blocked.length) {
          blocked.slice(0,20).forEach(b => log('Bulk blocked: ' + b.Bill_ID + ' — ' + b.Verdict + ' — ' + (b.Reason||''), 'err'));
          state.lastRun.bulkFail = blocked.length;
          state.lastRun.errors.push(...blocked.map(b=>({awb:String(b.Bill_ID||''), stage:'bulk_preview', msg: b.Verdict + ': ' + (b.Reason||'')})) );
        }
        if (ready.length) {
          const batchGuid = (crypto.randomUUID ? crypto.randomUUID() : uid());
          const apply = await bulkApi('apply', { batchGuid, statusId: STATUS_RETURN_TO_CLIENT, billIds: ready.map(r=>r.Bill_ID), note: bulkReason, attemptDate: bulkDate });
          if (apply && apply.ok) {
            state.lastRun.bulkOk = ready.length;
            state.lastRun.bulkBatchId = apply.batchId || (apply.batch && apply.batch.BatchID) || null;
            log('تم Bulk Close بنجاح. Batch #' + (state.lastRun.bulkBatchId||'?') + ' | تم: ' + ready.length, 'ok');
          } else {
            state.lastRun.bulkFail = (state.lastRun.bulkFail||0) + ready.length;
            log('فشل Bulk Close apply: ' + ((apply&&apply.message)||'خطأ غير معروف'), 'err');
          }
        } else {
          log('لا توجد شحنات جاهزة للتنفيذ في Bulk Close.', 'err');
        }
      } catch(e) {
        log('خطأ Bulk Close: ' + (e.message||e), 'err');
        state.lastRun.errors.push({awb:'', stage:'bulk_close', msg:String(e.message||e)});
      }

      renderStatus();
      log('اكتمل السير. DRS #' + drsId + ' | أضيف: ' + state.lastRun.addedToDrs + '/' + awbs.length + ' | Bulk OK: ' + (state.lastRun.bulkOk||0), 'ok');
      toast('اكتمل السير. راجع الملخص والسجل.');
    } catch (e) {
      log('خطأ عام: ' + (e.message||e), 'err');
      toast('فشل: ' + (e.message||e), true);
      renderStatus();
    } finally {
      setBusy(false);
      renderStatus();
    }
  }

  window.__MAT_DRS_BULK_CLOSE__ = {
    version: '1.0.4',
    name: MODULE_NAME,
    permissionField: PERMISSION_FIELD,
    open: openPanel,
    refreshPermission,
    debug: async function () {
      await refreshPermission();
      return {
        device: mwDeviceId(), user: mwUserName(),
        allowed: state.allowed, loaded: state.permLoaded, source: state.permSource,
        hasBridge: !!window.__MAT_HIDDEN_BRIDGE,
        hasInjected: !!readInjectedConfig(),
        entry: !!document.getElementById(ENTRY_ID)
      };
    }
  };

  installWatcher();
  console.info('[MAT Tool] DRS + Bulk Close worker module installed (permission: ' + PERMISSION_FIELD + ').');
})();
