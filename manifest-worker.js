/* MAT Tool — Manifest Worker module (ملف منفصل عن core.js)
 * يُحمَّل بعد core.js من mat-hidden-launcher.js، ولا يمسّ أي وحدة قديمة:
 * لا يغيّر window.fetch ولا adelMode ولا AP ولا أي دالة من دوال MAT Tool.
 * الصلاحية: حقل manifestBuilderUsers في Firebase systemStatus (يُتحكَّم فيه من admin/index).
 * يُعدَّل الاسم من MODULE_NAME أدناه.
 */
(function () {
  'use strict';
  if (window.__MAT_MANIFEST_WORKER_V1__) return;
  window.__MAT_MANIFEST_WORKER_V1__ = true;

  /* ======================== إعدادات سهلة التعديل ======================== */

  const MODULE_NAME = 'Manifest Worker';
  const MODULE_TAG = 'AUTO';

  const PERMISSION_FIELD = 'manifestBuilderUsers';
  const SMART_PERMISSION_FIELD = 'smartSearchUsers';
  const FIREBASE_STATUS_URL = 'https://matrix-tool-admin-default-rtdb.firebaseio.com/systemStatus.json';
  const ENTRY_ID = 'mat-manifest-worker-entry';

  // الحالات التي تُحوَّل إلى 28 قبل إضافتها إلى المانيفست
  const CHANGE_TO_28 = new Set([5, 30, 39, 84, 85, 88]);
  const LEAVE_STATUSES = new Set([6, 26]); // حالات نهائية تُترك كما هي (مسلّمة بحالة جيدة / إعادة إلى العميل)
  const TARGET_STATUS = 28;

  const MANIFEST_PATH = '/Pages/Courier/Transfer/ManifestApi.ashx';
  const POD_PATH = '/Pages/Courier/DRS/PodApi.ashx';
  const ORIGIN = location.origin;
  const MAX_LOGS = 25;

  const LS_LOGS = 'matmw_logs_v1';
  const LS_LAST = 'matmw_last_v1';
  const LS_GEOM = 'matmw_geom_v2';
  const LS_MISROUTES = 'matmw_misroutes_v1';
  const LS_SMART = 'matmw_smart_v1';

  /* ============================== تخزين ================================ */

  function lsGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {}
  }

  /* ================================ API ================================ */

  function networkError() {
    return new Error('تعذّر الاتصال بالخادم — تأكد من اتصالك بشبكة الشركة.');
  }

  async function readJson(res) {
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (e) {}
    if (!json) {
      throw new Error('انتهت الجلسة أو يلزم تسجيل الدخول — حدّث الصفحة.');
    }
    if (!res.ok || json.ok === false) {
      throw new Error(json.message || 'فشل الطلب (' + res.status + ')');
    }
    return json;
  }

  function qs(action, query) {
    const p = new URLSearchParams({ action: action });
    if (query) {
      for (const k in query) {
        if (query[k] !== undefined && query[k] !== null) p.set(k, query[k]);
      }
    }
    return p.toString();
  }

  async function mf(action, body, query) {
    let res;
    const opt = {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json, text/plain, */*' },
    };
    if (body) {
      opt.method = 'POST';
      opt.headers['content-type'] = 'application/json';
      opt.headers['X-Manifest-Request'] = '1';
      opt.body = JSON.stringify(body);
    }
    try {
      res = await fetch(ORIGIN + MANIFEST_PATH + '?' + qs(action, query), opt);
    } catch (e) {
      throw networkError();
    }
    return readJson(res);
  }

  async function podApi(action, body, query) {
    let res;
    const opt = {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json, text/plain, */*' },
    };
    if (body) {
      opt.method = 'POST';
      opt.headers['content-type'] = 'application/json';
      opt.headers['X-POD-Request'] = '1';
      opt.body = JSON.stringify(body);
    }
    try {
      res = await fetch(ORIGIN + POD_PATH + '?' + qs(action, query), opt);
    } catch (e) {
      throw networkError();
    }
    return readJson(res);
  }

  /* ============================ كاش ومساعدات =========================== */

  let _init = null;
  let _initAt = 0;
  let _statuses = null;
  let _statusesAt = 0;
  const CACHE_MS = 5 * 60 * 1000;

  async function getInit(force) {
    if (!force && _init && Date.now() - _initAt < CACHE_MS) return _init;
    _init = await mf('init');
    _initAt = Date.now();
    return _init;
  }

  async function getStatuses(force) {
    if (!force && _statuses && Date.now() - _statusesAt < CACHE_MS) return _statuses;
    const r = await podApi('statuses');
    _statuses = r.statuses || [];
    _statusesAt = Date.now();
    return _statuses;
  }

  const uid = function () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  };

  function locName(init, id) {
    const l = (init.locations || []).find(function (x) { return x.id === Number(id); });
    return l ? l.name : '#' + id;
  }
  function secName(init, id) {
    const s = (init.sectionNames || []).find(function (x) { return x.id === Number(id); });
    return s ? s.name : '#' + id;
  }
  function secIdByName(init, name) {
    const s = (init.sectionNames || []).find(function (x) { return x.name === name; });
    return s ? s.id : null;
  }
  function normName(v) {
    return String(v || '').normalize('NFKC').toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim();
  }
  function locIdByName(init, name) {
    var n = normName(name).replace(/^فرع\s*/, '');
    if (!n) return null;
    var found = (init.locations || []).find(function (x) {
      return normName(x.name).replace(/^فرع\s*/, '') === n;
    });
    return found ? found.id : null;
  }
  function canResolve(init) {
    return !!(init && init.perms && init.perms.CanResolve);
  }

  function statusName(id) {
    const s = (_statuses || []).find(function (x) { return Number(x.StatusID) === Number(id); });
    return s ? s.StatusName : '#' + id;
  }
  function timeHM() {
    const d = new Date();
    const p = function (n) { return String(n).padStart(2, '0'); };
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function parseAwbs(v) {
    const m = String(v || '').match(/[0-9]{6,15}/g) || [];
    return Array.from(new Set(m));
  }

  /* ============================== المانيفست ============================= */

  async function track(awb) {
    return (await mf('track', null, { awb: awb })).track;
  }

  function openLines(t) {
    return (t.manifests || []).filter(function (m) {
      return m.line && m.line.open && !m.line.received;
    });
  }
  function findTransit(t) {
    return openLines(t).find(function (m) {
      return ['IN_TRANSIT', 'PENDING', 'PARTIAL'].indexOf(m.manifest.statusCode) >= 0;
    });
  }
  function findOtherDrafts(t, excludeId) {
    return openLines(t).filter(function (m) {
      return m.manifest.statusCode === 'DRAFT' && m.manifest.id !== excludeId;
    });
  }

  async function podSearch(awb) {
    const r = await podApi('search', null, { awb: awb });
    const rows = (r.rows || []).slice().sort(function (a, b) { return b.ID - a.ID; });
    const row = rows.find(function (x) { return x.Editable; }) || rows[0] || null;
    return { bill: r.bill || null, rows: rows, row: row };
  }

  function parseAnyDate(v) {
    if (!v) return null;
    if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
    const str = String(v).trim();
    const mNet = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(str);
    if (mNet) {
      const dNet = new Date(parseInt(mNet[1], 10));
      return isNaN(dNet.getTime()) ? null : dNet;
    }
    // صيغة النظام المحلية dd-MM-yyyy (كما في صفحة POD) — لا نتركها لاجتهاد JS الذي يقرأها شهر-يوم.
    const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i.exec(str);
    if (m) {
      let hh = m[4] ? parseInt(m[4], 10) : 0;
      const ap = m[7] ? m[7].toUpperCase() : null;
      if (ap === 'PM' && hh < 12) hh += 12;
      if (ap === 'AM' && hh === 12) hh = 0;
      const d = new Date(
        parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10),
        hh, m[5] ? parseInt(m[5], 10) : 0, m[6] ? parseInt(m[6], 10) : 0
      );
      return isNaN(d.getTime()) ? null : d;
    }
    const d2 = new Date(str);
    return isNaN(d2.getTime()) ? null : d2;
  }

  function toLocalInput(v) {
    if (!v) return '';
    const d = parseAnyDate(v);
    if (!d) return '';
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  async function updatePodStatus(row, statusId, personalId, recDateTime) {
    return podApi('updateStatus', {
      ID: row.ID,
      StatusID: String(statusId),
      Rec_Name: row.Rec_Name || '',
      Rec_RelationID: personalId != null && personalId !== '' ? String(personalId) : (row.Rec_RelationID || ''),
      Receiver_IDNo: row.Receiver_IDNo || '',
      Rec_Department: row.Rec_Department || '',
      Rec_Phone: row.Rec_Phone || '',
      Rec_DateTime: recDateTime || toLocalInput(row.Rec_DateTime),
    });
  }

  // نفس منطق وضع المرتجعات في المات-تول بالحرف:
  // BillDate + 14 يومًا، وبحد أقصى اليوم نفسه، ثم التراجع متخطيًا الجمعة والإجازات.
  function getHolidays() {
    try {
      if (window.adelServerConfig && Array.isArray(window.adelServerConfig.hols)) {
        return window.adelServerConfig.hols;
      }
    } catch (e) {}
    return (permState && permState.holidays) || [];
  }

  function isHolidayDate(d, hols) {
    if (!hols || !hols.length) return false;
    const dd = d.getDate(), mm = d.getMonth() + 1, yy = d.getFullYear();
    const s1 = dd + '/' + mm;
    const s2 = (dd < 10 ? '0' + dd : dd) + '/' + (mm < 10 ? '0' + mm : mm);
    return hols.some(function (h) {
      const x = String(h).trim();
      return x === s1 || x === s2 || x === s1 + '/' + yy || x === s2 + '/' + yy;
    });
  }

  function returnsPodDate(billDateStr, holidays) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const bd = billDateStr ? parseAnyDate(billDateStr) : null;
    let target;
    if (!bd || isNaN(bd.getTime())) {
      target = new Date(today);
    } else {
      target = new Date(bd.getFullYear(), bd.getMonth(), bd.getDate());
      target.setDate(target.getDate() + 14);
      if (target > today) target = new Date(today);
    }
    while (target.getDay() === 5 || isHolidayDate(target, holidays)) {
      target.setDate(target.getDate() - 1);
    }
    return target;
  }

  function podTimePart(row) {
    const existing = toLocalInput(row.Rec_DateTime);
    return existing && existing.length >= 16 ? existing.slice(11, 16) : '09:00';
  }

  function fmtPodDateTime(d, timePart) {
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + timePart;
  }

  // لو التاريخ هو النهاردة، منسيبش وقت في المستقبل (السيرفر بيرفضه).
  function safeTimeFor(d, timePart) {
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (!sameDay) return timePart;
    const p = function (n) { return String(n).padStart(2, '0'); };
    const nowHM = p(now.getHours()) + ':' + p(now.getMinutes());
    return timePart > nowHM ? nowHM : timePart;
  }

  function podRecDateTime(podResult, row) {
    const billDate = podResult && podResult.bill ? podResult.bill.BillDate : null;
    return fmtPodDateTime(returnsPodDate(billDate, getHolidays()), podTimePart(row));
  }

  // النطاق المسموح من رسالة السيرفر: "يجب أن يكون بين: 2026-11-08 و 2026-11-22"
  function parseAllowedRange(msg) {
    const m = /(\d{4})-(\d{2})-(\d{2})[\s\S]{0,30}?(\d{4})-(\d{2})-(\d{2})/.exec(String(msg || ''));
    if (!m) return null;
    const a = new Date(+m[1], +m[2] - 1, +m[3]);
    const b = new Date(+m[4], +m[5] - 1, +m[6]);
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
    return a <= b ? { start: a, end: b } : { start: b, end: a };
  }

  // تحديث الحالة مع ضبط التاريخ تلقائيًا: تاريخ المرتجعات أولًا،
  // ولو السيرفر رفضه نختار أقرب تاريخ مسموح (من رسالته نفسها) ونعيد المحاولة.
  async function updatePodStatusSmart(row, statusId, personalId, preferredDate) {
    const timePart = podTimePart(row);
    const now = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    const nowHM = pad(now.getHours()) + ':' + pad(now.getMinutes());
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const first = preferredDate || fmtPodDateTime(today, nowHM);
    const tried = {};
    let msg0 = '';
    try {
      tried[first] = true;
      await updatePodStatus(row, statusId, personalId, first);
      return { date: first, adjusted: false };
    } catch (e) {
      msg0 = e.message || '';
    }

    const range = parseAllowedRange(msg0);
    const hols = getHolidays();
    const skip = function (d) { return d.getDay() === 5 || isHolidayDate(d, hols); };
    const list = [];
    const push = function (d, t) {
      const dt = fmtPodDateTime(d, t || safeTimeFor(d, timePart));
      if (!tried[dt]) list.push(dt);
    };

    // 1) النطاق الذي حدده السيرفر (الأحدث أولًا) — أعلى فرصة للقبول.
    if (range) {
      const d = new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate());
      const days = [];
      for (let i = 0; i < 24 && d >= range.start; i++) {
        days.push(new Date(d));
        d.setDate(d.getDate() - 1);
      }
      days.filter(function (x) { return !skip(x); }).forEach(function (x) { push(x); });
      days.filter(skip).forEach(function (x) { push(x); });
    }

    // 2) الآن، ثم الأيام السابقة، ثم الأيام القادمة القريبة.
    push(today, nowHM);
    for (let i = 1; i <= 10; i++) {
      const d = new Date(today); d.setDate(d.getDate() - i);
      if (!skip(d)) push(d);
    }
    for (let i = 1; i <= 3; i++) {
      const d = new Date(today); d.setDate(d.getDate() + i);
      push(d);
    }

    let lastErr = null;
    for (let i = 0; i < list.length; i++) {
      tried[list[i]] = true;
      try {
        await updatePodStatus(row, statusId, personalId, list[i]);
        return { date: list[i], adjusted: true };
      } catch (e) {
        lastErr = e;
      }
    }
    throw new Error(lastErr ? lastErr.message : msg0);
  }

  let _personalRelationId = null;
  let _personalRelationTried = false;
  async function getPersonalRelationId() {
    if (_personalRelationTried) return _personalRelationId;
    _personalRelationTried = true;
    try {
      const r = await podApi('relations');
      const rels = r.relations || (r.data && r.data.relations) || [];
      const found = rels.find(function (x) {
        const n = String(x.Rec_RelationName || '');
        return /personal/i.test(n) || n.indexOf('شخصي') >= 0;
      });
      if (found) _personalRelationId = String(found.Rec_RelationID);
    } catch (e) {}
    return _personalRelationId;
  }

  // تغيير حالة POD قبل أي تحويل (نفس تسلسل العمل اليدوي: الحالة ثم المنافيست/التحويل).
  async function applyPodFix(awb, ctx, result, rowPod) {
    const pod = await podSearch(awb);
    const p = pod.row;
    if (!p || !CHANGE_TO_28.has(Number(p.StatusID))) {
      if (!p && rowPod && rowPod.change) {
        throw new Error('فشل تغيير الحالة في POD: لم يتم العثور على سجل POD قابل للتعديل');
      }
      return;
    }
    // نحاول التغيير دائمًا (حتى لو الصف مقفول في القايمة): السيرفر هو الحكم،
    // ورسالته الحقيقية عند الرفض تظهر في السجل بدل منع مسبق من الأداة.
    const personalId = await getPersonalRelationId();
    let out;
    try {
      out = await updatePodStatusSmart(p, TARGET_STATUS, personalId, podRecDateTime(pod, p));
    } catch (e) {
      throw new Error('فشل تغيير الحالة في POD: ' + e.message);
    }
    if (out.adjusted) {
      ctx.log(awb, 'تم ضبط تاريخ الاستلام داخل النطاق المسموح (' + out.date.slice(0, 10) + ')');
    }
    // تأكد فعلي: أعد قراءة الحالة وتأكد أنها تغيرت قبل أي تحويل/منافيست.
    const check = await podSearch(awb);
    const nowStatus = check.row ? Number(check.row.StatusID) : null;
    if (nowStatus !== TARGET_STATUS) {
      throw new Error('فشل تغيير الحالة في POD: السيرفر قبل الطلب لكن الحالة لم تتغير (الحالية #' + (nowStatus == null ? '—' : nowStatus) + ')');
    }
    result.actions.push('تغيير الحالة ' + p.StatusID + ' ← ' + TARGET_STATUS);
    ctx.log(awb, 'تغيير الحالة ' + p.StatusID + ' (' + (p.StatusName || '') + ') ← ' + TARGET_STATUS + ' (Relation: Personal)');
  }

  function extractShipmentMeta(bill) {
    const meta = { issuer: '', appointment: null };
    if (!bill) return meta;
    meta.issuer = String(bill.Sender_Company || '').trim();
    const recvCo = String(bill.Receiver_Company || '');
    const am = /appointment|ميعاد/i.exec(recvCo);
    if (am) {
      const before = recvCo.slice(0, am.index)
        .replace(/\*+\s*$/, '')
        .replace(/[|\-–—]\s*$/, '')
        .replace(/\*+\s*$/, '')
        .trim();
      meta.appointment = before || recvCo.trim();
    }
    return meta;
  }

  async function applyTargetStatus(awb, ctx, result, targetId) {
    const pod = await podSearch(awb);
    const p = pod.row;
    if (!p) {
      throw new Error('فشل تحويل الحالة في POD: لم يتم العثور على سجل POD');
    }
    const st = Number(p.StatusID);
    const target = Number(targetId);
    if (st === target) {
      ctx.log(awb, 'الحالة بالفعل #' + st);
      return;
    }
    const personalId = await getPersonalRelationId();
    let out;
    try {
      out = await updatePodStatusSmart(p, target, personalId, podRecDateTime(pod, p));
    } catch (e) {
      throw new Error('فشل تحويل الحالة في POD: ' + e.message);
    }
    if (out.adjusted) {
      ctx.log(awb, 'تم ضبط تاريخ الاستلام داخل النطاق المسموح (' + out.date.slice(0, 10) + ')');
    }
    const check = await podSearch(awb);
    const nowStatus = check.row ? Number(check.row.StatusID) : null;
    if (nowStatus !== target) {
      throw new Error('فشل تحويل الحالة في POD: السيرفر قبل الطلب لكن الحالة لم تتغير (الحالية #' + (nowStatus == null ? '—' : nowStatus) + ')');
    }
    result.actions.push('تحويل الحالة إلى #' + target);
    ctx.log(awb, 'تم تحويل الحالة إلى #' + target);
  }

  async function stockIntake(awb, sectionId) {
    return mf('intake', { sectionId: String(sectionId), awbs: String(awb) });
  }

  async function receive(manifestId, awb) {
    return mf('receive', {
      id: manifestId,
      awb: awb,
      condition: 'OK',
      note: '',
      clientRef: uid(),
      typed: false,
      lite: true,
    });
  }

  async function createDraft(from, to, notes) {
    const type = from.loc === to.loc ? 1 : 2;
    const r = await mf('create', {
      fromLoc: from.loc,
      fromSec: from.sec,
      toLoc: to.loc,
      toSec: to.sec,
      type: type,
      toUserId: '',
      notes: notes || '',
    });
    return r.manifest.header;
  }

  async function addToDraft(id, awbs, move) {
    return mf('add', { id: id, awbs: awbs.join(' '), move: !!move });
  }

  async function transferBetween(awbs, fromLoc, fromSec, toLoc, toSec, notes) {
    const h = await createDraft(
      { loc: fromLoc, sec: fromSec },
      { loc: toLoc, sec: toSec },
      notes || ''
    );
    let res;
    try {
      res = await addToDraft(h.id, awbs, false);
    } catch (e) {
      try { await mf('cancel', { id: h.id, reason: 'فشل التحويل' }); } catch (x) {}
      throw e;
    }
    if (!(res.added || []).length) {
      try {
        res = await addToDraft(h.id, awbs, true);
      } catch (e) {}
    }
    const added = (res.added || []).map(function (x) {
      return String(x && x.billId != null ? x.billId : x);
    });
    if (!added.length) {
      const msg = (res.errors && res.errors[0] && res.errors[0].message) || 'لم تتم إضافة أي شحنة إلى التحويل';
      try { await mf('cancel', { id: h.id, reason: 'لا توجد شحنات قابلة للنقل' }); } catch (x) {}
      throw new Error(msg);
    }
    await mf('dispatch', { id: h.id });
    const failed = [];
    for (const awb of added) {
      try { await receive(h.id, awb); } catch (e) { failed.push(awb); }
    }
    if (failed.length === added.length) {
      throw new Error('تم إنشاء التحويل (' + h.number + ') لكن فشل الاستلام');
    }
    return { number: h.number, added: added, failed: failed };
  }

  async function internalTransfer(awbs, loc, fromSec, toSec) {
    return transferBetween(awbs, loc, fromSec, loc, toSec, '');
  }

  // «Take in here» من نظام Manifest نفسه: وصلت الشحنة إلى فرعك فعليًا رغم توجيهها إلى فرع آخر.
  // يُغلق سطرها على التحويل الأصلي بحالة MISROUTED وتصبح من مخزون فرعك في القسم المحدد.
  async function takeInHere(awb, sectionId) {
    return mf('redirect', {
      awb: String(awb),
      sectionId: String(sectionId),
      note: 'Manifest Worker: shipment taken in to the selected branch/section',
    });
  }

  async function findTargetDraft(from, to) {
    let rows = [];
    try {
      rows = (await mf('myDrafts')).rows || [];
    } catch (e) {
      return null;
    }
    for (const d of rows) {
      if (!d.mine) continue;
      try {
        const det = await mf('detail', null, { id: d.id });
        const h = det.manifest.header;
        if (h.statusCode === 'DRAFT' &&
            h.fromLoc === from.loc && h.fromSec === from.sec &&
            h.toLoc === to.loc && h.toSec === to.sec) {
          return { id: h.id, number: h.number, bills: h.bills };
        }
      } catch (e) {}
    }
    return null;
  }

  /* =============================== التخطيط ============================== */

  async function planRow(awb, from, to, init, targetDraftId) {
    const row = {
      awb: awb,
      location: '—',
      section: '—',
      status: '—',
      pod: null,
      steps: [],
      blocked: null,
      onTarget: false,
      skipLocation: false,
    };

    let t;
    try {
      t = await track(awb);
    } catch (e) {
      row.blocked = 'تعذّر قراءة الشحنة: ' + e.message;
      return row;
    }

    row.location = t.location || '—';
    row.section = t.section || '—';
    row.status = t.status || '—';

    const open = openLines(t);
    if (targetDraftId && open.some(function (m) { return m.manifest.id === targetDraftId; })) {
      row.onTarget = true;
      return row;
    }

    // POD أولًا: بعض الشحنات المسلّمة تكون بدون فرع/قسم مسند في التتبع،
    // وحالة POD الثابتة (6/26) تعني أنها جاهزة للإضافة مباشرة دون خطوات نقل.
    let podInfo = null;
    try {
      const pod = await podSearch(awb);
      const p = pod.row;
      if (p) {
        podInfo = {
          statusId: Number(p.StatusID),
          statusName: p.StatusName || statusName(p.StatusID),
          editable: !!p.Editable,
          leave: LEAVE_STATUSES.has(Number(p.StatusID)),
          change: CHANGE_TO_28.has(Number(p.StatusID)),
        };
        row.pod = podInfo;
        const meta = extractShipmentMeta(pod.bill);
        row.issuer = meta.issuer;
        row.appointment = meta.appointment;
      }
    } catch (e) {
      row.pod = { error: e.message };
    }

    const resolveOk = canResolve(init);
    const ownLoc = init.location;
    const transit = findTransit(t);
    let handledByFix = false;

    if (transit) {
      if (transit.manifest.toLoc === from.loc) {
        row.steps.push({
          op: 'receive',
          label: 'استلام من ' + transit.manifest.number,
        });
        if (transit.manifest.toSec !== from.sec) {
          row.steps.push({
            op: 'section',
            label: 'تحويل داخلي: ' + secName(init, transit.manifest.toSec) + ' ← ' + secName(init, from.sec),
          });
        }
        handledByFix = true;
      } else if (resolveOk) {
        row.steps.push({
          op: 'redirect',
          label: 'Take in here — إدخالها هنا في ' + secName(init, from.sec),
        });
        if (ownLoc !== from.loc) {
          row.steps.push({
            op: 'transfer',
            label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, from.loc),
          });
        }
        handledByFix = true;
      } else {
        row.blocked = 'في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') — ولا توجد صلاحية Take in here لإدخالها هنا';
      }
    }

    if (!row.blocked && !transit) {
      const actualLocId = locIdByName(init, t.location);
      const currentSecId = secIdByName(init, t.section);
      if (actualLocId == null && currentSecId == null) {
        // بدون فرع/قسم مسند ((not assigned)): تُرسل مباشرة إلى الوجهة المحددة
        // من المستخدم دون خطوات نقل ودون خطأ — حالتها تُعالج في خطوة POD وحدها.
        row.skipLocation = true;
        row.steps.push({
          op: 'note',
          label: 'بدون فرع مسند — تُضاف مباشرة إلى الوجهة المحددة',
        });
      } else if (actualLocId == null) {
        row.blocked = 'فرع غير معروف لدى النظام: ' + t.location;
      } else if (currentSecId == null) {
        row.blocked = 'قسم غير معروف: ' + t.section;
      } else if (actualLocId === from.loc && currentSecId === from.sec) {
        // وصلت بالفعل إلى الفرع والقسم المحددين
      } else if (actualLocId === from.loc) {
        row.steps.push({
          op: 'section',
          label: 'تحويل داخلي: ' + t.section + ' ← ' + secName(init, from.sec),
        });
        handledByFix = true;
      } else if (resolveOk && from.loc === ownLoc) {
        row.steps.push({
          op: 'redirect',
          label: 'Take in here من ' + t.location + ' / ' + t.section + ' ← ' + secName(init, from.sec),
        });
        handledByFix = true;
      } else if (resolveOk) {
        row.steps.push({
          op: 'redirect',
          label: 'Take in here في ' + locName(init, ownLoc) + ' / ' + secName(init, from.sec),
        });
        row.steps.push({
          op: 'transfer',
          label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, from.loc) + ' / ' + secName(init, from.sec),
        });
        handledByFix = true;
      } else {
        row.steps.push({
          op: 'transfer',
          label: 'نقل من ' + t.location + ' / ' + t.section + ' ← ' + locName(init, from.loc) + ' / ' + secName(init, from.sec),
        });
        handledByFix = true;
      }
    }

    if (podInfo && podInfo.change) {
      row.steps.push({
        op: 'pod',
        label: 'تغيير الحالة ' + podInfo.statusId + ' ← ' + TARGET_STATUS,
      });
    }

    const others = findOtherDrafts(t, targetDraftId);
    if (!row.blocked && others.length && !handledByFix) {
      row.steps.push({
        op: 'move',
        label: 'نقل من مسودة ' + others[0].manifest.number,
      });
    }

    if (!row.blocked) {
      row.steps.push({
        op: 'add',
        label: targetDraftId ? 'إضافة للمانيفست' : 'إضافة لمانيفست جديد',
      });
    }

    return row;
  }

  /* =============================== التنفيذ ============================== */

  // يوصل الشحنة إلى الفرع والقسم المستهدفين بأي طريقة متاحة، ويعيد التحقق من النظام.
  // يُستخدم في الوضعين: تجميع المانيفست (الهدف = من) والاستلام من أي فرع (الهدف = إلى).
  async function ensureLanded(row, target, init, ctx, result, depth) {
    const resolveOk = canResolve(init);
    function atTarget(tt) {
      return locIdByName(init, tt.location) === target.loc &&
        secIdByName(init, tt.section) === target.sec;
    }
    let tt = await track(row.awb);
    if (atTarget(tt)) return tt;

    const origLoc0 = tt.location;
    const origSec0 = tt.section;
    const aLoc = locIdByName(init, tt.location);
    const aSec = secIdByName(init, tt.section);

    if (aLoc == null && aSec == null) {
      let firstErr = null;
      if (resolveOk) {
        try {
          await takeInHere(row.awb, target.sec);
          result.actions.push('Take in here');
          ctx.log(row.awb, 'أُدخلت هنا (Take in here) — كانت بدون فرع مسند ← ' + secName(init, target.sec));
          tt = await track(row.awb);
          if (atTarget(tt)) {
            recordMisroute({
              awb: row.awb, foundLoc: origLoc0, foundSec: origSec0, manifest: '',
              action: 'Take in here', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
            });
            return tt;
          }
          const a2Loc = locIdByName(init, tt.location);
          const a2Sec = secIdByName(init, tt.section);
          if (a2Loc == null || a2Sec == null) {
            throw new Error('تم تنفيذ Take in here لكن الموقع بعدها غير معروف: ' + tt.location);
          }
          const trx = await transferBetween([row.awb], a2Loc, a2Sec, target.loc, target.sec, '');
          result.actions.push('تحويل ' + trx.number);
          ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' ← ' + locName(init, target.loc) + ' / ' + secName(init, target.sec) + ' (' + trx.number + ')');
          recordMisroute({
            awb: row.awb, foundLoc: origLoc0, foundSec: origSec0, manifest: '',
            action: 'تحويل بين الفروع (' + trx.number + ')', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
          });
          return await track(row.awb);
        } catch (e) {
          firstErr = e;
          ctx.log(row.awb, 'تنبيه Take in here: ' + e.message, 'warn');
        }
      }
      // Stock intake: الحل عندما لا تكون الشحنة في ترانزيت على أي مانيفست
      try {
        const ir = await stockIntake(row.awb, target.sec);
        const added = (ir && ir.added) || [];
        if (!added.length) {
          const m = (ir && ir.errors && ir.errors[0] && ir.errors[0].message) || 'رفض النظام Stock intake';
          throw new Error(m);
        }
        result.actions.push('Stock intake');
        ctx.log(row.awb, 'أُدخلت للمخزن هنا (Stock intake) ← ' + secName(init, target.sec));
        tt = await track(row.awb);
        if (atTarget(tt)) {
          recordMisroute({
            awb: row.awb, foundLoc: origLoc0, foundSec: origSec0, manifest: '',
            action: 'Stock intake', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
          });
          return tt;
        }
        const a3Loc = locIdByName(init, tt.location);
        const a3Sec = secIdByName(init, tt.section);
        if (a3Loc == null || a3Sec == null) {
          throw new Error('Stock intake تم لكن الموقع بعدها غير معروف: ' + tt.location);
        }
        const tr3 = await transferBetween([row.awb], a3Loc, a3Sec, target.loc, target.sec, '');
        result.actions.push('تحويل ' + tr3.number);
        ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' ← ' + locName(init, target.loc) + ' / ' + secName(init, target.sec) + ' (' + tr3.number + ')');
        recordMisroute({
          awb: row.awb, foundLoc: origLoc0, foundSec: origSec0, manifest: '',
          action: 'Stock intake + تحويل (' + tr3.number + ')', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
        });
        return await track(row.awb);
      } catch (e) {
        ctx.log(row.awb, 'تنبيه Stock intake: ' + e.message, 'warn');
        throw new Error(
          'تعذّر إدخال الشحنة بدون فرع مسند' +
          (firstErr ? ' (Take in here: ' + firstErr.message + ')' : '') +
          ' (Stock intake: ' + e.message + ')'
        );
      }
    }

    if (aLoc == null) throw new Error('فرع غير معروف لدى النظام: ' + tt.location);
    if (aSec == null) throw new Error('قسم غير معروف: ' + tt.section);

    if (aLoc === target.loc) {
      try {
        const tr = await internalTransfer([row.awb], target.loc, aSec, target.sec);
        result.actions.push('تحويل داخلي ' + tr.number);
        ctx.log(row.awb, 'تحويل داخلي: ' + tt.section + ' ← ' + secName(init, target.sec) + ' (' + tr.number + ')');
        return await track(row.awb);
      } catch (e) {
        if (depth >= 2) throw e;
        const draftNow = ctx.getDraft ? ctx.getDraft() : null;
        const others = findOtherDrafts(tt, draftNow ? draftNow.id : null);
        if (!others.length) throw e;
        const line = others[0].line || {};
        const billId = line.billId != null ? line.billId : (line.Bill_ID != null ? line.Bill_ID : row.awb);
        await mf('remove', { id: others[0].manifest.id, billId: billId });
        ctx.log(row.awb, 'فصل من مسودة ' + others[0].manifest.number, 'warn');
        return ensureLanded(row, target, init, ctx, result, depth + 1);
      }
    }

    const origLoc = tt.location;
    const origSec = tt.section;
    let takeErr = null;
    if (resolveOk) {
      try {
        await takeInHere(row.awb, target.sec);
        result.actions.push('Take in here');
        ctx.log(row.awb, 'أُدخلت هنا (Take in here) من ' + tt.location + ' / ' + tt.section + ' ← ' + secName(init, target.sec));
        tt = await track(row.awb);
        if (atTarget(tt)) {
          recordMisroute({
            awb: row.awb, foundLoc: origLoc, foundSec: origSec, manifest: '',
            action: 'Take in here', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
          });
          return tt;
        }
        const a2Loc = locIdByName(init, tt.location);
        const a2Sec = secIdByName(init, tt.section);
        if (a2Loc == null || a2Sec == null) {
          throw new Error('تم تنفيذ Take in here لكن الموقع بعدها غير معروف: ' + tt.location);
        }
        const tr2 = await transferBetween([row.awb], a2Loc, a2Sec, target.loc, target.sec, '');
        result.actions.push('تحويل ' + tr2.number);
        ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' ← ' + locName(init, target.loc) + ' / ' + secName(init, target.sec) + ' (' + tr2.number + ')');
        recordMisroute({
          awb: row.awb, foundLoc: origLoc, foundSec: origSec, manifest: '',
          action: 'تحويل بين الفروع (' + tr2.number + ')', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
        });
        return await track(row.awb);
      } catch (e) {
        takeErr = e;
        ctx.log(row.awb, 'تنبيه Take in here: ' + e.message, 'warn');
      }
    }

    try {
      const tr = await transferBetween([row.awb], aLoc, aSec, target.loc, target.sec, '');
      result.actions.push('تحويل ' + tr.number);
      ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' ← ' + locName(init, target.loc) + ' / ' + secName(init, target.sec) + ' (' + tr.number + ')');
      recordMisroute({
        awb: row.awb, foundLoc: origLoc, foundSec: origSec, manifest: '',
        action: 'تحويل بين الفروع (' + tr.number + ')', toLoc: locName(init, target.loc), toSec: secName(init, target.sec),
      });
      return await track(row.awb);
    } catch (e) {
      throw new Error(
        'تعذّر نقل الشحنة من ' + tt.location + ' / ' + tt.section + ' إلى الفرع المحدد' +
        (takeErr ? ' (Take in here: ' + takeErr.message + ')' : '') + ' — ' + e.message
      );
    }
  }

  async function executeOne(row, from, to, init, ctx) {
    const result = {
      awb: row.awb, ok: false, actions: [], error: null, final: null, note: null,
      before: {
        status: row.status || '',
        location: row.location || '',
        section: row.section || '',
        pod: row.pod && row.pod.statusId != null ? ('#' + row.pod.statusId + ' ' + (row.pod.statusName || '')) : '',
            issuer: row.issuer || '',
            appointment: row.appointment || '',
      },
    };

    if (row.onTarget) {
      result.ok = true;
      result.note = 'موجودة بالفعل على المانيفست';
      ctx.log(row.awb, result.note);
      return result;
    }

    const resolveOk = canResolve(init);

    function atFrom(tt) {
      return locIdByName(init, tt.location) === from.loc &&
        secIdByName(init, tt.section) === from.sec;
    }

    // التوجيه للهدف يتم عبر ensureLanded (بالأعلى).

    try {
      if (row.blocked) throw new Error(row.blocked);

      let t = await track(row.awb);

      if (row.skipLocation) {
        ctx.log(row.awb, 'إضافة مباشرة دون تحقق من الفرع (حالة ثابتة)');
      }

      // تغيير الحالة أولًا (نفس تسلسل العمل اليدوي): بدونه يرفض النظام التحويل لحالات مثل #5.
      try {
        await applyPodFix(row.awb, ctx, result, row.pod);
      } catch (e) {
        if (/POD/.test(e.message)) throw e;
        ctx.log(row.awb, 'تنبيه POD: ' + e.message, 'warn');
      }

      const transit = findTransit(t);
      if (transit) {
        if (transit.manifest.toLoc === from.loc) {
          await receive(transit.manifest.id, row.awb);
          result.actions.push('استلام من ' + transit.manifest.number);
          ctx.log(row.awb, 'استلام من ' + transit.manifest.number);
        } else if (resolveOk) {
          try {
            await takeInHere(row.awb, from.sec);
            result.actions.push('Take in here');
            ctx.log(row.awb, 'أُدخلت هنا (Take in here) بدل الاستلام من ' + transit.manifest.number);
            recordMisroute({
              awb: row.awb, foundLoc: t.location, foundSec: t.section,
              manifest: transit.manifest.number + ' ← ' + transit.manifest.to,
              action: 'Take in here', toLoc: locName(init, from.loc), toSec: secName(init, from.sec),
            });
          } catch (e) {
            ctx.log(row.awb, 'فشل Take in here: ' + e.message, 'error');
            throw new Error('فشل Take in here بدل ' + transit.manifest.number + ': ' + e.message);
          }
        } else {
          throw new Error('في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') ولا توجد صلاحية Take in here');
        }
        t = await track(row.awb);
      }

      if (!row.skipLocation) {
        t = await ensureLanded(row, from, init, ctx, result, 0);
        if (!atFrom(t)) {
          throw new Error('الشحنة ليست بعدُ في الفرع/القسم المحدد (الحالي: ' + t.location + ' / ' + t.section + ')');
        }
      }

      t = await track(row.awb);
      const draft = await ctx.ensureDraft();
      const others = findOtherDrafts(t, draft.id);
      const move = others.length > 0;
      let add = await addToDraft(draft.id, [row.awb], move);
      if (!(add.added || []).length && !move) {
        add = await addToDraft(draft.id, [row.awb], true);
      }
      if (!(add.added || []).length) {
        const msg = (add.errors && add.errors[0] && add.errors[0].message) || 'رفض النظام الإضافة';
        throw new Error(msg);
      }
      result.actions.push('إضافة ' + draft.number);
      ctx.log(row.awb, 'أُضيفت للمانيفست ' + draft.number + (move ? ' (نقل من مسودة أخرى)' : ''));
      result.ok = true;
    } catch (e) {
      result.error = e.message;
      ctx.log(row.awb, 'فشل: ' + e.message, 'error');
    }

    try {
      const t2 = await track(row.awb);
      result.final = t2.location + ' / ' + t2.section + ' · ' + t2.status;
    } catch (e) {}

    return result;
  }

  async function executePlan(plan, dispatchAfter, hooks) {
    const from = plan.from;
    const to = plan.to;
    const init = state.meta;

    const run = {
      at: new Date().toISOString(),
      user: init.user,
      from: from,
      to: to,
      fromName: locName(init, from.loc) + ' / ' + secName(init, from.sec),
      toName: locName(init, to.loc) + ' / ' + secName(init, to.sec),
      dispatchRequested: !!dispatchAfter,
      events: [],
      rows: [],
      draft: null,
      dispatched: null,
      dispatchError: null,
    };

    function log(awb, message, level) {
      const ev = { t: timeHM(), awb: String(awb), message: message, level: level || 'info' };
      run.events.push(ev);
      if (hooks && hooks.onEvent) {
        try { hooks.onEvent(ev); } catch (e) {}
      }
    }

    let draft = null;
    const existing = await findTargetDraft(from, to);
    if (existing) {
      draft = { id: existing.id, number: existing.number, created: false };
      log('—', 'استخدام المانيفست الموجود ' + existing.number);
    }

    const ctx = {
      log: log,
      getDraft: function () { return draft; },
      ensureDraft: async function () {
        if (draft) return draft;
        const h = await createDraft(from, to, '');
        draft = { id: h.id, number: h.number, created: true };
        log('—', 'إنشاء مانيفست جديد ' + h.number);
        return draft;
      },
    };

    for (const awb of plan.awbs) {
      const row = await planRow(awb, from, to, init, draft ? draft.id : null);
      let res;
      if (row.blocked) {
        res = {
          awb: awb, ok: false, actions: [], error: row.blocked, final: null, note: null,
          before: {
            status: row.status || '',
            location: row.location || '',
            section: row.section || '',
            pod: row.pod && row.pod.statusId != null ? ('#' + row.pod.statusId + ' ' + (row.pod.statusName || '')) : '',
            issuer: row.issuer || '',
            appointment: row.appointment || '',
          },
        };
        log(awb, 'فشل: ' + row.blocked, 'error');
        try {
          const t = await track(awb);
          res.final = t.location + ' / ' + t.section + ' · ' + t.status;
        } catch (e) {}
      } else {
        res = await executeOne(row, from, to, init, ctx);
      }
      run.rows.push(res);
      if (hooks && hooks.onRow) {
        try { hooks.onRow(res); } catch (e) {}
      }
    }

    if (dispatchAfter && draft) {
      try {
        const d = await mf('dispatch', { id: draft.id });
        run.dispatched = d.manifest.header.number;
        log('—', 'تم إرسال المانيفست ' + run.dispatched);
      } catch (e) {
        run.dispatchError = e.message;
        log('—', 'فشل إرسال المانيفست: ' + e.message, 'error');
      }
    }

    run.draft = draft ? { id: draft.id, number: draft.number } : null;
    run.summary = {
      total: run.rows.length,
      ok: run.rows.filter(function (r) { return r.ok; }).length,
      failed: run.rows.filter(function (r) { return !r.ok; }).length,
    };
    run.finishedAt = new Date().toISOString();
    return run;
  }

  /* ===================== وضع الاستلام من أي فرع ===================== */
  // «من» تلقائي: يُبحث عن مكان كل شحنة، و«إلى» هو موقع الاستلام المحدد.
  // صحيحة التوجيه تُستلم، والخاطئة تُحوَّل من مكانها إلى المحدد ثم تُستلم،
  // وتُسجَّل كل تصحيحات الفروع في سجل التصحيحات.

  function finishReceivePod(row, podInfo) {
    if (podInfo && podInfo.change) {
      row.steps.push({
        op: 'pod',
        label: 'تغيير الحالة ' + podInfo.statusId + ' ← ' + TARGET_STATUS,
      });
    }
    if (state.postStatusEnabled && state.postStatusId != null && !(podInfo && podInfo.statusId === Number(state.postStatusId))) {
      const nm = statusName(state.postStatusId);
      row.steps.push({
        op: 'status88',
        label: (nm.charAt(0) === '#' ? 'تحويل الحالة إلى ' + nm : 'تحويل الحالة إلى #' + state.postStatusId + ' (' + nm + ')') + ' بعد الاستلام',
      });
    }
    return row;
  }

  async function planRowReceive(awb, to, init) {
    const row = {
      awb: awb,
      location: '—',
      section: '—',
      status: '—',
      pod: null,
      steps: [],
      blocked: null,
      doneAtTarget: false,
    };

    let t;
    try {
      t = await track(awb);
    } catch (e) {
      row.blocked = 'تعذّر قراءة الشحنة: ' + e.message;
      return finishReceivePod(row, podInfo);
    }

    row.location = t.location || '—';
    row.section = t.section || '—';
    row.status = t.status || '—';

    let podInfo = null;
    try {
      const pod = await podSearch(awb);
      const p = pod.row;
      if (p) {
        podInfo = {
          statusId: Number(p.StatusID),
          statusName: p.StatusName || statusName(p.StatusID),
          editable: !!p.Editable,
          leave: LEAVE_STATUSES.has(Number(p.StatusID)),
          change: CHANGE_TO_28.has(Number(p.StatusID)),
        };
        row.pod = podInfo;
        const meta = extractShipmentMeta(pod.bill);
        row.issuer = meta.issuer;
        row.appointment = meta.appointment;
      }
    } catch (e) {
      row.pod = { error: e.message };
    }

    const resolveOk = canResolve(init);
    const ownLoc = init.location;
    const transit = findTransit(t);

    if (transit) {
      if (transit.manifest.toLoc === to.loc) {
        row.steps.push({
          op: 'receive',
          label: 'استلام من ' + transit.manifest.number,
        });
        if (transit.manifest.toSec !== to.sec) {
          row.steps.push({
            op: 'section',
            label: 'تحويل داخلي: ' + secName(init, transit.manifest.toSec) + ' ← ' + secName(init, to.sec),
          });
        }
      } else if (resolveOk) {
        row.steps.push({
          op: 'redirect',
          label: 'Take in here — إدخالها هنا في ' + secName(init, to.sec),
        });
        if (ownLoc !== to.loc) {
          row.steps.push({
            op: 'transfer',
            label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, to.loc),
          });
        }
      } else {
        row.blocked = 'في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') — ولا توجد صلاحية Take in here لإدخالها هنا';
      }
      return finishReceivePod(row, podInfo);
    }

    const aLoc = locIdByName(init, t.location);
    const aSec = secIdByName(init, t.section);

    if (aLoc == null && aSec == null) {
      if (podInfo && podInfo.leave) {
        row.doneAtTarget = true;
        row.steps.push({
          op: 'note',
          label: 'حالة نهائية — لا يلزم استلام',
        });
      } else if (resolveOk) {
        row.steps.push({
          op: 'redirect',
          label: 'Take in here — بدون فرع مسند، تُدخل هنا في ' + secName(init, to.sec),
        });
        if (ownLoc !== to.loc) {
          row.steps.push({
            op: 'transfer',
            label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, to.loc),
          });
        }
      } else {
        row.steps.push({
          op: 'intake',
          label: 'Stock intake — إدخال للمخزن هنا في ' + secName(init, to.sec),
        });
        if (ownLoc !== to.loc) {
          row.steps.push({
            op: 'transfer',
            label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, to.loc),
          });
        }
      }
      return finishReceivePod(row, podInfo);
    }

    if (aLoc == null) {
      row.blocked = 'فرع غير معروف لدى النظام: ' + t.location;
      return finishReceivePod(row, podInfo);
    }
    if (aSec == null) {
      row.blocked = 'قسم غير معروف: ' + t.section;
      return finishReceivePod(row, podInfo);
    }

    if (aLoc === to.loc && aSec === to.sec) {
      row.doneAtTarget = true;
    } else if (aLoc === to.loc) {
      row.steps.push({
        op: 'section',
        label: 'تحويل داخلي: ' + t.section + ' ← ' + secName(init, to.sec),
      });
    } else if (resolveOk && to.loc === ownLoc) {
      row.steps.push({
        op: 'redirect',
        label: 'Take in here من ' + t.location + ' / ' + t.section + ' ← ' + secName(init, to.sec),
      });
    } else if (resolveOk) {
      row.steps.push({
        op: 'redirect',
        label: 'Take in here في ' + locName(init, ownLoc) + ' / ' + secName(init, to.sec),
      });
      row.steps.push({
        op: 'transfer',
        label: 'تحويل: ' + locName(init, ownLoc) + ' ← ' + locName(init, to.loc) + ' / ' + secName(init, to.sec),
      });
    } else {
      row.steps.push({
        op: 'transfer',
        label: 'نقل من ' + t.location + ' / ' + t.section + ' ← ' + locName(init, to.loc) + ' / ' + secName(init, to.sec),
      });
    }

    return finishReceivePod(row, podInfo);
  }

  async function executeReceiveOne(row, to, init, ctx) {
    const result = {
      awb: row.awb, ok: false, actions: [], error: null, final: null, note: null,
      before: {
        status: row.status || '',
        location: row.location || '',
        section: row.section || '',
        pod: row.pod && row.pod.statusId != null ? ('#' + row.pod.statusId + ' ' + (row.pod.statusName || '')) : '',
            issuer: row.issuer || '',
            appointment: row.appointment || '',
      },
    };

    if (row.doneAtTarget) {
      result.note = 'موجودة بالفعل في موقع الاستلام';
      result.final = row.location + ' / ' + row.section + ' · ' + row.status;
      ctx.log(row.awb, result.note);
      try {
        if (ctx.postStatusId) await applyTargetStatus(row.awb, ctx, result, ctx.postStatusId);
        result.ok = true;
      } catch (e) {
        result.error = e.message;
        ctx.log(row.awb, 'فشل: ' + e.message, 'error');
      }
      return result;
    }

    const resolveOk = canResolve(init);

    try {
      if (row.blocked) throw new Error(row.blocked);

      let t = await track(row.awb);

      try {
        await applyPodFix(row.awb, ctx, result, row.pod);
      } catch (e) {
        if (/POD/.test(e.message)) throw e;
        ctx.log(row.awb, 'تنبيه POD: ' + e.message, 'warn');
      }

      const transit = findTransit(t);
      if (transit) {
        if (transit.manifest.toLoc === to.loc) {
          await receive(transit.manifest.id, row.awb);
          result.actions.push('استلام من ' + transit.manifest.number);
          ctx.log(row.awb, 'استلام من ' + transit.manifest.number);
        } else if (resolveOk) {
          try {
            await takeInHere(row.awb, to.sec);
            result.actions.push('Take in here');
            ctx.log(row.awb, 'أُدخلت هنا (Take in here) بدل الاستلام من ' + transit.manifest.number);
            recordMisroute({
              awb: row.awb, foundLoc: t.location, foundSec: t.section,
              manifest: transit.manifest.number + ' ← ' + transit.manifest.to,
              action: 'Take in here', toLoc: locName(init, to.loc), toSec: secName(init, to.sec),
            });
          } catch (e) {
            ctx.log(row.awb, 'فشل Take in here: ' + e.message, 'error');
            throw new Error('فشل Take in here بدل ' + transit.manifest.number + ': ' + e.message);
          }
        } else {
          throw new Error('في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') ولا توجد صلاحية Take in here');
        }
        t = await track(row.awb);
      }

      t = await ensureLanded(row, to, init, ctx, result, 0);
      if (locIdByName(init, t.location) !== to.loc || secIdByName(init, t.section) !== to.sec) {
        throw new Error('الشحنة ليست بعدُ في موقع الاستلام المحدد (الحالي: ' + t.location + ' / ' + t.section + ')');
      }
      ctx.log(row.awb, 'تم الاستلام في ' + locName(init, to.loc) + ' / ' + secName(init, to.sec));
      if (ctx.postStatusId) await applyTargetStatus(row.awb, ctx, result, ctx.postStatusId);
      result.ok = true;
    } catch (e) {
      result.error = e.message;
      ctx.log(row.awb, 'فشل: ' + e.message, 'error');
    }

    try {
      const t2 = await track(row.awb);
      result.final = t2.location + ' / ' + t2.section + ' · ' + t2.status;
    } catch (e) {}

    return result;
  }

  async function executeReceivePlan(plan, hooks) {
    const to = plan.to;
    const init = state.meta;

    const run = {
      at: new Date().toISOString(),
      user: init.user,
      mode: plan.mode === 'internal' ? 'internal' : 'receive',
      from: null,
      to: to,
      fromName: plan.mode === 'internal' ? 'أي قسم في الفرع' : 'تلقائي (مكان الشحنة)',
      toName: locName(init, to.loc) + ' / ' + secName(init, to.sec),
      dispatchRequested: false,
      events: [],
      rows: [],
      draft: null,
      dispatched: null,
      dispatchError: null,
    };

    function log(awb, message, level) {
      const ev = { t: timeHM(), awb: String(awb), message: message, level: level || 'info' };
      run.events.push(ev);
      if (hooks && hooks.onEvent) {
        try { hooks.onEvent(ev); } catch (e) {}
      }
    }

    const ctx = {
      log: log,
      getDraft: function () { return null; },
      postStatusId: plan.postStatusId || null,
    };

    for (const awb of plan.awbs) {
      const row = await planRowReceive(awb, to, init);
      let res;
      if (row.blocked) {
        res = {
          awb: awb, ok: false, actions: [], error: row.blocked, final: null, note: null,
          before: {
            status: row.status || '',
            location: row.location || '',
            section: row.section || '',
            pod: row.pod && row.pod.statusId != null ? ('#' + row.pod.statusId + ' ' + (row.pod.statusName || '')) : '',
            issuer: row.issuer || '',
            appointment: row.appointment || '',
          },
        };
        log(awb, 'فشل: ' + row.blocked, 'error');
        try {
          const t = await track(awb);
          res.final = t.location + ' / ' + t.section + ' · ' + t.status;
        } catch (e) {}
      } else {
        res = await executeReceiveOne(row, to, init, ctx);
      }
      run.rows.push(res);
      if (hooks && hooks.onRow) {
        try { hooks.onRow(res); } catch (e) {}
      }
    }

    run.summary = {
      total: run.rows.length,
      ok: run.rows.filter(function (r) { return r.ok; }).length,
      failed: run.rows.filter(function (r) { return !r.ok; }).length,
    };
    run.finishedAt = new Date().toISOString();
    return run;
  }

  /* ================================ الواجهة ============================= */

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-track { background: #eef4f2; border-radius: 8px; }
  ::-webkit-scrollbar-thumb { background: #b8cdc8; border-radius: 8px; }
  ::-webkit-scrollbar-thumb:hover { background: #8fb8ad; }
  .mfy-wrap {
    position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;
    direction: rtl; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #0f172a; font-size: 15px; line-height: 1.5;
  }
  .mfy-wrap button, .mfy-wrap input, .mfy-wrap select, .mfy-wrap textarea {
    font-family: inherit; color: inherit;
  }
  .mfy-panel {
    position: fixed; right: 18px; top: 76px; bottom: auto; left: auto; pointer-events: auto;
    width: min(800px, calc(100vw - 24px)); height: auto; max-height: calc(100vh - 94px);
    display: none; flex-direction: column; overflow: hidden;
    background:
      radial-gradient(560px 220px at 92% -60px, rgba(20,184,166,.10), transparent 70%),
      radial-gradient(520px 240px at -80px 108%, rgba(37,99,235,.08), transparent 70%),
      linear-gradient(170deg, #ffffff 0%, #f3f8f6 100%);
    border: 1px solid #a9ccc2; border-radius: 18px;
    box-shadow: 0 34px 80px -28px rgba(15,23,42,.45), 0 12px 28px -18px rgba(13,148,136,.25), 0 0 0 1px rgba(13,148,136,.06);
    transition: box-shadow .2s ease;
  }
  .mfy-wrap.open .mfy-panel { display: flex; animation: mwIn .2s ease-out; }
  @keyframes mwIn { from { opacity: 0; transform: translateY(10px) scale(.985); } to { opacity: 1; transform: none; } }
  .mfy-panel.mw-max { left: 10px !important; right: 10px !important; top: 10px !important; width: auto !important; height: calc(100vh - 20px) !important; max-height: none !important; }
  .mfy-head {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 11px 15px; color: #0f172a; flex: none; cursor: grab; touch-action: none; user-select: none;
    background: linear-gradient(115deg, #dff3ec 0%, #e2f1fb 55%, #eef7f2 100%);
    border-bottom: 2px solid #99d5c9;
  }
  .mfy-head.grabbing { cursor: grabbing; }
  .mfy-head .t { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .mfy-head .t > div { display: flex; align-items: baseline; gap: 8px; min-width: 0; overflow: hidden; }
  .mfy-head .dot { width: 9px; height: 9px; border-radius: 50%; background: #22c55e; flex: none; box-shadow: 0 0 0 3px rgba(34,197,94,.18); }
  .mfy-head .dot.bad { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.16); }
  .mfy-head b { display: inline; font-size: 17px; font-weight: 800; letter-spacing: .2px; color: #0b3d39; direction: ltr; white-space: nowrap; }
  .mfy-head small { display: inline; font-size: 12.5px; color: #5b7a86; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mfy-head small::before { content: "·  "; opacity: .7; }
  .mfy-head .btns { display: flex; gap: 6px; flex: none; }
  .mfy-head .btns button {
    width: 34px; height: 34px; border-radius: 10px; border: 1px solid #c3d8d2;
    background: #ffffff; color: #33565a; font-size: 15px; cursor: pointer; line-height: 1;
    transition: background .15s ease, border-color .15s ease, transform .12s ease;
  }
  .mfy-head .btns button:hover { background: #e6f4f1; border-color: #7fb8ad; transform: translateY(-1px); }
  .mfy-body { overflow: auto; padding: 16px 18px 18px; flex: 1; min-height: 0; line-height: 1.55; }
  .mfy-tabs { display: flex; gap: 4px; margin: 0 0 14px; background: #e8f1ee; border: 1px solid #d7e5e0; border-radius: 13px; padding: 4px; box-shadow: inset 0 1px 3px rgba(15,23,42,.06); }
  .mfy-tab {
    flex: 1; border: 1px solid transparent; background: transparent; color: #52707c;
    padding: 9px 12px; border-radius: 10px; font-size: 13.5px; font-weight: 800; cursor: pointer;
    transition: background .15s ease, color .15s ease, box-shadow .15s ease;
  }
  .mfy-tab.active { background: linear-gradient(135deg, #0f766e, #1d6fb8); color: #fff; box-shadow: 0 6px 16px -6px rgba(15,118,110,.55); }
  .mfy-pane[hidden] { display: none; }
  .mfy-lbl {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    font-size: 14px; font-weight: 800; color: #134e4a; margin: 0 0 8px;
    border-right: 4px solid #14b8a6; padding-right: 9px;
  }
  .mfy-lbl .side { display: inline-flex; align-items: center; gap: 7px; }
  .mfy-muted { color: #52657a; font-size: 12.5px; font-weight: 600; }
  .mw-card {
    background: #ffffff; border: 1px solid #bfd8d0; border-radius: 16px;
    padding: 13px 14px 14px; margin-bottom: 12px;
    box-shadow: 0 4px 16px -10px rgba(15,23,42,.12);
  }
  .mw-card .mfy-lbl { margin-bottom: 9px; }
  .mfy-ta {
    width: 100%; min-height: 68px; resize: vertical; padding: 11px 13px; margin: 0;
    border: 1.5px solid #a9bfc7; border-radius: 12px; outline: none;
    font-family: Consolas, "Courier New", monospace !important; font-size: 14px; line-height: 1.65;
    background: #fbfdfd; color: #0f172a; direction: ltr; text-align: left;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .mfy-ta:focus { border-color: #14b8a6; box-shadow: 0 0 0 3px rgba(20,184,166,.16); background: #ffffff; }
  .mfy-ta::placeholder { color: #94a3b8; }
  .mw-mode-toggle { display: flex; gap: 4px; background: #e8f1ee; border: 1px solid #d7e5e0; border-radius: 13px; padding: 4px; margin: 0 0 14px; box-shadow: inset 0 1px 3px rgba(15,23,42,.06); }
  .mw-mode-btn { flex: 1; border: 1px solid transparent; background: transparent; color: #52707c; padding: 9px 10px; border-radius: 10px; font-size: 13px; font-weight: 800; cursor: pointer; transition: background .15s ease, color .15s ease, box-shadow .15s ease; }
  .mw-mode-btn.active { background: linear-gradient(135deg, #0f766e, #1d6fb8); color: #fff; box-shadow: 0 6px 16px -6px rgba(15,118,110,.55); }
  .mw-from-auto { opacity: .55; pointer-events: none; }
  .mw-scanlog-wrap { margin: 0 0 14px; border: 1px solid #c3d8d2; border-radius: 14px; background: #fff; overflow: hidden; box-shadow: 0 10px 24px -20px rgba(15,23,42,.5); animation: mwIn .2s ease-out; }
  .mw-scanlog-wrap[hidden] { display: none; }
  .mw-scanlog-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 14px; background: linear-gradient(180deg,#f2f8f6,#e8f1ee); border-bottom: 1px solid #d6e4df; }
  .mw-scanlog-title { font-size: 13px; font-weight: 800; color: #0b5f57; }
  .mw-scanlog-meta { font-size: 11.5px; font-weight: 700; color: #52657a; background: #fff; border: 1px solid #dbe7e3; border-radius: 999px; padding: 2px 9px; }
  .mw-scanlog-tablewrap { max-height: 300px; border: 0; border-radius: 0; box-shadow: none; background: #fff; }
  .mw-scanlog-table { min-width: 760px; }
  .mw-scanlog-table thead th { position: sticky; top: 0; z-index: 3; background: #f8fbfa; box-shadow: inset 0 -1px 0 #e2ece9; font-size: 12px; }
  .mw-scan-row td { vertical-align: middle; padding: 8px 11px; }
  .mw-scan-row:hover td { background: #f1f7f5 !important; }
  .mw-scan-row.is-appt td { background: #fffafa !important; }
  .mw-scan-row.is-appt td:first-child { box-shadow: inset -3px 0 0 #dc2626; }
  .mw-appt-chip { display: inline-block; padding: 3px 10px; border-radius: 8px; background: #fee2e2; border: 1px solid #f7b4b4; color: #b91c1c; font-weight: 800; font-size: 12.5px; white-space: nowrap; }
  .mw-none { color: #94a3b8; font-weight: 700; }
  .mw-st { display: inline-block; padding: 2px 9px; border-radius: 999px; background: #eef3f7; border: 1px solid #d9e4ec; color: #334155; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
  .mw-st.ok { background: #dcfce7; border-color: #bbf7d0; color: #15803d; }
  .mw-st.warn { background: #fef3c7; border-color: #fde68a; color: #92400e; }
  .mw-st.info { background: #e0f2fe; border-color: #bae6fd; color: #0369a1; }
  .mw-scan-loc b { display: block; font-weight: 700; color: #1f2937; font-size: 12.5px; }
  .mw-scan-loc span { display: block; font-size: 11px; color: #64748b; font-weight: 600; margin-top: 1px; }
  .mw-scan-issuer { font-size: 12.5px; color: #334155; font-weight: 600; }
  .mw-scan-pod { font-size: 11.5px; color: #52657a; font-weight: 600; white-space: nowrap; }
  .mw-scan-err { color: #b91c1c; font-weight: 700; font-size: 12.5px; }
  @keyframes mwRowIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .mw-row-new td { animation: mwRowIn .25s ease-out; }
  .mw-card { transition: border-color .15s ease, box-shadow .15s ease; }
  .mw-card:hover { border-color: #7fb8ad; box-shadow: 0 8px 20px -12px rgba(13,148,136,.35); }
  .mfy-pairs { display: grid; grid-template-columns: 1fr auto 1fr; gap: 10px; align-items: stretch; margin: 0 0 2px; }
  .mfy-field {
    background: #ffffff; border: 1px solid #bfd8d0; border-radius: 16px; padding: 11px 12px 13px; min-width: 0;
    box-shadow: 0 4px 14px -10px rgba(15,23,42,.10);
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .mfy-field:hover { border-color: #7fb8ad; box-shadow: 0 6px 18px -10px rgba(13,148,136,.35); }
  .mfy-field .cap { font-size: 12px; font-weight: 800; color: #0f766e; letter-spacing: .3px; margin: 0 0 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mfy-selrow { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .mfy-selrow > div { min-width: 0; }
  .mfy-mini { display: block; font-size: 11.5px; color: #52657a; font-weight: 700; margin: 0 0 4px; }
  .mw-swap {
    align-self: center; width: 40px; height: 40px; border-radius: 50%; cursor: pointer; font-size: 16px;
    border: 1.5px solid #14b8a6; color: #0f766e; background: #ffffff;
    box-shadow: 0 6px 16px -8px rgba(13,148,136,.7); transition: background .15s ease, color .15s ease, transform .2s ease;
  }
  .mw-swap:hover { background: #0f766e; color: #fff; transform: rotate(180deg); }
  .mw-combo { position: relative; min-width: 0; }
  .mw-combo-btn {
    width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 6px;
    background: #fbfdfd; border: 1.5px solid #a9bfc7; border-radius: 11px; padding: 10px 12px;
    font-size: 13.5px; font-weight: 700; color: #0f172a; cursor: pointer; outline: none; min-height: 42px;
    transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
  }
  .mw-combo-btn:hover { border-color: #7fb8ad; background: #ffffff; }
  .mw-combo-btn:disabled { opacity: .55; cursor: not-allowed; background: #f1f5f4; }
  .mw-combo.open .mw-combo-btn { border-color: #14b8a6; box-shadow: 0 0 0 3px rgba(20,184,166,.15); background: #ffffff; }
  .mw-combo-val { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .mw-combo-caret { color: #0e7490; flex: none; transition: transform .15s ease; font-size: 12px; }
  .mw-combo.open .mw-combo-caret { transform: rotate(180deg); }
  .mw-combo-drop {
    position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 60; min-width: 252px;
    background: #ffffff; border: 1px solid #cfdde2; border-radius: 13px; padding: 7px;
    box-shadow: 0 22px 44px -16px rgba(15,23,42,.35);
    animation: mwDrop .14s ease-out;
  }
  .mw-combo-drop[hidden] { display: none; }
  @keyframes mwDrop { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
  .mfy-pairs .mfy-field:first-of-type .mw-combo-drop { left: auto; right: 0; }
  .mfy-pairs .mfy-field:last-of-type .mw-combo-drop { right: auto; left: 0; }
  .mw-combo-search {
    width: 100%; padding: 9px 11px; margin-bottom: 7px; outline: none;
    background: #f8fafc; border: 1.5px solid #a9bfc7; border-radius: 10px; font-size: 13.5px; color: #0f172a;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .mw-combo-search:focus { border-color: #14b8a6; box-shadow: 0 0 0 3px rgba(20,184,166,.14); }
  .mw-combo-search::placeholder { color: #94a3b8; }
  .mw-combo-list { max-height: 216px; overflow: auto; }
  .mw-combo-item { padding: 9px 10px; border-radius: 9px; font-size: 13.5px; font-weight: 600; color: #334155; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background .12s ease, color .12s ease; }
  .mw-combo-item:hover { background: #e6f4f1; color: #0f172a; }
  .mw-combo-item.sel { background: linear-gradient(135deg, #0f766e, #1d6fb8); color: #fff; font-weight: 800; }
  .mw-combo-empty { padding: 10px; font-size: 12.5px; color: #52657a; text-align: center; }
  .mfy-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 14px; }
  .mfy-btn {
    border: 1px solid transparent; border-radius: 12px; padding: 11px 19px;
    font-size: 13.5px; font-weight: 800; cursor: pointer;
    transition: filter .13s ease, opacity .13s ease, transform .13s ease, box-shadow .13s ease;
  }
  .mfy-btn:hover:not(:disabled) { filter: brightness(1.07); transform: translateY(-1px); }
  .mfy-btn:active:not(:disabled) { transform: translateY(0) scale(.985); }
  .mfy-btn:disabled { opacity: .4; cursor: not-allowed; }
  .mfy-btn.primary { background: linear-gradient(135deg, #2563eb, #0d9488); color: #fff; box-shadow: 0 10px 22px -10px rgba(37,99,235,.65); }
  .mfy-btn.primary:hover:not(:disabled) { box-shadow: 0 14px 28px -12px rgba(37,99,235,.75); }
  .mfy-btn.danger { background: linear-gradient(135deg, #dc2626, #991b1b); color: #fff; box-shadow: 0 10px 22px -10px rgba(220,38,38,.65); }
  .mfy-btn.danger:hover:not(:disabled) { box-shadow: 0 14px 28px -12px rgba(220,38,38,.75); }
  .mfy-btn.ghost { background: #ffffff; border-color: #b9d2c9; color: #155e57; box-shadow: 0 2px 8px -4px rgba(15,23,42,.08); }
  .mfy-btn.ghost:hover:not(:disabled) { background: #ecfdf5; }
  .mfy-btn.sm { padding: 8px 13px; font-size: 12.5px; border-radius: 10px; }
  .mfy-result { margin-top: 16px; border-top: 1px dashed #c3d8d2; padding-top: 14px; }
  .mw-insights { background: #eef6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 10px 13px; margin: 0 0 11px; font-size: 13px; line-height: 1.8; color: #1e3a5f; }
  .mw-insights b { color: #0b3d39; }
  .mw-insights:empty { display: none; }
  .mfy-sum { display: flex; gap: 7px; flex-wrap: wrap; margin: 0 0 11px; }
  .mfy-pill { padding: 5px 11px; border-radius: 999px; font-size: 12.5px; font-weight: 800; background: #eef2f7; color: #52657a; border: 1px solid #dbe3ea; }
  .mfy-pill.ok { background: #dcfce7; border-color: #bbf7d0; color: #15803d; }
  .mfy-pill.bad { background: #fee2e2; border-color: #fecaca; color: #b91c1c; }
  .mfy-pill.warn { background: #fef3c7; border-color: #fde68a; color: #92400e; }
  .mfy-draft {
    display: flex; align-items: center; gap: 9px; flex-wrap: wrap;
    background: #ecfdf5; border: 1px solid #99f6e4; border-radius: 12px;
    padding: 10px 13px; margin: 0 0 11px; font-size: 13.5px; font-weight: 700; color: #115e59;
  }
  .mfy-draft .num { font-family: Consolas, monospace; direction: ltr; font-size: 15px; color: #134e4a; }
  .mfy-draft[hidden] { display: none !important; }
  .mfy-tablewrap { border: 1px solid #bfd8d0; border-radius: 13px; overflow: auto; max-height: 300px; background: #ffffff; box-shadow: 0 4px 14px -10px rgba(15,23,42,.10); }
  .mfy-table { width: 100%; border-collapse: collapse; font-size: 13.5px; min-width: 700px; line-height: 1.55; }
  .mfy-table th, .mfy-table td { padding: 10px 11px; border-bottom: 1px solid #e6efec; text-align: right; vertical-align: top; color: #1e293b; }
  .mfy-table th {
    position: sticky; top: 0; z-index: 1;
    background: linear-gradient(180deg, #eef4f2, #e6f0ee); color: #52707c;
    font-size: 12px; font-weight: 800; letter-spacing: .2px;
    box-shadow: 0 1px 0 #bfd8d0;
  }
  .mfy-table tr:last-child td { border-bottom: 0; }
  .mfy-table tbody tr:hover td { background: #f3f8f7; }
  .mfy-table tbody tr:nth-child(even) td { background: #f7faf9; }
  .mfy-table .awb { font-family: Consolas, monospace; font-weight: 800; color: #0369a1; direction: ltr; white-space: nowrap; font-size: 13.5px; }
  .mfy-sub { font-size: 12px; color: #52657a; margin-top: 2px; }
  .mfy-appt { color: #b91c1c; font-weight: 800; font-size: 12.5px; margin-top: 3px; }
  .mw-row-appt td { background: #fef2f2 !important; }
  .mw-row-appt td:first-child { border-right: 3px solid #dc2626; }
  .mfy-steps { display: flex; flex-direction: column; gap: 4px; }
  .mfy-step { display: inline-flex; align-items: center; gap: 5px; width: fit-content; max-width: 100%; padding: 4px 10px; border-radius: 9px; font-size: 12.5px; font-weight: 700; background: #ccfbf1; color: #115e59; border-right: 3px solid rgba(0,0,0,.18); animation: mwStep .18s ease-out; }
  @keyframes mwStep { from { opacity: 0; transform: translateY(2px); } to { opacity: 1; transform: none; } }
  .mfy-step.bad { background: #fee2e2; color: #b91c1c; }
  .mfy-step.done { background: #dcfce7; color: #15803d; }
  .mfy-step.move { background: #e0e7ff; color: #3730a3; }
  .mfy-step.pod { background: #fef3c7; color: #92400e; }
  .mfy-step.fix { background: #dbeafe; color: #1d4ed8; }
  .mfy-confirm-box .mfy-btn { flex: 1; }
  .mfy-confirm { display: flex; align-items: flex-start; gap: 9px; margin-top: 12px; padding: 12px 13px; background: #ffffff; border: 1px solid #bfd8d0; border-radius: 12px; font-size: 13px; font-weight: 700; color: #1e293b; cursor: pointer; }
  .mfy-confirm input { width: 18px; height: 18px; margin-top: 1px; accent-color: #0f766e; flex: none; }
  .mfy-opts { display: flex; gap: 16px; flex-wrap: wrap; margin-top: 10px; }
  .mfy-opts label { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: #334155; cursor: pointer; }
  .mfy-opts input { width: 17px; height: 17px; accent-color: #0f766e; }
  .mfy-hint { font-size: 12.5px; color: #52657a; font-weight: 600; }
  .mfy-loglist { display: grid; gap: 8px; }
  .mfy-logitem {
    width: 100%; text-align: right; border: 1px solid #bfd8d0; background: #ffffff; border-radius: 13px;
    padding: 10px 12px; font-size: 13px; font-weight: 700; cursor: pointer; color: #0f172a;
    box-shadow: 0 2px 8px -6px rgba(15,23,42,.08);
    transition: background .13s ease, border-color .13s ease, transform .13s ease, box-shadow .13s ease;
  }
  .mfy-logitem:hover { background: #ecfdf5; border-color: #5eead4; transform: translateY(-1px); box-shadow: 0 8px 18px -10px rgba(13,148,136,.35); }
  .mfy-logitem span { display: block; font-size: 12px; color: #52657a; font-weight: 600; margin-top: 2px; }
  .mfy-fixitem { cursor: default; }
  .mfy-fixitem:hover { transform: none; }
  .fix-awb { font-family: Consolas, "Courier New", monospace; direction: ltr; color: #0369a1; font-size: 13.5px; font-weight: 800; }
  .mfy-log-xlsx { margin-top: 7px; }
  .mfy-pre {
    margin: 12px 0 0; max-height: 340px; overflow: auto; white-space: pre-wrap; text-align: right;
    background: #f1f5f9; border: 1px solid #dbe3ea; color: #1e293b; border-radius: 12px; padding: 12px;
    font-family: Consolas, monospace; font-size: 12px; line-height: 1.75;
  }
  .mfy-logbar { display: flex; gap: 7px; margin-bottom: 10px; flex-wrap: wrap; }
  .mfy-log-tools { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; margin-bottom: 9px; }
  .mfy-log-search {
    flex: 1 1 200px; min-width: 170px; padding: 9px 12px;
    border: 1.5px solid #a9bfc7; border-radius: 10px; font-size: 13.5px; background: #ffffff; color: #0f172a; outline: none;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .mfy-log-search:focus { border-color: #14b8a6; box-shadow: 0 0 0 3px rgba(20,184,166,.14); }
  .mfy-log-search::placeholder { color: #94a3b8; }
  .mfy-log-count { display: block; margin: 2px 2px 9px; }
  .mfy-log-day { font-size: 12.5px; font-weight: 800; color: #0f766e; margin: 12px 2px 8px; display: flex; align-items: center; gap: 9px; }
  .mfy-log-day::after { content: ''; flex: 1; border-top: 1px dashed #c3d8d2; }
  .mfy-logitem-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .mfy-logitem-time { font-size: 12px; color: #52657a; font-weight: 700; white-space: nowrap; }
  .mfy-logitem-route { font-weight: 800; color: #134e4a; }
  .mw-radar-days { width: 54px; padding: 6px 6px; border: 1.5px solid #a9bfc7; border-radius: 8px; text-align: center; font-weight: 800; font-family: inherit; }
  .mw-radar-filters { display: flex; gap: 6px; flex-wrap: wrap; margin: 2px 0 11px; }
  .mw-radar-filters[hidden] { display: none; }
  .mfy-radar-filter { cursor: pointer; transition: background .15s ease, color .15s ease, border-color .15s ease; }
  .mfy-radar-filter.active { background: #0f766e; color: #fff; border-color: #0f766e; }
  .mw-radar-stuck td { background: #fef2f2 !important; }
  .mw-radar-stuck td:first-child { border-right: 3px solid #dc2626; }
  .mw-radar-done td { opacity: .78; }
  .mfy-resize {
    position: absolute; right: 3px; bottom: 3px; width: 26px; height: 26px; z-index: 70;
    display: grid; place-items: end; padding: 2px 5px; color: #8fb8ad; font-size: 13px; line-height: 1;
    cursor: nwse-resize; touch-action: none; user-select: none;
  }
  .mfy-resize:hover { color: #0f766e; }
  .mw-postsel {
    padding: 8px 10px; border: 1.5px solid #a9bfc7; border-radius: 10px; font-size: 13px; font-weight: 700;
    background: #ffffff; color: #0f172a; outline: none; cursor: pointer; max-width: 320px;
    transition: border-color .15s ease, box-shadow .15s ease;
  }
  .mw-postsel:focus { border-color: #14b8a6; box-shadow: 0 0 0 3px rgba(20,184,166,.14); }
  .mfy-mini-bar {
    position: fixed; right: 18px; top: 76px; z-index: 2147483001; pointer-events: auto;
    display: inline-flex; align-items: center; gap: 8px; cursor: pointer;
    padding: 10px 15px; border-radius: 999px; border: 1px solid #99d5c9;
    background: linear-gradient(135deg, #ffffff, #e9f6f2); color: #0b3d39;
    font-size: 13.5px; font-weight: 800; box-shadow: 0 16px 34px -14px rgba(15,23,42,.45);
    font-family: "Segoe UI", Tahoma, Arial, sans-serif; touch-action: none; user-select: none;
    animation: mwIn .16s ease-out; transition: transform .13s ease, box-shadow .13s ease;
  }
  .mfy-mini-bar:hover { transform: translateY(-1px); box-shadow: 0 20px 38px -14px rgba(15,23,42,.5); }
  .mfy-mini-bar[hidden] { display: none; }
  .mfy-mini-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex: none; box-shadow: 0 0 0 3px rgba(34,197,94,.18); }
  .mfy-mini-dot.bad { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.16); }
  .mw-mini-title { direction: ltr; }
  .mw-mini-expand { color: #0f766e; font-size: 13px; }
  .mw-mini-close { color: #94a3b8; font-size: 12px; padding: 2px 4px; border-radius: 6px; }
  .mw-mini-close:hover { color: #b91c1c; background: #fee2e2; }
  .mw-spin { width: 13px; height: 13px; border: 2px solid #c3d8d2; border-top-color: #0f766e; border-radius: 50%; display: inline-block; vertical-align: -2px; animation: mwRot .7s linear infinite; }
  @keyframes mwRot { to { transform: rotate(360deg); } }
  .mw-live-pending { opacity: .55; }
  .mw-confirm-overlay {
    position: fixed; inset: 0; z-index: 2147483001; pointer-events: auto;
    background: rgba(15,23,42,.48); backdrop-filter: blur(3px);
    display: flex; align-items: center; justify-content: center; padding: 16px;
    direction: rtl; font-family: "Segoe UI", Tahoma, Arial, sans-serif;
  }
  .mw-confirm-overlay[hidden] { display: none; }
  .mw-confirm-box {
    width: min(440px, 100%); background: #ffffff; border: 1px solid #d7e5e0; border-radius: 18px;
    box-shadow: 0 30px 70px -25px rgba(15,23,42,.5); padding: 20px 22px 16px; animation: mwIn .16s ease-out;
  }
  .mw-confirm-title { font-size: 17px; font-weight: 800; color: #0b3d39; margin: 0 0 8px; }
  .mw-confirm-msg { font-size: 14px; line-height: 1.8; color: #334155; white-space: pre-wrap; margin: 0 0 16px; }
  .mw-confirm-btns { display: flex; gap: 9px; }
  .mw-confirm-btns .mfy-btn { flex: 1; }
  .mfy-smart-panel {
    position: fixed; right: 18px; top: 76px; z-index: 2147483001; pointer-events: auto;
    width: min(920px, calc(100vw - 24px)); height: auto; max-height: calc(100vh - 94px);
    display: none; flex-direction: column; overflow: hidden;
    background:
      radial-gradient(560px 220px at 92% -60px, rgba(20,184,166,.10), transparent 70%),
      radial-gradient(520px 240px at -80px 108%, rgba(37,99,235,.08), transparent 70%),
      linear-gradient(170deg, #ffffff 0%, #f3f8f6 100%);
    border: 1px solid #a9ccc2; border-radius: 18px;
    box-shadow: 0 34px 80px -28px rgba(15,23,42,.45), 0 12px 28px -18px rgba(13,148,136,.25), 0 0 0 1px rgba(13,148,136,.06);
    direction: rtl; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #0f172a; font-size: 15px; line-height: 1.5;
  }
  .mfy-smart-panel.show { display: flex; animation: mwIn .18s ease-out; }
  .mfy-smart-panel .mfy-body { flex: 1; min-height: 0; }
  .mfy-toast {
    position: fixed; left: 50%; bottom: 26px; transform: translate(-50%, 10px);
    pointer-events: none; opacity: 0; transition: .2s ease; z-index: 2147483002;
    background: #0b1727; border: 1px solid #2b3f5f; color: #fff; padding: 11px 17px; border-radius: 12px;
    font-size: 13px; font-weight: 700; max-width: 92vw; box-shadow: 0 18px 40px -18px rgba(0,0,0,.5);
  }
  .mfy-toast.show { opacity: 1; transform: translate(-50%, 0); }
  .mfy-toast.err { background: #7f1d1d; border-color: #b91c1c; }
  .mfy-wrap button:focus-visible, .mfy-smart-panel button:focus-visible, .mw-confirm-btns button:focus-visible, .mw-combo-btn:focus-visible {
    outline: 2px solid #14b8a6; outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .mfy-wrap *, .mfy-smart-panel *, .mw-confirm-overlay * { animation-duration: .01ms !important; transition-duration: .01ms !important; }
  }
  @media (max-width: 640px) {
    .mfy-panel { left: 8px; right: 8px; top: 8px; bottom: auto; width: auto; max-height: calc(100vh - 16px); }
    .mfy-smart-panel { left: 8px; right: 8px; top: 8px; bottom: auto; width: auto; max-height: calc(100vh - 16px); }
    .mfy-pairs { grid-template-columns: 1fr; }
    .mw-swap { transform: rotate(90deg); justify-self: center; }
  }
  `;

  const HTML = `
  <div class="mfy-wrap" id="mfy-wrap">
    <div class="mfy-panel" id="mfy-panel" role="dialog" aria-label="Manifest Worker">
      <div class="mfy-head" id="mfy-head">
        <div class="t">
          <span class="dot" id="mfy-dot"></span>
          <div>
            <b id="mfy-title">Manifest Worker</b>
            <small id="mfy-user">جارٍ الاتصال…</small>
          </div>
        </div>
        <div class="btns">
          <button id="mfy-max" title="تكبير / استعادة">⤢</button>
          <button id="mfy-min" title="تصغير">—</button>
          <button id="mfy-close" title="إغلاق">✕</button>
        </div>
      </div>

      <div class="mfy-body">
        <div class="mfy-tabs">
          <button class="mfy-tab active" data-tab="run">تشغيل</button>
          <button class="mfy-tab" data-tab="fix">تصحيحات الفروع</button>
          <button class="mfy-tab" data-tab="log">السجل</button>
        </div>

        <section class="mfy-pane" data-pane="run">
          <div class="mw-mode-toggle" role="tablist" aria-label="وضع التشغيل">
            <button class="mw-mode-btn active" id="mfy-modeManifest" type="button">تجميع مانيفست</button>
            <button class="mw-mode-btn" id="mfy-modeReceive" type="button">استلام من أي فرع</button>
            <button class="mw-mode-btn" id="mfy-modeInternal" type="button">استلام داخلي من أي قسم</button>
          </div>
          <div class="mw-card">
            <div class="mfy-lbl">
              <span>أرقام الشحنات</span>
              <span class="side">
                <span class="mfy-muted" id="mfy-count">0 شحنة</span>
                <button class="mfy-btn ghost sm" id="mfy-clearAwbs" type="button">مسح</button>
              </span>
            </div>
            <textarea class="mfy-ta" id="mfy-awbs" placeholder="998734669&#10;997734085&#10;998740917"></textarea>
          </div>

          <div class="mw-scanlog-wrap" id="mfy-scanLogWrap" hidden>
            <div class="mw-scanlog-head">
              <span class="mw-scanlog-title">سجل الشحنات الممسوحة</span>
              <span class="mw-scanlog-meta" id="mfy-scanCount"></span>
            </div>
            <div class="mfy-tablewrap mw-scanlog-tablewrap">
              <table class="mfy-table mw-scanlog-table">
                <thead><tr><th>الشحنة</th><th>ميعاد الاستلام</th><th>الحالة</th><th>الموقع الحالي</th><th>نوع الإصدار</th><th>POD</th></tr></thead>
                <tbody id="mfy-scanBody"></tbody>
              </table>
            </div>
          </div>

          <div class="mfy-pairs">
            <div class="mfy-field">
              <div class="cap" id="mfy-fromCap">من</div>
              <div class="mfy-selrow">
                <div><label class="mfy-mini">الفرع</label>
                  <div class="mw-combo" id="mfy-fromLoc">
                    <button type="button" class="mw-combo-btn"><span class="mw-combo-val">—</span><span class="mw-combo-caret">▾</span></button>
                    <div class="mw-combo-drop" hidden><input class="mw-combo-search" placeholder="ابحث بالاسم…"><div class="mw-combo-list"></div></div>
                  </div>
                </div>
                <div><label class="mfy-mini">القسم</label>
                  <div class="mw-combo" id="mfy-fromSec">
                    <button type="button" class="mw-combo-btn"><span class="mw-combo-val">—</span><span class="mw-combo-caret">▾</span></button>
                    <div class="mw-combo-drop" hidden><input class="mw-combo-search" placeholder="ابحث بالاسم…"><div class="mw-combo-list"></div></div>
                  </div>
                </div>
              </div>
            </div>

            <button class="mw-swap" id="mfy-swap" type="button" title="تبديل من وإلى">⇄</button>

            <div class="mfy-field">
              <div class="cap">إلى</div>
              <div class="mfy-selrow">
                <div><label class="mfy-mini">الفرع</label>
                  <div class="mw-combo" id="mfy-toLoc">
                    <button type="button" class="mw-combo-btn"><span class="mw-combo-val">—</span><span class="mw-combo-caret">▾</span></button>
                    <div class="mw-combo-drop" hidden><input class="mw-combo-search" placeholder="ابحث بالاسم…"><div class="mw-combo-list"></div></div>
                  </div>
                </div>
                <div><label class="mfy-mini">القسم</label>
                  <div class="mw-combo" id="mfy-toSec">
                    <button type="button" class="mw-combo-btn"><span class="mw-combo-val">—</span><span class="mw-combo-caret">▾</span></button>
                    <div class="mw-combo-drop" hidden><input class="mw-combo-search" placeholder="ابحث بالاسم…"><div class="mw-combo-list"></div></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="mfy-actions">
            <button class="mfy-btn primary" id="mfy-preview">معاينة · قراءة فقط</button>
            <button class="mfy-btn ghost" id="mfy-clearAll" type="button">بدء عمل جديد</button>
            <span class="mfy-hint" id="mfy-previewHint"></span>
          </div>

          <div class="mfy-result" id="mfy-result" hidden>
            <div id="mfy-insights"></div>
            <div class="mfy-draft" id="mfy-draftBox">
              <span>المانيفست:</span>
              <span class="num" id="mfy-draftNum"></span>
              <span class="mfy-pill" id="mfy-draftState"></span>
            </div>
            <div class="mfy-sum" id="mfy-sum"></div>
            <div class="mfy-tablewrap">
              <table class="mfy-table">
                <thead>
                  <tr>
                    <th>الشحنة</th>
                    <th>الحالة</th>
                    <th>POD</th>
                    <th>الخطة</th>
                  </tr>
                </thead>
                <tbody id="mfy-planBody"></tbody>
              </table>
            </div>

            <div id="mfy-execBlock">
              <label class="mfy-confirm">
                <input type="checkbox" id="mfy-chkConfirm" />
                <span>راجعتُ الخطة أعلاه، وأوافق على تنفيذ العمليات على النظام.</span>
              </label>
              <div class="mfy-opts" id="mfy-dispatchOpt">
                <label><input type="checkbox" id="mfy-chkDispatch" /> إرسال المانيفست بعد الإضافة</label>
              </div>
              <div class="mfy-opts" id="mfy-auto88Opt" style="display:none">
                <label><input type="checkbox" id="mfy-chkAuto88" checked> تغيير الحالة بعد الاستلام إلى:</label>
                <select class="mw-postsel" id="mfy-postStatusSel"></select>
              </div>
              <div class="mfy-actions">
                <button class="mfy-btn danger" id="mfy-execute" disabled>تنفيذ العمليات</button>
                <span class="mfy-hint">تحلّ الوحدة المشكلات تلقائيًا: فرع/قسم غير صحيح، في الطريق، POD — وفق تحديدك أعلاه.</span>
              </div>
            </div>

            <div id="mfy-after" hidden>
              <div class="mfy-sum" id="mfy-execSum"></div>
              <div class="mfy-draft" id="mfy-execDraftBox" hidden>
                <span>المانيفست:</span>
                <span class="num" id="mfy-execDraftNum"></span>
                <span class="mfy-pill" id="mfy-execDraftState"></span>
                <button class="mfy-btn primary sm" id="mfy-dispatch" hidden>إرسال المانيفست الآن</button>
              </div>
              <div class="mfy-actions" style="margin-top:0">
                <button class="mfy-btn ghost sm" id="mfy-copyFailed" type="button">نسخ الشحنات الفاشلة</button>
                <button class="mfy-btn ghost sm" id="mfy-copyOk" type="button">نسخ الناجحة</button>
                <button class="mfy-btn primary sm" id="mfy-xlsxDownload" type="button">تنزيل تقرير Excel</button>
              </div>
              <div class="mfy-tablewrap" style="margin-top:10px">
                <table class="mfy-table">
                  <thead>
                    <tr>
                      <th>الشحنة</th>
                      <th>ما تم تنفيذه</th>
                      <th>النتيجة</th>
                      <th>الوضع النهائي</th>
                    </tr>
                  </thead>
                  <tbody id="mfy-execBody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section class="mfy-pane" data-pane="fix" hidden>
          <div class="mfy-log-tools">
            <input class="mfy-log-search" id="mfy-fixSearch" placeholder="ابحث برقم الشحنة أو الفرع أو الإجراء…">
            <button class="mfy-btn ghost sm" id="mfy-fixRefresh" type="button">تحديث</button>
            <button class="mfy-btn ghost sm" id="mfy-fixDownload">تنزيل CSV</button>
            <button class="mfy-btn ghost sm" id="mfy-fixClear">مسح السجل</button>
          </div>
          <span class="mfy-hint mfy-log-count" id="mfy-fixCount"></span>
          <div class="mfy-loglist" id="mfy-fixList"><span class="mfy-hint">لا توجد تصحيحات مسجلة بعد.</span></div>
        </section>

        <section class="mfy-pane" data-pane="log" hidden>
          <div class="mfy-log-tools">
            <input class="mfy-log-search" id="mfy-logSearch" placeholder="ابحث برقم الشحنة أو الفرع أو المانيفست…">
            <button class="mfy-btn ghost sm" id="mfy-logRefresh" type="button">تحديث</button>
            <button class="mfy-btn ghost sm" id="mfy-logDownload" disabled>تنزيل العملية المختارة</button>
            <button class="mfy-btn ghost sm" id="mfy-logClear">مسح السجل</button>
          </div>
          <span class="mfy-hint mfy-log-count" id="mfy-logCount"></span>
          <div class="mfy-loglist" id="mfy-logList"><span class="mfy-hint">لا توجد عمليات بعد.</span></div>
          <pre class="mfy-pre" id="mfy-logText" hidden></pre>
        </section>
      </div>

      <div class="mfy-resize" id="mfy-resize" title="اسحب لتغيير حجم النافذة">⤡</div>
    </div>

    <button class="mfy-mini-bar" id="mfy-miniBar" type="button" hidden title="استعادة النافذة">
      <span class="mfy-mini-dot" id="mfy-miniDot"></span>
      <span class="mw-mini-title">Manifest Worker</span>
      <span class="mw-mini-expand">⤢</span>
      <span class="mw-mini-close" id="mfy-miniClose" title="إغلاق">✕</span>
    </button>

    <div class="mfy-smart-panel" id="mfy-smartPanel">
      <div class="mfy-head" id="mfy-smartHead">
        <div class="t">
          <span class="dot" id="mfy-smartDot"></span>
          <div>
            <b id="mfy-smartTitle">Smart Search</b>
            <small id="mfy-smartUser">فحص الشحنات العالقة والمفقودة</small>
          </div>
        </div>
        <div class="btns">
          <button id="mfy-smartClose" title="إغلاق">✕</button>
        </div>
      </div>
      <div class="mfy-body">
        <div class="mw-card">
          <div class="mfy-lbl">
            <span>أرقام الشحنات للفحص</span>
            <span class="side"><span class="mfy-muted" id="mfy-smartCount">0 شحنة</span></span>
          </div>
          <textarea class="mfy-ta" id="mfy-smartAwbs" placeholder="الصق أرقام الشحنات (من الإكسل أو الإيميل)…"></textarea>
        </div>
        <div class="mfy-actions">
          <button class="mfy-btn primary" id="mfy-smartRun">فحص الشحنات</button>
          <label class="mfy-hint">عالقة لو مرت <input class="mw-radar-days" id="mfy-smartDays" type="number" min="1" max="90" value="3"> أيام بدون حركة</label>
          <button class="mfy-btn ghost sm" id="mfy-smartXlsx" disabled>تنزيل Excel</button>
          <span class="mfy-hint" id="mfy-smartHint"></span>
        </div>
        <div class="mw-radar-filters" id="mfy-smartFilters" hidden>
          <button class="mfy-pill mfy-radar-filter active" data-f="all" type="button">الكل</button>
          <button class="mfy-pill mfy-radar-filter" data-f="stuck" type="button">عالقة</button>
          <button class="mfy-pill mfy-radar-filter" data-f="appt" type="button">عليها ميعاد</button>
          <button class="mfy-pill mfy-radar-filter" data-f="transit" type="button">في الطريق</button>
          <button class="mfy-pill mfy-radar-filter" data-f="done" type="button">مسلّمة</button>
        </div>
        <div class="mfy-sum" id="mfy-smartSum"></div>
        <div class="mfy-tablewrap">
          <table class="mfy-table" style="min-width:780px">
            <thead><tr><th>الشحنة</th><th>الحالة</th><th>الموقف الحالي</th><th>آخر حركة</th><th>منذ</th><th>نوع الإصدار</th><th>ميعاد</th><th>التصنيف</th></tr></thead>
            <tbody id="mfy-smartBody"><tr><td colspan="8" style="text-align:center" class="mfy-muted">الصق الأرقام ودوس «فحص الشحنات»</td></tr></tbody>
          </table>
        </div>
      </div>
      <div class="mfy-resize" id="mfy-smartResize" title="اسحب لتغيير الحجم">⤡</div>
    </div>

    <div class="mw-confirm-overlay" id="mfy-confirmOverlay" hidden>
      <div class="mw-confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="mfy-confirmTitle">
        <div class="mw-confirm-title" id="mfy-confirmTitle">تأكيد</div>
        <div class="mw-confirm-msg" id="mfy-confirmMsg"></div>
        <div class="mw-confirm-btns">
          <button class="mfy-btn ghost" id="mfy-confirmCancel" type="button">إلغاء</button>
          <button class="mfy-btn danger" id="mfy-confirmOk" type="button">تأكيد</button>
        </div>
      </div>
    </div>

    <div class="mfy-toast" id="mfy-toast"></div>
  </div>
  `;

  /* ------------------------------ التركيب ------------------------------ */

  const host = document.createElement('div');
  host.id = 'matmw-host';
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483600; pointer-events: none;';
  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = CSS;
  shadow.appendChild(styleEl);
  const root = document.createElement('div');
  root.innerHTML = HTML;
  shadow.appendChild(root);
  document.documentElement.appendChild(host);

  const $ = function (id) { return shadow.getElementById(id); };
  var titleEl = $('mfy-title');
  if (titleEl) titleEl.textContent = MODULE_NAME;

  const state = {
    meta: null,
    plan: null,
    busy: false,
    selectedLog: null,
    lastRun: null,
    mode: 'manifest',
    postStatusEnabled: true,
    postStatusId: 88,
  };

  let toastTimer = null;
  function toast(message, isErr) {
    const t = $('mfy-toast');
    t.textContent = message;
    t.className = 'mfy-toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'mfy-toast'; }, 4200);
  }

  /* حوار تأكيد داخلي بدل رسائل المتصفح الأصلية */
  let confirmResolver = null;
  function mwConfirm(title, message, okLabel, danger) {
    return new Promise(function (resolve) {
      confirmResolver = resolve;
      $('mfy-confirmTitle').textContent = title || 'تأكيد';
      $('mfy-confirmMsg').textContent = message || '';
      const okBtn = $('mfy-confirmOk');
      okBtn.textContent = okLabel || 'تأكيد';
      okBtn.className = 'mfy-btn ' + (danger ? 'danger' : 'primary');
      $('mfy-confirmCancel').textContent = 'إلغاء';
      $('mfy-confirmOverlay').hidden = false;
      setTimeout(function () {
        try { (danger ? $('mfy-confirmCancel') : okBtn).focus(); } catch (e) {}
      }, 30);
    });
  }
  function mwCloseConfirm(v) {
    const ov = $('mfy-confirmOverlay');
    if (ov) ov.hidden = true;
    if (confirmResolver) {
      const r = confirmResolver;
      confirmResolver = null;
      r(v);
    }
  }

  function setConn(ok, text) {
    const dot = $('mfy-dot');
    dot.className = 'dot' + (ok ? '' : ' bad');
    const md = $('mfy-miniDot');
    if (md) md.className = 'mfy-mini-dot' + (ok ? '' : ' bad');
    $('mfy-user').textContent = text + ' · Worker v1.2.2';
    $('mfy-user').title = text;
  }

  function setBusy(v, hint) {
    state.busy = v;
    $('mfy-preview').disabled = v;
    $('mfy-execute').disabled = v || !state.plan || !$('mfy-chkConfirm').checked;
    if (hint !== undefined) $('mfy-previewHint').textContent = hint;
    document.body.style.cursor = v ? 'progress' : '';
  }

  function escapeHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function openPanel() {
    const bar = $('mfy-miniBar');
    if (bar) bar.hidden = true;
    root.querySelector('.mfy-wrap').classList.add('open');
    if (!state.meta) loadMeta();
  }
  function closePanel() {
    root.querySelector('.mfy-wrap').classList.remove('open');
    const bar = $('mfy-miniBar');
    if (bar) bar.hidden = true;
  }
  function minimizePanel() {
    const panel = $('mfy-panel');
    const bar = $('mfy-miniBar');
    if (!panel || !bar) { closePanel(); return; }
    const r = panel.getBoundingClientRect();
    bar.style.right = 'auto';
    bar.style.left = Math.max(4, r.left) + 'px';
    bar.style.top = Math.max(4, r.top) + 'px';
    root.querySelector('.mfy-wrap').classList.remove('open');
    bar.hidden = false;
  }

  /* ------------------------------ التهيئة ------------------------------ */

  async function loadMeta() {
    setBusy(true, 'جارٍ جلب بياناتك…');
    try {
      const init = await getInit(true);
      state.meta = init;
      fillSelects(init);
      setConn(true, init.user + ' · ' + init.locationName);
      try {
        await getStatuses(true);
        fillPostStatusOptions();
      } catch (e) {}
      $('mfy-previewHint').textContent = '';
    } catch (e) {
      setConn(false, 'يلزم تسجيل الدخول');
      toast(e.message, true);
      $('mfy-previewHint').textContent = 'حدّث الصفحة بعد تسجيل الدخول.';
    } finally {
      setBusy(false);
    }
  }

  /* -------- قوائم قابلة للبحث (فرع/قسم) بدل القائمة المنسدلة العادية -------- */

  const COMBO_KEYS = ['mfy-fromLoc', 'mfy-fromSec', 'mfy-toLoc', 'mfy-toSec'];
  const comboState = {};

  function comboEls(key) {
    const rootEl = $(key);
    if (!rootEl) return {};
    return {
      root: rootEl,
      val: rootEl.querySelector('.mw-combo-val'),
      drop: rootEl.querySelector('.mw-combo-drop'),
      search: rootEl.querySelector('.mw-combo-search'),
      list: rootEl.querySelector('.mw-combo-list'),
    };
  }

  function renderComboList(key, filter) {
    const st = comboState[key];
    const els = comboEls(key);
    if (!st || !els.list) return;
    const q = normName(filter || '');
    const items = st.items.filter(function (it) {
      return !q || normName(it.name).indexOf(q) >= 0;
    });
    els.list.innerHTML = items.length
      ? items.map(function (it) {
          return '<div class="mw-combo-item' + (it.id === st.value ? ' sel' : '') +
            '" data-id="' + it.id + '">' + escapeHtml(it.name) + '</div>';
        }).join('')
      : '<div class="mw-combo-empty">لا توجد نتائج مطابقة</div>';
  }

  function setComboValue(key, id, fire) {
    const st = comboState[key];
    if (!st) return;
    st.value = id == null ? null : (id === 'auto' ? 'auto' : Number(id));
    const els = comboEls(key);
    const found = st.items.find(function (x) { return x.id === st.value; });
    if (els.val) {
      els.val.textContent = found ? found.name : '—';
      els.val.title = found ? found.name : '';
    }
    renderComboList(key, els.search ? els.search.value : '');
    if (fire) invalidate();
  }

  function getComboValue(key) {
    const st = comboState[key];
    return st ? st.value : null;
  }

  function closeCombo(key) {
    const els = comboEls(key);
    if (els.root) els.root.classList.remove('open');
    if (els.drop) els.drop.hidden = true;
  }
  function closeAllCombos(except) {
    COMBO_KEYS.forEach(function (k) { if (k !== except) closeCombo(k); });
  }
  function openCombo(key) {
    closeAllCombos(key);
    const els = comboEls(key);
    if (!els.root) return;
    els.root.classList.add('open');
    if (els.drop) els.drop.hidden = false;
    renderComboList(key, els.search ? els.search.value : '');
    if (els.search) setTimeout(function () { try { els.search.focus(); } catch (e) {} }, 0);
  }

  function initCombo(key, items, value) {
    comboState[key] = { items: items, value: null };
    const els = comboEls(key);
    if (!els.root) return;
    const btn = els.root.querySelector('.mw-combo-btn');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (els.drop.hidden) openCombo(key);
      else closeCombo(key);
    });
    if (els.search) {
      els.search.addEventListener('input', function () { renderComboList(key, els.search.value); });
      els.search.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Escape') closeCombo(key);
      });
    }
    if (els.list) {
      els.list.addEventListener('click', function (e) {
        const item = e.target.closest('.mw-combo-item');
        if (!item) return;
        const rawId = item.getAttribute('data-id');
        setComboValue(key, rawId === 'auto' ? 'auto' : Number(rawId), true);
        if (key === 'mfy-fromLoc') {
          // «تلقائي» اختيار عادي في القايمة: الفرع يفضل قابل للتغيير، والقسم يبقى تلقائيًا معطلًا.
          applyFromAutoState();
        }
        closeCombo(key);
      });
    }
    setComboValue(key, value, false);
  }

  let selectsReady = false;
  function fillSelects(init) {
    if (selectsReady) return;
    selectsReady = true;
    const locs = (init.locations || []).slice().sort(function (a, b) { return a.id - b.id; });
    const secs = (init.sectionNames || []).slice().sort(function (a, b) { return a.id - b.id; });
    const saved = lsGet(LS_LAST, null) || {};
    const hasLoc = function (id) { return locs.some(function (l) { return l.id === id; }); };
    const hasSec = function (id) { return secs.some(function (s) { return s.id === id; }); };

    const fromLoc = saved.fromLoc === 'auto' ? 'auto' : (saved.fromLoc && hasLoc(saved.fromLoc) ? saved.fromLoc : init.location);
    const fromSec = saved.fromSec === 'auto' ? 'auto' : (saved.fromSec && hasSec(saved.fromSec) ? saved.fromSec : init.defaultSection);
    // «إلى» افتراضيًا فرعك أنت لا بنها — وإن اخترت سابقًا نتذكّر اختيارك.
    const toLoc = saved.toLoc && hasLoc(saved.toLoc) ? saved.toLoc : init.location;
    let toSec = saved.toSec && hasSec(saved.toSec) ? saved.toSec : null;
    if (!toSec) {
      const firstOther = secs.find(function (s) { return s.id !== fromSec; });
      toSec = (firstOther || secs[0] || {}).id;
    }

    initCombo('mfy-fromLoc', [{ id: 'auto', name: 'تلقائي — بحث عن مكان الشحنة' }].concat(locs), fromLoc);
    initCombo('mfy-fromSec', [{ id: 'auto', name: 'تلقائي — بحث عن مكان الشحنة' }].concat(secs), fromSec);
    initCombo('mfy-toLoc', locs, toLoc);
    initCombo('mfy-toSec', secs, toSec);

    if (saved.postStatusId != null) state.postStatusId = Number(saved.postStatusId);
    if (saved.postStatusEnabled != null) state.postStatusEnabled = !!saved.postStatusEnabled;
    if (saved.mode) setMode(saved.mode, false);
    applyFromAutoState();
    if (saved.awbs) $('mfy-awbs').value = saved.awbs;
    updateCount();
    scheduleScanSync();
  }

  function clearRunScreen() {
    $('mfy-awbs').value = '';
    updateCount();
    state.plan = null;
    state.lastRun = null;
    $('mfy-result').hidden = true;
    $('mfy-after').hidden = true;
    $('mfy-execBlock').hidden = false;
    $('mfy-chkConfirm').checked = false;
    $('mfy-chkDispatch').checked = false;
    $('mfy-execute').disabled = true;
    $('mfy-previewHint').textContent = '';
    $('mfy-planBody').innerHTML = '';
    $('mfy-execBody').innerHTML = '';
    $('mfy-sum').innerHTML = '';
    $('mfy-execSum').innerHTML = '';
    scanState.rows = {};
    scanState.order = [];
    scanState.queue = [];
    renderScanLog();
    saveLast();
    try { $('mfy-awbs').focus(); } catch (e) {}
    toast('تم مسح بيانات الشاشة — ابدأ عملًا جديدًا');
  }

  function updateCount() {
    const n = parseAwbs($('mfy-awbs').value).length;
    $('mfy-count').textContent = n + ' شحنة';
  }

  function saveLast() {
    lsSet(LS_LAST, {
      fromLoc: getComboValue('mfy-fromLoc'),
      fromSec: getComboValue('mfy-fromSec'),
      toLoc: getComboValue('mfy-toLoc'),
      toSec: getComboValue('mfy-toSec'),
      awbs: $('mfy-awbs').value,
      mode: state.mode,
      postStatusId: state.postStatusId,
      postStatusEnabled: state.postStatusEnabled,
    });
  }

  function readPair(prefix) {
    return {
      loc: getComboValue(prefix + 'Loc'),
      sec: getComboValue(prefix + 'Sec'),
    };
  }

  function fillPostStatusOptions() {
    const sel = $('mfy-postStatusSel');
    if (!sel) return;
    const list = (_statuses || []).slice().sort(function (a, b) { return Number(a.StatusID) - Number(b.StatusID); });
    if (!list.length) return;
    sel.innerHTML = list.map(function (s) {
      return '<option value="' + Number(s.StatusID) + '">' + escapeHtml('#' + s.StatusID + ' ' + (s.StatusName || '')) + '</option>';
    }).join('');
    const cb = $('mfy-chkAuto88');
    if (cb) cb.checked = !!state.postStatusEnabled;
    if (list.some(function (s) { return Number(s.StatusID) === Number(state.postStatusId); })) {
      sel.value = String(state.postStatusId);
    } else {
      sel.value = '88';
      state.postStatusId = 88;
    }
  }

  function setComboDisabled(key, disabled) {
    const els = comboEls(key);
    if (!els.root) return;
    const btn = els.root.querySelector('.mw-combo-btn');
    if (btn) btn.disabled = disabled;
    if (els.search) els.search.disabled = disabled;
  }

  function syncAuto88Visibility() {
    const el = $('mfy-auto88Opt');
    if (!el) return;
    el.style.display = effectiveMode() === 'receive' ? '' : 'none';
  }

  function applyFromAutoState() {
    const isAuto = getComboValue('mfy-fromLoc') === 'auto';
    setComboDisabled('mfy-fromSec', isAuto);
    if (isAuto) {
      setComboValue('mfy-fromSec', 'auto', false);
    } else if (getComboValue('mfy-fromSec') === 'auto') {
      const st = comboState['mfy-fromSec'];
      const firstReal = st ? st.items.find(function (x) { return x.id !== 'auto'; }) : null;
      const defSec = (state.meta && state.meta.defaultSection) || (firstReal ? firstReal.id : null);
      setComboValue('mfy-fromSec', defSec, false);
    }
    const capEl = $('mfy-fromCap');
    if (capEl) capEl.textContent = isAuto ? (state.mode === 'internal' ? 'من — أي قسم في فرعي' : 'من — تلقائي') : 'من';
    const dispOptEl = $('mfy-dispatchOpt');
    if (dispOptEl) dispOptEl.style.display = isAuto ? 'none' : '';
    syncAuto88Visibility();
  }

  function setMode(mode, fire) {
    state.mode = (mode === 'receive' || mode === 'internal') ? mode : 'manifest';
    const bm = $('mfy-modeManifest');
    const br = $('mfy-modeReceive');
    const bi = $('mfy-modeInternal');
    if (bm) bm.classList.toggle('active', state.mode === 'manifest');
    if (br) br.classList.toggle('active', state.mode === 'receive');
    if (bi) bi.classList.toggle('active', state.mode === 'internal');
    const fields = root.querySelectorAll('.mfy-field');
    const fromField = fields && fields[0] ? fields[0] : null;
    const cap = $('mfy-fromCap');
    const dispOpt = $('mfy-dispatchOpt');
    if (state.mode !== 'manifest') {
      if (fromField) fromField.classList.add('mw-from-auto');
      if (cap) cap.textContent = state.mode === 'internal' ? 'من — أي قسم في فرعي' : 'من — تلقائي';
      setComboValue('mfy-fromLoc', 'auto', false);
      applyFromAutoState();
      setComboDisabled('mfy-fromLoc', true);
      setComboDisabled('mfy-fromSec', true);
      if (dispOpt) dispOpt.style.display = 'none';
      $('mfy-previewHint').textContent = state.mode === 'internal'
        ? 'وضع الاستلام الداخلي: حدّد «إلى» (قسم الاستلام) فقط — أي قسم في فرعك مقبول كمصدر.'
        : 'وضع الاستلام: حدّد «إلى» فقط — مكان كل شحنة يُبحث تلقائيًا.';
    } else {
      if (fromField) fromField.classList.remove('mw-from-auto');
      if (cap) cap.textContent = 'من';
      if (getComboValue('mfy-fromLoc') === 'auto' && state.meta) {
        setComboValue('mfy-fromLoc', state.meta.location, false);
      }
      setComboDisabled('mfy-fromLoc', false);
      applyFromAutoState();
      if (dispOpt) dispOpt.style.display = '';
      $('mfy-previewHint').textContent = '';
    }
    syncAuto88Visibility();
    if (fire) invalidate();
  }

  function effectiveMode() {
    return (state.mode === 'receive' || state.mode === 'internal' || getComboValue('mfy-fromLoc') === 'auto') ? 'receive' : 'manifest';
  }

  function swapPairs() {
    if (getComboValue('mfy-fromLoc') === 'auto') {
      toast('وضع «تلقائي» في «من» لا يُبدَّل — حدّد «إلى» فقط', true);
      return;
    }
    const fl = getComboValue('mfy-fromLoc'), fs = getComboValue('mfy-fromSec');
    const tl = getComboValue('mfy-toLoc'), ts = getComboValue('mfy-toSec');
    setComboValue('mfy-fromLoc', tl, false);
    setComboValue('mfy-fromSec', ts, false);
    setComboValue('mfy-toLoc', fl, false);
    setComboValue('mfy-toSec', fs, false);
    closeAllCombos(null);
    invalidate();
  }

  function inputsKey(awbs, from, to) {
    const eff = effectiveMode();
    return eff + '|' + awbs.join(',') + '|' +
      (eff === 'receive' ? 'auto' : from.loc + '/' + from.sec) + '|' + to.loc + '/' + to.sec +
      '|' + (eff === 'receive' ? (state.postStatusEnabled ? 'st' + state.postStatusId : 'no88') : '-');
  }

  function invalidate() {
    if (!state.plan) return;
    state.plan.stale = true;
    $('mfy-execute').disabled = true;
    $('mfy-previewHint').textContent = 'تغيّرت البيانات — يُرجى إجراء معاينة أخرى قبل التنفيذ.';
  }

  /* ------------------------------ المعاينة ----------------------------- */

  async function doPreview() {
    if (state.busy) return;
    const awbs = parseAwbs($('mfy-awbs').value);
    if (!awbs.length) {
      toast('أدخل أرقام الشحنات أولًا', true);
      return;
    }
    const from = readPair('mfy-from');
    const to = readPair('mfy-to');
    const effMode = effectiveMode();
    if (to.loc == null || to.sec == null || (effMode === 'manifest' && (from.loc == null || from.sec == null))) {
      toast(effMode === 'receive' ? 'يجب اختيار فرع وقسم الاستلام في «إلى» أولًا' : 'يجب اختيار الفرع والقسم في «من» و«إلى» أولًا', true);
      return;
    }
    if (effMode === 'manifest' && from.loc === to.loc && from.sec === to.sec) {
      toast('«من» و«إلى» متطابقان: نفس الفرع والقسم', true);
      return;
    }
    saveLast();

    setBusy(true, 'جارٍ جلب حالة الشحنات…');
    try {
      if (!state.meta) {
        const init = await getInit(true);
        state.meta = init;
        fillSelects(init);
        setConn(true, init.user + ' · ' + init.locationName);
      }
      const draft = effMode === 'manifest' ? await findTargetDraft(from, to) : null;
      const rows = [];
      for (let i = 0; i < awbs.length; i++) {
        const awb = awbs[i];
        $('mfy-previewHint').textContent = 'جارٍ فحص الشحنة ' + awb + ' (' + (i + 1) + '/' + awbs.length + ')…';
        rows.push(effMode === 'receive'
          ? await planRowReceive(awb, to, state.meta)
          : await planRow(awb, from, to, state.meta, draft ? draft.id : null));
      }
      const plan = {
        mode: state.mode === 'internal' ? 'internal' : effMode,
        postStatusId: state.postStatusEnabled ? state.postStatusId : null,
        awbs: awbs,
        from: effMode === 'receive' ? null : from,
        to: to,
        draft: draft,
        rows: rows,
        key: inputsKey(awbs, from, to),
        stale: false,
        summary: effMode === 'receive' ? {
          total: rows.length,
          ready: rows.filter(function (r) { return !r.blocked && !r.doneAtTarget; }).length,
          onTarget: rows.filter(function (r) { return r.doneAtTarget; }).length,
          blocked: rows.filter(function (r) { return r.blocked; }).length,
        } : {
          total: rows.length,
          ready: rows.filter(function (r) { return !r.blocked && !r.onTarget; }).length,
          onTarget: rows.filter(function (r) { return r.onTarget; }).length,
          blocked: rows.filter(function (r) { return r.blocked; }).length,
        },
      };
      state.plan = plan;
      renderPlan(plan);
      setBusy(false, 'المعاينة للقراءة فقط — لم يتم إجراء أي تغيير.');
    } catch (e) {
      state.plan = null;
      setBusy(false, '');
      toast(e.message, true);
      if (/الجلسة|دخول/.test(e.message)) setConn(false, 'يلزم تسجيل الدخول');
    }
  }

  function stepClass(op) {
    if (op === 'pod') return 'mfy-step pod';
    if (op === 'move') return 'mfy-step move';
    if (op === 'redirect' || op === 'transfer' || op === 'intake' || op === 'status88') return 'mfy-step fix';
    return 'mfy-step';
  }

  function planCell(row) {
    if (row.blocked) {
      return '<div class="mfy-steps"><span class="mfy-step bad">' + escapeHtml(row.blocked) + '</span></div>';
    }
    if (row.doneAtTarget) {
      return '<span class="mfy-step done">في موقع الاستلام</span>';
    }
    if (row.onTarget) {
      return '<span class="mfy-step done">✔ على المانيفست</span>';
    }
    if (!row.steps.length) return '<span class="mfy-muted">—</span>';
    return '<div class="mfy-steps">' + row.steps.map(function (s) {
      return '<span class="' + stepClass(s.op) + '">' + escapeHtml(s.label) + '</span>';
    }).join('') + '</div>';
  }

  function podCell(p, receiveMode) {
    if (!p) return '<span class="mfy-muted">—</span>';
    if (p.error) return '<span class="mfy-muted">—</span>';
    const change = CHANGE_TO_28.has(Number(p.statusId));
    const fixedLabel = receiveMode
      ? (LEAVE_STATUSES.has(Number(p.statusId)) ? 'ثابتة' : 'بدون تغيير')
      : 'ثابتة';
    return '#' + escapeHtml(p.statusId) + ' ' +
      (change ? '<span class="mfy-pill warn">← ' + TARGET_STATUS + '</span>' : '<span class="mfy-pill">' + fixedLabel + '</span>') +
      '<div class="mfy-sub">' + escapeHtml(p.statusName || '') + '</div>';
  }

  function planInsights(plan) {
    const rows = plan.rows || [];
    if (!rows.length) return '';
    const items = [];
    const apptRows = rows.filter(function (r) { return r.appointment; });
    if (apptRows.length) {
      const today0 = new Date();
      today0.setHours(0, 0, 0, 0);
      let overdue = 0;
      apptRows.forEach(function (r) {
        const d = parseAnyDate(String(r.appointment).split('|')[0].trim()) || parseAnyDate(r.appointment);
        if (d && d < today0) overdue++;
      });
      items.push('<b>' + apptRows.length + ' عليها ميعاد</b>' + (overdue ? ' — منها <b>' + overdue + ' متأخرة</b>' : ''));
    }
    const fixN = rows.filter(function (r) {
      return r.steps && r.steps.some(function (s) { return s.op === 'transfer' || s.op === 'redirect' || s.op === 'intake'; });
    }).length;
    if (fixN) items.push('<b>' + fixN + '</b> ستُحوَّل/تُدخَل تلقائيًا من مكانها');
    const blockedN = rows.filter(function (r) { return r.blocked; }).length;
    if (blockedN) items.push('<b>' + blockedN + '</b> بها ملاحظات تمنع التنفيذ');
    const s = plan.summary || {};
    const doneN = s.onTarget || 0;
    if (doneN) items.push('<b>' + doneN + '</b> ' + (plan.mode !== 'manifest' ? 'في موقع الاستلام بالفعل' : 'على المانيفست بالفعل'));
    const readyN = (s.ready || 0) + doneN;
    const pct = Math.round((readyN / rows.length) * 100);
    items.push('جاهزية الدفعة: <b>' + pct + '٪</b>');
    return '<div class="mw-insights"><b>قراءة ذكية للدفعة:</b> ' + items.join(' · ') + '</div>';
  }

  function renderPlan(plan) {
    $('mfy-result').hidden = false;
    $('mfy-insights').innerHTML = planInsights(plan);
    $('mfy-after').hidden = true;
    $('mfy-execBlock').hidden = false;
    $('mfy-chkConfirm').checked = false;
    $('mfy-chkDispatch').checked = false;
    $('mfy-execute').disabled = true;
    $('mfy-dispatch').hidden = true;

    $('mfy-draftBox').hidden = plan.mode !== 'manifest';
    if (plan.draft) {
      $('mfy-draftNum').textContent = plan.draft.number;
      $('mfy-draftState').textContent = 'مسودة موجودة';
    } else {
      $('mfy-draftNum').textContent = '(سيتم إنشاؤه عند التنفيذ)';
      $('mfy-draftState').textContent = 'مانيفست جديد';
    }

    const s = plan.summary;
    $('mfy-sum').innerHTML =
      '<span class="mfy-pill">' + s.total + ' شحنة</span>' +
      '<span class="mfy-pill ok">' + s.ready + ' جاهزة</span>' +
      (s.onTarget ? '<span class="mfy-pill ok">' + s.onTarget + (plan.mode !== 'manifest' ? ' في موقع الاستلام' : ' على المانيفست') + '</span>' : '') +
      (plan.rows.some(function (r) { return r.appointment; }) ? '<span class="mfy-pill bad">' + plan.rows.filter(function (r) { return r.appointment; }).length + ' عليها ميعاد</span>' : '') +
      (s.blocked ? '<span class="mfy-pill bad">' + s.blocked + ' ذات ملاحظات</span>' : '');

    $('mfy-planBody').innerHTML = plan.rows.map(function (r) {
      return '<tr' + (r.appointment ? ' class="mw-row-appt"' : '') + '>' +
        '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td>' + escapeHtml(r.status) +
          '<div class="mfy-sub">' + escapeHtml(r.location) + ' / ' + escapeHtml(r.section) + '</div>' +
          (r.issuer ? '<div class="mfy-sub">الإصدار: ' + escapeHtml(r.issuer) + '</div>' : '') +
          (r.appointment ? '<div class="mfy-appt">ميعاد: ' + escapeHtml(r.appointment) + '</div>' : '') + '</td>' +
        '<td>' + podCell(r.pod, plan.mode !== 'manifest') + '</td>' +
        '<td>' + planCell(r) + '</td>' +
        '</tr>';
    }).join('');

    $('mfy-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (s.ready + s.onTarget === 0) {
      $('mfy-previewHint').textContent = 'لا توجد شحنات قابلة للتنفيذ في هذه الدفعة.';
    }
  }

  /* ------------------------------ التنفيذ ------------------------------ */

  /* -------- عرض لايف أثناء التنفيذ: كل شحنة أول بأول -------- */

  /* -------- سجل مسح حي تحت خانة الأرقام (زي شاشة الـDRS) -------- */

  const scanState = { rows: {}, order: [], queue: [], running: 0 };
  let scanTimer = null;

  async function analyzeScanAwb(awb) {
    const t = await track(awb);
    let pod = { bill: null, row: null };
    try { pod = await podSearch(awb); } catch (e) {}
    const meta = extractShipmentMeta(pod.bill);
    return {
      awb: awb,
      status: t.status || '',
      location: t.location || '',
      section: t.section || '',
      issuer: meta.issuer,
      appointment: meta.appointment,
      podStatus: pod.row ? ('#' + pod.row.StatusID + ' ' + (pod.row.StatusName || '')) : '—',
      pending: false,
    };
  }

  // توحيد شكل الميعاد: "Dec-2026-17" ← "17-Dec-2026" عشان يكون واضح ومقروء.
  function fmtApptLabel(v) {
    const s = String(v || '').trim();
    const m = /^([A-Za-z]{3})-(\d{4})-(\d{1,2})$/.exec(s);
    if (m) return m[3] + '-' + m[1] + '-' + m[2];
    return s;
  }

  function scanStatusChip(s) {
    if (!s) return '<span class="mw-st">—</span>';
    const t = String(s);
    let cls = '';
    if (/delivered|good condition|تسليم|مسلم/i.test(t)) cls = ' ok';
    else if (/return|مرتجع|re attempt|undelivered|not found|بدون|معلق/i.test(t)) cls = ' warn';
    else if (/transit|out for delivery|الطريق|توزيع/i.test(t)) cls = ' info';
    return '<span class="mw-st' + cls + '">' + escapeHtml(t) + '</span>';
  }

  function scanRowHtml(r) {
    const newCls = r._new ? ' mw-row-new' : '';
    if (r.pending) {
      return '<tr data-scan-awb="' + escapeHtml(r.awb) + '" class="mw-scan-row mw-live-pending' + newCls + '">' +
        '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td colspan="5"><span class="mw-spin"></span> <span class="mfy-muted">جارٍ الفحص…</span></td></tr>';
    }
    if (r.error) {
      return '<tr data-scan-awb="' + escapeHtml(r.awb) + '" class="mw-scan-row' + newCls + '">' +
        '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td colspan="5" class="mw-scan-err">' + escapeHtml(r.error) + '</td></tr>';
    }
    return '<tr data-scan-awb="' + escapeHtml(r.awb) + '" class="mw-scan-row' +
      (r.appointment ? ' is-appt' : '') + newCls + '">' +
      '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
      '<td class="mw-scan-apptcell">' +
        (r.appointment ? '<span class="mw-appt-chip">' + escapeHtml(fmtApptLabel(r.appointment)) + '</span>' : '<span class="mw-none">—</span>') +
      '</td>' +
      '<td>' + scanStatusChip(r.status) + '</td>' +
      '<td class="mw-scan-loc"><b>' + escapeHtml(r.location || '—') + '</b>' +
        '<span>' + escapeHtml(r.section || '—') + '</span></td>' +
      '<td class="mw-scan-issuer">' + escapeHtml(r.issuer || '—') + '</td>' +
      '<td class="mw-scan-pod">' + escapeHtml(r.podStatus || '—') + '</td></tr>';
  }

  function renderScanLog() {
    const wrap = $('mfy-scanLogWrap');
    const bodyEl = $('mfy-scanBody');
    if (!wrap || !bodyEl) return;
    // آخر شحنة مكتوبة تظهر أول صف في السجل (عكس ترتيب الخانة).
    const order = scanState.order.slice().reverse();
    wrap.hidden = !order.length;
    bodyEl.innerHTML = order.map(function (awb) {
      const r = scanState.rows[awb];
      return r ? scanRowHtml(r) : '';
    }).join('');
    const cnt = $('mfy-scanCount');
    if (cnt) {
      const appt = order.filter(function (awb) {
        const r = scanState.rows[awb];
        return r && r.appointment;
      }).length;
      cnt.textContent = order.length + ' شحنة' + (appt ? ' · ' + appt + ' عليها ميعاد' : '');
    }
    Object.keys(scanState.rows).forEach(function (k) { scanState.rows[k]._new = false; });
  }

  function pumpScanQueue() {
    while (scanState.running < 3 && scanState.queue.length) {
      const awb = scanState.queue.shift();
      scanState.running++;
      (async function () {
        try {
          const r = await analyzeScanAwb(awb);
          r._new = true;
          if (scanState.rows[awb]) scanState.rows[awb] = r;
        } catch (e) {
          if (scanState.rows[awb]) scanState.rows[awb] = { awb: awb, error: e.message, pending: false, _new: true };
        }
        scanState.running--;
        renderScanLog();
        pumpScanQueue();
      })();
    }
  }

  function syncScanLog() {
    const list = parseAwbs($('mfy-awbs').value);
    scanState.order = scanState.order.filter(function (awb) { return list.indexOf(awb) >= 0; });
    Object.keys(scanState.rows).forEach(function (awb) {
      if (list.indexOf(awb) < 0) delete scanState.rows[awb];
    });
    scanState.queue = scanState.queue.filter(function (awb) { return list.indexOf(awb) >= 0; });
    list.forEach(function (awb) {
      if (!scanState.rows[awb]) {
        scanState.rows[awb] = { awb: awb, pending: true, _new: true };
        scanState.queue.push(awb);
      }
    });
    scanState.order = list.slice();
    renderScanLog();
    pumpScanQueue();
  }

  function scheduleScanSync() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(syncScanLog, 450);
  }

  function liveRowEl(awb) {
    return shadow.querySelector('[data-live-awb="' + awb + '"]');
  }

  function setupLiveRows(plan) {
    const awbs = plan.awbs || [];
    const byAwb = {};
    (plan.rows || []).forEach(function (r) { byAwb[r.awb] = r; });
    $('mfy-result').hidden = false;
    $('mfy-execBlock').hidden = true;
    $('mfy-after').hidden = false;
    $('mfy-execDraftBox').hidden = true;
    $('mfy-execSum').innerHTML =
      '<span class="mfy-pill">' + awbs.length + ' شحنة</span>' +
      '<span class="mfy-pill warn">جارٍ التنفيذ…</span>';
    $('mfy-execBody').innerHTML = awbs.map(function (awb) {
      const pr = byAwb[awb] || {};
      return '<tr data-live-awb="' + escapeHtml(awb) + '" class="mw-live-pending' + (pr.appointment ? ' mw-row-appt' : '') + '">' +
        '<td class="awb">' + escapeHtml(awb) + (pr.appointment ? '<div class="mfy-appt">ميعاد: ' + escapeHtml(pr.appointment) + '</div>' : '') + '</td>' +
        '<td class="mw-live-act"><span class="mfy-muted">في الانتظار…</span></td>' +
        '<td><span class="mfy-pill">لم تبدأ</span></td>' +
        '<td class="mfy-sub">—</td></tr>';
    }).join('');
    $('mfy-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function liveEvent(ev) {
    if (ev.awb && ev.awb !== '—') {
      const tr = liveRowEl(ev.awb);
      if (tr) {
        tr.classList.remove('mw-live-pending');
        const cell = tr.querySelector('.mw-live-act');
        if (cell) cell.innerHTML = '<span class="mw-spin"></span> ' + escapeHtml(ev.message);
        const verdict = tr.children[2];
        if (verdict) verdict.innerHTML = '<span class="mfy-pill warn">جارٍ التنفيذ</span>';
      }
    } else {
      $('mfy-previewHint').textContent = ev.message;
    }
  }

  function liveRowDone(res) {
    const tr = liveRowEl(res.awb);
    if (!tr) return;
    tr.classList.remove('mw-live-pending');
    tr.dataset.done = res.ok ? 'ok' : 'fail';
    const acts = res.actions && res.actions.length
      ? res.actions.map(function (a) { return '<span class="mfy-step done">' + escapeHtml(a) + '</span>'; }).join('')
      : (res.note ? '<span class="mfy-step">' + escapeHtml(res.note) + '</span>' : '<span class="mfy-muted">—</span>');
    const cell = tr.querySelector('.mw-live-act');
    if (cell) cell.innerHTML = '<div class="mfy-steps">' + acts + '</div>';
    const verdict = tr.children[2];
    if (verdict) {
      verdict.innerHTML = res.ok
        ? '<span class="mfy-pill ok">تم</span>'
        : '<span class="mfy-pill bad">فشل</span><div class="mfy-sub">' + escapeHtml(res.error || '') + '</div>';
    }
    const fin = tr.children[3];
    if (fin) fin.textContent = res.final || '—';
    const rows = shadow.querySelectorAll('#mfy-execBody tr[data-live-awb]');
    let ok = 0, fail = 0;
    rows.forEach(function (r) {
      if (r.dataset.done === 'ok') ok++;
      else if (r.dataset.done === 'fail') fail++;
    });
    $('mfy-execSum').innerHTML =
      '<span class="mfy-pill">' + rows.length + ' شحنة</span>' +
      '<span class="mfy-pill ok">' + ok + ' تمت</span>' +
      (fail ? '<span class="mfy-pill bad">' + fail + ' فشلت</span>' : '') +
      (ok + fail < rows.length ? '<span class="mfy-pill warn">جارٍ التنفيذ…</span>' : '');
  }

  async function doExecute() {
    if (state.busy || !state.plan) return;
    if ($('mfy-chkConfirm').checked !== true) {
      toast('يجب التأكيد على مراجعة الخطة أولًا', true);
      return;
    }
    const awbs = parseAwbs($('mfy-awbs').value);
    const from = readPair('mfy-from');
    const to = readPair('mfy-to');
    if (inputsKey(awbs, from, to) !== state.plan.key) {
      toast('تغيّرت البيانات — يُرجى إجراء معاينة أخرى', true);
      invalidate();
      return;
    }

    const effMode = effectiveMode();
    const dispatch = effMode === 'manifest' && $('mfy-chkDispatch').checked;
    const ok = effMode === 'receive'
      ? await mwConfirm(
          state.mode === 'internal' ? 'تأكيد الاستلام الداخلي' : 'تأكيد الاستلام',
          (state.mode === 'internal' ? 'سيتم استلام الشحنات داخليًا في ' : 'سيتم استلام الشحنات في ') + locName(state.meta, to.loc) + ' / ' + secName(state.meta, to.sec) + ':\n' +
          '- استلام الشحنات الموجّهة صحيحًا إلى هذا الفرع\n' +
          '- Take in here / تحويل الشحنات الموجودة في فروع أخرى أو الموجّهة خطأ\n' +
          '- نقل داخلي إلى القسم المحدد عند الحاجة\n' +
          '- تسجيل كل تصحيحات الفروع في سجل التصحيحات\n\n' +
          'هل أنت متأكد؟',
          'تنفيذ الاستلام',
          true
        )
      : await mwConfirm(
          'تأكيد التنفيذ',
          'سيتم تنفيذ العمليات على النظام فعليًا:\n' +
          '- تغيير حالة POD عند الحاجة\n' +
          '- تحويل داخلي / استلام عند الحاجة\n' +
          '- إضافة الشحنات إلى المانيفست' +
          (dispatch ? '\n- وإرسال المانيفست' : '') +
          '\n\nهل أنت متأكد؟',
          'تنفيذ العمليات',
          true
        );
    if (!ok) return;

    setBusy(true, effMode === 'receive' ? 'جارٍ تنفيذ الاستلام…' : 'جارٍ تنفيذ العمليات…');
    setupLiveRows(state.plan);
    try {
      const run = effMode === 'receive'
        ? await executeReceivePlan(state.plan, { onEvent: liveEvent, onRow: liveRowDone })
        : await executePlan(state.plan, dispatch, {
            onEvent: liveEvent,
            onRow: liveRowDone,
          });
      state.plan = null;
      setBusy(false, '');
      renderRun(run);
      state.lastRun = run;
      saveLog(run);
      renderLogs();
      toast(
        run.summary.failed
          ? 'اكتمل: ' + run.summary.ok + ' نجحت و' + run.summary.failed + ' فشلت — راجع السجل'
          : 'اكتمل: ' + run.summary.ok + ' شحنة تمت بنجاح',
        !!run.summary.failed
      );
    } catch (e) {
      setBusy(false, '');
      toast(e.message, true);
      if (/الجلسة|دخول/.test(e.message)) setConn(false, 'يلزم تسجيل الدخول');
    }
  }

  function renderRun(run) {
    $('mfy-result').hidden = false;
    $('mfy-execBlock').hidden = true;
    $('mfy-after').hidden = false;
    $('mfy-chkConfirm').checked = false;
    $('mfy-execute').disabled = true;

    const s = run.summary || { ok: 0, failed: 0, total: 0 };
    $('mfy-execSum').innerHTML =
      '<span class="mfy-pill">' + s.total + ' شحنة</span>' +
      '<span class="mfy-pill ok">' + s.ok + ' نجحت</span>' +
      (s.failed ? '<span class="mfy-pill bad">' + s.failed + ' فشلت</span>' : '') +
      (run.dispatched ? '<span class="mfy-pill ok">تم إرسال ' + escapeHtml(run.dispatched) + '</span>' : '');

    if (run.draft) {
      $('mfy-execDraftBox').hidden = false;
      $('mfy-execDraftNum').textContent = run.draft.number;
      $('mfy-execDraftState').textContent = run.dispatched ? 'تم الإرسال' : 'مسودة — لم تُرسل بعد';
      $('mfy-execDraftState').className = 'mfy-pill ' + (run.dispatched ? 'ok' : '');
      $('mfy-dispatch').hidden = !!run.dispatched;
      $('mfy-dispatch').dataset.id = run.draft.id;
      $('mfy-dispatch').disabled = false;
    } else {
      $('mfy-execDraftBox').hidden = true;
    }

    $('mfy-execBody').innerHTML = (run.rows || []).map(function (row) {
      const acts = row.actions && row.actions.length
        ? row.actions.map(function (a) { return '<span class="mfy-step done">✔ ' + escapeHtml(a) + '</span>'; }).join('')
        : (row.note ? '<span class="mfy-step">' + escapeHtml(row.note) + '</span>' : '<span class="mfy-muted">—</span>');
      const verdict = row.ok
        ? '<span class="mfy-pill ok">تم</span>'
        : '<span class="mfy-pill bad">فشل</span><div class="mfy-sub">' + escapeHtml(row.error || '') + '</div>';
      return '<tr' + (row.before && row.before.appointment ? ' class="mw-row-appt"' : '') + '>' +
        '<td class="awb">' + escapeHtml(row.awb) + (row.before && row.before.appointment ? '<div class="mfy-appt">ميعاد: ' + escapeHtml(row.before.appointment) + '</div>' : '') + '</td>' +
        '<td><div class="mfy-steps">' + acts + '</div></td>' +
        '<td>' + verdict + '</td>' +
        '<td class="mfy-sub">' + escapeHtml(row.final || '—') + '</td>' +
        '</tr>';
    }).join('');

    if (run.dispatchError) {
      $('mfy-execSum').insertAdjacentHTML('beforeend',
        '<span class="mfy-pill bad">فشل إرسال المانيفست: ' + escapeHtml(run.dispatchError) + '</span>');
    }

    $('mfy-previewHint').textContent = 'اكتمل التنفيذ — التفاصيل في تبويب السجل.';
  }

  async function dispatchNow() {
    const id = Number($('mfy-dispatch').dataset.id || 0);
    if (!id) return;
    if (!(await mwConfirm('إرسال المانيفست', 'إرسال المانيفست ' + $('mfy-execDraftNum').textContent + ' إلى الفرع؟', 'إرسال', false))) return;
    setBusy(true, 'جارٍ إرسال المانيفست…');
    try {
      const r = await mf('dispatch', { id: id });
      $('mfy-execDraftState').textContent = 'تم الإرسال';
      $('mfy-execDraftState').className = 'mfy-pill ok';
      $('mfy-dispatch').hidden = true;
      $('mfy-execSum').insertAdjacentHTML('beforeend',
        '<span class="mfy-pill ok">تم إرسال ' + escapeHtml(r.manifest.header.number) + '</span>');
      toast('تم إرسال المانيفست ' + r.manifest.header.number);
    } catch (e) {
      toast(e.message, true);
    } finally {
      setBusy(false, '');
    }
  }

  /* -------------------------------- السجل ------------------------------- */

  /* ------------------------- سجل تصحيحات الفروع ------------------------- */

  function loadMisroutes() {
    return lsGet(LS_MISROUTES, []);
  }

  function recordMisroute(entry) {
    try {
      const list = loadMisroutes();
      entry.ts = new Date().toISOString();
      entry.user = (state.meta && state.meta.user) || '';
      list.unshift(entry);
      lsSet(LS_MISROUTES, list.slice(0, 500));
    } catch (e) {}
  }

  function misrouteWhen(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function mwDayKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function mwDayLabel(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (mwDayKey(d) === mwDayKey(today)) return 'اليوم';
    if (mwDayKey(d) === mwDayKey(yesterday)) return 'أمس';
    return d.toLocaleDateString('ar-EG', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  function mwTimeLabel(iso) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  }

  /* ------------------------- Smart Search (فحص العالق) ------------------------- */

  let smartState = { results: [], filter: 'all', busy: false, threshold: 3 };

  async function analyzeSmartAwb(awb, thresholdDays) {
    const t = await track(awb);
    let pod = { bill: null, rows: [] };
    try { pod = await podSearch(awb); } catch (e) {}
    const meta = extractShipmentMeta(pod.bill);

    let lastDate = null;
    (pod.rows || []).forEach(function (r) {
      const d = parseAnyDate(r.Rec_DateTime) || parseAnyDate(r.DRS_Date);
      if (d && (!lastDate || d > lastDate)) lastDate = d;
    });
    let lastKind = lastDate ? 'آخر POD' : '';
    if (!lastDate && pod.bill && pod.bill.BillDate) {
      lastDate = parseAnyDate(pod.bill.BillDate);
      lastKind = lastDate ? 'إنشاء الشحنة' : '';
    }
    let days = null;
    if (lastDate) {
      const today0 = new Date();
      today0.setHours(0, 0, 0, 0);
      const last0 = new Date(lastDate.getFullYear(), lastDate.getMonth(), lastDate.getDate());
      days = Math.round((today0 - last0) / 86400000);
    }

    const sidMatch = /^#(\d+)/.exec(t.status || '');
    const sid = sidMatch ? Number(sidMatch[1]) : null;
    const transit = findTransit(t);
    const openM = openLines(t).map(function (m) {
      return m.manifest.number + ' ← ' + (m.manifest.to || '');
    }).join(' · ');

    let cat = 'ok';
    let catLabel = 'طبيعية';
    if (sid != null && [6, 84, 85].indexOf(sid) >= 0) { cat = 'done'; catLabel = 'مسلّمة/مكتملة'; }
    else if (transit) { cat = 'transit'; catLabel = 'في الطريق'; }
    else if (days != null && days >= thresholdDays) { cat = 'stuck'; catLabel = 'عالقة'; }
    else if (days == null) { cat = 'unknown'; catLabel = 'بدون بيانات حركة'; }

    return {
      awb: awb,
      status: t.status || '',
      location: t.location || '',
      section: t.section || '',
      issuer: meta.issuer,
      appointment: meta.appointment,
      lastDateStr: lastDate ? fmtPodDateTime(lastDate, '09:00').slice(0, 10) : '',
      lastKind: lastKind,
      days: days,
      cat: cat,
      catLabel: catLabel,
      manifests: openM,
    };
  }

  function smartRowHtml(r) {
    if (r.pending) {
      return '<tr class="mw-live-pending"><td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td colspan="7"><span class="mw-spin"></span> <span class="mfy-muted">جارٍ الفحص…</span></td></tr>';
    }
    if (r.error) {
      return '<tr><td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td colspan="6"><span class="mfy-pill bad">خطأ</span> ' + escapeHtml(r.error) + '</td>' +
        '<td><span class="mfy-pill bad">خطأ</span></td></tr>';
    }
    const daysTxt = r.days == null ? '—' : (r.days === 0 ? 'اليوم' : (r.days === 1 ? 'أمس' : 'منذ ' + r.days + ' يوم'));
    const lastTxt = r.lastDateStr ? (r.lastDateStr + ' (' + r.lastKind + ')') : '—';
    const pillCls = r.cat === 'stuck' ? 'bad' : (r.cat === 'done' ? 'ok' : (r.cat === 'transit' ? 'warn' : ''));
    return '<tr class="mw-radar-' + r.cat + (r.appointment ? ' mw-row-appt' : '') + '">' +
      '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
      '<td>' + escapeHtml(r.status) + '</td>' +
      '<td>' + escapeHtml(r.location) + ' / ' + escapeHtml(r.section) +
        (r.manifests ? '<div class="mfy-sub">' + escapeHtml(r.manifests) + '</div>' : '') + '</td>' +
      '<td>' + escapeHtml(lastTxt) + '</td>' +
      '<td>' + escapeHtml(daysTxt) + '</td>' +
      '<td>' + escapeHtml(r.issuer || '—') + '</td>' +
      '<td>' + (r.appointment ? '<span class="mfy-appt">' + escapeHtml(r.appointment) + '</span>' : '—') + '</td>' +
      '<td><span class="mfy-pill ' + pillCls + '">' + escapeHtml(r.catLabel) + '</span></td></tr>';
  }

  function renderSmartRows() {
    const bodyEl = $('mfy-smartBody');
    if (!bodyEl) return;
    const sumEl = $('mfy-smartSum');
    const filtEl = $('mfy-smartFilters');
    const xlsxBtn = $('mfy-smartXlsx');
    const all = smartState.results;
    const doneList = all.filter(function (r) { return !r.pending; });
    if (filtEl) filtEl.hidden = !doneList.length;
    if (xlsxBtn) xlsxBtn.disabled = !doneList.length || smartState.busy;
    if (sumEl) {
      const stuck = doneList.filter(function (r) { return r.cat === 'stuck'; }).length;
      const transitN = doneList.filter(function (r) { return r.cat === 'transit'; }).length;
      const doneN = doneList.filter(function (r) { return r.cat === 'done'; }).length;
      const apptN = doneList.filter(function (r) { return r.appointment; }).length;
      sumEl.innerHTML = doneList.length
        ? '<span class="mfy-pill">' + all.length + ' شحنة</span>' +
          '<span class="mfy-pill bad">' + stuck + ' عالقة</span>' +
          '<span class="mfy-pill warn">' + transitN + ' في الطريق</span>' +
          '<span class="mfy-pill ok">' + doneN + ' مسلّمة</span>' +
          (apptN ? '<span class="mfy-pill bad">' + apptN + ' عليها ميعاد</span>' : '')
        : '';
    }
    if (!all.length) {
      bodyEl.innerHTML = '<tr><td colspan="8" style="text-align:center" class="mfy-muted">الصق الأرقام ودوس «فحص الشحنات»</td></tr>';
      return;
    }
    const f = smartState.filter;
    const rows = all.filter(function (r) {
      if (r.pending) return f === 'all';
      if (f === 'stuck') return r.cat === 'stuck';
      if (f === 'appt') return !!r.appointment;
      if (f === 'transit') return r.cat === 'transit';
      if (f === 'done') return r.cat === 'done';
      return true;
    });
    bodyEl.innerHTML = rows.length
      ? rows.map(smartRowHtml).join('')
      : '<tr><td colspan="8" style="text-align:center" class="mfy-muted">لا توجد نتائج مطابقة لهذا الفلتر.</td></tr>';
  }

  function saveSmartResults() {
    try {
      lsSet(LS_SMART, {
        at: new Date().toISOString(),
        threshold: smartState.threshold || 3,
        results: smartState.results.filter(function (r) { return !r.pending; }),
      });
    } catch (e) {}
  }

  function loadSmartResults() {
    const saved = lsGet(LS_SMART, null);
    if (saved && Array.isArray(saved.results) && saved.results.length) {
      smartState.results = saved.results;
      smartState.threshold = saved.threshold || 3;
      const dEl = $('mfy-smartDays');
      if (dEl) dEl.value = smartState.threshold;
      renderSmartRows();
      const h = $('mfy-smartHint');
      if (h) h.textContent = 'آخر فحص محفوظ: ' + mwDayLabel(saved.at) + ' ' + mwTimeLabel(saved.at);
      const cnt = $('mfy-smartCount');
      if (cnt) cnt.textContent = smartState.results.length + ' شحنة';
    }
  }

  async function doSmartSearch() {
    if (smartState.busy) return;
    const awbs = parseAwbs($('mfy-smartAwbs').value);
    if (!awbs.length) { toast('الصق أرقام الشحنات أولًا', true); return; }
    let threshold = parseInt($('mfy-smartDays').value, 10);
    if (!threshold || threshold < 1) threshold = 3;
    if (threshold > 90) threshold = 90;
    smartState.threshold = threshold;
    smartState.busy = true;
    smartState.results = awbs.map(function (awb) { return { awb: awb, pending: true }; });
    renderSmartRows();
    const hint = $('mfy-smartHint');
    for (let i = 0; i < awbs.length; i++) {
      if (hint) hint.textContent = 'جارٍ فحص الشحنة ' + awbs[i] + ' (' + (i + 1) + '/' + awbs.length + ')…';
      try {
        smartState.results[i] = await analyzeSmartAwb(awbs[i], threshold);
      } catch (e) {
        smartState.results[i] = { awb: awbs[i], error: e.message, cat: 'error', catLabel: 'خطأ', status: '', location: '', section: '', issuer: '', appointment: null, lastDateStr: '', lastKind: '', days: null, manifests: '' };
      }
      renderSmartRows();
    }
    smartState.busy = false;
    saveSmartResults();
    renderSmartRows();
    if (hint) hint.textContent = 'اكتمل الفحص — النتائج محفوظة وتقدر تحملها Excel في أي وقت.';
    toast('اكتمل فحص Smart Search: ' + awbs.length + ' شحنة');
  }

  function buildSmartXlsx() {
    const widths = [16, 34, 28, 18, 30, 26, 22, 30];
    const rows = [];
    rows.push(['Smart Search — تقرير فحص الشحنات']);
    rows.push(['تاريخ الفحص', new Date().toLocaleString('ar-EG')]);
    rows.push(['المستخدم', (state.meta && state.meta.user) || '']);
    rows.push(['حد العالق', 'منذ ' + (smartState.threshold || 3) + ' أيام بدون حركة']);
    rows.push([]);
    rows.push(['رقم الشحنة', 'الحالة', 'الموقف الحالي', 'آخر حركة', 'منذ', 'نوع الإصدار', 'ميعاد', 'التصنيف']);
    smartState.results.filter(function (r) { return !r.pending; }).forEach(function (r) {
      rows.push([
        r.awb || '',
        r.error ? ('خطأ: ' + r.error) : (r.status || ''),
        ((r.location || '') + ' / ' + (r.section || '')).trim(),
        r.lastDateStr ? (r.lastDateStr + ' (' + (r.lastKind || '') + ')') : '',
        r.days == null ? '' : (r.days === 0 ? 'اليوم' : (r.days === 1 ? 'أمس' : 'منذ ' + r.days + ' يوم')),
        r.issuer || '',
        r.appointment || '',
        r.catLabel || '',
      ]);
    });
    const colsXml = '<cols>' + widths.map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }).join('') + '</cols>';
    const sheetRows = rows.map(function (row, ri) {
      const rNum = ri + 1;
      const cells = row.map(function (val, ci) {
        if (val === '' || val == null) return '';
        return '<c r="' + colLetter(ci + 1) + rNum + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(val) + '</t></is></c>';
      }).join('');
      return '<row r="' + rNum + '">' + cells + '</row>';
    }).join('');
    const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>' +
      colsXml + '<sheetData>' + sheetRows + '</sheetData></worksheet>';
    const workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="Smart Search" sheetId="1" r:id="rId1"/></sheets></workbook>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';
    const wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '</Relationships>';
    const bytes = zipStore([
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rels },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: wbRels },
      { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
    ]);
    return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function downloadSmartXlsx() {
    if (!smartState.results.some(function (r) { return !r.pending; })) {
      toast('لا توجد نتائج لتنزيلها', true);
      return;
    }
    const blob = buildSmartXlsx();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const p2 = function (n) { return String(n).padStart(2, '0'); };
    a.href = url;
    a.download = 'smart-search-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    toast('تم تنزيل تقرير Smart Search');
  }

  function openSmartPanel() {
    const panel = $('mfy-smartPanel');
    if (!panel) return;
    if (state.meta) {
      const uEl = $('mfy-smartUser');
      if (uEl) uEl.textContent = state.meta.user + ' · ' + (state.meta.locationName || '');
    }
    panel.classList.add('show');
    renderSmartRows();
    setTimeout(function () { try { $('mfy-smartAwbs').focus(); } catch (e) {} }, 40);
  }

  function closeSmartPanel() {
    const p = $('mfy-smartPanel');
    if (p) p.classList.remove('show');
  }

  function attachSmartPanelControls() {
    const panel = $('mfy-smartPanel');
    const head = $('mfy-smartHead');
    const grip = $('mfy-smartResize');
    const closeBtn = $('mfy-smartClose');
    if (closeBtn) closeBtn.addEventListener('click', closeSmartPanel);
    if (!panel || !head) return;
    let drag = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;
      const r = panel.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      panel.style.left = r.left + 'px';
      panel.style.top = r.top + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.width = r.width + 'px';
      panel.style.height = r.height + 'px';
      panel.style.maxHeight = 'none';
      head.classList.add('grabbing');
      try { head.setPointerCapture(e.pointerId); } catch (x) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      panel.style.left = Math.max(0, Math.min(e.clientX - drag.dx, window.innerWidth - 80)) + 'px';
      panel.style.top = Math.max(0, Math.min(e.clientY - drag.dy, window.innerHeight - 60)) + 'px';
    });
    function endDrag() {
      if (drag) { drag = null; head.classList.remove('grabbing'); }
    }
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    if (grip) {
      let rz = null;
      grip.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        const r = panel.getBoundingClientRect();
        rz = { x: e.clientX, y: e.clientY, w: r.width, h: r.height };
        panel.style.left = r.left + 'px';
        panel.style.top = r.top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
        panel.style.maxHeight = 'none';
        try { grip.setPointerCapture(e.pointerId); } catch (x) {}
      });
      grip.addEventListener('pointermove', function (e) {
        if (!rz) return;
        panel.style.width = Math.max(380, rz.w + (e.clientX - rz.x)) + 'px';
        panel.style.height = Math.max(320, rz.h + (e.clientY - rz.y)) + 'px';
      });
      grip.addEventListener('pointerup', function () { rz = null; });
      grip.addEventListener('pointercancel', function () { rz = null; });
    }
  }

  function renderMisroutes() {
    const box = $('mfy-fixList');
    if (!box) return;
    const all = loadMisroutes();
    const countEl = $('mfy-fixCount');
    const searchEl = $('mfy-fixSearch');
    const q = normName(searchEl ? searchEl.value : '');
    const entries = all.filter(function (e) {
      if (!q) return true;
      const hay = normName([e.awb, e.foundLoc, e.foundSec, e.action, e.toLoc, e.toSec, e.manifest].join(' '));
      return hay.indexOf(q) >= 0;
    }).slice().sort(function (a, b) { return new Date(b.ts) - new Date(a.ts); });

    if (countEl) {
      const takeIn = all.filter(function (e) { return String(e.action || '').indexOf('Take in here') >= 0; }).length;
      const transfers = all.filter(function (e) { return String(e.action || '').indexOf('تحويل') >= 0; }).length;
      countEl.textContent = all.length
        ? ('إجمالي ' + all.length + ' تصحيحًا' + (entries.length !== all.length ? (' — تظهر ' + entries.length) : '') +
           ' · Take in here: ' + takeIn + ' · تحويل بين الفروع: ' + transfers)
        : '';
    }
    if (!all.length) {
      box.innerHTML = '<span class="mfy-hint">لا توجد تصحيحات مسجلة بعد.</span>';
      return;
    }
    if (!entries.length) {
      box.innerHTML = '<span class="mfy-hint">لا توجد نتائج مطابقة للبحث.</span>';
      return;
    }
    let html = '';
    let lastKey = '';
    entries.forEach(function (e) {
      const key = mwDayKey(new Date(e.ts));
      if (key !== lastKey) {
        lastKey = key;
        html += '<div class="mfy-log-day">' + escapeHtml(mwDayLabel(e.ts)) + '</div>';
      }
      html += '<div class="mfy-logitem mfy-fixitem">' +
        '<div class="mfy-logitem-head"><span class="fix-awb">' + escapeHtml(e.awb) + '</span>' +
        '<span class="mfy-logitem-time">' + escapeHtml(mwTimeLabel(e.ts)) + '</span></div>' +
        '<span>كانت في: ' + escapeHtml(e.foundLoc || '—') + ' / ' + escapeHtml(e.foundSec || '—') + '</span>' +
        '<span>الإجراء: ' + escapeHtml(e.action || '') + ' ← ' + escapeHtml(e.toLoc || '') + ' / ' + escapeHtml(e.toSec || '') + '</span>';
      if (e.manifest) {
        html += '<span>المنافيست الأصلي: ' + escapeHtml(e.manifest) + '</span>';
      }
      html += '</div>';
    });
    box.innerHTML = html;
  }

  function downloadMisroutes() {
    const list = loadMisroutes();
    if (!list.length) { toast('لا توجد تصحيحات مسجلة', true); return; }
    const cell = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    const head = ['التاريخ', 'المستخدم', 'رقم الشحنة', 'كانت في الفرع', 'كانت في القسم', 'المنافيست الأصلي', 'الإجراء', 'نُقلت إلى الفرع', 'نُقلت إلى القسم'];
    const rows = list.map(function (e) {
      return [misrouteWhen(e.ts), e.user || '', e.awb || '', e.foundLoc || '', e.foundSec || '', e.manifest || '', e.action || '', e.toLoc || '', e.toSec || ''].map(cell).join(',');
    });
    const csv = '\uFEFF' + head.map(cell).join(',') + '\r\n' + rows.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const p2 = function (n) { return String(n).padStart(2, '0'); };
    a.href = url;
    a.download = 'manifest-misroute-fixes-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    toast('تم تنزيل سجل التصحيحات (' + list.length + ')');
  }

  function loadLogs() {
    return lsGet(LS_LOGS, []);
  }

  function saveLog(run) {
    const logs = loadLogs();
    logs.unshift(run);
    lsSet(LS_LOGS, logs.slice(0, MAX_LOGS));
  }

  function logText(run) {
    const d = new Date(run.at);
    const lines = [];
    lines.push('التاريخ: ' + d.toLocaleString('ar-EG'));
    lines.push('المستخدم: ' + run.user);
    lines.push('من: ' + run.fromName);
    lines.push('إلى: ' + run.toName);
    lines.push((run.mode && run.mode !== 'manifest') ? ((run.mode === 'internal' ? 'الوضع: استلام داخلي في ' : 'الوضع: استلام في ') + (run.toName || '')) : ('المانيفست: ' + (run.draft ? run.draft.number : 'لم يُنشأ')));
    lines.push('');
    (run.events || []).forEach(function (ev) {
      lines.push(ev.t + '  ' + ev.awb + '  ' + ev.message);
    });
    lines.push('');
    lines.push('النتيجة: ' + run.summary.ok + ' نجحت · ' + run.summary.failed + ' فشلت');
    if (run.dispatched) lines.push('تم إرسال المانيفست: ' + run.dispatched);
    if (run.dispatchError) lines.push('فشل إرسال المانيفست: ' + run.dispatchError);
    return lines.join('\n');
  }

  function renderLogs() {
    const logs = loadLogs();
    const box = $('mfy-logList');
    const countEl = $('mfy-logCount');
    const searchEl = $('mfy-logSearch');
    const q = normName(searchEl ? searchEl.value : '');
    const entries = logs.map(function (run, i) { return { run: run, i: i }; }).filter(function (x) {
      if (!q) return true;
      const run = x.run;
      const hay = normName([
        run.fromName, run.toName,
        run.draft ? run.draft.number : '',
        (run.rows || []).map(function (r) { return r.awb; }).join(' '),
      ].join(' '));
      return hay.indexOf(q) >= 0;
    }).sort(function (a, b) { return new Date(b.run.at) - new Date(a.run.at); });

    if (countEl) {
      countEl.textContent = logs.length
        ? ('إجمالي ' + logs.length + ' عملية محفوظة' + (entries.length !== logs.length ? (' — تظهر ' + entries.length) : ''))
        : '';
    }
    if (!logs.length) {
      box.innerHTML = '<span class="mfy-hint">لا توجد عمليات بعد.</span>';
      $('mfy-logText').hidden = true;
      $('mfy-logDownload').disabled = true;
      return;
    }
    if (!entries.length) {
      box.innerHTML = '<span class="mfy-hint">لا توجد نتائج مطابقة للبحث.</span>';
      return;
    }
    let html = '';
    let lastKey = '';
    entries.forEach(function (x) {
      const run = x.run;
      const key = mwDayKey(new Date(run.at));
      if (key !== lastKey) {
        lastKey = key;
        html += '<div class="mfy-log-day">' + escapeHtml(mwDayLabel(run.at)) + '</div>';
      }
      html += '<div class="mfy-logitem" data-i="' + x.i + '" role="button" tabindex="0">' +
        '<div class="mfy-logitem-head"><span class="mfy-logitem-route">' +
        escapeHtml(run.fromName) + ' ← ' + escapeHtml(run.toName) + '</span>' +
        '<span class="mfy-logitem-time">' + escapeHtml(mwTimeLabel(run.at)) + '</span></div>' +
        '<span>' + run.summary.ok + ' نجحت · ' + run.summary.failed + ' فشلت' +
        (run.draft ? ' · ' + escapeHtml(run.draft.number) : '') +
        ((run.rows && run.rows.length) ? ' · الشحنات: ' + escapeHtml(run.rows.slice(0, 3).map(function (r) { return r.awb; }).join(', ') + (run.rows.length > 3 ? '…' : '')) : '') + '</span>' +
        '<button class="mfy-btn ghost sm mfy-log-xlsx" data-i="' + x.i + '" type="button">تنزيل Excel</button></div>';
    });
    box.innerHTML = html;
  }

  function openLogAt(i) {
    const logs = loadLogs();
    const run = logs[i];
    if (!run) return;
    state.selectedLog = run;
    const pre = $('mfy-logText');
    pre.textContent = logText(run);
    pre.hidden = false;
    $('mfy-logDownload').disabled = false;
  }

  /* ------------------------- تقرير Excel (XLSX) ------------------------- */

  const CRC_TABLE = (function () {
    const table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(files) {
    const enc = new TextEncoder();
    const now = new Date();
    const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xFFFF;
    const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    const parts = [];
    const central = [];
    let offset = 0;
    files.forEach(function (f) {
      const nameBytes = enc.encode(f.name);
      const data = enc.encode(f.content);
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0, true);
      lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), nameBytes, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true);
      ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameBytes);

      offset += 30 + nameBytes.length + data.length;
    });
    const cdSize = central.reduce(function (a, b) { return a + b.length; }, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(4, 0, true);
    end.setUint16(6, 0, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    end.setUint16(20, 0, true);
    const all = parts.concat(central, [new Uint8Array(end.buffer)]);
    const total = all.reduce(function (a, b) { return a + b.length; }, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    all.forEach(function (chunk) { out.set(chunk, pos); pos += chunk.length; });
    return out;
  }

  function xmlEscape(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  function colLetter(n) {
    let s = '';
    let x = n;
    while (x > 0) {
      const rem = (x - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      x = Math.floor((x - 1) / 26);
    }
    return s;
  }

  function buildRunXlsx(run) {
    const widths = [16, 34, 28, 18, 36, 30, 26, 54, 10, 42, 46];
    const rows = [];
    rows.push(['تقرير تنفيذ المانيفست']);
    rows.push(['التاريخ', new Date(run.at).toLocaleString('ar-EG')]);
    rows.push(['المستخدم', run.user || '']);
    rows.push(['من', run.fromName || '']);
    rows.push(['إلى', run.toName || '']);
    rows.push([(run.mode && run.mode !== 'manifest') ? 'الوضع' : 'المانيفست', (run.mode && run.mode !== 'manifest') ? ((run.mode === 'internal' ? 'استلام داخلي في ' : 'استلام في ') + (run.toName || '')) : (run.draft ? run.draft.number : 'لم يُنشأ')]);
    rows.push(['حالة الإرسال', run.dispatched ? ('تم إرسال ' + run.dispatched) : (run.dispatchError ? ('فشل الإرسال: ' + run.dispatchError) : 'مسودة — لم تُرسل')]);
    rows.push(['النتيجة', (run.summary ? run.summary.ok : 0) + ' نجحت · ' + (run.summary ? run.summary.failed : 0) + ' فشلت']);
    rows.push([]);
    rows.push(['رقم الشحنة', 'الحالة قبل', 'الموقع قبل', 'القسم قبل', 'POD قبل', 'نوع الإصدار', 'ميعاد', 'الإجراءات المنفذة', 'النتيجة', 'سبب الفشل', 'الوضع النهائي']);
    (run.rows || []).forEach(function (r) {
      const b = r.before || {};
      rows.push([
        r.awb || '',
        b.status || '',
        b.location || '',
        b.section || '',
        b.pod || '',
        b.issuer || '',
        b.appointment || '',
        (r.actions && r.actions.length ? r.actions.join(' + ') : (r.note || '')),
        r.ok ? 'تم' : 'فشل',
        r.error || '',
        r.final || '',
      ]);
    });

    const colsXml = '<cols>' + widths.map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
    }).join('') + '</cols>';
    const sheetRows = rows.map(function (row, ri) {
      const rNum = ri + 1;
      const cells = row.map(function (val, ci) {
        if (val === '' || val == null) return '';
        const ref = colLetter(ci + 1) + rNum;
        return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(val) + '</t></is></c>';
      }).join('');
      return '<row r="' + rNum + '">' + cells + '</row>';
    }).join('');
    const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>' +
      colsXml +
      '<sheetData>' + sheetRows + '</sheetData></worksheet>';
    const workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="تقرير" sheetId="1" r:id="rId1"/></sheets></workbook>';
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>';
    const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';
    const wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '</Relationships>';
    const bytes = zipStore([
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rels },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: wbRels },
      { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
    ]);
    return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function downloadRunXlsx(run) {
    if (!run) { toast('لا توجد عملية لتنزيل تقريرها', true); return; }
    const blob = buildRunXlsx(run);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date(run.at || Date.now());
    const p2 = function (n) { return String(n).padStart(2, '0'); };
    a.href = url;
    a.download = 'manifest-report-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.xlsx';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    toast('تم تنزيل تقرير Excel');
  }

  function downloadSelectedLog() {
    if (!state.selectedLog) return;
    const run = state.selectedLog;
    const blob = new Blob([logText(run) + '\n\n' + JSON.stringify(run, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date(run.at);
    const p = function (n) { return String(n).padStart(2, '0'); };
    a.href = url;
    a.download = 'manifest-log-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  /* ------------------------------- الأحداث ------------------------------ */

  $('mfy-close').addEventListener('click', closePanel);
  $('mfy-min').addEventListener('click', minimizePanel);

  (function () {
    const bar = $('mfy-miniBar');
    if (!bar) return;
    let drag = null;
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('#mfy-miniClose')) return;
      const r = bar.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
      try { bar.setPointerCapture(e.pointerId); } catch (x) {}
    });
    bar.addEventListener('pointermove', function (e) {
      if (!drag) return;
      bar.style.right = 'auto';
      bar.style.left = Math.max(0, Math.min(e.clientX - drag.dx, window.innerWidth - bar.offsetWidth)) + 'px';
      bar.style.top = Math.max(0, Math.min(e.clientY - drag.dy, window.innerHeight - bar.offsetHeight)) + 'px';
    });
    bar.addEventListener('pointerup', function (e) {
      if (!drag) return;
      const moved = Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5;
      drag = null;
      if (!moved && !e.target.closest('#mfy-miniClose')) openPanel();
    });
    const mc = $('mfy-miniClose');
    if (mc) mc.addEventListener('click', function (e) {
      e.stopPropagation();
      closePanel();
    });
  })();

  root.querySelectorAll('.mfy-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      root.querySelectorAll('.mfy-tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      root.querySelectorAll('.mfy-pane').forEach(function (p) {
        p.hidden = p.getAttribute('data-pane') !== tab.getAttribute('data-tab');
      });
      if (tab.getAttribute('data-tab') === 'log') {
        renderLogs();
        if (state.selectedLog) openLogAt(loadLogs().indexOf(state.selectedLog));
      } else if (tab.getAttribute('data-tab') === 'fix') {
        renderMisroutes();
      }
    });
  });

  $('mfy-awbs').addEventListener('input', function () {
    updateCount();
    invalidate();
    scheduleScanSync();
  });
  // القوائم القابلة للبحث تستدعي invalidate بنفسها عند الاختيار (setComboValue).

  $('mfy-confirmOk').addEventListener('click', function () { mwCloseConfirm(true); });
  $('mfy-confirmCancel').addEventListener('click', function () { mwCloseConfirm(false); });
  $('mfy-confirmOverlay').addEventListener('pointerdown', function (e) {
    if (e.target === e.currentTarget) mwCloseConfirm(false);
  });
  shadow.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && confirmResolver) mwCloseConfirm(false);
  });

  $('mfy-modeManifest').addEventListener('click', function () { setMode('manifest', true); });
  $('mfy-modeReceive').addEventListener('click', function () { setMode('receive', true); });
  $('mfy-modeInternal').addEventListener('click', function () { setMode('internal', true); });
  $('mfy-chkAuto88').addEventListener('change', function () {
    state.postStatusEnabled = this.checked;
    invalidate();
  });
  $('mfy-postStatusSel').addEventListener('change', function () {
    state.postStatusId = Number(this.value);
    invalidate();
  });

  $('mfy-preview').addEventListener('click', doPreview);
  $('mfy-execute').addEventListener('click', doExecute);
  $('mfy-chkConfirm').addEventListener('change', function () {
    $('mfy-execute').disabled = state.busy || !state.plan || !this.checked;
  });
  $('mfy-dispatch').addEventListener('click', dispatchNow);

  $('mfy-logList').addEventListener('click', function (e) {
    const xb = e.target.closest('.mfy-log-xlsx');
    if (xb) {
      downloadRunXlsx(loadLogs()[Number(xb.dataset.i)]);
      return;
    }
    const b = e.target.closest('.mfy-logitem');
    if (!b) return;
    openLogAt(Number(b.dataset.i));
  });
  $('mfy-logDownload').addEventListener('click', downloadSelectedLog);
  $('mfy-logClear').addEventListener('click', async function () {
    if (!(await mwConfirm('مسح السجل', 'مسح سجل العمليات بالكامل؟', 'مسح', true))) return;
    lsSet(LS_LOGS, []);
    state.selectedLog = null;
    renderLogs();
    $('mfy-logText').hidden = true;
    toast('تم مسح السجل');
  });

  $('mfy-fixDownload').addEventListener('click', downloadMisroutes);
  $('mfy-xlsxDownload').addEventListener('click', function () { downloadRunXlsx(state.lastRun); });
  $('mfy-smartRun').addEventListener('click', doSmartSearch);
  $('mfy-smartXlsx').addEventListener('click', downloadSmartXlsx);
  $('mfy-smartAwbs').addEventListener('input', function () {
    $('mfy-smartCount').textContent = parseAwbs($('mfy-smartAwbs').value).length + ' شحنة';
  });
  root.querySelectorAll('.mfy-radar-filter').forEach(function (btn) {
    btn.addEventListener('click', function () {
      smartState.filter = btn.getAttribute('data-f') || 'all';
      root.querySelectorAll('.mfy-radar-filter').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      renderSmartRows();
    });
  });
  $('mfy-logRefresh').addEventListener('click', function () {
    state.selectedLog = null;
    $('mfy-logText').hidden = true;
    $('mfy-logDownload').disabled = true;
    renderLogs();
    toast('تم تحديث السجل');
  });
  $('mfy-logSearch').addEventListener('input', renderLogs);
  $('mfy-fixRefresh').addEventListener('click', function () {
    renderMisroutes();
    toast('تم تحديث سجل التصحيحات');
  });
  $('mfy-fixSearch').addEventListener('input', renderMisroutes);
  $('mfy-fixClear').addEventListener('click', async function () {
    if (!(await mwConfirm('مسح سجل التصحيحات', 'مسح سجل تصحيحات الفروع بالكامل؟', 'مسح', true))) return;
    lsSet(LS_MISROUTES, []);
    renderMisroutes();
    toast('تم مسح سجل تصحيحات الفروع');
  });

  /* ================== زر الدخول في قائمة MAT Tool + الصلاحية ==================
   * عند فشل الصلاحية يكون الزر مخفيًا (fail-closed)، كما في Manage POD Date الموجود أصلًا.
   * تتم المطابقة بـ deviceId أو اسم المستخدم، وتتحدّث القائمة كل 5 ثوانٍ.
   */

  var permState = { loaded: false, allowed: false, smartAllowed: false, holidays: [] };

  function mwDeviceId() {
    try {
      return String(window.myDeviceId || localStorage.getItem('adel_device_id') || '').trim();
    } catch (e) {
      return '';
    }
  }

  function mwUserName() {
    try {
      var el = document.querySelector('.erp-profile-name');
      if (el && String(el.innerText || '').trim() !== '') return String(el.innerText).trim();
    } catch (e) {}
    try {
      return String(localStorage.getItem('adel_user_name') || '').trim();
    } catch (e) {
      return '';
    }
  }

  function mwHasPermission(config, field) {
    var list = config && Array.isArray(config[field || PERMISSION_FIELD]) ? config[field || PERMISSION_FIELD] : [];
    var dev = mwDeviceId().toLowerCase();
    var usr = mwUserName().toLowerCase();
    return list.some(function (v) {
      var s = String(v == null ? '' : v).trim().toLowerCase();
      return !!s && (!!dev && s === dev || !!usr && s === usr);
    });
  }

  function applyEntryVisibility() {
    [ENTRY_ID, 'mat-smart-search-entry'].forEach(function (id) {
      var entry = document.getElementById(id);
      if (!entry) return;
      var allowed = id === ENTRY_ID ? permState.allowed : permState.smartAllowed;
      var show = permState.loaded && allowed;
      entry.style.display = show ? '' : 'none';
      entry.setAttribute('aria-hidden', show ? 'false' : 'true');
      entry.setAttribute('data-mat-permission-hidden', show ? 'false' : 'true');
    });
  }

  async function refreshPermission() {
    try {
      var res = await fetch(FIREBASE_STATUS_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      permState.loaded = true;
      permState.allowed = mwHasPermission(data || {}, PERMISSION_FIELD);
      permState.smartAllowed = mwHasPermission(data || {}, SMART_PERMISSION_FIELD);
      permState.holidays = data && Array.isArray(data.holidays) ? data.holidays : (permState.holidays || []);
    } catch (e) {
      permState.loaded = false;
      permState.allowed = false;
      permState.smartAllowed = false;
    }
    applyEntryVisibility();
    return permState.allowed;
  }

  function mwManifestContainer() {
    var existing = document.getElementById('mat-v19-manifest-entry');
    if (existing && existing.parentElement) return { parent: existing.parentElement, after: existing };
    var byBody = document.querySelector('#mat-v19-folder-ui [data-body="manifest"]');
    if (byBody) return { parent: byBody, after: null };
    var byFolder = document.querySelector('#mat-v19-folder-ui .mat-v19-folder[data-folder="manifest"] .mat-v19-folder-body');
    if (byFolder) return { parent: byFolder, after: null };
    return null;
  }

  function mwContainer() {
    var manifest = mwManifestContainer();
    if (manifest) return manifest;
    var folderBody = document.querySelector('#mat-v19-folder-ui .mat-v19-folder-body');
    if (folderBody) return { parent: folderBody, after: null };
    var modeList = document.getElementById('mode-list');
    if (modeList) return { parent: modeList, after: null };
    var panel = document.getElementById('adel-panel');
    if (panel) return { parent: panel, after: null };
    return null;
  }

  function ensureEntry() {
    var existingEntry = document.getElementById(ENTRY_ID);
    if (existingEntry) {
      // عند ظهور قسم المانيفست لاحقًا انقل الزرار إليه (كان قد وُضع مؤقتًا في أول قسم متاح).
      var manifestTarget = mwManifestContainer();
      if (manifestTarget && existingEntry.parentElement !== manifestTarget.parent) {
        if (manifestTarget.after && manifestTarget.after.nextSibling) {
          manifestTarget.parent.insertBefore(existingEntry, manifestTarget.after.nextSibling);
        } else {
          manifestTarget.parent.appendChild(existingEntry);
        }
      }
      applyEntryVisibility();
      return true;
    }
    var target = mwContainer();
    if (!target || !target.parent) return false;

    var entry = document.createElement('div');
    entry.id = ENTRY_ID;
    entry.className = 'mode-btn';
    entry.setAttribute('role', 'button');
    entry.setAttribute('tabindex', '0');
    entry.innerHTML =
      '<span style="display:flex;align-items:center">' +
        '<span class="mode-icon">📋</span>' +
        '<span class="mw-entry-name"></span>' +
      '</span>' +
      '<span class="mat-v19-entry-tag"></span>';
    entry.querySelector('.mw-entry-name').textContent = MODULE_NAME;
    entry.querySelector('.mat-v19-entry-tag').textContent = MODULE_TAG;

    function activate() {
      if (!permState.loaded || !permState.allowed) {
        toast('صلاحية Manifest Worker غير مفعّلة لحسابك — فعّلها من صفحة الإدارة ثم حدّث الصفحة.', true);
        refreshPermission();
        return;
      }
      openPanel();
    }
    entry.addEventListener('click', activate);
    entry.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        activate();
      }
    });

    if (target.after && target.after.nextSibling) {
      target.parent.insertBefore(entry, target.after.nextSibling);
    } else if (target.after) {
      target.parent.appendChild(entry);
    } else {
      target.parent.appendChild(entry);
    }
    applyEntryVisibility();
    return true;
  }

  function ensureSmartEntry() {
    var smart = document.getElementById('mat-smart-search-entry');
    var workerEntry = document.getElementById(ENTRY_ID);
    if (smart) {
      if (workerEntry && workerEntry.parentElement) {
        if (smart.parentElement !== workerEntry.parentElement || smart.previousElementSibling !== workerEntry) {
          if (workerEntry.nextSibling) workerEntry.parentElement.insertBefore(smart, workerEntry.nextSibling);
          else workerEntry.parentElement.appendChild(smart);
        }
      } else {
        var mt = mwManifestContainer();
        if (mt && smart.parentElement !== mt.parent) {
          if (mt.after && mt.after.nextSibling) mt.parent.insertBefore(smart, mt.after.nextSibling);
          else mt.parent.appendChild(smart);
        }
      }
      applyEntryVisibility();
      return true;
    }
    var target = null;
    if (workerEntry && workerEntry.parentElement) {
      target = { parent: workerEntry.parentElement, after: workerEntry };
    } else {
      target = mwManifestContainer() || mwContainer();
    }
    if (!target || !target.parent) return false;

    var el = document.createElement('div');
    el.id = 'mat-smart-search-entry';
    el.className = 'mode-btn';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.innerHTML =
      '<span style="display:flex;align-items:center">' +
        '<span class="mode-icon">🔍</span>' +
        '<span>Smart Search</span>' +
      '</span>' +
      '<span class="mat-v19-entry-tag">LIVE</span>';

    function activateSmart() {
      if (!permState.loaded || !permState.smartAllowed) {
        toast('صلاحية Smart Search غير مفعّلة لحسابك — فعّلها من صفحة الإدارة ثم حدّث الصفحة.', true);
        refreshPermission();
        return;
      }
      openSmartPanel();
    }
    el.addEventListener('click', activateSmart);
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        activateSmart();
      }
    });

    if (target.after && target.after.nextSibling) {
      target.parent.insertBefore(el, target.after.nextSibling);
    } else {
      target.parent.appendChild(el);
    }
    applyEntryVisibility();
    return true;
  }

  function installEntryWatcher() {
    ensureEntry();
    ensureSmartEntry();
    setInterval(function () {
      try { ensureEntry(); } catch (e) {}
      try { ensureSmartEntry(); } catch (e) {}
    }, 700);
    refreshPermission();
    setInterval(function () { refreshPermission(); }, 5000);
  }

  window.__MAT_MANIFEST_WORKER__ = {
    version: '1.2.2',
    name: MODULE_NAME,
    permissionField: PERMISSION_FIELD,
    hasPermission: function () { return permState.loaded && permState.allowed; },
    hasSmartPermission: function () { return permState.loaded && permState.smartAllowed; },
    refreshPermission: refreshPermission,
    open: openPanel,
    close: closePanel,
  };

  /* -------- نافذة عائمة: سحب + تكبير/تصغير + حفظ الحجم والموضع -------- */

  var mwMaximized = false;
  var mwPrevGeom = null;

  function mwClamp(g) {
    var w = window.innerWidth || 1200;
    var h = window.innerHeight || 800;
    g.width = Math.max(380, Math.min(Number(g.width) || 840, w - 12));
    g.height = Math.max(320, Math.min(Number(g.height) || 600, h - 12));
    g.left = Math.max(0, Math.min(Number(g.left) || 0, Math.max(0, w - 90)));
    g.top = Math.max(0, Math.min(Number(g.top) || 0, Math.max(0, h - 60)));
    return g;
  }

  function mwApplyGeom(g, save) {
    var p = $('mfy-panel');
    if (!p) return;
    g = mwClamp({ left: g.left, top: g.top, width: g.width, height: g.height });
    p.style.left = g.left + 'px';
    p.style.top = g.top + 'px';
    p.style.right = 'auto';
    p.style.bottom = 'auto';
    p.style.width = g.width + 'px';
    p.style.height = g.height + 'px';
    p.style.maxHeight = 'none';
    if (save !== false) lsSet(LS_GEOM, g);
  }

  function mwCurrentGeom() {
    var p = $('mfy-panel');
    if (!p) return { left: 18, top: 76, width: 840, height: 600 };
    var r = p.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  function mwApplySavedGeometry() {
    var g = lsGet(LS_GEOM, null);
    if (g && isFinite(g.width) && isFinite(g.height)) mwApplyGeom(g, false);
  }

  function mwToggleMaximize() {
    var p = $('mfy-panel');
    var btn = $('mfy-max');
    if (!p) return;
    if (mwMaximized) {
      mwMaximized = false;
      p.classList.remove('mw-max');
      if (btn) btn.textContent = '⤢';
      if (mwPrevGeom) mwApplyGeom(mwPrevGeom);
    } else {
      mwPrevGeom = mwCurrentGeom();
      mwMaximized = true;
      p.classList.add('mw-max');
      if (btn) btn.textContent = '⤡';
    }
  }

  function mwAttachWindowControls() {
    var head = $('mfy-head');
    var grip = $('mfy-resize');
    var p = $('mfy-panel');
    if (!head || !p) return;

    var drag = null;
    head.addEventListener('pointerdown', function (e) {
      if (mwMaximized) return;
      if (e.target.closest('button')) return;
      var r = p.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height };
      mwApplyGeom({ left: r.left, top: r.top, width: r.width, height: r.height }, false);
      head.classList.add('grabbing');
      try { head.setPointerCapture(e.pointerId); } catch (x) {}
    });
    head.addEventListener('pointermove', function (e) {
      if (!drag) return;
      mwApplyGeom({ left: e.clientX - drag.dx, top: e.clientY - drag.dy, width: drag.w, height: drag.h });
    });
    function endDrag() {
      if (drag) { drag = null; head.classList.remove('grabbing'); }
    }
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    head.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) return;
      mwToggleMaximize();
    });

    if (grip) {
      var rz = null;
      grip.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (mwMaximized) return;
        var r = p.getBoundingClientRect();
        rz = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, width: r.width, height: r.height };
        try { grip.setPointerCapture(e.pointerId); } catch (x) {}
      });
      grip.addEventListener('pointermove', function (e) {
        if (!rz) return;
        mwApplyGeom({
          left: rz.left, top: rz.top,
          width: rz.width + (e.clientX - rz.x),
          height: rz.height + (e.clientY - rz.y),
        });
      });
      function endRz() { rz = null; }
      grip.addEventListener('pointerup', endRz);
      grip.addEventListener('pointercancel', endRz);
    }

    var maxBtn = $('mfy-max');
    if (maxBtn) maxBtn.addEventListener('click', mwToggleMaximize);

    shadow.addEventListener('pointerdown', function (e) {
      var t = e.target;
      if (t && t.closest && !t.closest('.mw-combo')) closeAllCombos(null);
    });

    var swapBtn = $('mfy-swap');
    if (swapBtn) swapBtn.addEventListener('click', swapPairs);

    var clearBtn = $('mfy-clearAwbs');
    if (clearBtn) clearBtn.addEventListener('click', function () {
      $('mfy-awbs').value = '';
      updateCount();
      invalidate();
      try { $('mfy-awbs').focus(); } catch (e) {}
    });

    var clearAllBtn = $('mfy-clearAll');
    if (clearAllBtn) clearAllBtn.addEventListener('click', clearRunScreen);

    function copyRunAwbs(which) {
      var run = state.lastRun;
      if (!run || !run.rows) { toast('لم يتم التنفيذ بعد', true); return; }
      var list = run.rows
        .filter(function (r) { return which === 'failed' ? !r.ok : r.ok; })
        .map(function (r) { return r.awb; });
      if (!list.length) { toast(which === 'failed' ? 'لا توجد شحنات فاشلة' : 'لا توجد شحنات ناجحة', true); return; }
      var done = function () { toast('تم نسخ ' + list.length + ' شحنة'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(list.join('\n')).then(done, function () { toast('رفض المتصفح النسخ', true); });
      } else {
        toast(list.join('\n'));
      }
    }
    var cf = $('mfy-copyFailed');
    if (cf) cf.addEventListener('click', function () { copyRunAwbs('failed'); });
    var co = $('mfy-copyOk');
    if (co) co.addEventListener('click', function () { copyRunAwbs('ok'); });
  }


  mwApplySavedGeometry();
  mwAttachWindowControls();
  attachSmartPanelControls();

  renderLogs();
  renderMisroutes();
  loadSmartResults();
  installEntryWatcher();

  console.info('[MAT Tool] Manifest Worker module installed (permission: ' + PERMISSION_FIELD + ').');
})();
