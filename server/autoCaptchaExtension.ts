import { buildZipArchive } from './offlineInstaller.ts';

export interface ExtensionFileEntry {
  relPath: string;
  content: string;
}

export function buildAutoCaptchaExtensionFiles(): ExtensionFileEntry[] {
  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'FleetChallan Auto-Captcha & Receipt Auto-Sync (Official India Portals)',
      version: '2.6.0',
      description:
        'Auto-fills Challan/Vehicle/Chassis/Engine & Captcha on official Indian Traffic, RTO & Virtual Court portals and automatically syncs paid receipts back to FleetChallan.',
      permissions: ['storage'],
      host_permissions: [
        'https://*.gov.in/*',
        'http://*.gov.in/*',
        'https://*.nic.in/*',
        'http://*.nic.in/*',
        'https://*.mahait.org/*',
        'http://*.mahait.org/*',
        'https://*.sbiepay.sbi/*',
        'https://*.onlinesbi.sbi/*',
        'https://*.onlinesbi.com/*',
        'https://*.sbi.co.in/*',
        'https://*.billdesk.com/*',
        'https://*.paygov.org.in/*',
        'https://*.razorpay.com/*',
        'https://*.payu.in/*',
        'https://*.ccavenue.com/*',
        'https://*.npci.org.in/*',
        'http://*/*',
        'https://*.run.app/*',
      ],
      background: {
        service_worker: 'background.js',
      },
      content_scripts: [
        {
          matches: [
            'https://*.gov.in/*',
            'http://*.gov.in/*',
            'https://*.nic.in/*',
            'http://*.nic.in/*',
            'https://*.mahait.org/*',
            'http://*.mahait.org/*',
            'https://*.sbiepay.sbi/*',
            'https://*.onlinesbi.sbi/*',
            'https://*.onlinesbi.com/*',
            'https://*.sbi.co.in/*',
            'https://*.billdesk.com/*',
            'https://*.paygov.org.in/*',
            'https://*.razorpay.com/*',
            'https://*.payu.in/*',
            'https://*.ccavenue.com/*',
            'https://*.npci.org.in/*',
            'http://*/*',
            'https://*.run.app/*',
          ],
          js: ['content.js'],
          run_at: 'document_start',
          all_frames: true,
        },
      ],
    },
    null,
    2,
  );

  const backgroundJs = `(function () {
  'use strict';

  var APP_ORIGIN_KEY = 'fc_app_origin_v2';
  var APP_FRAMES_KEY = 'fc_app_frames_v2';
  var LAST_RECEIPT_KEY = 'fc_last_captured_receipt_v2';

  function isSafeFleetOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    try {
      var u = new URL(origin);
      var h = (u.hostname || '').toLowerCase();
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (h === '127.0.0.1' || h === 'localhost') return true;
      if (h.slice(-8) === '.run.app' && u.protocol === 'https:') return true;
      if (/^192\\.168\\.\\d{1,3}\\.\\d{1,3}$/.test(h)) return true;
      if (/^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(h)) return true;
      if (/^172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}$/.test(h)) return true;
      return false;
    } catch (e) {
      return false;
    }
  }

  function isAllowedPortalImageUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return false;
    try {
      var u = new URL(urlStr);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      var h = (u.hostname || '').toLowerCase();
      return (
        h.slice(-7) === '.gov.in' ||
        h.slice(-7) === '.nic.in' ||
        h.slice(-11) === '.mahait.org'
      );
    } catch (e) {
      return false;
    }
  }

  function resolveAppOrigin(preferred, cb) {
    if (isSafeFleetOrigin(preferred)) {
      return cb(preferred.replace(/\\/+$/, ''));
    }
    try {
      chrome.storage.local.get([APP_ORIGIN_KEY], function (res) {
        var saved = res && res[APP_ORIGIN_KEY];
        if (isSafeFleetOrigin(saved)) {
          return cb(saved.replace(/\\/+$/, ''));
        }
        cb('http://127.0.0.1:3000');
      });
    } catch (e) {
      cb('http://127.0.0.1:3000');
    }
  }

  function saveAppFrame(tabId, frameId, origin) {
    if (typeof tabId !== 'number' || tabId < 0 || !isSafeFleetOrigin(origin)) return;
    var cleanOrigin = origin.replace(/\\/+$/, '');
    try {
      chrome.storage.local.get([APP_FRAMES_KEY], function (res) {
        var list = Array.isArray(res && res[APP_FRAMES_KEY]) ? res[APP_FRAMES_KEY] : [];
        var filtered = [];
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          if (!item || typeof item.tabId !== 'number') continue;
          if (item.tabId === tabId && item.frameId === frameId) continue;
          if (Date.now() - (item.ts || 0) > 12 * 60 * 60 * 1000) continue;
          filtered.push(item);
        }
        filtered.unshift({
          tabId: tabId,
          frameId: typeof frameId === 'number' ? frameId : 0,
          origin: cleanOrigin,
          ts: Date.now()
        });
        var obj = {};
        obj[APP_FRAMES_KEY] = filtered.slice(0, 6);
        obj[APP_ORIGIN_KEY] = cleanOrigin;
        chrome.storage.local.set(obj);
      });
    } catch (e) {}
  }

  function callViaRegisteredFrames(preferredOrigin, apiPath, bodyObj, cb) {
    try {
      if (!chrome.tabs || typeof chrome.tabs.sendMessage !== 'function') {
        return cb(null);
      }
      chrome.storage.local.get([APP_FRAMES_KEY], function (res) {
        var list = Array.isArray(res && res[APP_FRAMES_KEY]) ? res[APP_FRAMES_KEY] : [];
        var prefClean = isSafeFleetOrigin(preferredOrigin) ? preferredOrigin.replace(/\\/+$/, '') : '';
        var ordered = [];
        for (var i = 0; i < list.length; i++) {
          if (prefClean && list[i] && list[i].origin === prefClean) ordered.push(list[i]);
        }
        for (var j = 0; j < list.length; j++) {
          if (!prefClean || (list[j] && list[j].origin !== prefClean)) ordered.push(list[j]);
        }

        var tryDynamicTabDiscovery = function () {
          if (!chrome.tabs || typeof chrome.tabs.query !== 'function') return cb(null);
          try {
            chrome.tabs.query(
              { url: ['https://*.run.app/*', 'http://localhost/*', 'http://127.0.0.1/*'] },
              function (tabs) {
                if (chrome.runtime.lastError || !Array.isArray(tabs) || tabs.length === 0) {
                  return cb(null);
                }
                var tIdx = 0;
                var nextTab = function () {
                  if (tIdx >= tabs.length) return cb(null);
                  var tb = tabs[tIdx++];
                  if (!tb || typeof tb.id !== 'number') return nextTab();
                  try {
                    chrome.tabs.sendMessage(
                      tb.id,
                      { type: 'FC_PROXY_API_CALL', path: apiPath, body: bodyObj },
                      function (resp) {
                        var err = chrome.runtime.lastError;
                        if (!err && resp && typeof resp === 'object' && resp._proxied) {
                          return cb(resp.data);
                        }
                        nextTab();
                      }
                    );
                  } catch (e) {
                    nextTab();
                  }
                };
                nextTab();
              }
            );
          } catch (e) {
            cb(null);
          }
        };

        var idx = 0;
        var tryNext = function () {
          if (idx >= ordered.length) return tryDynamicTabDiscovery();
          var f = ordered[idx++];
          if (!f || typeof f.tabId !== 'number') return tryNext();
          try {
            chrome.tabs.sendMessage(
              f.tabId,
              { type: 'FC_PROXY_API_CALL', path: apiPath, body: bodyObj },
              { frameId: typeof f.frameId === 'number' ? f.frameId : 0 },
              function (resp) {
                var err = chrome.runtime.lastError;
                if (!err && resp && typeof resp === 'object' && resp._proxied) {
                  return cb(resp.data);
                }
                tryNext();
              }
            );
          } catch (e) {
            tryNext();
          }
        };
        tryNext();
      });
    } catch (e) {
      cb(null);
    }
  }

  function callFleetApi(preferredOrigin, apiPath, bodyObj, cb) {
    // 1. Primary path: relay through the open FleetChallan tab/iframe (same-origin cookies, zero CORS/IAP issues)
    callViaRegisteredFrames(preferredOrigin, apiPath, bodyObj, function (proxiedData) {
      if (proxiedData && typeof proxiedData === 'object') {
        return cb(proxiedData);
      }
      // 2. Direct fetch fallback with credentials:'include' (works on localhost, LAN, and direct Cloud Run tabs)
      resolveAppOrigin(preferredOrigin, function (origin) {
        fetch(origin + apiPath, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyObj || {})
        })
          .then(function (r) {
            var ct = (r.headers.get('content-type') || '').toLowerCase();
            if (ct.indexOf('application/json') < 0) {
              return {
                ok: false,
                error:
                  origin.indexOf('.run.app') >= 0
                    ? 'Keep FleetChallan tab open so extension can reach server'
                    : 'Server returned HTTP ' + r.status
              };
            }
            return r.json().catch(function () {
              return { ok: false, error: 'Invalid server response' };
            });
          })
          .then(function (data) {
            cb(data);
          })
          .catch(function (err) {
            var msg = (err && err.message) || 'FleetChallan server unreachable';
            if (msg === 'Failed to fetch' && origin.indexOf('.run.app') >= 0) {
              msg = 'Refresh FleetChallan tab (F5) & keep it open';
            }
            cb({ ok: false, error: msg });
          });
      });
    });
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'FC_REGISTER_APP_FRAME') {
      if (sender && sender.tab && typeof sender.tab.id === 'number') {
        saveAppFrame(sender.tab.id, sender.frameId, msg.origin || '');
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'FC_READ_CAPTCHA') {
      callFleetApi(
        msg.appOrigin,
        '/api/payments/read-captcha',
        {
          imageDataUrl: msg.imageDataUrl || undefined,
          mathText: msg.mathText || undefined
        },
        function (data) {
          sendResponse(data || { ok: false, error: 'FleetChallan server unreachable' });
        }
      );
      return true;
    }

    if (msg.type === 'FC_AUTO_RECEIPT') {
      callFleetApi(
        msg.appOrigin,
        '/api/payments/auto-receipt',
        msg.receipt || {},
        function (data) {
          if (data && data.ok) {
            try {
              var record = {
                challanId: (msg.receipt && msg.receipt.challanId) || '',
                challanNo: (msg.receipt && msg.receipt.challanNo) || '',
                referenceNo: (msg.receipt && msg.receipt.referenceNo) || '',
                portalName: (msg.receipt && msg.receipt.portalName) || '',
                transaction: data.transaction || null,
                alreadyPaid: Boolean(data.alreadyPaid),
                ts: Date.now()
              };
              var obj = {};
              obj[LAST_RECEIPT_KEY] = record;
              chrome.storage.local.set(obj);
            } catch (e) {}
          }
          sendResponse(data || { ok: false, error: 'FleetChallan server unreachable' });
        }
      );
      return true;
    }

    if (msg.type === 'FC_FETCH_IMAGE_DATAURL') {
      if (!isAllowedPortalImageUrl(msg.url)) {
        sendResponse({ ok: false, error: 'Disallowed image URL' });
        return false;
      }
      fetch(msg.url, { credentials: 'include' })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          var ct = r.headers.get('content-type') || 'image/png';
          return r.arrayBuffer().then(function (buf) {
            var bytes = new Uint8Array(buf);
            var bin = '';
            for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return 'data:' + ct.split(';')[0] + ';base64,' + btoa(bin);
          });
        })
        .then(function (dataUrl) {
          sendResponse({ ok: true, dataUrl: dataUrl });
        })
        .catch(function (err) {
          sendResponse({ ok: false, error: (err && err.message) || 'Image fetch failed' });
        });
      return true;
    }

    return false;
  });
})();
`;

  const contentJs = `(function () {
  'use strict';

  var EXT_VERSION = '2.6.0';
  var JOB_KEY = 'fc_auto_captcha_job_v2';
  var RECEIPT_JOB_KEY = 'fc_active_receipt_watch_v2';
  var APP_ORIGIN_KEY = 'fc_app_origin_v2';
  var LAST_RECEIPT_KEY = 'fc_last_captured_receipt_v2';
  var SYNCED_RECEIPTS_KEY = 'fc_synced_receipts_v2';
  var JOB_TTL_MS = 5 * 60 * 1000;
  var RECEIPT_WATCH_TTL_MS = 120 * 60 * 1000;
  var host = (window.location.hostname || '').toLowerCase();

  var isPrivateLan =
    /^192\\.168\\.\\d{1,3}\\.\\d{1,3}$/.test(host) ||
    /^10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(host) ||
    /^172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}$/.test(host);

  var isFleetApp =
    host === '127.0.0.1' ||
    host === 'localhost' ||
    host.slice(-8) === '.run.app' ||
    isPrivateLan;

  var isOfficialPortalOrGateway =
    host.slice(-7) === '.gov.in' ||
    host.slice(-7) === '.nic.in' ||
    host.slice(-11) === '.mahait.org' ||
    host.slice(-12) === '.sbiepay.sbi' ||
    host.slice(-14) === '.onlinesbi.sbi' ||
    host.slice(-14) === '.onlinesbi.com' ||
    host.slice(-10) === '.sbi.co.in' ||
    host.slice(-13) === '.billdesk.com' ||
    host.slice(-14) === '.paygov.org.in' ||
    host.slice(-13) === '.razorpay.com' ||
    host.slice(-8) === '.payu.in' ||
    host.slice(-13) === '.ccavenue.com' ||
    host.slice(-12) === '.npci.org.in';

  function hasChromeStorage() {
    try {
      return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
    } catch (e) {
      return false;
    }
  }

  function hasChromeRuntime() {
    try {
      return typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function';
    } catch (e) {
      return false;
    }
  }

  function saveReceiptWatchJob(job) {
    if (!job || (!job.c && !job.cid)) return;
    var watchCopy = Object.assign({}, job, { watchTs: Date.now() });
    try {
      sessionStorage.setItem(RECEIPT_JOB_KEY, JSON.stringify(watchCopy));
    } catch (e) {}
    if (hasChromeStorage()) {
      try {
        var obj = {};
        obj[RECEIPT_JOB_KEY] = watchCopy;
        if (job.ao) obj[APP_ORIGIN_KEY] = job.ao;
        chrome.storage.local.set(obj);
      } catch (e) {}
    }
  }

  function getReceiptWatchJob(cb) {
    var sJob = null;
    try {
      var raw = sessionStorage.getItem(RECEIPT_JOB_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && Date.now() - (p.watchTs || p.ts || 0) <= RECEIPT_WATCH_TTL_MS) {
          sJob = p;
        }
      }
    } catch (e) {}
    if (hasChromeStorage()) {
      try {
        chrome.storage.local.get([RECEIPT_JOB_KEY, APP_ORIGIN_KEY], function (res) {
          var cJob = res && res[RECEIPT_JOB_KEY];
          if (cJob && Date.now() - (cJob.watchTs || cJob.ts || 0) > RECEIPT_WATCH_TTL_MS) {
            cJob = null;
          }
          var chosen = null;
          if (cJob && sJob) {
            chosen = (cJob.watchTs || cJob.ts || 0) >= (sJob.watchTs || sJob.ts || 0) ? cJob : sJob;
          } else {
            chosen = cJob || sJob;
          }
          if (chosen && !chosen.ao && res && res[APP_ORIGIN_KEY]) {
            chosen.ao = res[APP_ORIGIN_KEY];
          }
          cb(chosen);
        });
        return;
      } catch (e) {}
    }
    cb(sJob);
  }

  function storageSet(job, cb) {
    try {
      sessionStorage.setItem(JOB_KEY, JSON.stringify(job));
    } catch (e) {}
    saveReceiptWatchJob(job);
    if (hasChromeStorage()) {
      try {
        var obj = {};
        obj[JOB_KEY] = job;
        if (job && job.ao) obj[APP_ORIGIN_KEY] = job.ao;
        chrome.storage.local.set(obj, function () {
          if (cb) cb();
        });
        return;
      } catch (e) {}
    }
    if (cb) cb();
  }

  function storageClear() {
    try {
      sessionStorage.removeItem(JOB_KEY);
    } catch (e) {}
    if (hasChromeStorage()) {
      try {
        chrome.storage.local.remove(JOB_KEY);
      } catch (e) {}
    }
  }

  function storageGet(cb) {
    var sJob = null;
    try {
      var raw = sessionStorage.getItem(JOB_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && Date.now() - (parsed.ts || 0) <= JOB_TTL_MS) {
          sJob = parsed;
        } else {
          sessionStorage.removeItem(JOB_KEY);
        }
      }
    } catch (e) {}

    if (hasChromeStorage()) {
      try {
        chrome.storage.local.get([JOB_KEY], function (res) {
          var cJob = res && res[JOB_KEY];
          if (cJob && Date.now() - (cJob.ts || 0) > JOB_TTL_MS) {
            cJob = null;
            try { chrome.storage.local.remove(JOB_KEY); } catch (e) {}
          }
          // ALWAYS pick the NEWEST job so a stale previous-tab sessionStorage never mismatches the selected challan!
          var chosen = null;
          if (cJob && sJob) {
            chosen = (cJob.ts || 0) >= (sJob.ts || 0) ? cJob : sJob;
          } else {
            chosen = cJob || sJob;
          }
          if (chosen) {
            try { sessionStorage.setItem(JOB_KEY, JSON.stringify(chosen)); } catch (e) {}
            return cb(chosen);
          }
          cb(null);
        });
        return;
      } catch (e) {}
    }
    cb(sJob);
  }

  function normalizeJob(obj) {
    if (!obj || typeof obj !== 'object') return null;
    var c = String(obj.c || obj.challanNo || '').trim().toUpperCase();
    var v = String(obj.v || obj.vehicleRegNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (!c && !v) return null;
    var rawDept = String(obj.dt || obj.dept || '').trim().toLowerCase();
    var rawMode = String(obj.pm || obj.parivahanMode || '').trim().toLowerCase();
    var rawAmt = Number(obj.amt || obj.amount || 0);
    return {
      cid: String(obj.cid || obj.challanId || '').trim(),
      c: c,
      v: v,
      ch: String(obj.ch || obj.chassisLast5 || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
      en: String(obj.en || obj.engineLast5 || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(),
      sc: String(obj.sc || obj.stateCode || '').trim().toUpperCase(),
      sn: String(obj.sn || obj.stateName || '').trim(),
      dt: rawDept === 'transport' ? 'transport' : 'traffic',
      pm: rawMode === 'vehicle' ? 'vehicle' : 'challan',
      amt: isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt) : 0,
      ao: String(obj.ao || obj.appOrigin || '').trim(),
      ts: Number(obj.ts) || Date.now(),
      vcStep1Clicked: Boolean(obj.vcStep1Clicked)
    };
  }

  function decodeBase64UrlPayload(b64url) {
    try {
      var pad = b64url.replace(/-/g, '+').replace(/_/g, '/');
      while (pad.length % 4) pad += '=';
      var bin = atob(pad);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var jsonStr = new TextDecoder().decode(bytes);
      return normalizeJob(JSON.parse(jsonStr));
    } catch (e) {
      return null;
    }
  }

  // =========================================================================
  // PART 1: FLEETCHALLAN APP BRIDGE (Runs on localhost, 127.0.0.1, LAN IP, *.run.app)
  // =========================================================================
  if (isFleetApp) {
    function saveCurrentAppOrigin() {
      if (hasChromeStorage() && window.location && window.location.origin) {
        try {
          var o = {};
          o[APP_ORIGIN_KEY] = window.location.origin;
          chrome.storage.local.set(o);
        } catch (e) {}
      }
    }

    function registerAppFrame() {
      if (!hasChromeRuntime() || !window.location || !window.location.origin) return;
      try {
        chrome.runtime.sendMessage(
          { type: 'FC_REGISTER_APP_FRAME', origin: window.location.origin },
          function () {
            void chrome.runtime.lastError;
          }
        );
      } catch (e) {}
    }

    function announceReady() {
      try {
        saveCurrentAppOrigin();
        registerAppFrame();
        if (document.documentElement) {
          document.documentElement.setAttribute('data-fc-autofill-ext', EXT_VERSION);
        }
        window.postMessage({ type: 'FLEETCHALLAN_EXT_READY', version: EXT_VERSION }, '*');
      } catch (e) {}
    }

    announceReady();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', announceReady);
    }
    window.addEventListener('focus', registerAppFrame);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'hidden') registerAppFrame();
    });

    // MAIN-WORLD API proxy inside the live FleetChallan tab/iframe (uses native page fetch with full partitioned iframe cookies)
    var pendingMainWorldReqs = {};
    window.addEventListener('message', function (ev) {
      if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'FLEETCHALLAN_EXT_API_ACK' && ev.data.reqId && pendingMainWorldReqs[ev.data.reqId]) {
        var ackEntry = pendingMainWorldReqs[ev.data.reqId];
        ackEntry.acked = true;
        if (ackEntry.ackTimer) {
          clearTimeout(ackEntry.ackTimer);
          ackEntry.ackTimer = null;
        }
        return;
      }
      if (ev.data.type === 'FLEETCHALLAN_EXT_API_RES' && ev.data.reqId && pendingMainWorldReqs[ev.data.reqId]) {
        var resEntry = pendingMainWorldReqs[ev.data.reqId];
        delete pendingMainWorldReqs[ev.data.reqId];
        if (resEntry.ackTimer) clearTimeout(resEntry.ackTimer);
        if (resEntry.maxTimer) clearTimeout(resEntry.maxTimer);
        try {
          resEntry.finish({ _proxied: true, data: ev.data.data });
        } catch (e) {}
      }
    });

    if (hasChromeRuntime() && chrome.runtime.onMessage) {
      try {
        chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
          if (!msg || msg.type !== 'FC_PROXY_API_CALL') return false;
          var path = String(msg.path || '');
          if (path !== '/api/payments/read-captcha' && path !== '/api/payments/auto-receipt') {
            sendResponse({ _proxied: true, data: { ok: false, error: 'Disallowed API path' } });
            return false;
          }

          var responded = false;
          var finish = function (payload) {
            if (responded) return;
            responded = true;
            try { sendResponse(payload); } catch (e) {}
          };

          var runIsolatedFallback = function () {
            fetch(path, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(msg.body || {})
            })
              .then(function (r) {
                var ct = (r.headers.get('content-type') || '').toLowerCase();
                if (ct.indexOf('application/json') < 0) {
                  return { ok: false, error: 'Refresh FleetChallan tab (F5) once' };
                }
                return r.json().catch(function () {
                  return { ok: false, error: 'Server returned HTTP ' + r.status };
                });
              })
              .then(function (data) {
                finish({ _proxied: true, data: data });
              })
              .catch(function () {
                // Return _proxied: false so background.js can try another open frame or show refresh guidance
                finish({ _proxied: false });
              });
          };

          var reqId = 'fc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
          var entry = {
            acked: false,
            finish: finish,
            ackTimer: null,
            maxTimer: null
          };
          entry.ackTimer = setTimeout(function () {
            if (!entry.acked && pendingMainWorldReqs[reqId]) {
              delete pendingMainWorldReqs[reqId];
              if (entry.maxTimer) clearTimeout(entry.maxTimer);
              runIsolatedFallback();
            }
          }, 1200);
          entry.maxTimer = setTimeout(function () {
            if (pendingMainWorldReqs[reqId]) {
              delete pendingMainWorldReqs[reqId];
              finish({ _proxied: true, data: { ok: false, error: 'Captcha reader timed out — click Read Captcha' } });
            }
          }, 30000);
          pendingMainWorldReqs[reqId] = entry;

          try {
            window.postMessage(
              { type: 'FLEETCHALLAN_EXT_API_REQ', reqId: reqId, path: path, body: msg.body || {} },
              '*'
            );
          } catch (e) {
            delete pendingMainWorldReqs[reqId];
            if (entry.ackTimer) clearTimeout(entry.ackTimer);
            if (entry.maxTimer) clearTimeout(entry.maxTimer);
            runIsolatedFallback();
          }
          return true;
        });
      } catch (e) {}
    }

    if (hasChromeStorage() && chrome.storage.onChanged) {
      try {
        chrome.storage.onChanged.addListener(function (changes, areaName) {
          if (areaName === 'local' && changes[LAST_RECEIPT_KEY] && changes[LAST_RECEIPT_KEY].newValue) {
            try {
              window.postMessage(
                {
                  type: 'FLEETCHALLAN_RECEIPT_CAPTURED',
                  receipt: changes[LAST_RECEIPT_KEY].newValue
                },
                '*'
              );
            } catch (e) {}
          }
        });
      } catch (e) {}
    }

    window.addEventListener('message', function (ev) {
      if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.type === 'FLEETCHALLAN_PING_EXT') {
        announceReady();
        return;
      }
      if (ev.data.type === 'FLEETCHALLAN_STAGE_AUTOPAY' && ev.data.payload) {
        registerAppFrame();
        var staged = normalizeJob(ev.data.payload);
        if (staged) {
          if (!staged.ao && window.location && window.location.origin) {
            staged.ao = window.location.origin;
          }
          staged.ts = Date.now();
          staged.vcStep1Clicked = false;
          storageSet(staged, function () {
            try {
              window.postMessage({ type: 'FLEETCHALLAN_STAGE_ACK', challanNo: staged.c }, '*');
            } catch (e) {}
          });
        }
      }
    });
    return;
  }

  // =========================================================================
  // PART 2: OFFICIAL GOVERNMENT PORTAL AUTO-FILLER (.gov.in / .nic.in / .mahait.org)
  // =========================================================================
  if (!isOfficialPortalOrGateway) {
    return;
  }
  // Capture #fc_auto=... IMMEDIATELY at document_start before any redirect strips the hash
  var hashCapturedJob = null;
  try {
    var initHash = window.location.hash || '';
    var match = /[#&]fc_auto=([A-Za-z0-9_-]+)/.exec(initHash);
    if (match && match[1]) {
      hashCapturedJob = decodeBase64UrlPayload(match[1]);
      if (hashCapturedJob) {
        storageSet(hashCapturedJob);
        try {
          history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch (e) {}
      }
    }
  } catch (e) {}

  var activePageJob = null;

  function callOpenerBridge(appOrigin, apiPath, bodyObj, cb) {
    try {
      var cleanOrigin = String(appOrigin || '').replace(/\\/+$/, '');
      if (!window.opener || !cleanOrigin) return cb(null);
      var reqId = 'fcop_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      var acked = false;
      var done = false;
      var finish = function (res) {
        if (done) return;
        done = true;
        window.removeEventListener('message', onMsg);
        clearTimeout(ackTimer);
        clearTimeout(maxTimer);
        cb(res);
      };
      var onMsg = function (ev) {
        if (!ev.data || ev.data.reqId !== reqId) return;
        if (ev.data.type === 'FLEETCHALLAN_PORTAL_API_ACK') {
          acked = true;
          clearTimeout(ackTimer);
          return;
        }
        if (ev.data.type === 'FLEETCHALLAN_PORTAL_API_RES') {
          finish(ev.data.data || { ok: false, error: 'Empty bridge response' });
        }
      };
      window.addEventListener('message', onMsg);
      var ackTimer = setTimeout(function () {
        if (!acked) finish(null);
      }, 1500);
      var maxTimer = setTimeout(function () {
        finish({ ok: false, error: 'Captcha reader timed out — click Read Captcha' });
      }, 28000);
      window.opener.postMessage(
        { type: 'FLEETCHALLAN_PORTAL_API_REQ', reqId: reqId, path: apiPath, body: bodyObj || {} },
        cleanOrigin
      );
    } catch (e) {
      cb(null);
    }
  }

  function triggerManualModeFill(mode) {
    if (!activePageJob) return;
    state.radioClicked = false;
    state.pvRadioRetries = 0;
    state.pvVehFilledAt = 0;
    state.captchaBusy = false;
    state.captchaAutoReads = 0;
    if (mode === 'vehicle') {
      state.pvForceVehicleMode = true;
      state.pvForceChallanMode = false;
    } else if (mode === 'challan') {
      state.pvForceVehicleMode = false;
      state.pvForceChallanMode = true;
    }
    var tries = 0;
    var retryTimer = setInterval(function () {
      tries++;
      if (runPortalAutoFill(activePageJob) || tries >= 25) {
        clearInterval(retryTimer);
      }
    }, 320);
    if (runPortalAutoFill(activePageJob)) {
      clearInterval(retryTimer);
    }
  }

  function ensureToastControls(container) {
    if (!container || !activePageJob) return;
    var barId = 'fc-auto-captcha-actions';
    if (document.getElementById(barId)) return;
    var bar = document.createElement('div');
    bar.id = barId;
    bar.style.cssText = 'margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;';
    var mkBtn = function (label, bg, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText =
        'padding:4px 8px;border:0;border-radius:6px;background:' +
        bg +
        ';color:#ffffff;font:600 11px Segoe UI,Arial,sans-serif;cursor:pointer;';
      b.addEventListener('click', onClick);
      bar.appendChild(b);
    };
    if (activePageJob.c) {
      mkBtn('Fill Challan', '#1d4ed8', function () {
        triggerManualModeFill('challan');
      });
    }
    if (activePageJob.v) {
      mkBtn('Fill Vehicle', '#047857', function () {
        triggerManualModeFill('vehicle');
      });
    }
    mkBtn('Read Captcha', '#b45309', function () {
      var cap = findCaptchaInput(document);
      if (cap && isVisible(cap)) {
        state.captchaBusy = false;
        state.captchaAutoReads = 0;
        tryAutoFillCaptcha(cap, activePageJob, activePageJob.c || activePageJob.v || 'Challan', true);
      } else {
        showToast('FleetChallan v' + EXT_VERSION + ': Captcha input not visible on this screen yet.', 'warn');
      }
    });
    container.appendChild(bar);
  }

  function showToast(text, tone) {
    if (window.top !== window || !document.body) return;
    var id = 'fc-auto-captcha-toast';
    var existing = document.getElementById(id);
    if (!existing) {
      existing = document.createElement('div');
      existing.id = id;
      existing.style.cssText =
        'position:fixed;top:14px;right:14px;z-index:2147483647;max-width:390px;' +
        'padding:11px 14px;border-radius:10px;font-family:Segoe UI,Arial,sans-serif;' +
        'font-size:12.5px;line-height:1.45;box-shadow:0 10px 28px rgba(15,23,42,0.34);' +
        'border:2px solid #10b981;background:#0f172a;color:#f8fafc;';
      var textEl = document.createElement('div');
      textEl.id = 'fc-auto-captcha-toast-text';
      existing.appendChild(textEl);
      document.body.appendChild(existing);
    }
    existing.style.borderColor = tone === 'warn' ? '#f59e0b' : '#10b981';
    var txtNode = document.getElementById('fc-auto-captcha-toast-text');
    if (txtNode) {
      txtNode.textContent = text;
    } else {
      existing.textContent = text;
    }
    ensureToastControls(existing);
  }

  function fireEvents(el, skipBlur) {
    try {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('keyup', { bubbles: true }));
      if (!skipBlur) {
        el.dispatchEvent(new Event('blur', { bubbles: true }));
      }
    } catch (e) {}
  }

  function activateFloatingLabel(el) {
    try {
      if (el.id) {
        var forLbl = document.querySelector('label[for="' + el.id.replace(/"/g, '\\"') + '"]');
        if (forLbl) forLbl.classList.add('active');
      }
      var parent = el.parentElement;
      if (parent) {
        var sibLbl = parent.querySelector('label');
        if (sibLbl) sibLbl.classList.add('active');
      }
    } catch (e) {}
  }

  function setNativeValue(el, value, opts) {
    if (!el || !value) return false;
    var skipBlur = Boolean(opts && opts.skipBlur);
    var currentVal = String(el.value || '').trim().toUpperCase();
    var targetVal = String(value).trim();
    if (currentVal === targetVal.toUpperCase()) {
      activateFloatingLabel(el);
      el.style.outline = '2px solid #10b981';
      el.style.backgroundColor = '#ecfdf5';
      return true;
    }
    try {
      var proto =
        el.tagName === 'SELECT'
          ? window.HTMLSelectElement.prototype
          : el.tagName === 'TEXTAREA'
            ? window.HTMLTextAreaElement.prototype
            : window.HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && typeof desc.set === 'function') {
        desc.set.call(el, targetVal);
      } else {
        el.value = targetVal;
      }
      activateFloatingLabel(el);
      fireEvents(el, skipBlur);
      el.style.outline = '2px solid #10b981';
      el.style.backgroundColor = '#ecfdf5';
      return true;
    } catch (e) {
      el.value = targetVal;
      activateFloatingLabel(el);
      fireEvents(el, skipBlur);
      return true;
    }
  }

  function isVisible(el) {
    if (!el || el.disabled) return false;
    try {
      var style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      var rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    } catch (e) {
      return false;
    }
  }

  function isFillableTextInput(el) {
    if (!el || el.disabled || el.readOnly) return false;
    var tag = (el.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA') return isVisible(el);
    if (tag !== 'INPUT') return false;
    var t = (el.getAttribute('type') || el.type || 'text').toLowerCase();
    if (
      t === 'radio' ||
      t === 'checkbox' ||
      t === 'hidden' ||
      t === 'submit' ||
      t === 'button' ||
      t === 'reset' ||
      t === 'image' ||
      t === 'file' ||
      t === 'range' ||
      t === 'color'
    ) {
      return false;
    }
    return isVisible(el);
  }

  function isCaptchaLike(el) {
    if (!el) return false;
    var meta = (
      (el.id || '') +
      ' ' +
      (el.name || '') +
      ' ' +
      (el.placeholder || '') +
      ' ' +
      (el.getAttribute('aria-label') || '') +
      ' ' +
      (el.className || '')
    ).toLowerCase();
    return meta.indexOf('captcha') >= 0 || meta.indexOf('security code') >= 0;
  }

  function getFieldLabelText(el) {
    var parts = [
      el.id || '',
      el.name || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('ng-model') || '',
      el.getAttribute('formcontrolname') || ''
    ];
    try {
      if (el.id) {
        var lbl = document.querySelector('label[for="' + el.id.replace(/"/g, '\\"') + '"]');
        if (lbl && lbl.textContent) parts.push(lbl.textContent);
      }
      var container = el.closest ? el.closest('.input-field, .form-group, .form-floating, .col, td, li, div') : el.parentElement;
      if (container) {
        var lbls = container.querySelectorAll('label');
        if (lbls.length === 1 && lbls[0].textContent) {
          parts.push(lbls[0].textContent);
        }
      }
    } catch (e) {}
    return parts.join(' ').toLowerCase();
  }

  function findVisibleInput(selectors, root, excludeCaptcha) {
    var scope = root || document;
    for (var i = 0; i < selectors.length; i++) {
      var list = scope.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (!isFillableTextInput(el)) continue;
        if (excludeCaptcha && isCaptchaLike(el)) continue;
        return el;
      }
    }
    return null;
  }

  function findTextInputByLabel(keywords, excludeEl, root) {
    var scope = root || document;
    var inputs = scope.querySelectorAll('input, textarea');
    for (var k = 0; k < keywords.length; k++) {
      var kw = keywords[k].toLowerCase();
      for (var i = 0; i < inputs.length; i++) {
        var el = inputs[i];
        if (el === excludeEl || !isFillableTextInput(el) || isCaptchaLike(el)) continue;
        var labelTxt = getFieldLabelText(el);
        if (labelTxt.indexOf(kw) >= 0) return el;
      }
    }
    return null;
  }

  function findCaptchaInput(root) {
    var scope = root || document;
    var direct = findVisibleInput(
      [
        '#fcaptcha_code_police',
        '#fcaptcha_code',
        '#captcha_code',
        '#captchatab1',
        '#txtCaptcha',
        '#captcha',
        'input[name="fcaptcha_code_police"]',
        'input[name="fcaptcha_code"]',
        'input[name*="captcha" i]',
        'input[id*="captcha" i]',
        'input[placeholder*="captcha" i]',
        'input[placeholder*="enter above code" i]',
        'input[placeholder*="enter code" i]',
        'input[placeholder*="security code" i]'
      ],
      scope,
      false
    );
    if (direct) return direct;

    // Fallback: locate text input near a captcha image
    try {
      var imgs = scope.querySelectorAll('img[src*="captcha" i], img[id*="captcha" i], img[alt*="captcha" i]');
      for (var m = 0; m < imgs.length; m++) {
        var box = imgs[m].closest ? imgs[m].closest('form, .card, .panel, .row, div') : imgs[m].parentElement;
        if (!box) continue;
        var cand = box.querySelectorAll('input');
        for (var c = 0; c < cand.length; c++) {
          if (isFillableTextInput(cand[c]) && (isCaptchaLike(cand[c]) || getFieldLabelText(cand[c]).indexOf('captcha') >= 0)) {
            return cand[c];
          }
        }
      }
    } catch (e) {}
    return null;
  }

  function encodeBase64UrlPayload(obj) {
    try {
      var json = JSON.stringify(obj);
      var bytes = new TextEncoder().encode(json);
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
    } catch (e) {
      return '';
    }
  }

  function showToastWithAction(text, tone, actionLabel, actionHref) {
    if (window.top !== window || !document.body) return;
    showToast(text, tone);
    var existing = document.getElementById('fc-auto-captcha-toast');
    if (!existing || !actionLabel || !actionHref) return;
    try {
      var wrap = document.createElement('div');
      wrap.style.cssText = 'margin-top:8px;';
      var link = document.createElement('a');
      link.href = actionHref;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = actionLabel;
      link.style.cssText =
        'display:inline-block;padding:6px 10px;border-radius:6px;background:#2563eb;color:#ffffff;' +
        'font-weight:600;font-size:12px;text-decoration:none;';
      wrap.appendChild(link);
      existing.appendChild(wrap);
    } catch (e) {}
  }

  function watchVirtualCourtNoRecord(job) {
    if (!job || !job.c || host.indexOf('vcourts.gov.in') < 0) return;
    var checks = 0;
    var shownRedirect = false;
    var watcher = setInterval(function () {
      checks++;
      if (checks > 120) {
        clearInterval(watcher);
        return;
      }
      var errModal = document.getElementById('validateError');
      var modalVisible = errModal && isVisible(errModal);
      var modalText = modalVisible ? String(errModal.textContent || '').toLowerCase() : '';
      var bodyText = String((document.body && document.body.textContent) || '').toLowerCase();

      // If Captcha failed on Virtual Courts, auto-restore #challan_no and re-read the refreshed captcha!
      if (modalVisible && modalText.indexOf('captcha') >= 0) {
        var cEl = document.getElementById('challan_no');
        var vEl = document.getElementById('vehicle_no');
        if (cEl && isVisible(cEl) && !String(cEl.value || '').trim()) {
          clearInputValue(vEl);
          setNativeValue(cEl, job.c, { skipBlur: true });
          showToast(
            'FleetChallan v' + EXT_VERSION + ': Re-filled ' + job.c + ' after Captcha retry — re-reading new Captcha...',
            'warn'
          );
          var retryCap = document.getElementById('fcaptcha_code_police') || findCaptchaInput(document);
          if (retryCap && state.captchaAutoReads < 4) {
            setTimeout(function () {
              tryAutoFillCaptcha(retryCap, job, job.c || job.v, true);
            }, 600);
          }
        }
        return;
      }

      var notFound =
        (modalVisible &&
          (modalText.indexOf('does not exist') >= 0 ||
            modalText.indexOf('no record') >= 0 ||
            modalText.indexOf('not found') >= 0)) ||
        bodyText.indexOf('this number does not exist') >= 0 ||
        bodyText.indexOf('no record found') >= 0 ||
        bodyText.indexOf('no. of records :- 0') >= 0 ||
        bodyText.indexOf('no. of records :-0') >= 0;

      if (notFound && !shownRedirect) {
        shownRedirect = true;
        clearInterval(watcher);
        var NEXTGEN_STATES = 'AN,AR,AS,BR,CH,CG,DD,DL,GA,GJ,HP,HR,JH,JK,KA,KL,LA,MH,ML,MN,MZ,NL,PB,PY,RJ,SK,TN,TR,UK,UP,WB,AP';
        var useNextGen = Boolean(job.sc && NEXTGEN_STATES.indexOf(job.sc.toUpperCase()) >= 0);
        var enc = encodeBase64UrlPayload({
          cid: job.cid,
          c: job.c,
          v: job.v,
          ch: job.ch,
          en: job.en,
          sc: job.sc,
          sn: job.sn,
          dt: job.dt,
          pm: useNextGen ? 'challan' : (job.v && (job.ch || job.en) ? 'vehicle' : 'challan'),
          amt: job.amt,
          ao: job.ao,
          ts: Date.now()
        });
        var pvBase = useNextGen
          ? 'https://echallan.parivahan.nic.in/challan'
          : 'https://echallan.parivahan.gov.in/index/accused-challan';
        var pvUrl = pvBase + (enc ? '#fc_auto=' + enc : '');
        showToastWithAction(
          'Virtual Court says "' + job.c + '" does not exist here. Open on ' + (useNextGen ? 'NextGen e-Challan Portal' : 'MoRTH Parivahan') + ':',
          'warn',
          'Open ' + (job.c || job.v) + ' on ' + (useNextGen ? 'NextGen e-Challan →' : 'MoRTH Parivahan →'),
          pvUrl
        );
      }
    }, 800);
  }

  function highlightParivahanTargetRow(targetChallanNo) {
    if (!targetChallanNo) return false;
    var needle = String(targetChallanNo).trim().toUpperCase();
    if (needle.length < 6) return false;
    try {
      var rows = document.querySelectorAll('table tr');
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (row.getAttribute('data-fc-highlighted') === '1') return true;
        var txt = String(row.textContent || '').toUpperCase();
        if (txt.indexOf(needle) >= 0 && row.querySelectorAll('td').length >= 2) {
          row.setAttribute('data-fc-highlighted', '1');
          row.style.backgroundColor = '#d1fae5';
          row.style.outline = '3px solid #059669';
          var firstTd = row.querySelector('td');
          if (firstTd) {
            var badge = document.createElement('div');
            badge.textContent = '★ SELECTED CHALLAN (' + needle + ')';
            badge.style.cssText =
              'display:inline-block;margin-bottom:4px;padding:2px 6px;border-radius:4px;' +
              'background:#059669;color:#ffffff;font-size:10px;font-weight:700;letter-spacing:0.03em;';
            firstTd.insertBefore(badge, firstTd.firstChild);
          }
          try {
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } catch (e) {}
          showToast(
            'FleetChallan v2.4.0: Found & highlighted ' + needle + ' below (green row) — click Pay Now / Print on this row!',
            'ok'
          );
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function watchParivahanResult(job, startedInVehicleMode) {
    var isLegacyPv = host.indexOf('parivahan.gov.in') >= 0;
    var isNextGenPv = host.indexOf('parivahan.nic.in') >= 0;
    if (!job || (!isLegacyPv && !isNextGenPv)) return;
    var checks = 0;
    var offeredNextGen = false;
    var watcher = setInterval(function () {
      checks++;
      if (checks > 180) {
        clearInterval(watcher);
        return;
      }

      // 1. Highlight the exact selected challan row once results table renders
      if (job.c && highlightParivahanTargetRow(job.c)) {
        clearInterval(watcher);
        return;
      }

      // 2. On Legacy Parivahan: if results table rendered (e.g. TOTAL CHALLAN : 1 showing only MP challans)
      //    WITHOUT containing job.c, offer instant 1-click jump to NextGen eChallan Portal!
      if (isLegacyPv && !offeredNextGen && job.c) {
        var bodyTxt = String((document.body && document.body.textContent) || '').toUpperCase();
        var dataRows = document.querySelectorAll('table tbody tr, #challan_list tr');
        if (
          (bodyTxt.indexOf('TOTAL CHALLAN') >= 0 || dataRows.length > 0) &&
          bodyTxt.indexOf(job.c.toUpperCase()) < 0
        ) {
          offeredNextGen = true;
          var ngEnc = encodeBase64UrlPayload({
            cid: job.cid,
            c: job.c,
            v: job.v,
            ch: job.ch,
            en: job.en,
            sc: job.sc,
            sn: job.sn,
            dt: job.dt,
            pm: 'challan',
            amt: job.amt,
            ao: job.ao,
            ts: Date.now()
          });
          var ngUrl = 'https://echallan.parivahan.nic.in/challan' + (ngEnc ? '#fc_auto=' + ngEnc : '');
          showToastWithAction(
            'Legacy Parivahan does not list ' + job.c + ' (migrated state). Open on NextGen e-Challan Portal:',
            'warn',
            'Open ' + job.c + ' on NextGen e-Challan →',
            ngUrl
          );
        }
      }

      // 3. Detect SweetAlert / Toast "Invalid Challan Number." / "Not Found" and auto-switch to Vehicle mode!
      if (!startedInVehicleMode && !state.pvAutoSwitched && job.v) {
        var alerts = document.querySelectorAll('.sweet-alert, .swal2-popup, .swal-modal, [role="alert"], .toast-message, .p-toast-message');
        for (var a = 0; a < alerts.length; a++) {
          var box = alerts[a];
          if (!isVisible(box)) continue;
          var txt = String(box.textContent || '').toLowerCase();
          if (
            txt.indexOf('invalid challan') >= 0 ||
            txt.indexOf('challan not found') >= 0 ||
            txt.indexOf('no record') >= 0 ||
            txt.indexOf('not found') >= 0
          ) {
            state.pvAutoSwitched = true;
            state.pvForceVehicleMode = true;
            state.radioClicked = false;
            var okBtn =
              box.querySelector('.confirm, .swal2-confirm, .swal-button--confirm') ||
              box.querySelector('button');
            if (okBtn) {
              try { okBtn.click(); } catch (e) {}
            }
            showToast(
              'FleetChallan v2.4.0: Challan No. not found — auto-switching to Vehicle ' +
                job.v +
                '...',
              'warn'
            );
            setTimeout(function () {
              var tries = 0;
              var retryTimer = setInterval(function () {
                tries++;
                if (runPortalAutoFill(job) || tries >= 25) {
                  clearInterval(retryTimer);
                }
              }, 350);
            }, 350);
            clearInterval(watcher);
            return;
          }
        }
      }
    }, 700);
  }

  // =========================================================================
  // AUTO CAPTCHA FILLING (Math + Vision OCR Assist via FleetChallan Backend)
  // =========================================================================
  function solveLocalMathExpression(text) {
    if (!text) return null;
    var m = /(\\d{1,3})\\s*([+\\-xX*])\\s*(\\d{1,3})\\s*=/.exec(String(text));
    if (!m) m = /(\\d{1,3})\\s*([+\\-xX*])\\s*(\\d{1,3})/.exec(String(text));
    if (!m) return null;
    var a = Number(m[1]);
    var op = m[2];
    var b = Number(m[3]);
    if (!isFinite(a) || !isFinite(b)) return null;
    if (op === '+') return String(a + b);
    if (op === '-') return String(a - b);
    if (op === '*' || op === 'x' || op === 'X') return String(a * b);
    return null;
  }

  function findNearbyMathPrompt(captchaEl) {
    try {
      var box = (captchaEl && captchaEl.closest && captchaEl.closest('form, .form-group, .row, .card, div')) || document.body;
      if (!box) return null;
      var nodes = box.querySelectorAll('span, label, div, p, b, strong');
      for (var i = 0; i < nodes.length; i++) {
        if (!isVisible(nodes[i])) continue;
        var t = String(nodes[i].textContent || '').replace(/\\s+/g, ' ').trim();
        if (t.length >= 3 && t.length <= 28 && /\\d\\s*[+\\-xX*]\\s*\\d/.test(t)) {
          return t;
        }
      }
    } catch (e) {}
    return null;
  }

  function findCaptchaVisual(captchaEl) {
    var scope =
      (captchaEl && captchaEl.closest && captchaEl.closest('form, .tab-pane, .card, .panel, .modal-body')) ||
      document;
    var directSelectors = [
      '#captcha_image_police',
      '#captcha_image',
      '#captchaImg',
      '#imgCaptcha',
      '#captcha_img',
      '#captchacode',
      'img[id*="captcha" i]',
      'img[src*="captcha" i]',
      'img[alt*="captcha" i]',
      'img[class*="captcha" i]',
      'canvas[id*="captcha" i]',
      'canvas[class*="captcha" i]',
      'svg[id*="captcha" i]',
      'svg[class*="captcha" i]'
    ];
    for (var s = 0; s < directSelectors.length; s++) {
      var list = scope.querySelectorAll(directSelectors[s]);
      for (var j = 0; j < list.length; j++) {
        if (isVisible(list[j])) return list[j];
      }
    }
    // Search immediate containers around captchaEl for any small captcha-sized img, canvas, or svg
    var parent = captchaEl ? captchaEl.parentElement : null;
    for (var depth = 0; depth < 4 && parent; depth++) {
      var visuals = parent.querySelectorAll('img, canvas, svg');
      for (var v = 0; v < visuals.length; v++) {
        var el = visuals[v];
        if (!isVisible(el)) continue;
        var rect = el.getBoundingClientRect();
        var src = String(el.getAttribute('src') || '').toLowerCase();
        var alt = String(el.getAttribute('alt') || '').toLowerCase();
        if (src.indexOf('refresh') >= 0 || alt.indexOf('refresh') >= 0 || src.indexOf('audio') >= 0) continue;
        if (rect.width >= 48 && rect.width <= 380 && rect.height >= 16 && rect.height <= 130) {
          return el;
        }
      }
      parent = parent.parentElement;
    }
    return null;
  }

  function captureVisualAsDataUrl(visualEl, cb) {
    if (!visualEl) return cb(null);
    try {
      var tag = String(visualEl.tagName || '').toUpperCase();
      if (tag === 'CANVAS') {
        var cUrl = visualEl.toDataURL('image/png');
        return cb(cUrl && cUrl.length > 60 ? cUrl : null);
      }
      if (tag === 'SVG') {
        try {
          var xml = new XMLSerializer().serializeToString(visualEl);
          var svgImg = new Image();
          svgImg.onload = function () {
            try {
              var rect = visualEl.getBoundingClientRect();
              var sw = Math.max(120, Math.round(rect.width || 160));
              var sh = Math.max(40, Math.round(rect.height || 50));
              var sc = document.createElement('canvas');
              sc.width = sw;
              sc.height = sh;
              var sx = sc.getContext('2d');
              if (!sx) return cb(null);
              sx.fillStyle = '#ffffff';
              sx.fillRect(0, 0, sw, sh);
              sx.drawImage(svgImg, 0, 0, sw, sh);
              var sUrl = sc.toDataURL('image/png');
              cb(sUrl && sUrl.length > 60 ? sUrl : null);
            } catch (e) {
              cb(null);
            }
          };
          svgImg.onerror = function () {
            cb(null);
          };
          svgImg.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(xml)));
          return;
        } catch (e) {
          return cb(null);
        }
      }
      if (tag === 'IMG') {
        if (visualEl.src && visualEl.src.indexOf('data:image/') === 0 && visualEl.src.indexOf('svg') < 0) {
          return cb(visualEl.src);
        }
        var finishImg = function () {
          try {
            var w = visualEl.naturalWidth || Math.round(visualEl.getBoundingClientRect().width) || 160;
            var h = visualEl.naturalHeight || Math.round(visualEl.getBoundingClientRect().height) || 50;
            if (w < 10 || h < 10) return cb(null);
            var canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            var ctx = canvas.getContext('2d');
            if (!ctx) return cb(null);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(visualEl, 0, 0, w, h);
            var dUrl = canvas.toDataURL('image/png');
            if (dUrl && dUrl.length > 60) return cb(dUrl);
          } catch (taintErr) {
            // Cross-origin tainted canvas fallback via background.js fetch
            if (hasChromeRuntime() && visualEl.src && visualEl.src.indexOf('http') === 0) {
              try {
                chrome.runtime.sendMessage(
                  { type: 'FC_FETCH_IMAGE_DATAURL', url: visualEl.src },
                  function (resp) {
                    if (resp && resp.ok && resp.dataUrl) return cb(resp.dataUrl);
                    cb(null);
                  }
                );
                return;
              } catch (e) {}
            }
          }
          cb(null);
        };
        if (visualEl.complete && visualEl.naturalWidth > 0) {
          return finishImg();
        }
        var waited = 0;
        var imgWait = setInterval(function () {
          waited++;
          if ((visualEl.complete && visualEl.naturalWidth > 0) || waited >= 20) {
            clearInterval(imgWait);
            finishImg();
          }
        }, 180);
        return;
      }
    } catch (e) {}
    cb(null);
  }

  function findNearbySubmitButton(captchaEl) {
    try {
      var box = (captchaEl && captchaEl.closest && captchaEl.closest('form, .tab-pane, .card, .panel')) || document;
      var btns = box.querySelectorAll('button, input[type="submit"], input[type="button"], a.btn');
      for (var i = 0; i < btns.length; i++) {
        if (!isVisible(btns[i])) continue;
        var t = String(btns[i].textContent || btns[i].value || '').toLowerCase();
        if (
          t.indexOf('get detail') >= 0 ||
          t.indexOf('submit') >= 0 ||
          t.indexOf('search') >= 0 ||
          t.indexOf('proceed') >= 0 ||
          t.indexOf('verify') >= 0
        ) {
          return btns[i];
        }
      }
    } catch (e) {}
    return null;
  }

  function bindCaptchaRefreshListener(captchaEl, visualEl, job, labelText) {
    if (!visualEl || visualEl.getAttribute('data-fc-cap-bound') === '1') return;
    visualEl.setAttribute('data-fc-cap-bound', '1');
    if (visualEl.tagName === 'IMG') {
      visualEl.addEventListener('load', function () {
        if (state.captchaAutoReads >= 4) return;
        setTimeout(function () {
          var freshEl = findCaptchaInput(document) || captchaEl;
          if (freshEl && isVisible(freshEl)) {
            tryAutoFillCaptcha(freshEl, job, labelText, true);
          }
        }, 300);
      });
    }
  }

  function tryAutoFillCaptcha(captchaEl, job, labelText, isRetry) {
    if (!captchaEl || !isVisible(captchaEl)) return;
    if (state.captchaBusy) return;
    if (state.captchaAutoReads >= 4) return;

    // 1. Check plain-text math captcha locally (instant, works offline too)
    var mathPrompt = findNearbyMathPrompt(captchaEl);
    if (mathPrompt) {
      var mathAns = solveLocalMathExpression(mathPrompt);
      if (mathAns) {
        state.captchaAutoReads++;
        setNativeValue(captchaEl, mathAns, { skipBlur: true });
        captchaEl.style.outline = '3px solid #10b981';
        captchaEl.style.boxShadow = '0 0 0 4px rgba(16, 185, 129, 0.28)';
        showToast(
          'FleetChallan v' + EXT_VERSION + ' Auto-Filled (' + labelText + ') + Math Captcha (' + mathAns + ') — Verify & click Submit / GET DETAIL.',
          'ok'
        );
        return;
      }
    }

    // 2. Capture visual captcha (<img> or <canvas>) and ask FleetChallan backend via background.js
    if (!hasChromeRuntime()) return;
    var visualEl = findCaptchaVisual(captchaEl);
    if (!visualEl) return;

    bindCaptchaRefreshListener(captchaEl, visualEl, job, labelText);
    state.captchaBusy = true;
    state.captchaAutoReads++;

    showToast(
      'FleetChallan v' + EXT_VERSION + ': ' + (isRetry ? 'Re-reading refreshed' : 'Auto-reading') + ' Captcha for ' + labelText + '...',
      'ok'
    );

    captureVisualAsDataUrl(visualEl, function (dataUrl) {
      if (!dataUrl) {
        state.captchaBusy = false;
        showToast(
          'FleetChallan v' + EXT_VERSION + ' Auto-Filled (' + labelText + ') — Type Captcha below & click Submit / GET DETAIL.',
          'warn'
        );
        return;
      }
      var handleCaptchaResp = function (resp, attemptNo) {
        if (resp && resp.ok && resp.text) {
          state.captchaBusy = false;
          setNativeValue(captchaEl, resp.text, { skipBlur: true });
          captchaEl.style.outline = '3px solid #10b981';
          captchaEl.style.boxShadow = '0 0 0 4px rgba(16, 185, 129, 0.28)';
          var submitBtn = findNearbySubmitButton(captchaEl);
          if (submitBtn) {
            submitBtn.style.outline = '3px solid #10b981';
            submitBtn.style.boxShadow = '0 0 0 4px rgba(16, 185, 129, 0.28)';
          }
          showToast(
            'FleetChallan v' + EXT_VERSION + ' Auto-Filled (' +
              labelText +
              ') + Captcha "' +
              resp.text +
              '" — Verify & click Submit / GET DETAIL!',
            'ok'
          );
        } else if (attemptNo < 1) {
          setTimeout(function () {
            sendCaptchaRead(attemptNo + 1);
          }, 800);
        } else {
          state.captchaBusy = false;
          captchaEl.style.outline = '3px solid #f59e0b';
          try { captchaEl.focus(); } catch (e) {}
          showToast(
            'FleetChallan v' + EXT_VERSION + ' Auto-Filled (' +
              labelText +
              ') — Enter Captcha manually' +
              (resp && resp.error ? ' (' + resp.error.slice(0, 75) + ')' : '') +
              ' or click Read Captcha below.',
            'warn'
          );
        }
      };

      var sendCaptchaRead = function (attemptNo) {
        var appOrigin = (job && job.ao) || '';
        // Layer 1 (Fastest, Zero-CORS, Zero-IAP): relay directly through window.opener (live FleetChallan tab/iframe)
        callOpenerBridge(
          appOrigin,
          '/api/payments/read-captcha',
          { imageDataUrl: dataUrl },
          function (openerResp) {
            if (openerResp && typeof openerResp === 'object') {
              return handleCaptchaResp(openerResp, attemptNo);
            }
            // Layer 2: relay via background.js registered frames / dynamic tab discovery / direct fetch
            try {
              chrome.runtime.sendMessage(
                {
                  type: 'FC_READ_CAPTCHA',
                  appOrigin: appOrigin,
                  imageDataUrl: dataUrl
                },
                function (resp) {
                  handleCaptchaResp(resp, attemptNo);
                }
              );
            } catch (e) {
              state.captchaBusy = false;
            }
          }
        );
      };
      sendCaptchaRead(0);
    });
  }

  // =========================================================================
  // AUTOMATIC RECEIPT DETECTION & AUTO-SYNC AFTER PAYMENT
  // =========================================================================
  var RECEIPT_BAD_WORDS = {
    SUCCESS: 1, SUCCESSFUL: 1, PAID: 1, PENDING: 1, FAILED: 1, RECEIPT: 1,
    PAYMENT: 1, STATUS: 1, CHALLAN: 1, COMPLETED: 1, PRINT: 1, DOWNLOAD: 1,
    DISPOSED: 1, AMOUNT: 1, NUMBER: 1, DETAILS: 1, ONLINE: 1
  };

  function extractReceiptRefFromPage(text, challanNo) {
    var patterns = [
      /(?:grn(?:\\s*no\\.?|\\s*number)?|e-?grn)\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,
      /(?:utr(?:\\s*no\\.?|\\s*number)?|rrn)\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,
      /(?:sbiepay\\s*ref(?:erence)?(?:\\s*id|\\s*no\\.?)?|bank\\s*ref(?:erence)?(?:\\s*no\\.?|\\s*id)?)\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,
      /(?:transaction\\s*(?:id|no\\.?|number|ref(?:erence)?)|txn\\s*(?:id|no\\.?|ref))\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,
      /(?:e-?receipt\\s*(?:no\\.?|number|id)|receipt\\s*(?:no\\.?|number|id)|payment\\s*(?:id|ref(?:erence)?(?:\\s*no\\.?)?)|cin(?:\\s*no\\.?)?)\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i
    ];
    var chNorm = String(challanNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i].exec(text);
      if (m && m[1]) {
        var cand = m[1].trim().replace(/[.,;:]+$/, '');
        var candNorm = cand.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if (
          cand.length >= 6 &&
          /\\d/.test(cand) &&
          !RECEIPT_BAD_WORDS[cand.toUpperCase()] &&
          candNorm !== chNorm
        ) {
          return cand.slice(0, 56);
        }
      }
    }
    return '';
  }

  function extractPaidAmountFromPage(text, fallbackAmt) {
    var patterns = [
      /(?:paid\\s*amount|amount\\s*paid|total\\s*(?:amount|paid|fine)|challan\\s*amount)\\s*[:\\-]?\\s*(?:rs\\.?|inr|₹)?\\s*([\\d,]+(?:\\.\\d{1,2})?)/i,
      /(?:₹|inr\\.?|rs\\.?)\\s*([\\d,]+(?:\\.\\d{1,2})?)/i
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i].exec(text);
      if (m && m[1]) {
        var val = Number(m[1].replace(/,/g, ''));
        if (isFinite(val) && val > 0 && val <= 5000000) return Math.round(val);
      }
    }
    return fallbackAmt || 0;
  }

  function inferPortalPaymentMode(hostname, textLower) {
    if (hostname.indexOf('vcourts.gov.in') >= 0 || textLower.indexOf('virtual court') >= 0) {
      return 'Virtual Court e-Pay';
    }
    if (hostname.indexOf('parivahan') >= 0) {
      return 'Parivahan e-Challan Gateway';
    }
    if (hostname.indexOf('mahatraffic') >= 0 || hostname.indexOf('mahait.org') >= 0 || hostname.indexOf('delhipolice') >= 0 || hostname.indexOf('tspolice') >= 0) {
      return 'State Traffic Portal Gateway';
    }
    if (textLower.indexOf('upi') >= 0 || textLower.indexOf('bhim') >= 0) {
      return 'UPI / Bharat BillPay';
    }
    return 'Parivahan e-Challan Gateway';
  }

  function isReceiptAlreadySynced(key, cb) {
    try {
      var sRaw = sessionStorage.getItem(SYNCED_RECEIPTS_KEY);
      if (sRaw && sRaw.indexOf(key) >= 0) return cb(true);
    } catch (e) {}
    if (hasChromeStorage()) {
      try {
        chrome.storage.local.get([SYNCED_RECEIPTS_KEY], function (res) {
          var map = (res && res[SYNCED_RECEIPTS_KEY]) || {};
          cb(Boolean(map[key]));
        });
        return;
      } catch (e) {}
    }
    cb(false);
  }

  function markReceiptSynced(key) {
    try {
      var prev = sessionStorage.getItem(SYNCED_RECEIPTS_KEY) || '';
      sessionStorage.setItem(SYNCED_RECEIPTS_KEY, prev + '|' + key);
    } catch (e) {}
    if (hasChromeStorage()) {
      try {
        chrome.storage.local.get([SYNCED_RECEIPTS_KEY], function (res) {
          var map = (res && res[SYNCED_RECEIPTS_KEY]) || {};
          map[key] = Date.now();
          var obj = {};
          obj[SYNCED_RECEIPTS_KEY] = map;
          chrome.storage.local.set(obj);
        });
      } catch (e) {}
    }
  }

  function extractChallanNoFromPage(text) {
    var m = /\\b(VC[A-Z]{2}\\d{8,16}|[A-Z]{2}\\d{11,22})\\b/.exec(String(text || '').toUpperCase());
    return m && m[1] ? m[1] : '';
  }

  function detectPaidReceiptOnPage(job) {
    if (!document.body) return null;
    var bodyText = String(document.body.innerText || document.body.textContent || '');
    if (bodyText.length < 30) return null;
    var lower = bodyText.toLowerCase();
    var urlLower = String(window.location.href || '').toLowerCase();

    // Never fire on failed/cancelled payment pages
    if (
      lower.indexOf('payment failed') >= 0 ||
      lower.indexOf('transaction failed') >= 0 ||
      lower.indexOf('payment unsuccessful') >= 0 ||
      lower.indexOf('payment declined') >= 0 ||
      lower.indexOf('payment cancelled') >= 0 ||
      lower.indexOf('payment canceled') >= 0
    ) {
      return null;
    }

    var activeJob = job || {};
    var targetUpper = String(activeJob.c || '').toUpperCase() || extractChallanNoFromPage(bodyText);
    var refNo = extractReceiptRefFromPage(bodyText, targetUpper);

    // Signal A: Dedicated Payment Success / Receipt confirmation page
    var hasSuccessHeadline =
      lower.indexOf('payment successful') >= 0 ||
      lower.indexOf('paid successfully') >= 0 ||
      lower.indexOf('transaction successful') >= 0 ||
      lower.indexOf('payment completed') >= 0 ||
      lower.indexOf('payment received') >= 0 ||
      lower.indexOf('payment confirmed') >= 0 ||
      lower.indexOf('payment done') >= 0 ||
      lower.indexOf('challan paid') >= 0 ||
      lower.indexOf('fine paid') >= 0 ||
      lower.indexOf('already paid') >= 0 ||
      lower.indexOf('challan disposed') >= 0 ||
      lower.indexOf('payment status : success') >= 0 ||
      lower.indexOf('payment status: success') >= 0 ||
      lower.indexOf('transaction status : success') >= 0 ||
      lower.indexOf('transaction status: success') >= 0 ||
      lower.indexOf('status : paid') >= 0 ||
      lower.indexOf('status: paid') >= 0 ||
      lower.indexOf('status : disposed') >= 0 ||
      lower.indexOf('status: disposed') >= 0 ||
      lower.indexOf('receipt generated') >= 0 ||
      lower.indexOf('e-receipt') >= 0 ||
      urlLower.indexOf('receipt') >= 0 ||
      urlLower.indexOf('payment-success') >= 0 ||
      urlLower.indexOf('paymentsuccess') >= 0;

    var hasReceiptAction =
      lower.indexOf('print receipt') >= 0 ||
      lower.indexOf('download receipt') >= 0 ||
      lower.indexOf('payment receipt') >= 0 ||
      lower.indexOf('challan receipt') >= 0;

    var isGatewayHost =
      urlLower.indexOf('sbiepay') >= 0 ||
      urlLower.indexOf('onlinesbi') >= 0 ||
      urlLower.indexOf('billdesk') >= 0 ||
      urlLower.indexOf('paygov') >= 0 ||
      urlLower.indexOf('razorpay') >= 0 ||
      urlLower.indexOf('payu') >= 0 ||
      urlLower.indexOf('ccavenue') >= 0;

    var mentionsTarget =
      Boolean(
        (targetUpper && bodyText.toUpperCase().indexOf(targetUpper) >= 0) ||
          (activeJob.v && bodyText.toUpperCase().replace(/[^A-Z0-9]/g, '').indexOf(activeJob.v) >= 0) ||
          (activeJob.c && isGatewayHost)
      );

    if (
      (targetUpper || activeJob.cid) &&
      mentionsTarget &&
      ((hasSuccessHeadline && (refNo || hasReceiptAction || isGatewayHost || lower.indexOf('already paid') >= 0)) ||
        (refNo && hasReceiptAction))
    ) {
      var finalRef =
        refNo ||
        'PORTAL-' + (targetUpper.slice(-8) || 'PAID') + '-' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
      return {
        challanId: activeJob.cid || '',
        challanNo: targetUpper || activeJob.c || '',
        vehicleRegNo: activeJob.v || '',
        referenceNo: finalRef,
        paidAmount: extractPaidAmountFromPage(bodyText, activeJob.amt),
        mode: inferPortalPaymentMode(host, lower),
        portalName: host,
        remarks: 'Auto-synced after payment on ' + host + ' (Ref: ' + finalRef + ').'
      };
    }

    // Signal B: Parivahan / NextGen / Virtual Court table row for THIS challan now shows Paid / Disposed
    if (targetUpper && targetUpper.length >= 6) {
      var rows = document.querySelectorAll('table tr');
      for (var r = 0; r < rows.length; r++) {
        var rText = String(rows[r].innerText || rows[r].textContent || '');
        if (rText.toUpperCase().indexOf(targetUpper) < 0) continue;
        var rLower = rText.toLowerCase();
        var rowIsPaid =
          (rLower.indexOf('disposed') >= 0 ||
            rLower.indexOf('paid') >= 0 ||
            rLower.indexOf('settled') >= 0) &&
          rLower.indexOf('unpaid') < 0 &&
          rLower.indexOf('not paid') < 0 &&
          rLower.indexOf('pay now') < 0 &&
          rLower.indexOf('pending') < 0;
        if (rowIsPaid) {
          var rowRef =
            extractReceiptRefFromPage(rText, targetUpper) ||
            refNo ||
            'PORTAL-PAID-' + targetUpper.slice(-8) + '-' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
          return {
            challanId: activeJob.cid || '',
            challanNo: targetUpper,
            vehicleRegNo: activeJob.v || '',
            referenceNo: rowRef,
            paidAmount: extractPaidAmountFromPage(rText, activeJob.amt),
            mode: inferPortalPaymentMode(host, rLower),
            portalName: host,
            remarks: 'Auto-synced paid status from ' + host + ' (' + rowRef + ').'
          };
        }
      }
    }

    return null;
  }

  function watchPaymentReceipt(job) {
    if (state.receiptWatcherActive || !hasChromeRuntime()) return;
    state.receiptWatcherActive = true;
    var ticks = 0;
    var inFlight = false;
    var failCount = 0;
    var timer = setInterval(function () {
      ticks++;
      if (ticks > 600) {
        clearInterval(timer);
        return;
      }
      if (inFlight) return;
      var captured = detectPaidReceiptOnPage(job);
      if (!captured) return;
      var dedupKey = (captured.challanNo || captured.challanId) + '::' + captured.referenceNo;
      isReceiptAlreadySynced(dedupKey, function (already) {
        if (already) {
          clearInterval(timer);
          return;
        }
        inFlight = true;
        chrome.runtime.sendMessage(
          {
            type: 'FC_AUTO_RECEIPT',
            appOrigin: (job && job.ao) || '',
            receipt: captured
          },
          function (resp) {
            inFlight = false;
            if (resp && resp.ok) {
              markReceiptSynced(dedupKey);
              clearInterval(timer);
              showToast(
                '✓ FleetChallan v' + EXT_VERSION + ': Payment Receipt ' +
                  captured.referenceNo +
                  ' auto-updated! Challan ' +
                  (captured.challanNo || '') +
                  ' marked Paid.',
                'ok'
              );
            } else {
              failCount++;
              if (failCount >= 5) {
                clearInterval(timer);
                showToast(
                  'FleetChallan v' + EXT_VERSION + ': Payment detected (' +
                    (captured.challanNo || captured.referenceNo) +
                    ') but could not reach FleetChallan server. Click "Mark Paid" in FleetChallan.',
                  'warn'
                );
              }
            }
          }
        );
      });
    }, 1500);
  }

  function focusCaptchaAndFinish(captchaEl, labelText, job, opts) {
    try {
      captchaEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      captchaEl.style.outline = '3px solid #f59e0b';
      captchaEl.style.boxShadow = '0 0 0 4px rgba(245, 158, 11, 0.3)';
      captchaEl.focus();
    } catch (e) {}
    showToast(
      'FleetChallan v' + EXT_VERSION + ' Auto-Filled (' + labelText + ') — Reading Captcha automatically...',
      'ok'
    );
    if (job) {
      saveReceiptWatchJob(job);
      watchPaymentReceipt(job);
    }
    storageClear();
    setTimeout(function () {
      tryAutoFillCaptcha(captchaEl, job, labelText, false);
    }, 220);
    if (job && host.indexOf('vcourts.gov.in') >= 0) {
      watchVirtualCourtNoRecord(job);
    }
    if (job && (host.indexOf('parivahan.gov.in') >= 0 || host.indexOf('parivahan.nic.in') >= 0)) {
      watchParivahanResult(job, Boolean(opts && opts.vehicleMode));
    }
    return true;
  }

  function selectMatchingStateOption(selectEl, stateName, stateCode, dept) {
    if (!selectEl || !selectEl.options || (!stateName && !stateCode)) return false;
    var sn = (stateName || '').toLowerCase();
    var sc = (stateCode || '').toLowerCase();
    var preferTransport = dept === 'transport';
    var bestIdx = -1;
    var bestScore = -1;

    for (var i = 0; i < selectEl.options.length; i++) {
      var txt = (selectEl.options[i].text || '').toLowerCase();
      var val = (selectEl.options[i].value || '').toLowerCase();
      if (!val || val === '0' || txt.indexOf('select') === 0) continue;
      var score = 0;
      if (sn && txt.indexOf(sn) >= 0) score += 12;
      else if (sc && (val === sc || val.indexOf('~' + sc + 'vc') >= 0 || txt.indexOf('(' + sc + ')') >= 0)) score += 10;
      if (score > 0) {
        if (preferTransport) {
          if (txt.indexOf('transport') >= 0) score += 6;
          else if (txt.indexOf('traffic') >= 0) score += 3;
          else if (txt.indexOf('notice') >= 0) score += 2;
        } else {
          if (txt.indexOf('traffic') >= 0) score += 5;
          else if (txt.indexOf('notice') >= 0) score += 4;
          else if (txt.indexOf('transport') >= 0) score += 3;
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
    }

    if (bestIdx >= 0) {
      if (selectEl.selectedIndex !== bestIdx) {
        selectEl.selectedIndex = bestIdx;
        fireEvents(selectEl);
        selectEl.style.outline = '2px solid #10b981';
        return 'changed';
      }
      return 'already';
    }
    return false;
  }

  // Track one-time UI clicks per page load so we NEVER reset inputs or reload captchas
  var state = {
    vcStep1Waiting: false,
    vcMainStateSwitching: false,
    vcTabClicked: false,
    mhRadioClicked: false,
    radioClicked: false,
    pvForceVehicleMode: false,
    pvForceChallanMode: false,
    pvAutoSwitched: false,
    pvRadioWatcherBound: false,
    pvCompleteAt: 0,
    pvRadioRetries: 0,
    pvLastRadioRetryAt: 0,
    pvVehFilledAt: 0,
    captchaBusy: false,
    captchaAutoReads: 0,
    receiptWatcherActive: false
  };

  function clearInputValue(el) {
    if (!el) return;
    try {
      if (el.value) {
        el.value = '';
        el.style.outline = '';
        el.style.backgroundColor = '';
        fireEvents(el, true);
      }
    } catch (e) {}
  }

  function runPortalAutoFill(job) {
    // -----------------------------------------------------------------------
    // 1. VIRTUAL COURTS (vcourts.gov.in) — Exact 2-step flow
    // -----------------------------------------------------------------------
    if (host.indexOf('vcourts.gov.in') >= 0) {
      var stateSelect = document.getElementById('fstate_code');
      var payFineBtn = document.getElementById('payFineBTN');
      var policeTab = document.getElementById('mainMenuActive_police');

      // Step 1 (index.php): Choose State/Department, wait for setStateCode AJAX, click Proceed Now
      if (stateSelect && payFineBtn && !policeTab) {
        if (state.vcStep1Waiting) return false;
        var selRes = selectMatchingStateOption(stateSelect, job.sn, job.sc, job.dt);
        if (selRes) {
          state.vcStep1Waiting = true;
          job.vcStep1Clicked = true;
          storageSet(job);
          showToast(
            'FleetChallan v2.2: Selected ' + (job.sn || job.sc) + ' Virtual Court — proceeding to Challan lookup...',
            'ok'
          );
          // Wait 950ms so setStateCode(this.value) AJAX stores state in PHP session before navigating
          setTimeout(function () {
            var btn = document.getElementById('payFineBTN');
            if (btn) {
              btn.disabled = false;
              btn.click();
            }
          }, 950);
          return true;
        }
        return false;
      }

      // Step 2 (main.php): Ensure State matches THIS challan's state (fixes stale PHP session!) -> Open tab -> Fill ONLY Challan OR Vehicle
      if (policeTab) {
        if (stateSelect && !state.vcMainStateSwitching) {
          var mainStateRes = selectMatchingStateOption(stateSelect, job.sn, job.sc, job.dt);
          if (mainStateRes === 'changed') {
            state.vcMainStateSwitching = true;
            state.vcTabClicked = false;
            showToast(
              'FleetChallan v2.2: Switching Virtual Court state to ' + (job.sn || job.sc) + '...',
              'ok'
            );
            setTimeout(function () {
              state.vcMainStateSwitching = false;
            }, 950);
            return false;
          }
        }
        if (state.vcMainStateSwitching) return false;

        var policePane = document.getElementById('nav-sbPoliceStation');
        var policeChallanEl = document.getElementById('challan_no');
        var policeVehEl = document.getElementById('vehicle_no');
        var isPoliceTabActive =
          policeTab.className.indexOf('mainMenuActive') >= 0 &&
          policePane &&
          policeChallanEl &&
          isVisible(policeChallanEl);

        if (!isPoliceTabActive) {
          if (!state.vcTabClicked) {
            state.vcTabClicked = true;
            showToast('FleetChallan v2.2: Opening Challan / Vehicle No. search tab...', 'ok');
            policeTab.click();
          }
          // Wait for next interval tick AFTER navigateme() finishes clearing fields & loading captcha
          return false;
        }

        // CRITICAL: Virtual Courts has "Challan Number OR Vehicle Number" — NEVER fill both!
        // Filling Vehicle Number alongside Challan Number causes Virtual Courts to ignore Challan Number and show a mismatched challan!
        var filledVc = false;
        if (job.c && policeChallanEl && isVisible(policeChallanEl)) {
          clearInputValue(policeVehEl);
          setNativeValue(policeChallanEl, job.c, { skipBlur: true });
          if (String(policeChallanEl.value || '').trim().toUpperCase() === job.c.toUpperCase()) {
            filledVc = true;
          }
        } else if (job.v && policeVehEl && isVisible(policeVehEl)) {
          clearInputValue(policeChallanEl);
          setNativeValue(policeVehEl, job.v, { skipBlur: true });
          if (String(policeVehEl.value || '').trim().toUpperCase() === job.v.toUpperCase()) {
            filledVc = true;
          }
        }

        if (!filledVc) return false;
        var vcCaptcha = document.getElementById('fcaptcha_code_police') || findCaptchaInput(policePane || document);
        if (vcCaptcha && isVisible(vcCaptcha)) {
          return focusCaptchaAndFinish(vcCaptcha, job.c || job.v, job);
        }
        return false;
      }
    }

    // -----------------------------------------------------------------------
    // 2. MAHARASHTRA TRAFFIC (mahatrafficechallan.gov.in / mahait.org)
    // -----------------------------------------------------------------------
    if (host.indexOf('mahatraffic') >= 0 || host.indexOf('mahait.org') >= 0) {
      var mhChallanRadio = document.getElementById('challanId');
      var mhVehRadio = document.getElementById('vehicleId');
      var mhTxt = document.getElementById('txt');
      var mhChassi = document.getElementById('chassiId');

      if (mhTxt && isVisible(mhTxt)) {
        if (job.c && mhChallanRadio && !mhChallanRadio.checked && !state.mhRadioClicked) {
          state.mhRadioClicked = true;
          mhChallanRadio.click();
          fireEvents(mhChallanRadio);
          return false; // Wait 1 tick for Maharashtra JS to switch placeholder/hide chassis box
        }

        if (job.c && mhChallanRadio && mhChallanRadio.checked) {
          setNativeValue(mhTxt, job.c);
        } else {
          if (mhVehRadio && !mhVehRadio.checked && !state.mhRadioClicked) {
            state.mhRadioClicked = true;
            mhVehRadio.click();
            fireEvents(mhVehRadio);
            return false;
          }
          if (job.v) setNativeValue(mhTxt, job.v);
          var last4 = (job.ch || job.en || '').slice(-4);
          if (mhChassi && isVisible(mhChassi) && last4) {
            setNativeValue(mhChassi, last4);
          }
        }

        var mhCap = findCaptchaInput();
        if (mhCap) return focusCaptchaAndFinish(mhCap, job.c || job.v, job);

        var mhBtn = document.getElementById('databtn');
        if (mhBtn && isVisible(mhBtn)) {
          mhBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
          mhBtn.style.outline = '3px solid #f59e0b';
          showToast(
            'FleetChallan Auto-Filled (' + (job.c || job.v) + ') — Complete Captcha/Verification & click Submit.',
            'warn'
          );
          storageClear();
          return true;
        }
      }
    }

    // -----------------------------------------------------------------------
    // 3. DELHI TRAFFIC POLICE (traffic.delhipolice.gov.in)
    // -----------------------------------------------------------------------
    if (host.indexOf('delhipolice.gov.in') >= 0 || host.indexOf('delhitrafficpolice') >= 0) {
      var dlVeh = document.getElementById('vehicle_number');
      var dlNotice = document.getElementById('notice_number');
      if (dlVeh && isVisible(dlVeh)) {
        if (job.v) setNativeValue(dlVeh, job.v);
        if (dlNotice && isVisible(dlNotice) && /^\\d{1,9}$/.test(job.c)) {
          setNativeValue(dlNotice, job.c);
        }
        var dlCap = findCaptchaInput();
        if (dlCap) return focusCaptchaAndFinish(dlCap, job.v || job.c, job);
        var dlBtn = document.getElementById('submit1');
        if (dlBtn && isVisible(dlBtn)) {
          dlBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
          dlBtn.style.outline = '3px solid #10b981';
          showToast(
            'FleetChallan Auto-Filled Vehicle ' + job.v + ' — Click "Search Details" to view & pay notices.',
            'ok'
          );
          storageClear();
          return true;
        }
      }
    }

    // -----------------------------------------------------------------------
    // 4. TELANGANA POLICE (echallan.tspolice.gov.in)
    // -----------------------------------------------------------------------
    if (host.indexOf('tspolice.gov.in') >= 0) {
      var tsVeh = document.getElementById('REG_NO');
      if (tsVeh && isVisible(tsVeh) && job.v) {
        setNativeValue(tsVeh, job.v);
        var tsCap = document.getElementById('captchatab1') || findCaptchaInput();
        if (tsCap && isVisible(tsCap)) {
          return focusCaptchaAndFinish(tsCap, job.v, job);
        }
      }
    }

    // -----------------------------------------------------------------------
    // 5. MoRTH PARIVAHAN — BOTH NextGen (echallan.parivahan.nic.in) & Legacy (echallan.parivahan.gov.in)
    // -----------------------------------------------------------------------
    var isNextGenParivahan = host.indexOf('parivahan.nic.in') >= 0;
    var isLegacyParivahan = host.indexOf('parivahan.gov.in') >= 0;
    var isParivahan = isNextGenParivahan || isLegacyParivahan;
    if (isParivahan) {
      // CRITICAL: Wait until window.load (document.readyState === 'complete') + 350ms settle time
      // so Parivahan's deferred jQuery/Angular/React radio/tab listeners are bound!
      if (document.readyState !== 'complete') {
        return false;
      }
      if (!state.pvCompleteAt) {
        state.pvCompleteAt = Date.now();
        return false;
      }
      if (Date.now() - state.pvCompleteAt < 350) {
        return false;
      }

      var pvCaptcha = findCaptchaInput(document);
      var pvCard =
        (pvCaptcha && pvCaptcha.closest && pvCaptcha.closest('.card, .panel, .container, form')) ||
        document;

      // IMPORTANT: Search ENTIRE document for radios & read ONLY each radio's OWN label/value/id
      // (Never include radio.name or a shared parent containing all 3 radios, which contains "challan"!)
      function getOwnRadioText(rEl) {
        var parts = [rEl.id || '', rEl.value || ''];
        try {
          if (rEl.id) {
            var forLbl = document.querySelector('label[for="' + rEl.id.replace(/"/g, '\\"') + '"]');
            if (forLbl && forLbl.textContent) parts.push(forLbl.textContent);
          }
          var next = rEl.nextElementSibling;
          if (next && (next.tagName === 'LABEL' || next.tagName === 'SPAN') && next.textContent) {
            parts.push(next.textContent);
          }
          var par = rEl.parentElement;
          if (par && par.querySelectorAll('input[type="radio"]').length === 1 && par.textContent) {
            parts.push(par.textContent);
          }
        } catch (e) {}
        return parts.join(' ').toLowerCase();
      }

      function activateParivahanRadio(rEl, labelMatch, forceRetoggle, otherRadio) {
        try {
          if (rEl) {
            var forLbl = rEl.id
              ? document.querySelector('label[for="' + rEl.id.replace(/"/g, '\\"') + '"]')
              : null;
            if (!forLbl && rEl.nextElementSibling && rEl.nextElementSibling.tagName === 'LABEL') {
              forLbl = rEl.nextElementSibling;
            }
            if (!forLbl && rEl.parentElement && rEl.parentElement.tagName === 'LABEL') {
              forLbl = rEl.parentElement;
            }
            if (forceRetoggle && rEl.checked) {
              if (otherRadio) {
                otherRadio.checked = true;
              }
              rEl.checked = false;
            }
            if (forLbl) {
              forLbl.click();
            }
            if (!rEl.checked) {
              rEl.click();
            }
            if (!rEl.checked) {
              rEl.checked = true;
            }
            try {
              rEl.dispatchEvent(new Event('input', { bubbles: true }));
              rEl.dispatchEvent(new Event('change', { bubbles: true }));
            } catch (e) {}
            return true;
          }
          // NextGen / SPA tab/button/label fallback ("Vehicle Number" / "Challan Number")
          var lbls = document.querySelectorAll('button, [role="tab"], label, span, a, li');
          for (var li = 0; li < lbls.length; li++) {
            var lt = String(lbls[li].textContent || '').trim().toLowerCase();
            if ((lt === labelMatch || lt === labelMatch.replace(' number', ' no')) && isVisible(lbls[li])) {
              lbls[li].click();
              return true;
            }
          }
        } catch (e) {}
        return false;
      }

      var pvRadios = document.querySelectorAll('input[type="radio"]');
      var challanRadio = null;
      var vehicleRadio = null;
      for (var pr = 0; pr < pvRadios.length; pr++) {
        var rEl = pvRadios[pr];
        if (rEl.disabled) continue;
        var ownTxt = getOwnRadioText(rEl);
        if (ownTxt.indexOf('vehicle') >= 0) {
          vehicleRadio = rEl;
        } else if (ownTxt.indexOf('challan') >= 0) {
          challanRadio = rEl;
        }
      }

      // Bind manual radio-switch helper ONCE so clicking Vehicle Number or Challan Number on Parivahan auto-fills immediately!
      if (!state.pvRadioWatcherBound && (vehicleRadio || challanRadio)) {
        state.pvRadioWatcherBound = true;
        var bindSwitch = function (rNode, targetMode) {
          if (!rNode) return;
          rNode.addEventListener('change', function () {
            if (!rNode.checked || !activePageJob) return;
            setTimeout(function () {
              triggerManualModeFill(targetMode);
            }, 300);
          });
        };
        bindSwitch(vehicleRadio, 'vehicle');
        bindSwitch(challanRadio, 'challan');
      }

      // Respect explicit Challan / Vehicle mode selection on BOTH NextGen & Legacy Parivahan!
      var isShortRtoChallan = Boolean(job.c && job.c.length < 19);
      var useVehicleMode = state.pvForceChallanMode
        ? false
        : state.pvForceVehicleMode
          ? Boolean(job.v)
          : isNextGenParivahan
            ? Boolean(job.v && (job.pm === 'vehicle' || !job.c))
            : Boolean(job.v && (job.pm === 'vehicle' || (!job.c) || (isShortRtoChallan && (job.ch || job.en))));

      if (useVehicleMode) {
        if ((!vehicleRadio || !vehicleRadio.checked) && !state.radioClicked) {
          state.radioClicked = true;
          state.pvLastRadioRetryAt = Date.now();
          showToast(
            'FleetChallan v2.4.0: Switching ' + (isNextGenParivahan ? 'NextGen e-Challan' : 'Parivahan') + ' to Vehicle ' + job.v + '...',
            'ok'
          );
          activateParivahanRadio(vehicleRadio, 'vehicle number', false, challanRadio);
          return false;
        }

        var pvVehEl =
          findVisibleInput(
            [
              '#vehicle_no',
              '#veh_no',
              '#vehicle_number',
              '#vehicleNo',
              'input[placeholder*="vehicle" i]',
              'input[name*="vehicle" i]',
              'input[id*="vehicle" i]'
            ],
            document,
            true
          ) || findTextInputByLabel(['vehicle number', 'vehicle no', 'registration'], pvCaptcha, document);
        var pvChEl =
          findVisibleInput(
            [
              '#chasis_no',
              '#chassis_no',
              '#chasis_number',
              '#chassis_number',
              'input[name*="chasis" i]',
              'input[name*="chassis" i]',
              'input[id*="chasis" i]',
              'input[id*="chassis" i]',
              'input[placeholder*="chasis" i]',
              'input[placeholder*="chassis" i]'
            ],
            document,
            true
          ) || findTextInputByLabel(['chassis', 'chasis'], pvCaptcha, document);
        var pvEnEl =
          findVisibleInput(
            [
              '#engine_no',
              '#engine_number',
              'input[name*="engine" i]',
              'input[id*="engine" i]',
              'input[placeholder*="engine" i]'
            ],
            document,
            true
          ) || findTextInputByLabel(['engine'], pvCaptcha, document);

        // Structural Parivahan Vehicle-tab fallback:
        // Parivahan may show ONLY 1 input ("Vehicle Number") OR 3 inputs (Vehicle + Chassis + Engine).
        if (!pvVehEl || (!pvChEl && !pvEnEl)) {
          var cardInputs = pvCard.querySelectorAll('input');
          var visibleNonCap = [];
          for (var ci = 0; ci < cardInputs.length; ci++) {
            var cIn = cardInputs[ci];
            if (cIn === pvCaptcha || !isFillableTextInput(cIn) || isCaptchaLike(cIn)) continue;
            var cLbl = getFieldLabelText(cIn);
            if (cLbl.indexOf('mobile') >= 0 || cLbl.indexOf('otp') >= 0) continue;
            visibleNonCap.push(cIn);
          }
          if (!pvVehEl && visibleNonCap.length >= 1) {
            var firstIn = visibleNonCap[0];
            var firstPh = String(firstIn.placeholder || '').toLowerCase();
            var firstMeta = getFieldLabelText(firstIn);
            // Accept first visible input once Vehicle radio is checked AND placeholder/label isn't still "Challan Number"
            if (
              firstPh.indexOf('vehicle') >= 0 ||
              firstMeta.indexOf('vehicle') >= 0 ||
              (visibleNonCap.length >= 2 && firstPh.indexOf('challan') < 0)
            ) {
              pvVehEl = firstIn;
            }
          }
          if (visibleNonCap.length >= 2) {
            if (!pvChEl && visibleNonCap[1] !== pvVehEl) pvChEl = visibleNonCap[1];
            if (!pvEnEl && visibleNonCap[2] && visibleNonCap[2] !== pvVehEl && visibleNonCap[2] !== pvChEl) {
              pvEnEl = visibleNonCap[2];
            }
          }
        }

        // SELF-HEALING RETRY: ONLY re-toggle radio if the Vehicle Number box itself hasn't appeared yet!
        // (Do NOT require Chassis/Engine boxes — Parivahan often shows ONLY Vehicle Number + Captcha!)
        if (!pvVehEl) {
          if (state.pvRadioRetries < 6 && Date.now() - state.pvLastRadioRetryAt >= 900) {
            state.pvRadioRetries++;
            state.pvLastRadioRetryAt = Date.now();
            activateParivahanRadio(vehicleRadio, 'vehicle number', true, challanRadio);
          }
          return false;
        }

        setNativeValue(pvVehEl, job.v, { skipBlur: true });
        if (String(pvVehEl.value || '').trim().toUpperCase() !== job.v.toUpperCase()) {
          return false;
        }

        // Give Parivahan 1 brief tick (400ms) after filling Vehicle Number in case Chassis/Engine boxes dynamically appear
        if (!pvChEl && !pvEnEl) {
          if (!state.pvVehFilledAt) {
            state.pvVehFilledAt = Date.now();
            return false;
          }
          if (Date.now() - state.pvVehFilledAt < 400) {
            return false;
          }
        }

        // If Chassis or Engine Last 5 input IS visible, fill ONLY ONE so Parivahan's OR inputs never conflict
        var verifyOk = true;
        var verifyLabel = 'Vehicle ' + job.v + (job.c ? ' for ' + job.c : '');
        if (pvChEl && job.ch) {
          clearInputValue(pvEnEl);
          setNativeValue(pvChEl, job.ch, { skipBlur: true });
          verifyOk = String(pvChEl.value || '').trim().toUpperCase() === job.ch.toUpperCase();
          verifyLabel = 'Vehicle ' + job.v + ' + Chassis ' + job.ch + (job.c ? ' for ' + job.c : '');
        } else if (pvEnEl && job.en) {
          clearInputValue(pvChEl);
          setNativeValue(pvEnEl, job.en, { skipBlur: true });
          verifyOk = String(pvEnEl.value || '').trim().toUpperCase() === job.en.toUpperCase();
          verifyLabel = 'Vehicle ' + job.v + ' + Engine ' + job.en + (job.c ? ' for ' + job.c : '');
        }

        var freshCap = findCaptchaInput(document) || pvCaptcha;
        if (verifyOk && freshCap) {
          return focusCaptchaAndFinish(freshCap, verifyLabel, job, { vehicleMode: true });
        }
        return false;
      }

      if (job.c) {
        // ONLY click Challan radio if it is NOT already checked (prevents Parivahan reset/SweetAlert!)
        if (challanRadio && !challanRadio.checked && !state.radioClicked) {
          state.radioClicked = true;
          activateParivahanRadio(challanRadio, 'challan number', false, vehicleRadio);
          return false;
        }

        var pvChallanEl =
          findVisibleInput(
            [
              '#challan_no',
              '#challanNo',
              '#challan_number',
              '#challan_num',
              '#accused_challan',
              'input[ng-model*="challan" i]',
              'input[formcontrolname*="challan" i]',
              'input[name="challan_no"]',
              'input[name="challanNo"]',
              'input[name="challan_number"]',
              'input[name*="challan" i]',
              'input[id*="challan" i]',
              'input[placeholder*="challan" i]'
            ],
            document,
            true
          ) || findTextInputByLabel(['challan number', 'challan no', 'challan'], pvCaptcha, document);

        // Structural Parivahan fallback: first visible non-captcha text input inside the Pay Challan card
        if (!pvChallanEl) {
          var pvInputs = pvCard.querySelectorAll('input');
          for (var pi = 0; pi < pvInputs.length; pi++) {
            var candIn = pvInputs[pi];
            if (candIn === pvCaptcha || !isFillableTextInput(candIn) || isCaptchaLike(candIn)) continue;
            var candTxt = getFieldLabelText(candIn);
            if (
              candTxt.indexOf('chassis') >= 0 ||
              candTxt.indexOf('chasis') >= 0 ||
              candTxt.indexOf('engine') >= 0 ||
              candTxt.indexOf('mobile') >= 0 ||
              candTxt.indexOf('otp') >= 0
            ) {
              continue;
            }
            pvChallanEl = candIn;
            break;
          }
        }

        if (pvChallanEl) {
          setNativeValue(pvChallanEl, job.c, { skipBlur: true });
          // Verify value actually stuck before moving focus to Captcha
          if (String(pvChallanEl.value || '').trim().toUpperCase() === job.c.toUpperCase()) {
            var freshChCap = findCaptchaInput(document) || pvCaptcha;
            if (freshChCap) {
              return focusCaptchaAndFinish(freshChCap, job.c, job, { vehicleMode: false });
            }
          }
        }
        return false;
      }
    }

    // -----------------------------------------------------------------------
    // 6. ALL OTHER STATE TRAFFIC / RTO GOVERNMENT PORTALS
    // -----------------------------------------------------------------------
    // Click Challan Number radio button ONCE (strictly input[type="radio"] and only when unchecked!)
    if (job.c && !state.radioClicked) {
      var radios = document.querySelectorAll('input[type="radio"]');
      for (var r = 0; r < radios.length; r++) {
        var radio = radios[r];
        if (radio.disabled) continue;
        var rMeta = (
          (radio.id || '') +
          ' ' +
          (radio.name || '') +
          ' ' +
          (radio.value || '') +
          ' ' +
          ((radio.parentElement && radio.parentElement.textContent) || '')
        ).toLowerCase();
        if (rMeta.indexOf('challan') >= 0 || rMeta.indexOf('notice') >= 0) {
          state.radioClicked = true;
          if (!radio.checked) {
            radio.click();
            fireEvents(radio, true);
            return false; // Wait 1 tick for Challan input field to appear
          }
          break;
        }
      }
    }

    // Auto-select any visible State dropdown on State/Vahan portals
    var allSelects = document.querySelectorAll('select');
    for (var s = 0; s < allSelects.length; s++) {
      if (isVisible(allSelects[s])) {
        var sMeta = ((allSelects[s].name || '') + ' ' + (allSelects[s].id || '')).toLowerCase();
        if (sMeta.indexOf('state') >= 0) {
          selectMatchingStateOption(allSelects[s], job.sn, job.sc);
        }
      }
    }

    var captchaEl = findCaptchaInput();
    var filledAny = false;
    var filledChallan = false;

    // 1. Fill Challan Number (strictly fillable text inputs, never radio/hidden/captcha!)
    var challanEl =
      findVisibleInput(
        [
          '#challan_no',
          '#challanNo',
          '#challan_number',
          '#txtChallanNo',
          'input[name="challan_no"]',
          'input[name="challanNo"]',
          'input[name="challan_number"]',
          'input[name*="challan" i]',
          'input[id*="challan" i]',
          'input[placeholder*="challan" i]',
          'input[placeholder*="notice" i]'
        ],
        document,
        true
      ) || findTextInputByLabel(['challan number', 'challan no', 'notice number'], captchaEl);
    if (challanEl && job.c) {
      setNativeValue(challanEl, job.c, { skipBlur: true });
      if (String(challanEl.value || '').trim().length >= 4) {
        filledAny = true;
        filledChallan = true;
      }
    }

    // 2. Fill Vehicle Number ONLY when Challan Number was NOT filled (prevents "Challan OR Vehicle" mismatches!)
    var vehEl =
      findVisibleInput(
        [
          '#vehicle_no',
          '#veh_no',
          '#vehicle_number',
          '#vehicleNo',
          '#REG_NO',
          '#reg_no',
          '#txtVehicleNo',
          'input[name="vehicle_no"]',
          'input[name="veh_no"]',
          'input[name="vehicle_number"]',
          'input[name*="vehicle" i]',
          'input[name*="veh_no" i]',
          'input[name*="reg_no" i]',
          'input[id*="vehicle" i]',
          'input[placeholder*="vehicle" i]',
          'input[placeholder*="registration" i]'
        ],
        document,
        true
      ) || findTextInputByLabel(['vehicle number', 'vehicle no', 'registration'], captchaEl);
    if (vehEl && job.v && !filledChallan) {
      setNativeValue(vehEl, job.v, { skipBlur: true });
      if (String(vehEl.value || '').trim().length >= 4) {
        filledAny = true;
      }
    }

    // 3. Fill Chassis Last 5 & Engine Last 5 when visible
    var chEl =
      findVisibleInput(
        [
          '#chasis_no',
          '#chassis_no',
          '#chassiId',
          'input[name*="chasis" i]',
          'input[name*="chassis" i]',
          'input[id*="chasis" i]',
          'input[id*="chassis" i]',
          'input[placeholder*="chassis" i]',
          'input[placeholder*="chasis" i]'
        ],
        document,
        true
      ) || findTextInputByLabel(['chassis', 'chasis'], captchaEl);
    if (chEl && job.ch) {
      var chVal = chEl.maxLength === 4 ? job.ch.slice(-4) : job.ch;
      setNativeValue(chEl, chVal, { skipBlur: true });
      filledAny = true;
    }

    var enEl =
      findVisibleInput(
        [
          '#engine_no',
          'input[name*="engine" i]',
          'input[id*="engine" i]',
          'input[placeholder*="engine" i]'
        ],
        document,
        true
      ) || findTextInputByLabel(['engine'], captchaEl);
    if (enEl && job.en) {
      var enVal = enEl.maxLength === 4 ? job.en.slice(-4) : job.en;
      setNativeValue(enEl, enVal, { skipBlur: true });
      filledAny = true;
    }

    if (!filledAny) return false;

    // Focus directly inside the Captcha box and STOP cleanly!
    if (captchaEl) {
      return focusCaptchaAndFinish(captchaEl, job.c || job.v, job);
    }

    // Fallback if portal has no captcha on this screen: highlight submit/search/get detail button
    var btns = document.querySelectorAll('button, input[type="submit"], input[type="button"], a.btn');
    for (var b = 0; b < btns.length; b++) {
      if (!isVisible(btns[b])) continue;
      var bt = (btns[b].textContent || btns[b].value || '').toLowerCase();
      if (
        bt.indexOf('get detail') >= 0 ||
        bt.indexOf('submit') >= 0 ||
        bt.indexOf('search') >= 0 ||
        bt.indexOf('proceed') >= 0 ||
        bt.indexOf('pay') >= 0
      ) {
        btns[b].scrollIntoView({ behavior: 'smooth', block: 'center' });
        btns[b].style.outline = '3px solid #10b981';
        showToast(
          'FleetChallan v2.2 Auto-Filled (' + (job.c || job.v) + ') — Ready to proceed to payment!',
          'ok'
        );
        storageClear();
        return true;
      }
    }

    return false;
  }

  function startRunner() {
    var startWithJob = function (job) {
      if (!job) return;
      activePageJob = job;
      saveReceiptWatchJob(job);
      watchPaymentReceipt(job);
      var attempts = 0;
      var maxAttempts = 45;
      var timer = setInterval(function () {
        attempts++;
        var done = runPortalAutoFill(job);
        if (done || attempts >= maxAttempts) {
          clearInterval(timer);
        }
      }, 420);
      // Also run first attempt immediately
      if (runPortalAutoFill(job)) {
        clearInterval(timer);
      }
    };

    if (hashCapturedJob) {
      startWithJob(hashCapturedJob);
    } else {
      storageGet(function (job) {
        if (job) {
          startWithJob(job);
        } else {
          // Even after autofill job cleared (or when user opens Parivahan directly), watch for paid receipts!
          getReceiptWatchJob(function (watchJob) {
            watchPaymentReceipt(watchJob || null);
          });
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startRunner);
  } else {
    startRunner();
  }
})();
`;

  const readmeTxt = [
    'FLEETCHALLAN AUTO-CAPTCHA & RECEIPT AUTO-SYNC — CHROME & EDGE EXTENSION (v2.6.0)',
    '=================================================================================',
    'One-Time 10-Second Setup (Enables Auto-Captcha Fill + Receipt Auto-Update):',
    '',
    '1. Extract this ZIP folder anywhere on your PC (e.g. C:\\FleetChallan-Extension).',
    '2. Open Chrome (chrome://extensions) OR Edge (edge://extensions).',
    '3. Turn ON "Developer mode" (top-right toggle).',
    '4. Click "Load unpacked" and select the extracted folder containing manifest.json.',
    '   (If updating from an older version, replace the files, click Reload, and refresh FleetChallan.)',
    '',
    'What v2.6.0 Automates Automatically:',
    ' - Auto-selects State/Tab and fills Challan No., Vehicle Reg No., Chassis & Engine Last 5 (with 1-click Fill Challan / Fill Vehicle / Read Captcha controls right on the portal).',
    ' - Zero-CORS window.opener Captcha Bridge: reads portal Captcha image/SVG or math code in ~2 seconds with zero Failed-to-fetch errors.',
    ' - Auto Receipt Update After Payment: detects Payment Successful / Print Receipt / GRN / UTR confirmation pages on Parivahan, Virtual Courts, State Portals & Payment Gateways and automatically marks the challan Paid + saves the Receipt PDF across all networked systems.',
    '',
    'Supported Official Portals:',
    ' - NextGen e-Challan Portal (echallan.parivahan.nic.in/challan — 32 Migrated States)',
    ' - MoRTH Parivahan Legacy (echallan.parivahan.gov.in — MP, OD & Fallback)',
    ' - eCourts Virtual Courts (vcourts.gov.in)',
    ' - Maharashtra, Delhi, Telangana, Gujarat, Karnataka, WB, AP & All-India State RTO Portals',
    ' - Official Government Payment Gateways (SBIePay, BillDesk, PayGov)',
    '',
  ].join('\r\n');

  return [
    { relPath: 'manifest.json', content: manifestJson },
    { relPath: 'background.js', content: backgroundJs },
    { relPath: 'content.js', content: contentJs },
    { relPath: 'README.txt', content: readmeTxt },
  ];
}

export function buildAutoCaptchaExtensionZip(): { filename: string; buffer: Buffer } {
  const files = buildAutoCaptchaExtensionFiles();
  const folder = 'FleetChallan-AutoCaptcha-Extension';
  const buffer = buildZipArchive(
    files.map((f) => ({
      name: `${folder}/${f.relPath}`,
      data: Buffer.from(f.content, 'utf8'),
    })),
  );
  return {
    filename: `${folder}.zip`,
    buffer,
  };
}
