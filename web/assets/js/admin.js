/* GST Helper admin panel. Plain JS, no libraries. All API data is put on the page with textContent only. */
(function () {
  'use strict';

  var TZ = 'Asia/Kolkata', DAY = 86400000;
  var SITE = 'https://gst-helper.pages.dev';
  var KEY_NAME = 'gst-admin-key';
  var ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var state = {
    key: '', settings: { default_days: '30' }, section: 'dashboard',
    codes: [], promos: [], runs: [], visits: [], users: [], stats: null,
    codeSearch: '', codeStatus: 'all', runSearch: '', runCode: '', runEmail: '', visitSearch: '', userSearch: '', expanded: {},
    loaded: {}
  };

  // ---------------------------------------------------------------- helpers
  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function icon(name, bold) { return h('i', { class: (bold ? 'ph-bold ph-' : 'ph ph-') + name, 'aria-hidden': 'true' }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  var dtf = new Intl.DateTimeFormat('en-US', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  function parts(ts) { var o = {}; dtf.formatToParts(new Date(ts)).forEach(function (p) { o[p.type] = p.value; }); return o; }
  function fmtDay(ts) { if (!ts) return '-'; var p = parts(ts); return p.day + ' ' + MON[+p.month - 1] + ' ' + p.year; }
  function fmtTime(ts) {
    if (!ts) return '-';
    var p = parts(ts);
    return p.day + ' ' + MON[+p.month - 1] + ' ' + p.year + ', ' + p.hour + ':' + p.minute + ' ' + String(p.dayPeriod || '').toLowerCase();
  }
  function isoIST(ts) { var p = parts(ts); var hr = +p.hour % 12 + (/pm/i.test(p.dayPeriod || '') ? 12 : 0); return p.year + '-' + pad(p.month) + '-' + pad(p.day) + ' ' + pad(hr) + ':' + p.minute; }
  function pad(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
  var nfIN = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  var nfIN2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  function fmtNum(n) { return nfIN.format(+n || 0); }
  function money(n, dec) { return '₹' + (dec ? nfIN2 : nfIN).format(+n || 0); }
  function period(p) {
    var q = /^Q(\d{2})(\d{4})$/.exec(p || '');   // quarterly run: Q + quarter's last month
    if (q && [3, 6, 9, 12].indexOf(+q[1]) >= 0) return MON[+q[1] - 3] + '–' + MON[+q[1] - 1] + ' ' + q[2] + ' (quarter)';
    var m = /^(\d{2})(\d{4})$/.exec(p || ''); return m && +m[1] >= 1 && +m[1] <= 12 ? MON[+m[1] - 1] + ' ' + m[2] : (p || '-');
  }
  function dur(ms) { if (!ms) return '-'; return ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round((ms % 60000) / 1000) + ' s'; }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function jsonArr(s) { try { var v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  var regionNames = null;
  try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { regionNames = null; }
  function country(c) { if (!c || c === '?') return 'Unknown'; try { return (regionNames && regionNames.of(c)) || c; } catch (e) { return c; } }
  function shortUA(ua) {
    ua = ua || '';
    if (!ua) return '-';
    var b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /bot|crawl|spider/i.test(ua) ? 'Bot' : 'Other';
    var o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return o ? b + ' on ' + o : b;
  }

  // ---------------------------------------------------------------- storage / theme
  function getKey() { try { return localStorage.getItem(KEY_NAME) || sessionStorage.getItem(KEY_NAME) || ''; } catch (e) { return ''; } }
  function saveKey(k, keep) {
    try { localStorage.removeItem(KEY_NAME); sessionStorage.removeItem(KEY_NAME); (keep ? localStorage : sessionStorage).setItem(KEY_NAME, k); } catch (e) { /* storage blocked */ }
  }
  function forgetKey() { try { localStorage.removeItem(KEY_NAME); sessionStorage.removeItem(KEY_NAME); } catch (e) { /* ignore */ } }

  function themeNow() { try { return localStorage.getItem('gst-theme') || 'system'; } catch (e) { return 'system'; } }
  function setTheme(t) {
    try { localStorage.setItem('gst-theme', t); } catch (e) { /* ignore */ }
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    syncTheme();
  }
  function isDark() { var t = document.documentElement.dataset.theme; return t ? t === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches; }
  function syncTheme() {
    var t = themeNow();
    document.querySelectorAll('[data-theme-set]').forEach(function (b) { b.setAttribute('aria-checked', String(b.dataset.themeSet === t)); });
    var mi = $('#mobileTheme i'); if (mi) mi.className = 'ph-bold ph-' + (isDark() ? 'sun' : 'moon');
  }

  // ---------------------------------------------------------------- feedback
  var toastTimer = 0;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function banner(msg) {
    var b = $('#banner'); clear(b);
    if (!msg) { b.hidden = true; return; }
    add(b, [h('span', { text: msg }), h('button', { type: 'button', 'aria-label': 'Close message', text: '×', onclick: function () { banner(''); } })]);
    b.hidden = false;
  }
  function copyText(text, okMsg) {
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0', readonly: true });
      ta.value = text; document.body.appendChild(ta); ta.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      toast(ok ? okMsg || 'Copied' : 'Could not copy. Select the text and copy it by hand.');
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || 'Copied'); }, fallback);
    } else fallback();
    window.__lastCopied = text; // handy for checking in tests
  }

  // ---------------------------------------------------------------- API
  function api(path, body, method) {
    var opts = { method: method || (body ? 'POST' : 'GET'), headers: { Authorization: 'Bearer ' + state.key } };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch('/api/admin/' + path, opts).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (res.status === 401) { var e = new Error('Wrong admin key.'); e.status = 401; throw e; }
        if (!res.ok || !data || data.ok === false) {
          var er = new Error((data && data.error) || 'Something went wrong (' + res.status + ').'); er.status = res.status; throw er;
        }
        return data;
      });
    }, function () { throw new Error('Cannot reach the server. Check your internet and try again.'); });
  }
  function fail(e) {
    if (e && e.status === 401 && state.key) { signOut('Your admin key was not accepted. Please sign in again.'); return; }
    banner(e && e.message ? e.message : 'Something went wrong.');
  }

  // ---------------------------------------------------------------- modal
  function openModal(build) {
    var prev = document.activeElement;
    var overlay = h('div', { class: 'overlay' });
    var modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' });
    overlay.appendChild(modal);
    function close() { document.removeEventListener('keydown', onKey); if (overlay.parentNode) overlay.parentNode.removeChild(overlay); if (prev && prev.focus) { try { prev.focus(); } catch (e) { /* ignore */ } } }
    function onKey(e) { if (e.key === 'Escape') close(); }
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey);
    build(modal, close);
    document.body.appendChild(overlay);
    var f = modal.querySelector('input, textarea, button.btn'); if (f) f.focus();
    return close;
  }
  function confirmBox(title, text, okLabel, danger) {
    return new Promise(function (resolve) {
      var done = false;
      openModal(function (m, close) {
        function finish(v) { if (done) return; done = true; close(); resolve(v); }
        m.setAttribute('aria-label', title);
        add(m, [
          h('h2', { text: title }),
          h('p', { text: text }),
          h('div', { class: 'actions' }, [
            h('button', { class: 'btn btn-quiet', type: 'button', text: 'Cancel', onclick: function () { finish(false); } }),
            h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-brass'), type: 'button', 'data-confirm': 'yes', text: okLabel || 'Yes', onclick: function () { finish(true); } })
          ])
        ]);
        // closing by Escape / click outside counts as "no"
        var obs = new MutationObserver(function () { if (!document.body.contains(m)) { obs.disconnect(); finish(false); } });
        obs.observe(document.body, { childList: true, subtree: true });
      });
    });
  }

  // ---------------------------------------------------------------- common widgets
  function field(label, input, hint, cls) {
    return h('label', { class: 'fld' + (cls ? ' ' + cls : '') }, [h('span', { class: 'field-label', text: label }), input, hint ? h('small', { text: hint }) : null]);
  }
  function input(props) { return h('input', props); }
  function pill(text, kind) { return h('span', { class: 'pill' + (kind ? ' pill-' + kind : ''), text: text }); }
  function loadingBox() { return h('div', { class: 'loading' }, [h('span', { class: 'spin' }), 'Loading…']); }
  function sectionHead(title, sub, onRefresh) {
    return h('div', { class: 'page-head' }, [
      h('div', null, [h('h1', { text: title }), h('p', { text: sub })]),
      h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-refresh': '1', onclick: onRefresh }, [icon('arrows-clockwise', true), 'Refresh'])
    ]);
  }
  function table(cols, rows, opts) {
    opts = opts || {};
    var thead = h('tr', null, cols.map(function (c) { return h('th', { class: c.num ? 'num' : '', text: c.label }); }));
    var tbody = h('tbody');
    rows.forEach(function (r) {
      var tr = h('tr', { class: opts.detail ? 'click' : '' });
      cols.forEach(function (c) {
        var cell = c.render(r);
        tr.appendChild(h('td', { class: (c.num ? 'num ' : '') + (c.nw === false ? '' : 'nw') }, cell));
      });
      tbody.appendChild(tr);
      if (opts.detail) {
        var id = opts.rowId(r);
        var det = null;
        function toggle() {
          if (det) { tbody.removeChild(det); det = null; delete state.expanded[id]; tr.removeAttribute('aria-expanded'); return; }
          det = h('tr', { class: 'detail' }, h('td', { colspan: cols.length }, opts.detail(r)));
          tbody.insertBefore(det, tr.nextSibling); state.expanded[id] = true; tr.setAttribute('aria-expanded', 'true');
        }
        tr.addEventListener('click', function (e) { if (e.target.closest('button, a')) return; toggle(); });
        if (state.expanded[id]) toggle();
      }
    });
    return h('div', { class: 'table-wrap' }, h('table', null, [h('thead', null, thead), tbody]));
  }
  function csvDownload(name, header, rows) {
    function cell(v) {
      if (v == null) return '';
      var s = String(v);
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var text = '﻿' + [header].concat(rows).map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = h('a', { href: url, download: name }); document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // ---------------------------------------------------------------- navigation
  var SECTIONS = [
    { id: 'dashboard', label: 'Dashboard', icon: 'squares-four', load: loadDashboard },
    { id: 'codes', label: 'Access codes', icon: 'key', load: loadCodes },
    { id: 'promos', label: 'Offer codes', icon: 'ticket', load: loadPromos },
    { id: 'users', label: 'Users', icon: 'user-list', load: loadUsers },
    { id: 'runs', label: 'Runs', icon: 'play-circle', load: loadRuns },
    { id: 'visits', label: 'Visitors', icon: 'users', load: loadVisits },
    { id: 'settings', label: 'Settings', icon: 'gear-six', load: loadSettings }
  ];
  function buildNav() {
    ['sideNav', 'mobileNav'].forEach(function (id) {
      var nav = clear($('#' + id));
      SECTIONS.forEach(function (s) {
        nav.appendChild(h('button', { class: 'side-link', type: 'button', 'data-view': s.id, onclick: function () { show(s.id); } }, [icon(s.icon), s.label]));
      });
    });
  }
  function show(id, noLoad) {
    state.section = id;
    banner('');
    SECTIONS.forEach(function (s) { $('#sec-' + s.id).hidden = s.id !== id; });
    document.querySelectorAll('.side-link[data-view]').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === id); });
    var act = $('#mobileNav .is-active'); if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'center' });
    window.scrollTo(0, 0);
    if (!noLoad) SECTIONS.filter(function (s) { return s.id === id; })[0].load();
  }

  // ---------------------------------------------------------------- sign in / out
  function showLogin(msg) {
    $('#app').hidden = true; $('#login').hidden = false;
    var e = $('#loginError'); e.hidden = !msg; e.textContent = msg || '';
    $('#loginBtn').disabled = false;
    $('#keyInput').focus();
  }
  function signOut(msg) {
    forgetKey(); state.key = ''; state.loaded = {}; state.expanded = {};
    ['dashboard', 'codes', 'promos', 'users', 'runs', 'visits', 'settings'].forEach(function (s) { clear($('#sec-' + s)); });
    $('#keyInput').value = '';
    showLogin(msg || '');
  }
  function enterApp() {
    $('#login').hidden = true; $('#app').hidden = false;
    api('settings').then(function (d) { state.settings = d.settings; }, function () { /* not important */ });
    show('dashboard');
  }
  function tryLogin(key, keep) {
    state.key = key;
    return api('stats').then(function (d) {
      saveKey(key, keep); state.stats = d; enterApp();
    }, function (e) {
      state.key = '';
      showLogin(e.status === 401 ? 'Wrong admin key. Please check it and try again.' : e.message);
    });
  }

  // ================================================================ DASHBOARD
  function statCard(label, big, sub, ic, hot) {
    return h('div', { class: 'card stat' + (hot ? ' hot' : '') }, [
      h('div', { class: 'top' }, [h('span', { class: 'kicker', text: label }), icon(ic)]),
      h('p', { class: 'big', text: big }),
      h('p', { class: 'sub', text: sub })
    ]);
  }
  function loadDashboard() {
    var sec = $('#sec-dashboard');
    clear(sec).appendChild(sectionHead('Dashboard', 'How the site and the app are used. Numbers use India time.', loadDashboard));
    var body = h('div', { class: 'view' }, loadingBox()); sec.appendChild(body);
    api('stats').then(function (d) {
      state.stats = d;
      if (state.section !== 'dashboard') return;
      clear(body);
      var v = d.visits, r = d.runs, c = d.codes;
      body.appendChild(h('div', { class: 'stats' }, [
        statCard('Visitors today', fmtNum(v.uniqueToday), plural(v.today, 'visit') + ' today', 'user'),
        statCard('Visitors, 30 days', fmtNum(v.unique30), 'unique visitors', 'users'),
        statCard('Visits', fmtNum(v.d30), 'last 7 days: ' + fmtNum(v.d7) + ', last 30 days: ' + fmtNum(v.d30), 'eye'),
        statCard('Runs today', fmtNum(r.today), 'return files made today', 'play-circle'),
        statCard('Runs, 7 days', fmtNum(r.d7), 'last 7 days', 'calendar-check'),
        statCard('Runs, 30 days', fmtNum(r.d30), fmtNum(r.ok30) + ' ok, ' + fmtNum(r.failed30) + ' failed, ' + fmtNum(r.unfinished30) + ' not finished', 'chart-line-up'),
        statCard('Active codes', fmtNum(c.active), 'of ' + fmtNum(c.total) + ' codes made', 'key'),
        statCard('Ending in 7 days', fmtNum(c.endingSoon), 'ask these clients to renew', 'hourglass-medium', c.endingSoon > 0),
        statCard('Unused codes', fmtNum(c.unused), 'given out, not used yet', 'envelope-simple'),
        statCard('Expired / blocked', fmtNum(c.expired) + ' / ' + fmtNum(c.blocked), 'expired / blocked codes', 'prohibit'),
        statCard('GSTINs served', fmtNum(r.gstins30), 'different sellers, last 30 days', 'storefront'),
        statCard('Tax processed', money(r.tax30), 'in successful runs, last 30 days', 'currency-inr')
      ]));
      body.appendChild(chartCard(d.daily || []));
      body.appendChild(h('div', { class: 'three' }, [
        listCard('Top countries', 'Unique visitors, 30 days', d.countries || [], function (x) { return country(x.country); }),
        listCard('Top pages', 'Visits, 30 days', d.pages || [], function (x) { return x.page; }),
        listCard('Top referrers', 'Visits, 30 days', d.refs || [], function (x) { return x.ref; })
      ]));
    }, function (e) { clear(body); fail(e); });
  }
  function listCard(title, sub, items, label) {
    var ul = h('ul', { class: 'mini-list' });
    items.forEach(function (x) {
      var t = label(x);
      ul.appendChild(h('li', null, [h('span', { text: t, title: t }), h('b', { text: fmtNum(x.n) })]));
    });
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-title' }, [h('h2', { text: title }), h('span', { class: 'muted', text: sub })]),
      items.length ? ul : h('p', { class: 'empty', text: 'Nothing yet' })
    ]);
  }
  function dayLabel(day) { var p = day.split('-'); return +p[2] + ' ' + MON[+p[1] - 1]; }
  function chartCard(daily) {
    var maxV = Math.max(1, Math.max.apply(null, daily.map(function (x) { return x.visitors; })));
    var maxR = Math.max(1, Math.max.apply(null, daily.map(function (x) { return x.runs; })));
    var max = Math.max(maxV, maxR, 4);
    var plot = h('div', { class: 'chart-plot', role: 'img', 'aria-label': 'Visitors and runs per day for the last 30 days' });
    var xs = h('div', { class: 'chart-x', 'aria-hidden': 'true' });
    daily.forEach(function (x, i) {
      var failed = Math.max(0, x.runs - x.ok);
      var tip = dayLabel(x.day) + ': ' + plural(x.visitors, 'visitor') + ', ' + plural(x.runs, 'run') + ' (' + x.ok + ' ok, ' + failed + ' not ok)';
      var bar = h('div', { class: 'b b-v', style: 'height:' + (x.visitors / max * 100) + '%' });
      var stack = h('div', { class: 'stack' }, [
        h('span', { class: 'b-ok', style: 'height:' + (x.ok / max * 100) + '%' }),
        h('span', { class: 'b-bad', style: 'height:' + (failed / max * 100) + '%' })
      ]);
      // stack uses percentages of the full column, so give it the column height
      plot.appendChild(h('div', { class: 'col', title: tip }, [bar, stack]));
      var last = i === daily.length - 1;
      xs.appendChild(h('span', { class: (i % 5 === 0 || last) ? 'show' : '', text: (i % 5 === 0 || last) && !(last && i % 5 > 0 && i % 5 < 3) ? dayLabel(x.day) : '' }));
    });
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-title' }, [h('h2', { text: 'Last 30 days' }), h('span', { class: 'muted', text: 'Hover a day for the numbers' })]),
      h('div', { class: 'chart' }, [
        h('div', { class: 'chart-y', 'aria-hidden': 'true' }, [h('span', { text: String(max) }), h('span', { text: String(Math.round(max / 2)) }), h('span', { text: '0' })]),
        plot, xs
      ]),
      h('div', { class: 'legend' }, [
        h('span', null, [h('i', { class: 'sw-v' }), 'Visitors (unique)']),
        h('span', null, [h('i', { class: 'sw-ok' }), 'Runs ok']),
        h('span', null, [h('i', { class: 'sw-bad' }), 'Runs not ok'])
      ])
    ]);
  }

  // ================================================================ ACCESS CODES
  function codeStatus(c, now) {
    now = now || Date.now();
    if (c.revoked) return { key: 'blocked', label: 'Blocked', kind: 'bad' };
    if (!c.expires_at) return c.use_by > now ? { key: 'unused', label: 'Unused', kind: '' } : { key: 'expired', label: 'Expired', kind: 'bad' };
    if (c.expires_at <= now) return { key: 'expired', label: 'Expired', kind: 'bad' };
    if (c.expires_at - now <= 7 * DAY) return { key: 'ending', label: 'Active', kind: 'warn', soon: true };
    return { key: 'active', label: 'Active', kind: 'ok' };
  }
  function waMessage(code, days, useByTs) {
    var within = Math.max(1, Math.round((useByTs - Date.now()) / DAY));
    return 'Your GST Helper access code: ' + code + '. Open ' + SITE + ', click Make return files and enter the code. Valid for ' + days + ' days on one computer. Use it within ' + within + ' days.';
  }

  function loadCodes() {
    var sec = $('#sec-codes');
    clear(sec);
    sec.appendChild(sectionHead('Access codes', 'Make codes for your clients and manage them.', function () { loadCodes(); }));
    sec.appendChild(newCodeCard());
    state.codeResult = h('div', { id: 'codeResult' });
    sec.appendChild(state.codeResult);
    var listCardEl = h('div', { class: 'card' });
    sec.appendChild(listCardEl);
    state.codeList = listCardEl;
    listCardEl.appendChild(loadingBox());
    api('codes').then(function (d) {
      state.codes = d.codes || [];
      if (state.section === 'codes') renderCodeList();
    }, function (e) { clear(listCardEl); fail(e); });
  }
  function newCodeCard() {
    var f = {
      client: input({ type: 'text', maxlength: '60', required: true, placeholder: 'e.g. Sharma Traders', name: 'client' }),
      phone: input({ type: 'tel', maxlength: '20', placeholder: 'optional', name: 'phone' }),
      days: input({ type: 'number', min: '1', max: '3660', value: state.settings.default_days || '30', name: 'days' }),
      count: input({ type: 'number', min: '1', max: '50', value: '1', name: 'count' }),
      maxRuns: input({ type: 'number', min: '0', max: '100000', value: '0', name: 'maxRuns' }),
      maxGstins: input({ type: 'number', min: '0', max: '10000', value: '0', name: 'maxGstins' }),
      note: input({ type: 'text', maxlength: '200', placeholder: 'optional', name: 'note' })
    };
    var err = h('p', { class: 'msg msg-error', role: 'alert', hidden: true });
    var btn = h('button', { class: 'btn btn-brass', type: 'submit' }, [icon('plus-circle', true), 'Make code']);
    var form = h('form', { id: 'newCodeForm', autocomplete: 'off' }, [
      h('div', { class: 'form-grid' }, [
        field('Client name', f.client, null, 'wide'),
        field('Phone', f.phone),
        field('Days of access', f.days, 'counted from first use'),
        field('How many codes', f.count, '1 to 50'),
        field('Max runs', f.maxRuns, '0 = no limit'),
        field('Max GSTINs', f.maxGstins, '0 = no limit'),
        field('Note', f.note, null, 'wide')
      ]),
      h('div', { class: 'form-actions' }, [btn, err])
    ]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); err.hidden = true; banner('');
      if (!f.client.value.trim()) { err.textContent = 'Enter the client name.'; err.hidden = false; return; }
      btn.disabled = true;
      api('codes', {
        client: f.client.value, phone: f.phone.value, days: f.days.value, count: f.count.value,
        maxRuns: f.maxRuns.value, maxGstins: f.maxGstins.value, note: f.note.value
      }).then(function (d) {
        btn.disabled = false;
        showNewCodes(d);
        state.codeSearch = ''; state.codeStatus = 'all'; // so the new code is not hidden by an old filter
        f.client.value = ''; f.phone.value = ''; f.note.value = ''; f.count.value = '1';
        api('codes').then(function (x) { state.codes = x.codes || []; if (state.section === 'codes') renderCodeList(); }, fail);
      }, function (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; if (e.status === 401) fail(e); });
    });
    return h('div', { class: 'card' }, [h('div', { class: 'card-title' }, h('h2', { text: 'New code' })), form]);
  }
  function showNewCodes(d) {
    var box = clear(state.codeResult);
    var codes = d.codes || [];
    if (!codes.length) { banner('No code was made. Please try again.'); return; }
    var rows = codes.map(function (code) {
      var msg = waMessage(code, d.days, d.useBy);
      return h('div', { class: 'result-code', 'data-code': code }, [
        h('span', { class: 'big', text: code }),
        h('div', { class: 'btns' }, [
          h('button', { class: 'btn btn-brass btn-sm', type: 'button', 'data-act': 'copy', onclick: function () { copyText(code, 'Code copied'); } }, [icon('copy', true), 'Copy']),
          h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'copy-wa', onclick: function () { copyText(msg, 'WhatsApp message copied'); } }, [icon('whatsapp-logo', true), 'Copy WhatsApp message'])
        ])
      ]);
    });
    var head = [h('h2', { text: plural(codes.length, 'new code') + ' for ' + d.client }),
      h('span', { class: 'muted', text: d.days + ' days, ' + (d.maxRuns ? plural(d.maxRuns, 'run') : 'no run limit') + ', ' + (d.maxGstins ? plural(d.maxGstins, 'GSTIN') : 'no GSTIN limit') })];
    if (codes.length > 1) head.push(h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onclick: function () { copyText(codes.join('\n'), 'All codes copied'); } }, [icon('copy', true), 'Copy all codes']));
    box.appendChild(h('div', { class: 'card result' }, [h('div', { class: 'card-title' }, head), rows]));
  }

  function renderCodeList() {
    var card = clear(state.codeList);
    var tools = h('div', { class: 'toolbar' });
    var search = input({ type: 'search', placeholder: 'Client, code, phone or GSTIN', value: state.codeSearch, 'aria-label': 'Search codes', id: 'codeSearch' });
    var sel = h('select', { id: 'codeStatus', 'aria-label': 'Filter by status' }, [
      ['all', 'All'], ['active', 'Active'], ['unused', 'Unused'], ['ending', 'Ending soon'], ['expired', 'Expired'], ['blocked', 'Blocked']
    ].map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    sel.value = state.codeStatus;
    var count = h('span', { class: 'count' });
    var holder = h('div');
    tools.appendChild(field('Search', search));
    tools.appendChild(field('Status', sel, null, 'sel'));
    tools.appendChild(h('div', { class: 'spacer' }, count));
    function draw() {
      var q = state.codeSearch.trim().toLowerCase(), now = Date.now();
      var rows = state.codes.filter(function (c) {
        var st = codeStatus(c, now);
        if (state.codeStatus !== 'all') {
          if (state.codeStatus === 'ending' ? !st.soon : state.codeStatus === 'active' ? !(st.key === 'active' || st.key === 'ending') : st.key !== state.codeStatus) return false;
        }
        if (!q) return true;
        return [c.client, c.code, c.phone, c.gstins, c.note].join(' ').toLowerCase().indexOf(q) >= 0;
      });
      count.textContent = rows.length + ' of ' + state.codes.length + ' codes';
      clear(holder);
      if (!state.codes.length) { holder.appendChild(h('p', { class: 'empty', text: 'No codes yet. Make the first one above.' })); return; }
      if (!rows.length) { holder.appendChild(h('p', { class: 'empty', text: 'No codes match.' })); return; }
      holder.appendChild(table([
        { label: 'Code', render: function (c) { return h('span', { class: 'mono', text: c.code }); } },
        { label: 'Client', nw: false, render: function (c) { return [h('b', { text: c.client }), c.phone ? h('span', { class: 'sub', text: c.phone }) : null, c.note ? h('span', { class: 'sub', text: c.note }) : null]; } },
        { label: 'Status', render: function (c) { var s = codeStatus(c, now); return pill(s.soon ? 'Ending soon' : s.label, s.kind); } },
        { label: 'Days left', render: function (c) { return daysCell(c, now); } },
        { label: 'Runs used', num: true, render: function (c) { return [fmtNum(c.runs_used || 0) + ' of ' + (c.max_runs ? fmtNum(c.max_runs) : 'no limit'), c.runs_total ? h('span', { class: 'sub', text: plural(c.runs_total, 'run') + ' logged' }) : null]; } },
        { label: 'GSTINs', nw: false, render: function (c) { var g = c.gstins ? c.gstins.split(',') : []; return [g.length ? g.join(', ') : '-', c.max_gstins ? h('span', { class: 'sub', text: g.length + ' of ' + c.max_gstins }) : null]; } },
        { label: 'Last seen', render: function (c) { return c.last_seen ? fmtTime(c.last_seen) : 'never'; } },
        { label: 'Created', render: function (c) { return fmtDay(c.created_at); } },
        { label: 'Actions', nw: false, render: function (c) { return codeActions(c, now); } }
      ], rows));
    }
    search.addEventListener('input', function () { state.codeSearch = search.value; draw(); });
    sel.addEventListener('change', function () { state.codeStatus = sel.value; draw(); });
    card.appendChild(h('div', { class: 'card-title' }, h('h2', { text: 'All codes' })));
    card.appendChild(tools); card.appendChild(holder);
    draw();
  }
  function daysCell(c, now) {
    var s = codeStatus(c, now);
    if (s.key === 'unused') return [c.days + ' days after first use', h('span', { class: 'sub', text: 'use by ' + fmtDay(c.use_by) })];
    if (!c.expires_at) return [s.label === 'Blocked' ? 'never used' : 'not used in time', h('span', { class: 'sub', text: 'use by ' + fmtDay(c.use_by) })];
    if (c.expires_at <= now) return ['ended ' + fmtDay(c.expires_at)];
    var left = Math.ceil((c.expires_at - now) / DAY);
    return [plural(left, 'day') + ' left', h('span', { class: 'sub', text: 'ends ' + fmtDay(c.expires_at) })];
  }
  function codeActions(c, now) {
    var s = codeStatus(c, now);
    var canDelete = !!c.revoked || !c.expires_at || c.expires_at <= now;
    function act(path, body, msg) { return api(path, body).then(function () { toast(msg); return refreshCodes(); }, fail); }
    function btn(label, ic, fn, cls, props) { return h('button', Object.assign({ class: 'xs ' + (cls || ''), type: 'button', onclick: fn }, props || {}), [icon(ic, true), label]); }
    return h('div', { class: 'acts' }, [
      btn('Edit', 'pencil-simple', function () { editCode(c); }, '', { 'data-act': 'edit' }),
      btn('Reset PC', 'desktop', function () {
        confirmBox('Reset the computer for ' + c.code + '?', 'The code is freed from its current computer, so the client can enter it on another one. The end date stays the same.', 'Reset PC', false)
          .then(function (y) { if (y) act('reset', { code: c.code }, 'Computer reset for ' + c.code); });
      }, '', { 'data-act': 'reset' }),
      c.revoked
        ? btn('Unblock', 'lock-open', function () { act('revoke', { code: c.code, undo: true }, c.code + ' unblocked'); }, 'xs-brass', { 'data-act': 'unblock' })
        : btn('Block', 'prohibit', function () {
          confirmBox('Block ' + c.code + '?', c.client + ' will not be able to use this code until you unblock it.', 'Block', true)
            .then(function (y) { if (y) act('revoke', { code: c.code }, c.code + ' blocked'); });
        }, '', { 'data-act': 'block' }),
      btn('End now', 'hourglass-low', function () {
        confirmBox('End ' + c.code + ' now?', 'Access for ' + c.client + ' stops right away. This cannot be undone, but you can add days later.', 'End now', true)
          .then(function (y) { if (y) act('end', { code: c.code }, c.code + ' ended'); });
      }, '', { 'data-act': 'end', disabled: s.key === 'expired' || s.key === 'blocked' ? true : null }),
      btn('Runs', 'play-circle', function () { state.runCode = c.code; state.runEmail = ''; state.runSearch = ''; show('runs'); }, '', { 'data-act': 'runs' }),
      btn('Copy code', 'copy', function () { copyText(c.code, 'Code copied'); }, '', { 'data-act': 'copy' }),
      btn('Delete', 'trash', function () {
        confirmBox('Delete ' + c.code + '?', 'The code and its GSTIN list are removed for good. Past runs stay in the Runs list.', 'Delete', true)
          .then(function (y) { if (y) act('delete', { code: c.code }, c.code + ' deleted'); });
      }, 'xs-danger', { 'data-act': 'delete', disabled: canDelete ? null : true, title: canDelete ? 'Delete this code' : 'Block or end this code first' })
    ]);
  }
  function refreshCodes() {
    return api('codes').then(function (d) { state.codes = d.codes || []; if (state.section === 'codes' && state.codeList) renderCodeList(); }, fail);
  }
  function editCode(c) {
    openModal(function (m, close) {
      var f = {
        client: input({ type: 'text', maxlength: '60', value: c.client, required: true }),
        phone: input({ type: 'tel', maxlength: '20', value: c.phone || '' }),
        note: input({ type: 'text', maxlength: '200', value: c.note || '' }),
        maxRuns: input({ type: 'number', min: '0', max: '100000', value: String(c.max_runs || 0) }),
        maxGstins: input({ type: 'number', min: '0', max: '10000', value: String(c.max_gstins || 0) }),
        addDays: input({ type: 'number', min: '-3660', max: '3660', value: '0', 'data-f': 'addDays' }),
        resetRuns: input({ type: 'checkbox' }),
        clearGstins: input({ type: 'checkbox' })
      };
      var err = h('p', { class: 'msg msg-error', role: 'alert', hidden: true });
      var save = h('button', { class: 'btn btn-brass', type: 'submit' }, 'Save changes');
      var form = h('form', null, [
        h('div', { class: 'form-grid' }, [
          field('Client name', f.client, null, 'wide'),
          field('Phone', f.phone),
          field('Note', f.note),
          field('Max runs', f.maxRuns, '0 = no limit (used: ' + (c.runs_used || 0) + ')'),
          field('Max GSTINs', f.maxGstins, '0 = no limit'),
          field('Add days (+ or -)', f.addDays, c.expires_at ? 'ends ' + fmtDay(c.expires_at) : 'not used yet: changes the length of access')
        ]),
        h('div', { class: 'check-row', style: 'margin-top:14px' }, [
          h('label', null, [f.resetRuns, 'Reset runs used to 0']),
          h('label', null, [f.clearGstins, 'Clear the GSTIN list' + (c.gstins ? ' (' + c.gstins.split(',').length + ')' : '')])
        ]),
        h('div', { class: 'actions', style: 'margin-top:16px' }, [
          err,
          h('button', { class: 'btn btn-quiet', type: 'button', text: 'Cancel', onclick: close }),
          save
        ])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault(); err.hidden = true;
        var body = { code: c.code, client: f.client.value, phone: f.phone.value, note: f.note.value, maxRuns: f.maxRuns.value, maxGstins: f.maxGstins.value };
        if (+f.addDays.value) body.addDays = +f.addDays.value;
        if (f.resetRuns.checked) body.resetRuns = true;
        if (f.clearGstins.checked) body.clearGstins = true;
        save.disabled = true;
        api('code-update', body).then(function () { close(); toast('Saved ' + c.code); refreshCodes(); },
          function (e) { save.disabled = false; err.textContent = e.message; err.hidden = false; });
      });
      add(m, [h('h2', { text: 'Edit ' + c.code }), form]);
    });
  }

  // ================================================================ OFFER CODES
  function promoStatus(p, now) {
    if (p.revoked) return { label: 'Stopped', kind: 'bad' };
    if (p.use_by <= now) return { label: 'Ended', kind: 'bad' };
    if (p.uses >= p.max_uses) return { label: 'Full', kind: 'warn' };
    return { label: 'Active', kind: 'ok' };
  }
  function loadPromos() {
    var sec = clear($('#sec-promos'));
    sec.appendChild(sectionHead('Offer codes', 'One code that many people can use, for example a free trial.', loadPromos));
    var f = {
      client: input({ type: 'text', maxlength: '60', required: true, placeholder: 'e.g. Diwali free week' }),
      code: input({ type: 'text', maxlength: '6', placeholder: 'leave empty for a random one', style: 'text-transform:uppercase' }),
      days: input({ type: 'number', min: '1', max: '3660', value: '7' }),
      maxUses: input({ type: 'number', min: '1', max: '100000', value: '50' }),
      validDays: input({ type: 'number', min: '1', max: '366', value: '30' }),
      maxRuns: input({ type: 'number', min: '0', max: '100000', value: '0' }),
      maxGstins: input({ type: 'number', min: '0', max: '10000', value: '0' }),
      note: input({ type: 'text', maxlength: '200', placeholder: 'optional' })
    };
    var err = h('p', { class: 'msg msg-error', role: 'alert', hidden: true });
    var btn = h('button', { class: 'btn btn-brass', type: 'submit' }, [icon('plus-circle', true), 'Make offer code']);
    var result = h('div');
    var form = h('form', { id: 'newPromoForm', autocomplete: 'off' }, [
      h('div', { class: 'form-grid' }, [
        field('Offer name', f.client, null, 'wide'),
        field('Own code (optional)', f.code, '6 of ' + ALPHABET),
        field('Days of access', f.days, 'for each person'),
        field('How many people', f.maxUses),
        field('Valid for (days)', f.validDays, 'offer closes after this'),
        field('Max runs', f.maxRuns, '0 = no limit'),
        field('Max GSTINs', f.maxGstins, '0 = no limit'),
        field('Note', f.note, null, 'wide')
      ]),
      h('div', { class: 'form-actions' }, [btn, err])
    ]);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault(); err.hidden = true; banner('');
      btn.disabled = true;
      api('promos', { client: f.client.value, code: f.code.value, days: f.days.value, maxUses: f.maxUses.value, validDays: f.validDays.value, maxRuns: f.maxRuns.value, maxGstins: f.maxGstins.value, note: f.note.value })
        .then(function (d) {
          btn.disabled = false;
          clear(result).appendChild(h('div', { class: 'card result' }, [
            h('div', { class: 'card-title' }, [h('h2', { text: 'Offer code ready: ' + d.client }), h('span', { class: 'muted', text: plural(d.maxUses, 'person') + ' can use it until ' + fmtDay(d.useBy) })]),
            h('div', { class: 'result-code' }, [
              h('span', { class: 'big', text: d.code }),
              h('div', { class: 'btns' }, [
                h('button', { class: 'btn btn-brass btn-sm', type: 'button', 'data-act': 'copy', onclick: function () { copyText(d.code, 'Code copied'); } }, [icon('copy', true), 'Copy']),
                h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'copy-wa', onclick: function () { copyText('Free access to GST Helper: use code ' + d.code + '. Open ' + SITE + ', click Make return files and enter the code. You get ' + d.days + ' days on one computer. Offer open until ' + fmtDay(d.useBy) + '.', 'WhatsApp message copied'); } }, [icon('whatsapp-logo', true), 'Copy WhatsApp message'])
              ])
            ])
          ]));
          f.client.value = ''; f.code.value = ''; f.note.value = '';
          loadPromoList();
        }, function (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; if (e.status === 401) fail(e); });
    });
    sec.appendChild(h('div', { class: 'card' }, [h('div', { class: 'card-title' }, h('h2', { text: 'New offer code' })), form]));
    sec.appendChild(result);
    state.promoList = h('div', { class: 'card' }, loadingBox());
    sec.appendChild(state.promoList);
    loadPromoList();
  }
  function loadPromoList() {
    api('promos').then(function (d) { state.promos = d.promos || []; if (state.section === 'promos') renderPromos(); }, function (e) { clear(state.promoList); fail(e); });
  }
  function renderPromos() {
    var card = clear(state.promoList), now = Date.now();
    function act(path, body, msg) { return api(path, body).then(function () { toast(msg); loadPromoList(); }, fail); }
    card.appendChild(h('div', { class: 'card-title' }, [h('h2', { text: 'All offer codes' }), h('span', { class: 'count', text: state.promos.length + ' offers' })]));
    if (!state.promos.length) { card.appendChild(h('p', { class: 'empty', text: 'No offer codes yet.' })); return; }
    card.appendChild(table([
      { label: 'Code', render: function (p) { return h('span', { class: 'mono', text: p.code }); } },
      { label: 'Offer', nw: false, render: function (p) { return [h('b', { text: p.client }), p.note ? h('span', { class: 'sub', text: p.note }) : null]; } },
      { label: 'Status', render: function (p) { var s = promoStatus(p, now); return pill(s.label, s.kind); } },
      { label: 'Used', num: true, render: function (p) { return fmtNum(p.uses) + ' of ' + fmtNum(p.max_uses); } },
      { label: 'Access', render: function (p) { return p.days + ' days' + (p.max_runs ? ', ' + plural(p.max_runs, 'run') : '') + (p.max_gstins ? ', ' + plural(p.max_gstins, 'GSTIN') : ''); } },
      { label: 'Open until', render: function (p) { return fmtDay(p.use_by); } },
      { label: 'Created', render: function (p) { return fmtDay(p.created_at); } },
      {
        label: 'Actions', nw: false, render: function (p) {
          return h('div', { class: 'acts', style: 'min-width:200px' }, [
            p.revoked
              ? h('button', { class: 'xs xs-brass', type: 'button', 'data-act': 'restart', onclick: function () { act('promo-revoke', { code: p.code, undo: true }, p.code + ' restarted'); } }, [icon('play', true), 'Restart'])
              : h('button', { class: 'xs', type: 'button', 'data-act': 'stop', onclick: function () { act('promo-revoke', { code: p.code }, p.code + ' stopped'); } }, [icon('stop', true), 'Stop']),
            h('button', { class: 'xs', type: 'button', 'data-act': 'copy', onclick: function () { copyText(p.code, 'Code copied'); } }, [icon('copy', true), 'Copy']),
            h('button', { class: 'xs xs-danger', type: 'button', 'data-act': 'delete', onclick: function () {
              confirmBox('Delete offer ' + p.code + '?', 'The offer code stops working. People who already used it keep their access.', 'Delete', true)
                .then(function (y) { if (y) act('promo-delete', { code: p.code }, p.code + ' deleted'); });
            } }, [icon('trash', true), 'Delete'])
          ]);
        }
      }
    ], state.promos));
  }

  // ================================================================ RUNS
  function loadRuns() {
    var sec = clear($('#sec-runs'));
    sec.appendChild(sectionHead('Runs', 'Every time a client made return files. Newest first.', function () { loadRuns(); }));
    var card = h('div', { class: 'card' }, loadingBox()); sec.appendChild(card);
    state.runCard = card;
    api('runs?' + (state.runCode ? 'code=' + encodeURIComponent(state.runCode)
      : state.runEmail ? 'email=' + encodeURIComponent(state.runEmail) : 'limit=500')).then(function (d) {
      state.runs = d.runs || []; if (state.section === 'runs') renderRuns();
    }, function (e) { clear(card); fail(e); });
  }
  function runStatus(s) {
    return s === 'ok' ? { l: 'Ok', k: 'ok' } : s === 'failed' ? { l: 'Failed', k: 'bad' } : s === 'blocked' ? { l: 'Blocked', k: 'bad' } : { l: 'Not finished', k: 'warn' };
  }
  function visibleRuns() {
    var q = state.runSearch.trim().toLowerCase();
    return state.runs.filter(function (r) { return !q || [r.client, r.code, r.gstin, r.user_name, r.user_email].join(' ').toLowerCase().indexOf(q) >= 0; });
  }
  function renderRuns() {
    var card = clear(state.runCard);
    var search = input({ type: 'search', placeholder: 'Client, user, code or GSTIN', value: state.runSearch, 'aria-label': 'Search runs', id: 'runSearch' });
    var count = h('span', { class: 'count' });
    var holder = h('div');
    var spacer = h('div', { class: 'spacer' });
    if (state.runCode) {
      spacer.appendChild(h('span', { class: 'chip-filter' }, [
        'Code ' + state.runCode,
        h('button', { type: 'button', 'aria-label': 'Show runs of all codes', 'data-act': 'clear-code', text: '×', onclick: function () { state.runCode = ''; loadRuns(); } })
      ]));
    }
    if (state.runEmail) {
      spacer.appendChild(h('span', { class: 'chip-filter' }, [
        'User ' + state.runEmail,
        h('button', { type: 'button', 'aria-label': 'Show runs of all users', 'data-act': 'clear-email', text: '×', onclick: function () { state.runEmail = ''; loadRuns(); } })
      ]));
    }
    spacer.appendChild(count);
    spacer.appendChild(h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'csv', onclick: function () {
      var rows = visibleRuns().map(function (r) {
        return [isoIST(r.ts), r.client, r.code, r.user_name, r.user_email, r.period, r.gstin, r.status, r.files_count, r.taxable, r.tax, r.warnings, r.errors, r.duration_ms ? Math.round(r.duration_ms / 100) / 10 : '', r.country, r.error_text];
      });
      csvDownload('gst-helper-runs.csv', ['Time (IST)', 'Client', 'Code', 'User', 'Email', 'Period', 'GSTIN', 'Status', 'Files', 'Taxable', 'Tax', 'Warnings', 'Errors', 'Seconds', 'Country', 'Error'], rows);
    } }, [icon('download-simple', true), 'Download CSV']));
    card.appendChild(h('div', { class: 'card-title' }, h('h2', { text: 'Run log' })));
    card.appendChild(h('div', { class: 'toolbar' }, [field('Search', search), spacer]));
    card.appendChild(holder);
    function draw() {
      var rows = visibleRuns();
      count.textContent = rows.length + ' runs';
      clear(holder);
      if (!state.runs.length) { holder.appendChild(h('p', { class: 'empty', text: state.runCode ? 'No runs yet for this code.' : state.runEmail ? 'No runs yet for this user.' : 'No runs yet' })); return; }
      if (!rows.length) { holder.appendChild(h('p', { class: 'empty', text: 'No runs match.' })); return; }
      holder.appendChild(table([
        { label: 'Time', render: function (r) { return fmtTime(r.ts); } },
        { label: 'Client', render: function (r) { return [h('b', { text: r.client || '-' }), h('span', { class: 'sub mono', text: r.code || '' })]; } },
        { label: 'User', render: function (r) { return r.user_email ? [h('b', { text: r.user_name || '-' }), h('span', { class: 'sub', text: r.user_email })] : '-'; } },
        { label: 'Period', render: function (r) { return period(r.period); } },
        { label: 'GSTIN', render: function (r) { return r.gstin || '-'; } },
        { label: 'Status', render: function (r) { var s = runStatus(r.status); return pill(s.l, s.k); } },
        { label: 'Files', num: true, render: function (r) { return r.files_count == null ? '-' : fmtNum(r.files_count); } },
        { label: 'Taxable', num: true, render: function (r) { return r.taxable == null ? '-' : money(r.taxable, true); } },
        { label: 'Tax', num: true, render: function (r) { return r.tax == null ? '-' : money(r.tax, true); } },
        { label: 'Warn / errors', num: true, render: function (r) { return r.status === 'started' ? '-' : (r.warnings || 0) + ' / ' + (r.errors || 0); } },
        { label: 'Time taken', num: true, render: function (r) { return dur(r.duration_ms); } },
        { label: 'Country', render: function (r) { return r.country || '-'; } }
      ], rows, { detail: runDetail, rowId: function (r) { return 'run' + r.id; } }));
    }
    search.addEventListener('input', function () { state.runSearch = search.value; draw(); });
    draw();
  }
  function runDetail(r) {
    var files = jsonArr(r.files), plats = jsonArr(r.platforms), notes = jsonArr(r.notes);
    var blocks = [];
    if (r.error_text) blocks.push(h('div', null, [h('h3', { text: 'Error' }), h('p', { class: 'errtext', text: r.error_text })]));
    blocks.push(h('div', null, [h('h3', { text: 'Files (' + files.length + ')' }),
      files.length ? h('div', { class: 'table-wrap' }, h('table', null, [
        h('thead', null, h('tr', null, ['File', 'Platform', 'Kind', 'Status', 'Size'].map(function (x, i) { return h('th', { class: i === 4 ? 'num' : '', text: x }); }))),
        h('tbody', null, files.map(function (x) {
          return h('tr', null, [h('td', { text: String(x.name || '-') }), h('td', { text: String(x.platform || '-') }), h('td', { text: String(x.kind || '-') }), h('td', { text: String(x.status || '-') }),
            h('td', { class: 'num', text: x.size == null ? '-' : (x.size >= 1048576 ? (x.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(x.size / 1024)) + ' KB') })]);
        }))
      ])) : h('p', { class: 'muted', text: 'No file list saved.' })]));
    blocks.push(h('div', null, [h('h3', { text: 'Platforms' }),
      plats.length ? h('div', { class: 'table-wrap' }, h('table', null, [
        h('thead', null, h('tr', null, ['Platform', 'Status', 'Records', 'Taxable', 'Tax'].map(function (x, i) { return h('th', { class: i > 1 ? 'num' : '', text: x }); }))),
        h('tbody', null, plats.map(function (x) {
          return h('tr', null, [h('td', { text: String(x.name || '-') }), h('td', { text: String(x.status || '-') }), h('td', { class: 'num', text: x.records == null ? '-' : fmtNum(x.records) }),
            h('td', { class: 'num', text: x.taxable == null ? '-' : money(x.taxable, true) }), h('td', { class: 'num', text: x.tax == null ? '-' : money(x.tax, true) })]);
        }))
      ])) : h('p', { class: 'muted', text: 'No platform details saved.' })]));
    blocks.push(h('div', null, [h('h3', { text: 'Notes' }),
      notes.length ? h('ul', null, notes.map(function (n) { return h('li', { text: String(n) }); })) : h('p', { class: 'muted', text: 'No notes.' })]));
    return h('div', { class: 'detail-grid' }, blocks);
  }

  // ================================================================ VISITORS
  function loadVisits() {
    var sec = clear($('#sec-visits'));
    sec.appendChild(sectionHead('Visitors', 'Page visits to the site. Newest first.', loadVisits));
    var card = h('div', { class: 'card' }, loadingBox()); sec.appendChild(card);
    api('visits?limit=1000').then(function (d) {
      state.visits = d.visits || [];
      if (state.section !== 'visits') return;
      clear(card);
      var search = input({ type: 'search', placeholder: 'Visitor, code, page, referrer, country', value: state.visitSearch, 'aria-label': 'Search visitors', id: 'visitSearch' });
      var count = h('span', { class: 'count' });
      var holder = h('div');
      function vis() {
        var q = state.visitSearch.trim().toLowerCase();
        return state.visits.filter(function (v) { return !q || [v.vid, v.code, v.page, v.ref, v.country, v.city, shortUA(v.ua)].join(' ').toLowerCase().indexOf(q) >= 0; });
      }
      card.appendChild(h('div', { class: 'card-title' }, h('h2', { text: 'Visit log' })));
      card.appendChild(h('div', { class: 'toolbar' }, [field('Search', search), h('div', { class: 'spacer' }, [count,
        h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'csv', onclick: function () {
          csvDownload('gst-helper-visitors.csv', ['Time (IST)', 'Visitor', 'Code', 'Page', 'Referrer', 'Country', 'City', 'Device'],
            vis().map(function (v) { return [isoIST(v.ts), v.vid, v.code, v.page, v.ref, v.country, v.city, shortUA(v.ua)]; }));
        } }, [icon('download-simple', true), 'Download CSV'])])]));
      card.appendChild(holder);
      function draw() {
        var rows = vis(); count.textContent = rows.length + ' visits'; clear(holder);
        if (!state.visits.length) { holder.appendChild(h('p', { class: 'empty', text: 'No visits yet' })); return; }
        if (!rows.length) { holder.appendChild(h('p', { class: 'empty', text: 'No visits match.' })); return; }
        holder.appendChild(table([
          { label: 'Time', render: function (v) { return fmtTime(v.ts); } },
          { label: 'Visitor', render: function (v) { return v.vid ? h('span', { class: 'mono', title: v.vid, text: v.vid.slice(0, 8) }) : '-'; } },
          { label: 'Code', render: function (v) { return v.code ? h('span', { class: 'mono', text: v.code }) : '-'; } },
          { label: 'Page', render: function (v) { return v.page || '/'; } },
          { label: 'Referrer', render: function (v) { return v.ref ? h('span', { class: 'trunc', title: v.ref, text: v.ref }) : '-'; } },
          { label: 'Where', render: function (v) { return v.country ? (v.city ? v.city + ', ' : '') + v.country : '-'; } },
          { label: 'Device', render: function (v) { return h('span', { title: v.ua || '', text: shortUA(v.ua) }); } }
        ], rows));
      }
      search.addEventListener('input', function () { state.visitSearch = search.value; draw(); });
      draw();
    }, function (e) { clear(card); fail(e); });
  }

  // ================================================================ USERS
  // People who typed their name + email once in the app (not verified), with what each one did.
  function loadUsers() {
    var sec = clear($('#sec-users'));
    sec.appendChild(sectionHead('Users', 'Everyone who entered a name and email in the app, and how much they use it. Most recent first.', loadUsers));
    var card = h('div', { class: 'card' }, loadingBox()); sec.appendChild(card);
    api('users').then(function (d) {
      state.users = d.users || [];
      if (state.section !== 'users') return;
      clear(card);
      var search = input({ type: 'search', placeholder: 'Name, email, code, client or GSTIN', value: state.userSearch, 'aria-label': 'Search users', id: 'userSearch' });
      var count = h('span', { class: 'count' });
      var holder = h('div');
      function list(s) { return String(s || '').split(',').filter(Boolean); }
      function vis() {
        var q = state.userSearch.trim().toLowerCase();
        return state.users.filter(function (u) { return !q || [u.name, u.email, u.codes, u.code, u.client, u.gstins, u.city, u.country].join(' ').toLowerCase().indexOf(q) >= 0; });
      }
      var total = state.users.length, active = state.users.filter(function (u) { return (u.runs_total || 0) > 0; }).length;
      var repeat = state.users.filter(function (u) { return (u.runs_ok || 0) > 1; }).length;
      card.appendChild(h('div', { class: 'card-title' }, h('h2', { text: 'User list' })));
      card.appendChild(h('p', { class: 'muted', text: plural(total, 'user') + ' · ' + active + ' made return files · ' + repeat + ' came back more than once' }));
      card.appendChild(h('div', { class: 'toolbar' }, [field('Search', search), h('div', { class: 'spacer' }, [count,
        h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'csv', onclick: function () {
          csvDownload('gst-helper-users.csv', ['Name', 'Email', 'Runs', 'Ok runs', 'Failed runs', 'GSTINs', 'Periods', 'Codes', 'Computers', 'Tax in ok runs', 'First seen (IST)', 'Last run (IST)', 'Last code', 'Client', 'City', 'Country'],
            vis().map(function (u) {
              return [u.name, u.email, u.runs_total || 0, u.runs_ok || 0, u.runs_failed || 0, list(u.gstins).join(' '), u.periods || 0, list(u.codes).join(' '),
                u.devices || 0, u.tax_ok || 0, isoIST(u.created_at), u.last_run ? isoIST(u.last_run) : '', u.code, u.client, u.city, u.country];
            }));
        } }, [icon('download-simple', true), 'Download CSV'])])]));
      card.appendChild(holder);
      function draw() {
        var rows = vis(); count.textContent = plural(rows.length, 'user'); clear(holder);
        if (!state.users.length) { holder.appendChild(h('p', { class: 'empty', text: 'No users yet. People are asked for their name and email the first time they unlock or make return files.' })); return; }
        if (!rows.length) { holder.appendChild(h('p', { class: 'empty', text: 'No users match.' })); return; }
        holder.appendChild(table([
          { label: 'User', render: function (u) { return [h('b', { text: u.name || '-' }), h('span', { class: 'sub', text: u.email })]; } },
          { label: 'Runs', num: true, render: function (u) { return fmtNum(u.runs_total || 0); } },
          { label: 'Ok / failed', num: true, render: function (u) { return (u.runs_ok || 0) + ' / ' + (u.runs_failed || 0); } },
          { label: 'GSTINs', num: true, render: function (u) { return fmtNum(u.gstins_n || 0); } },
          { label: 'Codes', render: function (u) { var c = list(u.codes); return c.length ? h('span', { class: 'mono', title: c.join(', '), text: c.slice(0, 3).join(', ') + (c.length > 3 ? ' +' + (c.length - 3) : '') }) : (u.code ? h('span', { class: 'mono', text: u.code }) : '-'); } },
          { label: 'Client', render: function (u) { return u.client || '-'; } },
          { label: 'Last run', render: function (u) { return u.last_run ? fmtTime(u.last_run) : pill('No runs yet', 'warn'); } },
          { label: 'First seen', render: function (u) { return fmtDay(u.created_at); } },
          { label: 'Where', render: function (u) { return u.country ? (u.city ? u.city + ', ' : '') + u.country : '-'; } }
        ], rows, { detail: userDetail, rowId: function (u) { return 'user' + u.email; } }));
      }
      function userDetail(u) {
        var facts = [
          ['Email', u.email], ['Runs', (u.runs_total || 0) + ' (' + (u.runs_ok || 0) + ' ok, ' + (u.runs_failed || 0) + ' failed)'],
          ['Return periods', fmtNum(u.periods || 0)], ['Computers', fmtNum(u.devices || 0)],
          ['Tax in ok runs', money(u.tax_ok || 0, true)], ['GSTINs', list(u.gstins).join(', ') || '-'],
          ['Codes used', list(u.codes).join(', ') || u.code || '-'],
          ['First seen', fmtTime(u.created_at)], ['First run', u.first_run ? fmtTime(u.first_run) : '-'], ['Last active', fmtTime(Math.max(u.last_seen || 0, u.last_run || 0))]
        ];
        return h('div', null, [
          h('dl', { class: 'facts' }, [].concat.apply([], facts.map(function (f) { return [h('dt', { text: f[0] }), h('dd', { text: String(f[1]) })]; }))),
          h('div', { class: 'row-actions' }, [
            h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'user-runs', onclick: function () { state.runEmail = u.email; state.runCode = ''; state.runSearch = ''; show('runs'); } }, [icon('play-circle', true), 'Show runs']),
            h('button', { class: 'btn btn-quiet btn-sm', type: 'button', 'data-act': 'copy-email', onclick: function () { copyText(u.email, 'Email copied'); } }, [icon('copy', true), 'Copy email']),
            h('button', { class: 'btn btn-danger btn-sm', type: 'button', 'data-act': 'user-delete', onclick: function () {
              confirmBox('Delete this user?', 'Removes ' + u.name + ' (' + u.email + ') from the user list. Their past runs stay in the run log with this name and email. They will be asked for their details again next time.', 'Delete', true).then(function (yes) {
                if (!yes) return;
                api('user-delete', { email: u.email }).then(function () { toast('User deleted'); loadUsers(); }, fail);
              });
            } }, [icon('trash', true), 'Delete'])
          ])
        ]);
      }
      search.addEventListener('input', function () { state.userSearch = search.value; draw(); });
      draw();
    }, function (e) { clear(card); fail(e); });
  }

  // ================================================================ SETTINGS
  function loadSettings() {
    var sec = clear($('#sec-settings'));
    sec.appendChild(sectionHead('Settings', 'What users see when they do not have an access code, and defaults for new codes.', loadSettings));
    var card = h('div', { class: 'card' }, loadingBox()); sec.appendChild(card);
    api('settings').then(function (d) {
      state.settings = d.settings;
      if (state.section !== 'settings') return;
      clear(card);
      var s = d.settings;
      var f = {
        contact_whatsapp: input({ type: 'text', inputmode: 'numeric', maxlength: '20', value: s.contact_whatsapp || '', placeholder: '917045305394' }),
        price_text: input({ type: 'text', maxlength: '300', value: s.price_text || '', placeholder: '₹499 per month' }),
        default_days: input({ type: 'number', min: '1', max: '3660', value: s.default_days || '30' }),
        contact_text: h('textarea', { rows: '3', maxlength: '300', placeholder: 'e.g. Message us on WhatsApp to buy an access code.' })
      };
      f.contact_text.value = s.contact_text || '';
      var saved = h('span', { class: 'msg msg-ok', role: 'status', hidden: true, text: 'Saved' });
      var err = h('p', { class: 'msg msg-error', role: 'alert', hidden: true });
      var btn = h('button', { class: 'btn btn-brass', type: 'submit' }, [icon('floppy-disk', true), 'Save settings']);
      var form = h('form', null, [
        h('div', { class: 'form-grid' }, [
          field('WhatsApp number for buying codes', f.contact_whatsapp, 'digits with country code, e.g. 917045305394', 'wide'),
          field('Price line', f.price_text, 'shown to users, e.g. ₹499 per month'),
          field('Default days for new codes', f.default_days),
          field('Message for users without a code', f.contact_text, 'up to 300 characters', 'wide')
        ]),
        h('div', { class: 'form-actions' }, [btn, saved, err])
      ]);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault(); saved.hidden = true; err.hidden = true; btn.disabled = true;
        api('settings', { contact_whatsapp: f.contact_whatsapp.value, contact_text: f.contact_text.value, price_text: f.price_text.value, default_days: f.default_days.value })
          .then(function (r) {
            btn.disabled = false; state.settings = r.settings;
            f.contact_whatsapp.value = r.settings.contact_whatsapp; f.default_days.value = r.settings.default_days;
            saved.hidden = false; toast('Settings saved');
          }, function (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; });
      });
      card.appendChild(h('div', { class: 'card-title' }, h('h2', { text: 'Buying and defaults' })));
      card.appendChild(form);
    }, function (e) { clear(card); fail(e); });
  }

  // ---------------------------------------------------------------- start
  function init() {
    buildNav();
    document.querySelectorAll('[data-theme-set]').forEach(function (b) { b.addEventListener('click', function () { setTheme(b.dataset.themeSet); }); });
    $('#mobileTheme').addEventListener('click', function () { setTheme(isDark() ? 'light' : 'dark'); });
    document.querySelectorAll('[data-signout]').forEach(function (b) { b.addEventListener('click', function () { signOut(''); }); });
    if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTheme);
    syncTheme();
    $('#loginForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var key = $('#keyInput').value.trim();
      if (!key) { showLogin('Enter the admin key.'); return; }
      $('#loginBtn').disabled = true; $('#loginError').hidden = true;
      tryLogin(key, $('#keepIn').checked);
    });
    var saved = getKey();
    if (saved) tryLogin(saved, !!(function () { try { return localStorage.getItem(KEY_NAME); } catch (e) { return ''; } })());
    else showLogin('');
  }
  init();
})();
