/* MAT Tool — Manifest Worker module (ملف منفصل عن core.js)
 * بيتحمّل بعد core.js من mat-hidden-launcher.js، ومبيلمسش أي مود قديم:
 * لا بيغيّر window.fetch ولا adelMode ولا AP ولا أي دالة من أدوات MAT Tool.
 * الصلاحية: حقل manifestBuilderUsers في Firebase systemStatus (بيتتحكم فيه من admin/index).
 * الاسم والأيقونة بيتعدلوا من MODULE_NAME / MODULE_ICON تحت.
 */
(function () {
  'use strict';
  if (window.__MAT_MANIFEST_WORKER_V1__) return;
  window.__MAT_MANIFEST_WORKER_V1__ = true;

  /* ======================== إعدادات سهلة التعديل ======================== */

  const MODULE_NAME = 'Manifest Worker';
  const MODULE_ICON = '📦';
  const MODULE_TAG = 'AUTO';

  const PERMISSION_FIELD = 'manifestBuilderUsers';
  const FIREBASE_STATUS_URL = 'https://matrix-tool-admin-default-rtdb.firebaseio.com/systemStatus.json';
  const ENTRY_ID = 'mat-manifest-worker-entry';

  // الحالات اللي بتتغيّر لـ 28 قبل ما تدخل المنافيست
  const CHANGE_TO_28 = new Set([5, 30, 39, 84, 85, 88]);
  const TARGET_STATUS = 28;

  const MANIFEST_PATH = '/Pages/Courier/Transfer/ManifestApi.ashx';
  const POD_PATH = '/Pages/Courier/DRS/PodApi.ashx';
  const ORIGIN = location.origin;
  const MAX_LOGS = 25;

  const LS_LOGS = 'matmw_logs_v1';
  const LS_LAST = 'matmw_last_v1';
  const LS_GEOM = 'matmw_geom_v1';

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
    return new Error('تعذر الاتصال بالسيرفر — اتأكد إنك على شبكة الشركة.');
  }

  async function readJson(res) {
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (e) {}
    if (!json) {
      throw new Error('الجلسة انتهت أو محتاج تسجيل دخول — اعمل Refresh للصفحة.');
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

  /* ============================== المنافيست ============================= */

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

  function toLocalInput(v) {
    if (!v) return '';
    const m = /^\/Date\((-?\d+)/.exec(String(v));
    const d = m ? new Date(Number(m[1])) : new Date(v);
    if (isNaN(d.getTime())) return '';
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  async function updatePodStatus(row, statusId) {
    return podApi('updateStatus', {
      ID: row.ID,
      StatusID: String(statusId),
      Rec_Name: row.Rec_Name || '',
      Rec_RelationID: row.Rec_RelationID || '',
      Receiver_IDNo: row.Receiver_IDNo || '',
      Rec_Department: row.Rec_Department || '',
      Rec_Phone: row.Rec_Phone || '',
      Rec_DateTime: toLocalInput(row.Rec_DateTime),
    });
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
      notes || 'تحويل تلقائي'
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
      const msg = (res.errors && res.errors[0] && res.errors[0].message) || 'لم تُضف أي شحنة للتحويل';
      try { await mf('cancel', { id: h.id, reason: 'لا توجد شحنات قابلة للنقل' }); } catch (x) {}
      throw new Error(msg);
    }
    await mf('dispatch', { id: h.id });
    const failed = [];
    for (const awb of added) {
      try { await receive(h.id, awb); } catch (e) { failed.push(awb); }
    }
    if (failed.length === added.length) {
      throw new Error('التحويل اتعمل (' + h.number + ') لكن الاستلام فشل');
    }
    return { number: h.number, added: added, failed: failed };
  }

  async function internalTransfer(awbs, loc, fromSec, toSec) {
    return transferBetween(awbs, loc, fromSec, loc, toSec, 'تحويل داخلي تلقائي');
  }

  // «Take in here» من نظام Manifest نفسه: الشحنة وصلت فرعك فعليًا رغم إنها مبعوتة فرع تاني.
  // سطرها على التحويل الأصلي بيتقفل MISROUTED وبتبقى مخزون فرعك في القسم المختار.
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
    };

    let t;
    try {
      t = await track(awb);
    } catch (e) {
      row.blocked = 'تعذر قراءة الشحنة: ' + e.message;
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
            label: 'تحويل داخلي: ' + secName(init, transit.manifest.toSec) + ' → ' + secName(init, from.sec),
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
            label: 'تحويل: ' + locName(init, ownLoc) + ' → ' + locName(init, from.loc),
          });
        }
        handledByFix = true;
      } else {
        row.blocked = 'في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') — ومفيش صلاحية Take in here لإدخالها هنا';
      }
    }

    if (!row.blocked && !transit) {
      const actualLocId = locIdByName(init, t.location);
      const currentSecId = secIdByName(init, t.section);
      if (actualLocId == null) {
        row.blocked = 'فرع غير معروف من السيستم: ' + t.location;
      } else if (currentSecId == null) {
        row.blocked = 'قسم غير معروف: ' + t.section;
      } else if (actualLocId === from.loc && currentSecId === from.sec) {
        // وصلت بالفعل للفرع والقسم المختارين
      } else if (actualLocId === from.loc) {
        row.steps.push({
          op: 'section',
          label: 'تحويل داخلي: ' + t.section + ' → ' + secName(init, from.sec),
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
          label: 'تحويل: ' + locName(init, ownLoc) + ' → ' + locName(init, from.loc) + ' / ' + secName(init, from.sec),
        });
        handledByFix = true;
      } else {
        row.steps.push({
          op: 'transfer',
          label: 'نقل من ' + t.location + ' / ' + t.section + ' → ' + locName(init, from.loc) + ' / ' + secName(init, from.sec),
        });
        handledByFix = true;
      }
    }

    try {
      const pod = await podSearch(awb);
      const p = pod.row;
      if (p) {
        row.pod = {
          statusId: Number(p.StatusID),
          statusName: p.StatusName || statusName(p.StatusID),
          editable: !!p.Editable,
        };
        if (CHANGE_TO_28.has(Number(p.StatusID))) {
          if (!p.Editable) {
            row.blocked = row.blocked || 'الحالة ' + p.StatusID + ' ومقفولة في POD — لازم تفتحها يدويًا';
          } else {
            row.steps.push({
              op: 'pod',
              label: 'تغيير الحالة ' + p.StatusID + ' → ' + TARGET_STATUS,
            });
          }
        }
      }
    } catch (e) {
      row.pod = { error: e.message };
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
        label: targetDraftId ? 'إضافة للمنافيست' : 'إضافة لمنافيست جديد',
      });
    }

    return row;
  }

  /* =============================== التنفيذ ============================== */

  async function executeOne(row, from, to, init, ctx) {
    const result = { awb: row.awb, ok: false, actions: [], error: null, final: null, note: null };

    if (row.onTarget) {
      result.ok = true;
      result.note = 'موجودة بالفعل على المنافيست';
      ctx.log(row.awb, result.note);
      return result;
    }

    const resolveOk = canResolve(init);

    function atFrom(tt) {
      return locIdByName(init, tt.location) === from.loc &&
        secIdByName(init, tt.section) === from.sec;
    }

    // يوصل الشحنة للفرع والقسم المختارين بأي طريقة متاحة، ويرجع لما تتأكد من السيستم.
    async function ensureAtFrom(depth) {
      let tt = await track(row.awb);
      if (atFrom(tt)) return tt;

      const aLoc = locIdByName(init, tt.location);
      const aSec = secIdByName(init, tt.section);
      if (aLoc == null) throw new Error('فرع غير معروف من السيستم: ' + tt.location);
      if (aSec == null) throw new Error('قسم غير معروف: ' + tt.section);

      if (aLoc === from.loc) {
        try {
          const tr = await internalTransfer([row.awb], from.loc, aSec, from.sec);
          result.actions.push('تحويل داخلي ' + tr.number);
          ctx.log(row.awb, 'تحويل داخلي: ' + tt.section + ' → ' + secName(init, from.sec) + ' (' + tr.number + ')');
          return await track(row.awb);
        } catch (e) {
          if (depth >= 2) throw e;
          const draftNow = ctx.getDraft();
          const others = findOtherDrafts(tt, draftNow ? draftNow.id : null);
          if (!others.length) throw e;
          const line = others[0].line || {};
          const billId = line.billId != null ? line.billId : (line.Bill_ID != null ? line.Bill_ID : row.awb);
          await mf('remove', { id: others[0].manifest.id, billId: billId });
          ctx.log(row.awb, 'فصل من مسودة ' + others[0].manifest.number, 'warn');
          return ensureAtFrom(depth + 1);
        }
      }

      // فرع مختلف: جرّب Take in here الأول لو متاح، وإلا تحويل من فرع الشحنة الحالي.
      let takeErr = null;
      if (resolveOk) {
        try {
          await takeInHere(row.awb, from.sec);
          result.actions.push('Take in here');
          ctx.log(row.awb, 'أُدخلت هنا (Take in here) من ' + tt.location + ' / ' + tt.section + ' ← ' + secName(init, from.sec));
          tt = await track(row.awb);
          if (atFrom(tt)) return tt;
          const a2Loc = locIdByName(init, tt.location);
          const a2Sec = secIdByName(init, tt.section);
          if (a2Loc == null || a2Sec == null) {
            throw new Error('Take in here تم لكن الموقع بعدها مش معروف: ' + tt.location);
          }
          const tr2 = await transferBetween([row.awb], a2Loc, a2Sec, from.loc, from.sec, 'نقل تلقائي إلى الفرع المختار');
          result.actions.push('تحويل ' + tr2.number);
          ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' → ' + locName(init, from.loc) + ' / ' + secName(init, from.sec) + ' (' + tr2.number + ')');
          return await track(row.awb);
        } catch (e) {
          takeErr = e;
          ctx.log(row.awb, 'تنبيه Take in here: ' + e.message, 'warn');
        }
      }

      try {
        const tr = await transferBetween([row.awb], aLoc, aSec, from.loc, from.sec, 'نقل تلقائي إلى الفرع المختار');
        result.actions.push('تحويل ' + tr.number);
        ctx.log(row.awb, 'تحويل: ' + tt.location + ' / ' + tt.section + ' → ' + locName(init, from.loc) + ' / ' + secName(init, from.sec) + ' (' + tr.number + ')');
        return await track(row.awb);
      } catch (e) {
        throw new Error(
          'تعذر نقل الشحنة من ' + tt.location + ' / ' + tt.section + ' إلى الفرع المختار' +
          (takeErr ? ' (Take in here: ' + takeErr.message + ')' : '') + ' — ' + e.message
        );
      }
    }

    try {
      if (row.blocked) throw new Error(row.blocked);

      let t = await track(row.awb);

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
          } catch (e) {
            ctx.log(row.awb, 'فشل Take in here: ' + e.message, 'error');
            throw new Error('فشل Take in here بدل ' + transit.manifest.number + ': ' + e.message);
          }
        } else {
          throw new Error('في الطريق إلى ' + transit.manifest.to + ' (' + transit.manifest.number + ') ومفيش صلاحية Take in here');
        }
        t = await track(row.awb);
      }

      t = await ensureAtFrom(0);
      if (!atFrom(t)) {
        throw new Error('الشحنة لسه مش في الفرع/القسم المختار (الحالي: ' + t.location + ' / ' + t.section + ')');
      }

      try {
        const pod = await podSearch(row.awb);
        const p = pod.row;
        if (p && CHANGE_TO_28.has(Number(p.StatusID))) {
          if (!p.Editable) throw new Error('الحالة ' + p.StatusID + ' ومقفولة في POD');
          await updatePodStatus(p, TARGET_STATUS);
          result.actions.push('تغيير الحالة ' + p.StatusID + ' → ' + TARGET_STATUS);
          ctx.log(row.awb, 'تغيير الحالة ' + p.StatusID + ' (' + (p.StatusName || '') + ') → ' + TARGET_STATUS);
        }
      } catch (e) {
        if (/POD/.test(e.message)) throw e;
        ctx.log(row.awb, 'تنبيه POD: ' + e.message, 'warn');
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
        const msg = (add.errors && add.errors[0] && add.errors[0].message) || 'السيستم رفض الإضافة';
        throw new Error(msg);
      }
      result.actions.push('إضافة ' + draft.number);
      ctx.log(row.awb, 'أُضيفت للمنافيست ' + draft.number + (move ? ' (نقل من مسودة أخرى)' : ''));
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

  async function executePlan(plan, dispatchAfter) {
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
      run.events.push({ t: timeHM(), awb: String(awb), message: message, level: level || 'info' });
    }

    let draft = null;
    const existing = await findTargetDraft(from, to);
    if (existing) {
      draft = { id: existing.id, number: existing.number, created: false };
      log('—', 'استخدام منافيست موجود ' + existing.number);
    }

    const ctx = {
      log: log,
      getDraft: function () { return draft; },
      ensureDraft: async function () {
        if (draft) return draft;
        const h = await createDraft(from, to, 'منافيست تلقائي');
        draft = { id: h.id, number: h.number, created: true };
        log('—', 'إنشاء منافيست جديد ' + h.number);
        return draft;
      },
    };

    for (const awb of plan.awbs) {
      const row = await planRow(awb, from, to, init, draft ? draft.id : null);
      let res;
      if (row.blocked) {
        res = { awb: awb, ok: false, actions: [], error: row.blocked, final: null, note: null };
        log(awb, 'فشل: ' + row.blocked, 'error');
        try {
          const t = await track(awb);
          res.final = t.location + ' / ' + t.section + ' · ' + t.status;
        } catch (e) {}
      } else {
        res = await executeOne(row, from, to, init, ctx);
      }
      run.rows.push(res);
    }

    if (dispatchAfter && draft) {
      try {
        const d = await mf('dispatch', { id: draft.id });
        run.dispatched = d.manifest.header.number;
        log('—', 'تم إرسال المنافيست ' + run.dispatched);
      } catch (e) {
        run.dispatchError = e.message;
        log('—', 'فشل إرسال المنافيست: ' + e.message, 'error');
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

  /* ================================ الواجهة ============================= */

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  ::-webkit-scrollbar { width: 9px; height: 9px; }
  ::-webkit-scrollbar-track { background: #0a1220; border-radius: 8px; }
  ::-webkit-scrollbar-thumb { background: #2b4165; border-radius: 8px; }
  ::-webkit-scrollbar-thumb:hover { background: #3b5a8a; }
  .mfy-wrap {
    position: fixed; inset: 0; z-index: 2147483000; pointer-events: none;
    direction: rtl; font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #e5edf7;
  }
  .mfy-wrap button, .mfy-wrap input, .mfy-wrap select, .mfy-wrap textarea {
    font-family: inherit; color: inherit;
  }
  .mfy-panel {
    position: fixed; right: 18px; top: 76px; bottom: auto; left: auto; pointer-events: auto;
    width: min(840px, calc(100vw - 24px)); height: min(84vh, 880px); max-height: calc(100vh - 94px);
    display: none; flex-direction: column; overflow: hidden;
    background: linear-gradient(165deg, #101b2e 0%, #0b1424 100%);
    border: 1px solid #2b3d5c; border-radius: 16px;
    box-shadow: 0 30px 80px -24px rgba(0,0,0,.7), 0 0 0 1px rgba(45,212,191,.06);
  }
  .mfy-wrap.open .mfy-panel { display: flex; animation: mwIn .18s ease-out; }
  @keyframes mwIn { from { opacity: 0; transform: translateY(8px) scale(.99); } to { opacity: 1; transform: none; } }
  .mfy-panel.mw-max { left: 10px !important; right: 10px !important; top: 10px !important; width: auto !important; height: calc(100vh - 20px) !important; max-height: none !important; }
  .mfy-head {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 11px 14px; color: #fff; flex: none; cursor: grab; touch-action: none; user-select: none;
    background: linear-gradient(115deg, #0f2748 0%, #0d3b4a 55%, #0f766e 100%);
    border-bottom: 1px solid #2b4a66;
  }
  .mfy-head.grabbing { cursor: grabbing; }
  .mfy-head .t { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .mw-logo {
    width: 37px; height: 37px; flex: none; border-radius: 11px; display: grid; place-items: center;
    background: linear-gradient(145deg, #14b8a6, #2563eb); font-size: 18px;
    box-shadow: 0 6px 16px -6px rgba(20,184,166,.7), inset 0 1px 0 rgba(255,255,255,.25);
  }
  .mfy-head .dot { width: 8px; height: 8px; border-radius: 50%; background: #34d399; flex: none; box-shadow: 0 0 0 3px rgba(52,211,153,.18); }
  .mfy-head .dot.bad { background: #f87171; box-shadow: 0 0 0 3px rgba(248,113,113,.18); }
  .mfy-head b { display: block; font-size: 15px; font-weight: 800; letter-spacing: .2px; direction: ltr; text-align: right; }
  .mfy-head small { display: block; font-size: 11px; color: #a5c4e8; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 430px; }
  .mfy-head .btns { display: flex; gap: 6px; flex: none; }
  .mfy-head .btns button {
    width: 31px; height: 31px; border-radius: 9px; border: 1px solid rgba(255,255,255,.16);
    background: rgba(255,255,255,.07); color: #dbeafe; font-size: 14px; cursor: pointer; line-height: 1;
  }
  .mfy-head .btns button:hover { background: rgba(255,255,255,.16); }
  .mfy-body { overflow: auto; padding: 13px 15px 15px; flex: 1; min-height: 0; }
  .mfy-tabs { display: flex; gap: 4px; margin: 0 0 13px; background: #0a1322; border: 1px solid #22354f; border-radius: 12px; padding: 4px; }
  .mfy-tab {
    flex: 1; border: 1px solid transparent; background: transparent; color: #8fa6c4;
    padding: 7px 14px; border-radius: 9px; font-size: 12px; font-weight: 800; cursor: pointer;
  }
  .mfy-tab.active { background: linear-gradient(135deg, #0f766e, #1d6fb8); color: #fff; box-shadow: 0 4px 12px -4px rgba(15,118,110,.7); }
  .mfy-pane[hidden] { display: none; }
  .mfy-lbl { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 800; color: #cfe3ff; margin: 0 0 6px; }
  .mfy-lbl .side { display: inline-flex; align-items: center; gap: 7px; }
  .mfy-muted { color: #7e97b8; font-size: 11.5px; font-weight: 600; }
  .mfy-ta {
    width: 100%; min-height: 72px; resize: vertical; padding: 10px 12px;
    border: 1.5px solid #2b3f5f; border-radius: 12px; outline: none;
    font-family: Consolas, "Courier New", monospace !important; font-size: 13px; line-height: 1.7;
    background: #081020; color: #eaf4ff; direction: ltr; text-align: left;
  }
  .mfy-ta:focus { border-color: #2dd4bf; box-shadow: 0 0 0 3px rgba(45,212,191,.15); }
  .mfy-ta::placeholder { color: #4d688f; }
  .mfy-pairs { display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: stretch; margin-top: 12px; }
  .mfy-field { background: rgba(255,255,255,.03); border: 1px solid #22354f; border-radius: 14px; padding: 9px 10px 11px; min-width: 0; }
  .mfy-field .cap { font-size: 11px; font-weight: 800; color: #5eead4; letter-spacing: .3px; margin: 0 0 7px; }
  .mfy-selrow { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
  .mfy-mini { display: block; font-size: 10.5px; color: #7e97b8; font-weight: 700; margin: 0 0 4px; }
  .mw-swap {
    align-self: center; width: 38px; height: 38px; border-radius: 50%; cursor: pointer; font-size: 16px;
    border: 1px solid #2dd4bf; color: #5eead4; background: #0a2e2b;
    box-shadow: 0 6px 16px -8px rgba(45,212,191,.8);
  }
  .mw-swap:hover { background: #0f766e; color: #fff; }
  .mw-combo { position: relative; }
  .mw-combo-btn {
    width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 6px;
    background: #0a1526; border: 1.5px solid #2b3f5f; border-radius: 10px; padding: 8px 10px;
    font-size: 12px; font-weight: 700; color: #e5edf7; cursor: pointer; outline: none; min-height: 36px;
  }
  .mw-combo-btn:hover { border-color: #3b5a8a; }
  .mw-combo.open .mw-combo-btn { border-color: #2dd4bf; box-shadow: 0 0 0 3px rgba(45,212,191,.14); }
  .mw-combo-val { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mw-combo-caret { color: #7dd3fc; flex: none; transition: transform .15s ease; font-size: 11px; }
  .mw-combo.open .mw-combo-caret { transform: rotate(180deg); }
  .mw-combo-drop {
    position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 60;
    background: #0d1a2e; border: 1px solid #2b3f5f; border-radius: 12px; padding: 6px;
    box-shadow: 0 22px 44px -16px rgba(0,0,0,.75);
  }
  .mw-combo-drop[hidden] { display: none; }
  .mw-combo-search {
    width: 100%; padding: 7px 9px; margin-bottom: 6px; outline: none;
    background: #081020; border: 1.5px solid #2b3f5f; border-radius: 9px; font-size: 12px; color: #eaf4ff;
  }
  .mw-combo-search:focus { border-color: #2dd4bf; }
  .mw-combo-search::placeholder { color: #4d688f; }
  .mw-combo-list { max-height: 208px; overflow: auto; }
  .mw-combo-item { padding: 7px 9px; border-radius: 8px; font-size: 12px; font-weight: 600; color: #c9d8ee; cursor: pointer; }
  .mw-combo-item:hover { background: #14304d; color: #fff; }
  .mw-combo-item.sel { background: linear-gradient(135deg, #0f766e, #1d6fb8); color: #fff; font-weight: 800; }
  .mw-combo-empty { padding: 9px; font-size: 11.5px; color: #7e97b8; text-align: center; }
  .mfy-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 13px; }
  .mfy-btn {
    border: 1px solid transparent; border-radius: 11px; padding: 9px 17px;
    font-size: 12.5px; font-weight: 800; cursor: pointer; transition: filter .15s ease, opacity .15s ease;
  }
  .mfy-btn:hover:not(:disabled) { filter: brightness(1.14); }
  .mfy-btn:disabled { opacity: .4; cursor: not-allowed; }
  .mfy-btn.primary { background: linear-gradient(135deg, #2563eb, #0d9488); color: #fff; box-shadow: 0 8px 20px -10px rgba(37,99,235,.8); }
  .mfy-btn.danger { background: linear-gradient(135deg, #dc2626, #991b1b); color: #fff; box-shadow: 0 8px 20px -10px rgba(220,38,38,.8); }
  .mfy-btn.ghost { background: transparent; border-color: #33507a; color: #cfe3ff; }
  .mfy-btn.sm { padding: 6px 11px; font-size: 11.5px; border-radius: 9px; }
  .mfy-result { margin-top: 15px; border-top: 1px dashed #2b3f5f; padding-top: 13px; }
  .mfy-sum { display: flex; gap: 7px; flex-wrap: wrap; margin: 0 0 10px; }
  .mfy-pill { padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 800; background: #1e293b; color: #94a3b8; border: 1px solid #2b3f5f; }
  .mfy-pill.ok { background: #064e3b; border-color: #065f46; color: #6ee7b7; }
  .mfy-pill.bad { background: #4c0519; border-color: #881337; color: #fda4af; }
  .mfy-pill.warn { background: #451a03; border-color: #92400e; color: #fcd34d; }
  .mfy-draft {
    display: flex; align-items: center; gap: 9px; flex-wrap: wrap;
    background: rgba(13,84,80,.35); border: 1px solid #115e59; border-radius: 11px;
    padding: 9px 11px; margin: 0 0 10px; font-size: 12px; font-weight: 700; color: #99f6e4;
  }
  .mfy-draft .num { font-family: Consolas, monospace; direction: ltr; font-size: 13px; color: #ccfbf1; }
  .mfy-tablewrap { border: 1px solid #22354f; border-radius: 12px; overflow: auto; max-height: 320px; background: #0a1424; }
  .mfy-table { width: 100%; border-collapse: collapse; font-size: 11.5px; min-width: 660px; }
  .mfy-table th, .mfy-table td { padding: 8px 9px; border-bottom: 1px solid #16283f; text-align: right; vertical-align: top; color: #dbe7f7; }
  .mfy-table th { position: sticky; top: 0; background: #0f2038; color: #8fb8dd; font-size: 10.5px; font-weight: 800; z-index: 1; }
  .mfy-table tr:last-child td { border-bottom: 0; }
  .mfy-table tbody tr:hover td { background: #0e1d33; }
  .mfy-table .awb { font-family: Consolas, monospace; font-weight: 700; color: #7dd3fc; direction: ltr; white-space: nowrap; }
  .mfy-sub { font-size: 10.5px; color: #7e97b8; margin-top: 2px; }
  .mfy-steps { display: flex; flex-direction: column; gap: 3px; }
  .mfy-step { display: inline-flex; align-items: center; gap: 5px; width: fit-content; padding: 2px 8px; border-radius: 8px; font-size: 10.5px; font-weight: 700; background: #123b3a; color: #5eead4; }
  .mfy-step.bad { background: #4c0519; color: #fda4af; }
  .mfy-step.done { background: #052e22; color: #6ee7b7; }
  .mfy-step.move { background: #1e1b4b; color: #c7d2fe; }
  .mfy-step.pod { background: #451a03; color: #fcd34d; }
  .mfy-step.fix { background: #0c2a4a; color: #7dd3fc; }
  .mfy-confirm { display: flex; align-items: flex-start; gap: 8px; margin-top: 11px; padding: 10px 12px; background: #0a1526; border: 1px solid #2b3f5f; border-radius: 11px; font-size: 11.5px; font-weight: 700; color: #dbe7f7; cursor: pointer; }
  .mfy-confirm input { width: 16px; height: 16px; margin-top: 1px; accent-color: #14b8a6; flex: none; }
  .mfy-opts { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 9px; }
  .mfy-opts label { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: #c9d8ee; cursor: pointer; }
  .mfy-opts input { width: 15px; height: 15px; accent-color: #14b8a6; }
  .mfy-hint { font-size: 11px; color: #7e97b8; font-weight: 600; }
  .mfy-loglist { display: grid; gap: 7px; }
  .mfy-logitem { width: 100%; text-align: right; border: 1px solid #22354f; background: #0a1526; border-radius: 11px; padding: 9px 11px; font-size: 11.5px; font-weight: 700; cursor: pointer; color: #e5edf7; }
  .mfy-logitem:hover { background: #0e2038; border-color: #2dd4bf; }
  .mfy-logitem span { display: block; font-size: 10.5px; color: #7e97b8; font-weight: 600; margin-top: 2px; }
  .mfy-pre {
    margin: 11px 0 0; max-height: 340px; overflow: auto; white-space: pre-wrap; text-align: right;
    background: #050b14; border: 1px solid #22354f; color: #e2e8f0; border-radius: 11px; padding: 11px;
    font-family: Consolas, monospace; font-size: 11px; line-height: 1.75;
  }
  .mfy-logbar { display: flex; gap: 7px; margin-bottom: 10px; flex-wrap: wrap; }
  .mfy-resize {
    position: absolute; right: 3px; bottom: 3px; width: 24px; height: 24px; z-index: 70;
    display: grid; place-items: end; padding: 2px 4px; color: #5b7aa5; font-size: 12px; line-height: 1;
    cursor: nwse-resize; touch-action: none; user-select: none;
  }
  .mfy-resize:hover { color: #5eead4; }
  .mfy-toast {
    position: fixed; left: 50%; bottom: 26px; transform: translate(-50%, 10px);
    pointer-events: none; opacity: 0; transition: .2s ease; z-index: 2147483002;
    background: #0b1727; border: 1px solid #2b3f5f; color: #fff; padding: 10px 16px; border-radius: 11px;
    font-size: 12px; font-weight: 700; max-width: 92vw; box-shadow: 0 18px 40px -18px rgba(0,0,0,.7);
  }
  .mfy-toast.show { opacity: 1; transform: translate(-50%, 0); }
  .mfy-toast.err { background: #7f1d1d; border-color: #b91c1c; }
  @media (max-width: 640px) {
    .mfy-panel { left: 8px; right: 8px; top: 8px; bottom: auto; width: auto; max-height: calc(100vh - 16px); }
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
          <span class="mw-logo" id="mfy-icon">📦</span>
          <div>
            <b id="mfy-title">Manifest Worker</b>
            <small id="mfy-user">جاري الاتصال…</small>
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
          <button class="mfy-tab" data-tab="log">السجل</button>
        </div>

        <section class="mfy-pane" data-pane="run">
          <div class="mfy-lbl">
            <span>أرقام الشحنات</span>
            <span class="side">
              <span class="mfy-muted" id="mfy-count">0 شحنة</span>
              <button class="mfy-btn ghost sm" id="mfy-clearAwbs" type="button">مسح</button>
            </span>
          </div>
          <textarea class="mfy-ta" id="mfy-awbs" placeholder="998734669&#10;997734085&#10;998740917"></textarea>

          <div class="mfy-pairs">
            <div class="mfy-field">
              <div class="cap">من</div>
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
            <span class="mfy-hint" id="mfy-previewHint"></span>
          </div>

          <div class="mfy-result" id="mfy-result" hidden>
            <div class="mfy-draft" id="mfy-draftBox">
              <span>المنافيست:</span>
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
                <span>راجعت الخطة فوق، وموافق على تنفيذ الحركات على السيستم.</span>
              </label>
              <div class="mfy-opts">
                <label><input type="checkbox" id="mfy-chkDispatch" /> أرسل المنافيست بعد الإضافة</label>
              </div>
              <div class="mfy-actions">
                <button class="mfy-btn danger" id="mfy-execute" disabled>تنفيذ الحركات</button>
                <span class="mfy-hint">الموديول بيحل المشاكل تلقائيًا: فرع/قسم غلط، في الطريق، POD — حسب اختيارك فوق.</span>
              </div>
            </div>

            <div id="mfy-after" hidden>
              <div class="mfy-sum" id="mfy-execSum"></div>
              <div class="mfy-draft" id="mfy-execDraftBox" hidden>
                <span>المنافيست:</span>
                <span class="num" id="mfy-execDraftNum"></span>
                <span class="mfy-pill" id="mfy-execDraftState"></span>
                <button class="mfy-btn primary sm" id="mfy-dispatch" hidden>إرسال المنافيست الآن</button>
              </div>
              <div class="mfy-actions" style="margin-top:0">
                <button class="mfy-btn ghost sm" id="mfy-copyFailed" type="button">نسخ الشحنات الفاشلة</button>
                <button class="mfy-btn ghost sm" id="mfy-copyOk" type="button">نسخ الناجحة</button>
              </div>
              <div class="mfy-tablewrap" style="margin-top:10px">
                <table class="mfy-table">
                  <thead>
                    <tr>
                      <th>الشحنة</th>
                      <th>اللي اتعمل</th>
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

        <section class="mfy-pane" data-pane="log" hidden>
          <div class="mfy-logbar">
            <button class="mfy-btn ghost sm" id="mfy-logDownload" disabled>تنزيل العملية المختارة</button>
            <button class="mfy-btn ghost sm" id="mfy-logClear">مسح السجل</button>
          </div>
          <div class="mfy-loglist" id="mfy-logList"><span class="mfy-hint">مفيش عمليات لسه.</span></div>
          <pre class="mfy-pre" id="mfy-logText" hidden></pre>
        </section>
      </div>

      <div class="mfy-resize" id="mfy-resize" title="اسحب لتغيير حجم النافذة">⤡</div>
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
  var iconEl = $('mfy-icon');
  if (iconEl) iconEl.textContent = MODULE_ICON;

  const state = {
    meta: null,
    plan: null,
    busy: false,
    selectedLog: null,
    lastRun: null,
  };

  let toastTimer = null;
  function toast(message, isErr) {
    const t = $('mfy-toast');
    t.textContent = message;
    t.className = 'mfy-toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'mfy-toast'; }, 4200);
  }

  function setConn(ok, text) {
    const dot = $('mfy-dot');
    dot.className = 'dot' + (ok ? '' : ' bad');
    $('mfy-user').textContent = text;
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
    root.querySelector('.mfy-wrap').classList.add('open');
    if (!state.meta) loadMeta();
  }
  function closePanel() {
    root.querySelector('.mfy-wrap').classList.remove('open');
  }

  /* ------------------------------ التهيئة ------------------------------ */

  async function loadMeta() {
    setBusy(true, 'بجيب بياناتك…');
    try {
      const init = await getInit(true);
      state.meta = init;
      fillSelects(init);
      setConn(true, init.user + ' · ' + init.locationName);
      try {
        await getStatuses(true);
      } catch (e) {}
      $('mfy-previewHint').textContent = '';
    } catch (e) {
      setConn(false, 'محتاج تسجيل دخول');
      toast(e.message, true);
      $('mfy-previewHint').textContent = 'اعمل Refresh للصفحة بعد تسجيل الدخول.';
    } finally {
      setBusy(false);
    }
  }

  /* -------- قوايم قابلة للبحث (فرع/قسم) بدل الـselect العادية -------- */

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
      : '<div class="mw-combo-empty">مفيش نتايج مطابقة</div>';
  }

  function setComboValue(key, id, fire) {
    const st = comboState[key];
    if (!st) return;
    st.value = id != null ? Number(id) : null;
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
        setComboValue(key, Number(item.getAttribute('data-id')), true);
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

    const fromLoc = saved.fromLoc && hasLoc(saved.fromLoc) ? saved.fromLoc : init.location;
    const fromSec = saved.fromSec && hasSec(saved.fromSec) ? saved.fromSec : init.defaultSection;
    // «إلى» افتراضيًا فرعك انت مش بنها — ولو اخترت قبل كده بنفتكر اختيارك.
    const toLoc = saved.toLoc && hasLoc(saved.toLoc) ? saved.toLoc : init.location;
    let toSec = saved.toSec && hasSec(saved.toSec) ? saved.toSec : null;
    if (!toSec) {
      const firstOther = secs.find(function (s) { return s.id !== fromSec; });
      toSec = (firstOther || secs[0] || {}).id;
    }

    initCombo('mfy-fromLoc', locs, fromLoc);
    initCombo('mfy-fromSec', secs, fromSec);
    initCombo('mfy-toLoc', locs, toLoc);
    initCombo('mfy-toSec', secs, toSec);

    if (saved.awbs) $('mfy-awbs').value = saved.awbs;
    updateCount();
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
    });
  }

  function readPair(prefix) {
    return {
      loc: getComboValue(prefix + 'Loc'),
      sec: getComboValue(prefix + 'Sec'),
    };
  }

  function swapPairs() {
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
    return awbs.join(',') + '|' + from.loc + '/' + from.sec + '|' + to.loc + '/' + to.sec;
  }

  function invalidate() {
    if (!state.plan) return;
    state.plan.stale = true;
    $('mfy-execute').disabled = true;
    $('mfy-previewHint').textContent = 'البيانات اتغيرت — اعمل معاينة تانية قبل التنفيذ.';
  }

  /* ------------------------------ المعاينة ----------------------------- */

  async function doPreview() {
    if (state.busy) return;
    const awbs = parseAwbs($('mfy-awbs').value);
    if (!awbs.length) {
      toast('اكتب أرقام الشحنات الأول', true);
      return;
    }
    const from = readPair('mfy-from');
    const to = readPair('mfy-to');
    if (from.loc == null || from.sec == null || to.loc == null || to.sec == null) {
      toast('لازم تختار الفرع والقسم في «من» و«إلى» الأول', true);
      return;
    }
    if (from.loc === to.loc && from.sec === to.sec) {
      toast('«من» و«إلى» نفس الفرع والقسم', true);
      return;
    }
    saveLast();

    setBusy(true, 'بجيب حالة الشحنات…');
    try {
      if (!state.meta) {
        const init = await getInit(true);
        state.meta = init;
        fillSelects(init);
        setConn(true, init.user + ' · ' + init.locationName);
      }
      const draft = await findTargetDraft(from, to);
      const rows = [];
      for (const awb of awbs) {
        rows.push(await planRow(awb, from, to, state.meta, draft ? draft.id : null));
      }
      const plan = {
        awbs: awbs,
        from: from,
        to: to,
        draft: draft,
        rows: rows,
        key: inputsKey(awbs, from, to),
        stale: false,
        summary: {
          total: rows.length,
          ready: rows.filter(function (r) { return !r.blocked && !r.onTarget; }).length,
          onTarget: rows.filter(function (r) { return r.onTarget; }).length,
          blocked: rows.filter(function (r) { return r.blocked; }).length,
        },
      };
      state.plan = plan;
      renderPlan(plan);
      setBusy(false, 'المعاينة قراءة فقط — مفيش أي تغيير حصل.');
    } catch (e) {
      state.plan = null;
      setBusy(false, '');
      toast(e.message, true);
      if (/الجلسة|دخول/.test(e.message)) setConn(false, 'محتاج تسجيل دخول');
    }
  }

  function stepClass(op) {
    if (op === 'pod') return 'mfy-step pod';
    if (op === 'move') return 'mfy-step move';
    if (op === 'redirect' || op === 'transfer') return 'mfy-step fix';
    return 'mfy-step';
  }

  function planCell(row) {
    if (row.blocked) {
      return '<div class="mfy-steps"><span class="mfy-step bad">⛔ ' + escapeHtml(row.blocked) + '</span></div>';
    }
    if (row.onTarget) {
      return '<span class="mfy-step done">✔ على المنافيست</span>';
    }
    if (!row.steps.length) return '<span class="mfy-muted">—</span>';
    return '<div class="mfy-steps">' + row.steps.map(function (s) {
      const icon = s.op === 'pod' ? '🔄' : s.op === 'move' ? '📦' : s.op === 'add' ? '➕' :
        s.op === 'redirect' ? '🎯' : s.op === 'transfer' ? '⇄' : s.op === 'receive' ? '📥' : '↪';
      return '<span class="' + stepClass(s.op) + '">' + icon + ' ' + escapeHtml(s.label) + '</span>';
    }).join('') + '</div>';
  }

  function podCell(p) {
    if (!p) return '<span class="mfy-muted">—</span>';
    if (p.error) return '<span class="mfy-muted">—</span>';
    const change = CHANGE_TO_28.has(Number(p.statusId));
    return '#' + escapeHtml(p.statusId) + ' ' +
      (change ? '<span class="mfy-pill warn">→ ' + TARGET_STATUS + '</span>' : '<span class="mfy-pill">ثابتة</span>') +
      '<div class="mfy-sub">' + escapeHtml(p.statusName || '') + '</div>';
  }

  function renderPlan(plan) {
    $('mfy-result').hidden = false;
    $('mfy-after').hidden = true;
    $('mfy-execBlock').hidden = false;
    $('mfy-chkConfirm').checked = false;
    $('mfy-chkDispatch').checked = false;
    $('mfy-execute').disabled = true;
    $('mfy-dispatch').hidden = true;

    if (plan.draft) {
      $('mfy-draftNum').textContent = plan.draft.number;
      $('mfy-draftState').textContent = 'مسودة موجودة';
    } else {
      $('mfy-draftNum').textContent = '(هيتعمل وقت التنفيذ)';
      $('mfy-draftState').textContent = 'منافيست جديد';
    }

    const s = plan.summary;
    $('mfy-sum').innerHTML =
      '<span class="mfy-pill">' + s.total + ' شحنة</span>' +
      '<span class="mfy-pill ok">' + s.ready + ' جاهزة</span>' +
      (s.onTarget ? '<span class="mfy-pill ok">' + s.onTarget + ' على المنافيست</span>' : '') +
      (s.blocked ? '<span class="mfy-pill bad">' + s.blocked + ' عليها ملاحظات</span>' : '');

    $('mfy-planBody').innerHTML = plan.rows.map(function (r) {
      return '<tr>' +
        '<td class="awb">' + escapeHtml(r.awb) + '</td>' +
        '<td>' + escapeHtml(r.status) +
          '<div class="mfy-sub">' + escapeHtml(r.location) + ' / ' + escapeHtml(r.section) + '</div></td>' +
        '<td>' + podCell(r.pod) + '</td>' +
        '<td>' + planCell(r) + '</td>' +
        '</tr>';
    }).join('');

    $('mfy-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (s.ready + s.onTarget === 0) {
      $('mfy-previewHint').textContent = 'مفيش شحنات قابلة للتنفيذ في الدفعة دي.';
    }
  }

  /* ------------------------------ التنفيذ ------------------------------ */

  async function doExecute() {
    if (state.busy || !state.plan) return;
    if ($('mfy-chkConfirm').checked !== true) {
      toast('لازم تعلّم إنك راجعت الأول', true);
      return;
    }
    const awbs = parseAwbs($('mfy-awbs').value);
    const from = readPair('mfy-from');
    const to = readPair('mfy-to');
    if (inputsKey(awbs, from, to) !== state.plan.key) {
      toast('البيانات اتغيرت — اعمل معاينة تانية', true);
      invalidate();
      return;
    }

    const dispatch = $('mfy-chkDispatch').checked;
    const ok = window.confirm(
      'هيتم تنفيذ الحركات على السيستم فعلاً:\n' +
      '- تغيير حالة POD لو محتاجة\n' +
      '- تحويل داخلي / استلام لو محتاجة\n' +
      '- إضافة الشحنات للمنافيست\n' +
      (dispatch ? '- وإرسال المنافيست\n' : '') +
      '\nمتأكد؟'
    );
    if (!ok) return;

    setBusy(true, 'بينفّذ الحركات…');
    try {
      const run = await executePlan(state.plan, dispatch);
      state.plan = null;
      setBusy(false, '');
      renderRun(run);
      state.lastRun = run;
      saveLog(run);
      renderLogs();
      toast(
        run.summary.failed
          ? 'خلصت: ' + run.summary.ok + ' نجحت و' + run.summary.failed + ' فشلت — شوف السجل'
          : 'خلصت: ' + run.summary.ok + ' شحنة تمت بنجاح',
        !!run.summary.failed
      );
    } catch (e) {
      setBusy(false, '');
      toast(e.message, true);
      if (/الجلسة|دخول/.test(e.message)) setConn(false, 'محتاج تسجيل دخول');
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
      $('mfy-execDraftState').textContent = run.dispatched ? 'تم الإرسال' : 'مسودة — لسه مبعوتتش';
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
      return '<tr>' +
        '<td class="awb">' + escapeHtml(row.awb) + '</td>' +
        '<td><div class="mfy-steps">' + acts + '</div></td>' +
        '<td>' + verdict + '</td>' +
        '<td class="mfy-sub">' + escapeHtml(row.final || '—') + '</td>' +
        '</tr>';
    }).join('');

    if (run.dispatchError) {
      $('mfy-execSum').insertAdjacentHTML('beforeend',
        '<span class="mfy-pill bad">فشل إرسال المنافيست: ' + escapeHtml(run.dispatchError) + '</span>');
    }

    $('mfy-previewHint').textContent = 'خلص التنفيذ — التفاصيل في تاب السجل.';
  }

  async function dispatchNow() {
    const id = Number($('mfy-dispatch').dataset.id || 0);
    if (!id) return;
    if (!window.confirm('إرسال المنافيست ' + $('mfy-execDraftNum').textContent + ' للفرع؟')) return;
    setBusy(true, 'بیرسل المنافيست…');
    try {
      const r = await mf('dispatch', { id: id });
      $('mfy-execDraftState').textContent = 'تم الإرسال';
      $('mfy-execDraftState').className = 'mfy-pill ok';
      $('mfy-dispatch').hidden = true;
      $('mfy-execSum').insertAdjacentHTML('beforeend',
        '<span class="mfy-pill ok">تم إرسال ' + escapeHtml(r.manifest.header.number) + '</span>');
      toast('تم إرسال المنافيست ' + r.manifest.header.number);
    } catch (e) {
      toast(e.message, true);
    } finally {
      setBusy(false, '');
    }
  }

  /* -------------------------------- السجل ------------------------------- */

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
    lines.push('المنافيست: ' + (run.draft ? run.draft.number : 'لم يتم إنشاء'));
    lines.push('');
    (run.events || []).forEach(function (ev) {
      lines.push(ev.t + '  ' + ev.awb + '  ' + ev.message);
    });
    lines.push('');
    lines.push('النتيجة: ' + run.summary.ok + ' نجحت · ' + run.summary.failed + ' فشلت');
    if (run.dispatched) lines.push('تم إرسال المنافيست: ' + run.dispatched);
    if (run.dispatchError) lines.push('فشل إرسال المنافيست: ' + run.dispatchError);
    return lines.join('\n');
  }

  function renderLogs() {
    const logs = loadLogs();
    if (!logs.length) {
      $('mfy-logList').innerHTML = '<span class="mfy-hint">مفيش عمليات لسه.</span>';
      $('mfy-logText').hidden = true;
      $('mfy-logDownload').disabled = true;
      return;
    }
    $('mfy-logList').innerHTML = logs.map(function (run, i) {
      const d = new Date(run.at);
      const when = d.toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      return '<button class="mfy-logitem" data-i="' + i + '">' +
        escapeHtml(when) + ' — ' + escapeHtml(run.fromName) + ' ← ' + escapeHtml(run.toName) +
        '<span>' + run.summary.ok + ' نجحت · ' + run.summary.failed + ' فشلت' +
        (run.draft ? ' · ' + escapeHtml(run.draft.number) : '') + '</span></button>';
    }).join('');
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
  $('mfy-min').addEventListener('click', closePanel);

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
      }
    });
  });

  $('mfy-awbs').addEventListener('input', function () {
    updateCount();
    invalidate();
  });
  // القوايم القابلة للبحث بتنادي invalidate بنفسها عند الاختيار (setComboValue).

  $('mfy-preview').addEventListener('click', doPreview);
  $('mfy-execute').addEventListener('click', doExecute);
  $('mfy-chkConfirm').addEventListener('change', function () {
    $('mfy-execute').disabled = state.busy || !state.plan || !this.checked;
  });
  $('mfy-dispatch').addEventListener('click', dispatchNow);

  $('mfy-logList').addEventListener('click', function (e) {
    const b = e.target.closest('.mfy-logitem');
    if (!b) return;
    openLogAt(Number(b.dataset.i));
  });
  $('mfy-logDownload').addEventListener('click', downloadSelectedLog);
  $('mfy-logClear').addEventListener('click', function () {
    if (!window.confirm('مسح كل السجل؟')) return;
    lsSet(LS_LOGS, []);
    state.selectedLog = null;
    renderLogs();
    $('mfy-logText').hidden = true;
    toast('تم مسح السجل');
  });

  /* ================== زرار الدخول في قايمة MAT Tool + الصلاحية ==================
   * فشل الصلاحية = الزرار مخفي (fail-closed)، زي Manage POD Date الموجود أصلاً.
   * المطابقة بالـ deviceId أو اسم اليوزر، والقايمة بتتحدّث كل 5 ثواني.
   */

  var permState = { loaded: false, allowed: false };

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

  function mwHasPermission(config) {
    var list = config && Array.isArray(config[PERMISSION_FIELD]) ? config[PERMISSION_FIELD] : [];
    var dev = mwDeviceId().toLowerCase();
    var usr = mwUserName().toLowerCase();
    return list.some(function (v) {
      var s = String(v == null ? '' : v).trim().toLowerCase();
      return !!s && (!!dev && s === dev || !!usr && s === usr);
    });
  }

  function applyEntryVisibility() {
    var entry = document.getElementById(ENTRY_ID);
    if (!entry) return;
    var show = permState.loaded && permState.allowed;
    entry.style.display = show ? '' : 'none';
    entry.setAttribute('aria-hidden', show ? 'false' : 'true');
    entry.setAttribute('data-mat-permission-hidden', show ? 'false' : 'true');
  }

  async function refreshPermission() {
    try {
      var res = await fetch(FIREBASE_STATUS_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      permState.loaded = true;
      permState.allowed = mwHasPermission(data || {});
    } catch (e) {
      permState.loaded = false;
      permState.allowed = false;
    }
    applyEntryVisibility();
    return permState.allowed;
  }

  function mwContainer() {
    var existing = document.getElementById('mat-v19-manifest-entry');
    if (existing && existing.parentElement) return { parent: existing.parentElement, after: existing };
    var byBody = document.querySelector('#mat-v19-folder-ui [data-body="manifest"]');
    if (byBody) return { parent: byBody, after: null };
    var folderBody = document.querySelector('#mat-v19-folder-ui .mat-v19-folder-body');
    if (folderBody) return { parent: folderBody, after: null };
    var modeList = document.getElementById('mode-list');
    if (modeList) return { parent: modeList, after: null };
    var panel = document.getElementById('adel-panel');
    if (panel) return { parent: panel, after: null };
    return null;
  }

  function ensureEntry() {
    if (document.getElementById(ENTRY_ID)) {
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
        '<span class="mode-icon"></span>' +
        '<span class="mw-entry-name"></span>' +
      '</span>' +
      '<span class="mat-v19-entry-tag"></span>';
    entry.querySelector('.mode-icon').textContent = MODULE_ICON;
    entry.querySelector('.mw-entry-name').textContent = MODULE_NAME;
    entry.querySelector('.mat-v19-entry-tag').textContent = MODULE_TAG;

    function activate() {
      if (!permState.loaded || !permState.allowed) {
        toast('صلاحية الموديول مش مفعّلة ليوزرك — فعّلها من صفحة الإدارة ثم حدّث الصفحة.', true);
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

  function installEntryWatcher() {
    ensureEntry();
    setInterval(function () {
      try { ensureEntry(); } catch (e) {}
    }, 700);
    refreshPermission();
    setInterval(function () { refreshPermission(); }, 5000);
  }

  window.__MAT_MANIFEST_WORKER__ = {
    version: '1.1.0',
    name: MODULE_NAME,
    permissionField: PERMISSION_FIELD,
    hasPermission: function () { return permState.loaded && permState.allowed; },
    refreshPermission: refreshPermission,
    open: openPanel,
    close: closePanel,
  };

  /* -------- نافذة عايمة: سحب + تكبير/تصغير + حفظ المقاس والمكان -------- */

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

    function copyRunAwbs(which) {
      var run = state.lastRun;
      if (!run || !run.rows) { toast('لسه مفيش تنفيذ', true); return; }
      var list = run.rows
        .filter(function (r) { return which === 'failed' ? !r.ok : r.ok; })
        .map(function (r) { return r.awb; });
      if (!list.length) { toast(which === 'failed' ? 'مفيش شحنات فاشلة' : 'مفيش شحنات ناجحة', true); return; }
      var done = function () { toast('اتنسخت ' + list.length + ' شحنة'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(list.join('\n')).then(done, function () { toast('النسخ اترفض من المتصفح', true); });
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

  renderLogs();
  installEntryWatcher();

  console.info('[MAT Tool] Manifest Worker module installed (permission: ' + PERMISSION_FIELD + ').');
})();
