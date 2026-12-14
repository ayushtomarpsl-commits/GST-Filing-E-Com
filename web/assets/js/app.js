/* GST Helper - app UI. The GST engine runs in a Web Worker (gst-worker.js) with Pyodide.
   Reports never leave this browser. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var ALLOWED = /\.(csv|xlsx|xls|zip|json)$/i;
  var MAX_FILE = 200 * 1024 * 1024;   // per file
  var MAX_TOTAL = 600 * 1024 * 1024;  // whole selection (browser memory)

  /* ---------------- Theme ---------------- */
  var root = document.documentElement;
  function savedTheme() { try { return localStorage.getItem("gst-theme") || "system"; } catch (e) { return "system"; } }
  function applyTheme(t) {
    if (t === "light" || t === "dark") root.dataset.theme = t; else delete root.dataset.theme;
    try { localStorage.setItem("gst-theme", t); } catch (e) { /* private mode: theme still applies */ }
    document.querySelectorAll("[data-theme-set]").forEach(function (b) {
      b.setAttribute("aria-checked", String(b.dataset.themeSet === t));
    });
    var dark = t === "dark" || (t === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    var mi = $("mobileTheme"); if (mi) mi.querySelector("i").className = "ph-bold " + (dark ? "ph-sun" : "ph-moon");
  }
  applyTheme(savedTheme());
  document.querySelectorAll("[data-theme-set]").forEach(function (b) {
    b.addEventListener("click", function () { applyTheme(b.dataset.themeSet); });
  });
  $("mobileTheme").addEventListener("click", function () {
    var dark = root.dataset.theme === "dark" || (!root.dataset.theme && window.matchMedia("(prefers-color-scheme: dark)").matches);
    applyTheme(dark ? "light" : "dark");
  });

  /* ---------------- Views ---------------- */
  var views = { upload: $("viewUpload"), working: $("viewWorking"), results: $("viewResults") };
  function show(name) {
    Object.keys(views).forEach(function (k) { views[k].hidden = k !== name; });
    document.querySelectorAll(".side-link[data-view]").forEach(function (b) { b.classList.toggle("is-active", b.dataset.view === name); });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  document.querySelectorAll("[data-view]").forEach(function (b) {
    b.addEventListener("click", function () { if (!b.disabled) show(b.dataset.view); });
  });

  /* ---------------- Access code (licence) ----------------
     The server checks the code; the engine files are only served with a valid licence cookie.
     Each run is started and finished on the server, which keeps a short summary (never the files). */
  function store(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  var deviceId = load("gst-device");
  if (!deviceId || !/^[A-Za-z0-9-]{16,64}$/.test(deviceId)) {
    var abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", rnd = new Uint8Array(24);
    crypto.getRandomValues(rnd);
    deviceId = Array.prototype.map.call(rnd, function (b) { return abc[b % abc.length]; }).join("");
    store("gst-device", deviceId);
  }
  var licence = null;          // info from the server: code, client, daysLeft, runsLeft, maxGstins, gstins...

  function api(path, body) {
    return fetch("api/" + path, {
      method: body ? "POST" : "GET", credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: "The server sent an unexpected answer. Please try again." }; }); });
  }
  function accessMsg(text, isError) {
    var m = $("accessMsg"); m.textContent = text; m.classList.toggle("is-error", !!isError);
  }
  function lock(text, isError) {
    licence = null; store("gst-token", null);
    $("accessForm").hidden = false; $("accessOn").hidden = true;
    $("accessKicker").textContent = "Access code"; $("accessIcon").className = "ph ph-key";
    $("engineCard").classList.remove("is-ready", "is-error");
    accessMsg(text || "Enter the code you got to make return files.", isError);
    updateRun();
  }
  /* One-time profile: name + email typed once (no password, no email check), so the admin can see who
     uses the app. Kept in localStorage "gst-profile", saved on the server and sent with every run. */
  var profileThen = null;
  function getProfile() {
    try { var p = JSON.parse(load("gst-profile") || "null"); return p && p.name && p.email ? p : null; } catch (e) { return null; }
  }
  function showProfileLine() {
    var p = getProfile(); $("licUser").hidden = !p;
    if (p) { $("licUserText").textContent = p.name + " · " + p.email; $("licUserText").title = p.name + " · " + p.email; }
  }
  function pfMsg(text, isError) { var m = $("pfMsg"); m.textContent = text || ""; m.classList.toggle("is-error", !!isError); }
  function askProfile(then, msg) {
    var dlg = $("profileDlg"), p = getProfile() || {};
    profileThen = then || null;
    $("pfName").value = p.name || ""; $("pfEmail").value = p.email || "";
    pfMsg(msg || "", !!msg);
    if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
    setTimeout(function () { (p.name ? $("pfEmail") : $("pfName")).focus(); }, 0);
  }
  function closeProfile() {
    var dlg = $("profileDlg"); profileThen = null;
    if (dlg.open) { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); }
  }
  $("profileDlg").addEventListener("cancel", function () { profileThen = null; });
  $("pfCancel").addEventListener("click", closeProfile);
  $("licUserEdit").addEventListener("click", function () { askProfile(null); });
  $("profileForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("pfName").value.trim().replace(/\s+/g, " "), email = $("pfEmail").value.trim().toLowerCase();
    if (name.length < 2) { pfMsg("Enter your name.", true); $("pfName").focus(); return; }
    if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email)) { pfMsg("Enter a valid email address, like name@gmail.com.", true); $("pfEmail").focus(); return; }
    var save = $("pfSave"); save.disabled = true; pfMsg("Saving…");
    api("profile", { token: load("gst-token"), deviceId: deviceId, profile: { name: name, email: email } }).then(function (j) {
      save.disabled = false;
      if (!j.ok) {
        if (lostAccess(j)) { closeProfile(); return; }
        pfMsg(j.error || "Could not save. Please try again.", true); return;
      }
      store("gst-profile", JSON.stringify({ name: j.name, email: j.email }));
      showProfileLine();
      var then = profileThen; closeProfile();
      if (then) then();
    }).catch(function () { save.disabled = false; pfMsg("Could not reach the server. Check your internet and try again.", true); });
  });

  function showLicence(info) {
    licence = info;
    showProfileLine();
    if (info.token) store("gst-token", info.token);
    $("accessForm").hidden = true; $("accessOn").hidden = false;
    $("accessKicker").textContent = "Access"; $("accessIcon").className = "ph ph-check-circle";
    $("licClient").textContent = info.client || "";
    var left = info.daysLeft + " day" + (info.daysLeft === 1 ? "" : "s") + " left";
    if (info.runsLeft != null) left += " · " + info.runsLeft + " run" + (info.runsLeft === 1 ? "" : "s") + " left";
    $("licLeft").textContent = left;
    $("licLeft").title = "Code " + info.code + (info.maxGstins ? " · up to " + info.maxGstins + " GSTIN" + (info.maxGstins === 1 ? "" : "s") : "");
    updateRun();
  }
  function lostAccess(j) {
    // The server said this licence can no longer be used (blocked, ended, other computer...).
    if (j && /invalid|revoked|expired|other_device/.test(j.reason || "")) { lock(j.error, true); return true; }
    return false;
  }

  // Contact details for buying a code, set in the admin panel.
  api("config").then(function (c) {
    if (!c || !c.ok) return;
    if (c.contactWhatsapp) {
      var msg = c.contactText || "Hi, I want a GST Helper access code.";
      $("buyLink").href = "https://wa.me/" + c.contactWhatsapp + "?text=" + encodeURIComponent(msg);
      $("accessBuy").hidden = false;
    }
    if (c.priceText) $("priceText").textContent = c.priceText;
  }).catch(function () { /* offline: the form still works when the server is back */ });

  // Count this visit (one row per visitor and page every 10 minutes).
  var refHost = ""; try { refHost = document.referrer ? new URL(document.referrer).host : ""; } catch (e) { refHost = ""; }
  if (refHost === location.host) refHost = "";
  api("visit", { vid: deviceId, page: location.pathname || "/", ref: refHost }).catch(function () {});

  // A saved licence: check it, then start the engine.
  if (load("gst-token")) {
    accessMsg("Checking your access…");
    api("check", { token: load("gst-token"), deviceId: deviceId }).then(function (j) {
      if (j.ok) { showLicence(j); startEngine(); } else lock(j.error, true);
    }).catch(function () { lock("Could not reach the server. Check your internet and reload the page.", true); });
  }

  $("accessCode").addEventListener("input", function () { this.value = this.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6); });
  $("accessForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var code = $("accessCode").value.trim();
    if (code.length !== 6) { accessMsg("The code has 6 letters and numbers, like ABC234.", true); $("accessCode").focus(); return; }
    $("accessBtn").disabled = true; accessMsg("Checking the code…");
    api("activate", { code: code, deviceId: deviceId }).then(function (j) {
      $("accessBtn").disabled = false;
      if (!j.ok) { accessMsg(j.error || "That code did not work.", true); return; }
      $("accessCode").value = "";
      showLicence(j); startEngine();
      if (!getProfile()) askProfile(null);
    }).catch(function () { $("accessBtn").disabled = false; accessMsg("Could not reach the server. Check your internet and try again.", true); });
  });

  /* ---------------- Engine (Web Worker) ---------------- */
  var engineReady = false, engineFailed = false;
  var worker = null;
  var pending = null;

  function setEngine(state, label, pct) {
    $("engineState").textContent = state;
    $("engineLabel").textContent = label;
    if (pct != null) $("engineMeter").style.width = Math.max(0, Math.min(100, pct)) + "%";
  }
  function startEngine() {
    if (worker) return;
    setEngine("Loading", "Preparing the GST engine in your browser…", 3);
    worker = new Worker("assets/js/gst-worker.js");
    worker.onmessage = function (ev) {
      var m = ev.data || {};
      if (m.type === "progress") {
        if (m.stage === "processing") { $("workLabel").textContent = m.label || "Working…"; $("workMeter").style.width = (m.pct || 0) + "%"; }
        else if (!engineReady) setEngine("Loading", m.label || "Loading…", m.pct);
      } else if (m.type === "ready") {
        engineReady = true;
        $("engineCard").classList.add("is-ready");
        setEngine("Ready", "The GST engine is running inside this browser.", 100);
        updateRun();
      } else if (m.type === "result") {
        pending = null;
        handleResult(m.result || {});
      } else if (m.type === "error") {
        if (pending && m.id === pending) {
          pending = null;
          finishRun({ ok: false, errorText: m.message || "Engine error" });
          show("upload");
          showError(m.message || "Something went wrong while processing. Please try again.");
        } else {
          engineFailed = true;
          $("engineCard").classList.add("is-error");
          setEngine("Not loaded", m.message || "Could not load the GST engine. Check your internet connection and reload the page.", 0);
          if (pending) { pending = null; show("upload"); showError("The GST engine could not load. Reload the page and try again."); }
          updateRun();
        }
      }
    };
    worker.onerror = function () {
      engineFailed = true;
      $("engineCard").classList.add("is-error");
      setEngine("Not loaded", "Your browser could not start the GST engine. Please use a recent Chrome, Edge or Firefox.", 0);
    };
    worker.postMessage({ type: "init" });
  }

  /* ---------------- Run log (summary only, never the files) ---------------- */
  var run = null;   // { id, started, sizes }
  function finishRun(summary) {
    if (!run) return Promise.resolve(null);
    var r = run; run = null;
    summary.durationMs = Date.now() - r.started;
    return api("run/finish", { token: load("gst-token"), deviceId: deviceId, runId: r.id, summary: summary })
      .then(function (j) {
        if (j && j.code) showLicence(Object.assign({}, licence || {}, j));
        return j;
      })
      .catch(function () { return null; });   // never block the user because the log could not be saved
  }
  function runSummary(r) {
    var entries = (r.scan && r.scan.entries) || [];
    var notes = r.guidance || [];
    var t = r.totals || {};
    return {
      ok: true, period: (r.frequency === "quarterly" ? "Q" : "") + (r.period || ""), gstin: r.seller_gstin || "",
      filesCount: entries.length,
      files: entries.map(function (e) { return { name: String(e.name || "").slice(-120), size: (run && run.sizes[e.name]) || null, platform: e.platform || "", kind: e.kind || "", status: e.status || "" }; }),
      platforms: (r.platforms || []).map(function (p) { return { name: p.name, status: p.status, records: p.records, taxable: p.taxable, tax: p.tax }; }),
      notes: notes.map(function (g) { return (g.level || "info") + ": " + (g.title || ""); }),
      totals: { taxable: t.taxable, tax: t.tax, igst: t.igst, cgstSgst: (Number(t.cgst) || 0) + (Number(t.sgst) || 0), cess: t.cess },
      errors: notes.filter(function (g) { return g.level === "error"; }).length,
      warnings: notes.filter(function (g) { return g.level === "warning"; }).length
    };
  }

  /* ---------------- File selection ---------------- */
  var picked = [];   // File objects with .relPath

  function fmtSize(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB"; }
  function showError(msg) { var e = $("uploadError"); e.textContent = msg; e.hidden = false; }
  function clearError() { $("uploadError").hidden = true; }

  function setPicked(files) {
    clearError();
    var kept = [], skipped = 0, total = 0, tooBig = 0;
    files.forEach(function (f) {
      if (!ALLOWED.test(f.name)) { skipped++; return; }
      if (f.size >= MAX_FILE) { tooBig++; return; }
      kept.push(f); total += f.size;
    });
    picked = kept;
    var sum = $("pickedSummary");
    sum.className = "picked-summary";
    if (!files.length) { $("picked").hidden = true; updateRun(); return; }
    if (!kept.length) {
      sum.className += " is-error";
      sum.textContent = "No report files found here. I need .csv, .xlsx, .xls, .zip or .json files.";
    } else {
      var t = kept.length + " report file" + (kept.length === 1 ? "" : "s") + " ready (" + fmtSize(total) + ").";
      if (skipped) t += " " + skipped + " other file" + (skipped === 1 ? "" : "s") + " skipped (PDFs and images are not needed).";
      if (tooBig) t += " " + tooBig + " file" + (tooBig === 1 ? " is" : "s are") + " over 200 MB and left out.";
      sum.textContent = t;
    }
    if (total > MAX_TOTAL) {
      picked = [];
      sum.className += " is-error";
      sum.textContent = "These files add up to " + fmtSize(total) + ". That is too much for the browser. Remove videos, photos or backups from the folder and try again.";
    }
    var list = $("pickedList"); list.innerHTML = "";
    kept.forEach(function (f) { var li = document.createElement("li"); li.textContent = (f.relPath || f.name) + "  ·  " + fmtSize(f.size); list.appendChild(li); });
    $("picked").hidden = false;
    $("selCount").textContent = kept.length ? kept.length + " file" + (kept.length === 1 ? "" : "s") + ", " + fmtSize(total) : "No files yet";
    updateRun();
  }
  function updateRun() {
    var btn = $("runBtn");
    btn.disabled = !picked.length || engineFailed;
    btn.title = !picked.length ? "Choose your reports first" : (!licence ? "Enter your access code first" : (!engineReady ? "Starts as soon as the engine is ready" : ""));
  }

  function fromInput(input) {
    return Array.prototype.map.call(input.files || [], function (f) { f.relPath = f.webkitRelativePath || f.name; return f; });
  }
  $("pickFolder").addEventListener("click", function () { $("folderInput").click(); });
  $("pickFiles").addEventListener("click", function () { $("filesInput").click(); });
  $("folderInput").addEventListener("change", function () { setPicked(fromInput(this)); this.value = ""; });
  $("filesInput").addEventListener("change", function () { setPicked(fromInput(this)); this.value = ""; });
  $("clearPicked").addEventListener("click", function () { setPicked([]); $("selCount").textContent = "No files yet"; });

  // Drag and drop, including whole folders
  var drop = $("dropZone");
  ["dragenter", "dragover"].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add("is-over"); }); });
  ["dragleave", "drop"].forEach(function (t) { drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove("is-over"); }); });
  drop.addEventListener("drop", function (e) {
    var items = e.dataTransfer && e.dataTransfer.items;
    if (items && items.length && items[0].webkitGetAsEntry) {
      var entries = Array.prototype.map.call(items, function (i) { return i.webkitGetAsEntry(); }).filter(Boolean);
      readEntries(entries, "").then(setPicked);
    } else {
      setPicked(Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []).map(function (f) { f.relPath = f.name; return f; }));
    }
  });
  function readEntries(entries, prefix) {
    return Promise.all(entries.map(function (entry) {
      if (entry.isFile) {
        return new Promise(function (res) { entry.file(function (f) { f.relPath = prefix + f.name; res([f]); }, function () { res([]); }); });
      }
      if (entry.isDirectory) {
        return new Promise(function (res) {
          var reader = entry.createReader(), all = [];
          (function more() {
            reader.readEntries(function (batch) {
              if (!batch.length) { readEntries(all, prefix + entry.name + "/").then(res); return; }
              all = all.concat(Array.prototype.slice.call(batch)); more();
            }, function () { res([]); });
          })();
        });
      }
      return Promise.resolve([]);
    })).then(function (lists) { return [].concat.apply([], lists); });
  }

  /* ---------------- Run ---------------- */
  var period = $("period");
  period.addEventListener("input", function () { period.value = period.value.replace(/\D/g, "").slice(0, 6); });

  /* Return period: Monthly (MMYYYY, typing still works) or Quarterly (QRMP).
     Quarterly keeps the quarter's last month (e.g. 062026 = Apr-Jun 2026) and
     sends "Q" + that month to the engine ("Q" alone = auto-detect). */
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var freq = load("gst-freq") === "quarterly" ? "quarterly" : "monthly";
  var qEnd = "";   // quarter's last month MMYYYY, "" = auto-detect
  function quarterText(end) {
    var m = +end.slice(0, 2), y = +end.slice(2), fy = m >= 4 ? y : y - 1;
    return MONTHS[m - 3] + "–" + MONTHS[m - 1] + " " + y + " (Q" + ({ 6: 1, 9: 2, 12: 3, 3: 4 })[m] + " FY " + fy + "-" + String(fy + 1).slice(2) + ")";
  }
  function periodRequest() { return freq === "quarterly" ? "Q" + qEnd : period.value.trim(); }
  var periodUI = (function () {
    var btn = $("periodBtn"), pop = $("periodPop"), grid = $("ppGrid"), yearEl = $("ppYear");
    var prev = $("ppPrev"), next = $("ppNext"), qBtn = $("periodQ");
    if (!btn || !pop) return { refresh: function () {} };
    var FIRST_YEAR = 2017; // GST started in July 2017
    var now = new Date(), thisYear = now.getFullYear(), thisMonth = now.getMonth() + 1;
    var shownYear = thisYear;
    function current() {
      var v = freq === "quarterly" ? qEnd : period.value;
      return /^(0[1-9]|1[0-2])20\d{2}$/.test(v) ? { m: +v.slice(0, 2), y: +v.slice(2) } : null;
    }
    function pad(m) { return (m < 10 ? "0" : "") + m; }
    function draw() {
      var cur = current(), q = freq === "quarterly";
      yearEl.textContent = String(shownYear);
      prev.disabled = shownYear <= FIRST_YEAR;
      next.disabled = shownYear >= thisYear;
      grid.textContent = "";
      grid.classList.toggle("is-q", q);
      var items = q ? [3, 6, 9, 12] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      items.forEach(function (m) {
        var first = q ? m - 2 : m;   // first month of the quarter
        var name = q ? MONTHS[m - 3] + "–" + MONTHS[m - 1] : MONTHS[m - 1];
        var b = el("button", "pp-month", name);
        b.type = "button";
        b.dataset.m = String(m);
        b.setAttribute("aria-label", q ? quarterText(pad(m) + shownYear) : name + " " + shownYear);
        var future = shownYear > thisYear || (shownYear === thisYear && first > thisMonth);
        var beforeGst = shownYear === FIRST_YEAR && m < 7;
        b.disabled = future || beforeGst;
        b.setAttribute("aria-pressed", cur && cur.y === shownYear && cur.m === m ? "true" : "false");
        var today = q ? thisMonth >= first && thisMonth <= m : m === thisMonth;
        if (shownYear === thisYear && today) b.classList.add("is-today");
        grid.appendChild(b);
      });
      $("ppLast").textContent = q ? "Last quarter" : "Last month";
    }
    function refresh() {
      var q = freq === "quarterly";
      [].forEach.call(document.querySelectorAll(".freq [data-freq]"), function (b) { b.setAttribute("aria-checked", b.dataset.freq === freq ? "true" : "false"); });
      period.hidden = q; qBtn.hidden = !q;
      qBtn.textContent = qEnd ? quarterText(qEnd) : "Auto-detect quarter";
      qBtn.classList.toggle("is-auto", !qEnd);
      $("periodLabel").textContent = q ? "Quarter (QRMP)" : "Return period";
      $("periodLabel").setAttribute("for", q ? "periodQ" : "period");
      var label = q ? "Pick the quarter" : "Pick the return month";
      btn.setAttribute("aria-label", label); pop.setAttribute("aria-label", label);
      var lead = $("uploadLead");
      if (lead) lead.textContent = q
        ? "Pick the folder with the marketplace reports for all three months of the quarter (one report per month), plus the quarterly GSTR-2B. I add the months together and build one quarterly GSTR-1 and GSTR-3B."
        : "Pick the folder with this month's marketplace reports. I find every file, check it and build the GST portal files.";
      if (!pop.hidden) draw();
    }
    function open() {
      var cur = current();
      shownYear = cur ? cur.y : thisYear;
      if (shownYear < FIRST_YEAR || shownYear > thisYear) shownYear = thisYear;
      draw();
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      var focusBtn = grid.querySelector('[aria-pressed="true"]') || grid.querySelector(".is-today") || grid.querySelector(".pp-month:not(:disabled)");
      if (focusBtn) focusBtn.focus();
    }
    function close(back) {
      if (pop.hidden) return;
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (back) (freq === "quarterly" ? qBtn : btn).focus();
    }
    function setPeriod(v) {
      if (freq === "quarterly") { qEnd = v; refresh(); }
      else { period.value = v; period.dispatchEvent(new Event("input", { bubbles: true })); }
      close(true);
    }
    function toggle() { if (pop.hidden) open(); else close(true); }
    btn.addEventListener("click", toggle);
    qBtn.addEventListener("click", toggle);
    [].forEach.call(document.querySelectorAll(".freq [data-freq]"), function (b) {
      b.addEventListener("click", function () {
        if (freq === b.dataset.freq) return;
        var cur = current();
        freq = b.dataset.freq; store("gst-freq", freq);
        // Carry the chosen month across: a month picks its quarter, a quarter its last month.
        if (cur && freq === "quarterly") qEnd = pad(Math.ceil(cur.m / 3) * 3) + cur.y;
        else if (cur) period.value = pad(cur.m) + cur.y;
        refresh();
      });
    });
    prev.addEventListener("click", function () { if (shownYear > FIRST_YEAR) { shownYear--; draw(); } });
    next.addEventListener("click", function () { if (shownYear < thisYear) { shownYear++; draw(); } });
    grid.addEventListener("click", function (e) {
      var b = e.target.closest(".pp-month");
      if (b && !b.disabled) setPeriod(pad(+b.dataset.m) + shownYear);
    });
    $("ppLast").addEventListener("click", function () {
      var m, y = thisYear;
      if (freq === "quarterly") { m = Math.ceil(thisMonth / 3) * 3 - 3; if (m < 3) { m = 12; y--; } }
      else { m = thisMonth - 1; if (m < 1) { m = 12; y--; } }
      setPeriod(pad(m) + y);
    });
    $("ppAuto").addEventListener("click", function () { setPeriod(""); });
    pop.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); close(true); return; }
      var b = e.target.closest && e.target.closest(".pp-month");
      if (!b) return;
      var cols = freq === "quarterly" ? 2 : 3;
      var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
      if (!step) return;
      e.preventDefault();
      var all = [].slice.call(grid.querySelectorAll(".pp-month"));
      var i = all.indexOf(b) + step;
      while (i >= 0 && i < all.length && all[i].disabled) i += step > 0 ? 1 : -1;
      if (all[i]) all[i].focus();
    });
    document.addEventListener("click", function (e) {
      if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target) && !qBtn.contains(e.target)) close(false);
    });
    pop.addEventListener("focusout", function (e) {
      if (!pop.hidden && e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== btn && e.relatedTarget !== qBtn) close(false);
    });
    refresh();
    return { refresh: refresh };
  })();

  $("runBtn").addEventListener("click", function () {
    clearError();
    if (!picked.length) return;
    var p = periodRequest();
    if (freq === "monthly" && p && !/^(0[1-9]|1[0-2])20\d{2}$/.test(p)) { showError("The return period must look like 062026 (month then year). Or leave it empty to auto-detect."); period.focus(); return; }
    if (!licence) {
      accessMsg("Enter your access code here first, then click Make return files again.", true);
      $("engineCard").scrollIntoView({ behavior: "smooth", block: "center" });
      $("accessCode").focus();
      return;
    }
    if (!getProfile()) { askProfile(function () { $("runBtn").click(); }); return; }
    var btn = this; btn.disabled = true;
    api("run/start", { token: load("gst-token"), deviceId: deviceId, profile: getProfile() }).then(function (j) {
      btn.disabled = false;
      if (!j.ok && j.reason === "profile_needed") { askProfile(function () { $("runBtn").click(); }, j.error); return; }
      if (!j.ok) {
        if (!lostAccess(j)) showError(j.error || "Could not start. Please try again.");
        else showError(j.error);
        return;
      }
      showLicence(Object.assign({}, licence, j));
      var sizes = {}; picked.forEach(function (f) { sizes[f.relPath || f.name] = f.size; });
      run = { id: j.runId, started: Date.now(), sizes: sizes };
      show("working");
      $("workTitle").textContent = engineReady ? "Reading your reports" : "Starting the GST engine";
      $("workLabel").textContent = engineReady ? "This usually takes a few seconds." : "First visit only: the engine loads once, then it is cached.";
      $("workMeter").style.width = "5%";
      startEngine();
      return Promise.all(picked.map(function (f) { return f.arrayBuffer().then(function (buf) { return { name: f.relPath || f.name, buffer: buf }; }); }))
        .then(function (files) {
          pending = "job-" + Date.now();
          worker.postMessage({ type: "process", id: pending, period: p, files: files }, files.map(function (f) { return f.buffer; }));
        })
        .catch(function () {
          finishRun({ ok: false, errorText: "Could not read the files in the browser" });
          show("upload"); showError("Could not read one of the files. Check that it is not open in another program, then try again.");
        });
    }).catch(function () { btn.disabled = false; showError("Could not reach the server. Check your internet and try again."); });
  });

  /* ---------------- Results ---------------- */
  var blobUrls = [];
  var money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function rupees(v) { return "₹" + money.format(Number(v) || 0); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function periodLabel(p) { return p && p.length === 6 ? p.slice(0, 2) + " / " + p.slice(2) : (p || "-"); }

  function handleResult(r) {
    if (!r.ok) {
      finishRun({ ok: false, errorText: r.error || "Nothing could be built", period: r.period || "", filesCount: ((r.scan && r.scan.entries) || []).length });
      show("upload"); showError(r.error || "Nothing could be built from these files. Check the file list and try again."); return;
    }
    finishRun(runSummary(r)).then(function (j) {
      if (j && j.ok === false && j.reason === "gstin_limit") { show("upload"); showError(j.error); return; }
      if (j && j.ok === false && lostAccess(j)) { show("upload"); showError(j.error); return; }
      renderResult(r);
    });
  }

  function renderResult(r) {
    blobUrls.forEach(function (u) { URL.revokeObjectURL(u); }); blobUrls = [];
    var dl = {};
    (r.downloads || []).forEach(function (d) {
      var url = URL.createObjectURL(new Blob([d.data], { type: d.mime || "application/octet-stream" }));
      blobUrls.push(url); dl[d.filename] = { url: url, label: d.label, size: d.data ? d.data.byteLength : 0 };
    });

    $("totTaxKicker").textContent = r.frequency === "quarterly" ? "Total tax this quarter" : "Total tax this month";
    $("resPeriod").textContent = r.frequency === "quarterly" && r.period_label ? r.period_label : periodLabel(r.period);
    $("resGstin").textContent = r.seller_gstin || "-";
    var zip = (r.downloads || []).filter(function (d) { return /\.zip$/i.test(d.filename); })[0];
    var all = $("downloadAll");
    if (zip) { all.href = dl[zip.filename].url; all.setAttribute("download", zip.filename); all.hidden = false; } else all.hidden = true;

    // Totals
    var t = r.totals || {};
    $("totTax").textContent = rupees(t.tax);
    $("totTaxable").textContent = rupees(t.taxable);
    $("totIgst").textContent = rupees(t.igst);
    $("totCsgst").textContent = rupees((Number(t.cgst) || 0) + (Number(t.sgst) || 0));
    $("totCess").textContent = rupees(t.cess);
    var entries = (r.scan && r.scan.entries) || [];
    var used = entries.filter(function (e) { return /ok|detected|used/i.test(e.status || ""); }).length;
    $("totFiles").textContent = String(used);
    $("totFilesSub").textContent = "of " + entries.length + " file" + (entries.length === 1 ? "" : "s") + " used";
    var parts = [["IGST", t.igst, "var(--brass)"], ["CGST", t.cgst, "var(--lime)"], ["SGST", t.sgst, "var(--sun)"], ["Cess", t.cess, "var(--violet)"]];
    var sumTax = parts.reduce(function (s, p) { return s + (Number(p[1]) || 0); }, 0);
    var bar = $("splitBar"), leg = $("splitLegend"); bar.innerHTML = ""; leg.innerHTML = "";
    parts.forEach(function (p) {
      var v = Number(p[1]) || 0; if (!v || !sumTax) return;
      var s = el("span"); s.style.width = (v / sumTax * 100) + "%"; s.style.background = p[2]; bar.appendChild(s);
      var li = el("li"); var sw = el("i"); sw.style.background = p[2]; li.appendChild(sw); li.appendChild(document.createTextNode(p[0] + " " + Math.round(v / sumTax * 100) + "%")); leg.appendChild(li);
    });

    // Notes (errors first)
    var order = { error: 0, warning: 1, info: 2 };
    function rank(g) { return order[g.level] != null ? order[g.level] : 2; }
    var notes = (r.guidance || []).slice().sort(function (a, b) { return rank(a) - rank(b); });
    var nl = $("notesList"); nl.innerHTML = "";
    var icon = { error: "ph-x-circle", warning: "ph-warning", info: "ph-info" };
    notes.forEach(function (g) {
      var lvl = order[g.level] != null ? g.level : "info";
      var li = el("li", "note note-" + lvl);
      var i = el("i", "ph-bold " + icon[lvl]); i.setAttribute("aria-hidden", "true"); li.appendChild(i);
      var box = el("div"); box.appendChild(el("b", null, g.title || "")); if (g.detail) box.appendChild(el("p", null, g.detail)); li.appendChild(box);
      nl.appendChild(li);
    });
    var errs = notes.filter(function (g) { return g.level === "error"; }).length;
    $("notesCount").textContent = errs ? errs + " to fix" : notes.length + " note" + (notes.length === 1 ? "" : "s");
    $("notesCard").hidden = !notes.length;
    $("resultsLead").textContent = errs ? "Fix the items marked in red before you file. Then upload GSTR-1, and after it GSTR-3B." : "Upload GSTR-1 on the GST portal first, then GSTR-3B.";

    // Platforms
    var pw = $("platforms"); pw.innerHTML = "";
    (r.platforms || []).forEach(function (p) {
      var c = el("article", "card");
      var h = el("div", "plat-head"); h.appendChild(el("h3", null, p.name || "Platform")); h.appendChild(el("span", "chip chip-" + (p.status || "missing"), p.status || "missing")); c.appendChild(h);
      c.appendChild(el("p", "plat-detail", p.detail || (p.status === "missing" ? "No report for this platform." : "")));
      var f = el("div", "plat-figs");
      [["Records", String(p.records || 0)], ["Taxable", rupees(p.taxable)], ["Tax", rupees(p.tax)]].forEach(function (x) { var d = el("div"); d.appendChild(el("span", null, x[0])); d.appendChild(el("b", null, x[1])); d.title = x[1]; f.appendChild(d); });
      c.appendChild(f); pw.appendChild(c);
    });

    // Cards
    var tw = $("tableCards"), fw = $("fullCards"); tw.innerHTML = ""; fw.innerHTML = "";
    (r.cards || []).forEach(function (card) {
      var full = card.id === "full" || card.id === "gstr3b";
      var c = el("article", "card tcard" + (full ? " full-card" + (card.id === "gstr3b" ? " is-3b" : "") : ""));
      var head = el("div");
      head.appendChild(el("span", "tcard-no", card.table_no || (card.id === "gstr3b" ? "GSTR-3B" : "GSTR-1")));
      head.appendChild(el("h3", null, card.title || ""));
      if (card.subtitle) head.appendChild(el("p", "tcard-sub", card.subtitle));
      c.appendChild(head);
      var acts = el("div", "tactions");
      if (card.json_str) {   // some cards are on-screen tables only (month-wise tax)
        var copy = el("button", "btn btn-quiet btn-sm"); copy.type = "button"; copy.innerHTML = '<i class="ph-bold ph-copy" aria-hidden="true"></i>Copy JSON';
        copy.addEventListener("click", function () { copyText(card.json_str || "", copy); });
        acts.appendChild(copy);
      }
      var d = dl[card.filename];
      if (d) { var a = el("a", "btn btn-brass btn-sm"); a.href = d.url; a.download = card.filename; a.innerHTML = '<i class="ph-bold ph-download-simple" aria-hidden="true"></i>Download'; acts.appendChild(a); }
      if (full) c.appendChild(acts);
      if (card.stats && card.stats.length) {
        var st = el("div", "tstats");
        card.stats.forEach(function (s) { var x = el("div"); x.appendChild(el("span", null, s.label)); x.appendChild(el("b", null, String(s.value))); st.appendChild(x); });
        c.appendChild(st);
      }
      if (card.rows && card.rows.length) {
        var det = el("details", "preview");
        det.appendChild(el("summary", null, "Preview " + card.rows.length + " row" + (card.rows.length === 1 ? "" : "s")));
        det.addEventListener("toggle", function () {
          if (!det.open || det.dataset.built) return; det.dataset.built = "1";
          var wrap = el("div", "table-wrap"), tb = el("table"), thead = el("thead"), tr = el("tr");
          (card.headers || []).forEach(function (hd) { tr.appendChild(el("th", null, String(hd))); });
          thead.appendChild(tr); tb.appendChild(thead);
          var body = el("tbody");
          card.rows.slice(0, 500).forEach(function (row) { var rr = el("tr"); row.forEach(function (cell) { rr.appendChild(el("td", null, cell == null ? "" : String(cell))); }); body.appendChild(rr); });
          tb.appendChild(body); wrap.appendChild(tb); det.appendChild(wrap);
        });
        c.appendChild(det);
      }
      if (!full) c.appendChild(acts);
      (full ? fw : tw).appendChild(c);
    });
    $("fullTitle").hidden = !fw.children.length;

    // Extra downloads (CSV, Excel, zip)
    var ex = $("extraDownloads"); ex.innerHTML = "";
    (r.downloads || []).filter(function (d) { return !/\.json$/i.test(d.filename); }).forEach(function (d) {
      var li = el("li"), a = el("a"); a.href = dl[d.filename].url; a.download = d.filename;
      var ic = el("i", "ph-bold " + (/\.zip$/i.test(d.filename) ? "ph-file-zip" : /\.csv$/i.test(d.filename) ? "ph-file-csv" : "ph-file-xls")); ic.setAttribute("aria-hidden", "true");
      a.appendChild(ic); a.appendChild(document.createTextNode(d.label || d.filename)); a.appendChild(el("small", null, fmtSize(dl[d.filename].size)));
      li.appendChild(a); ex.appendChild(li);
    });

    // Scan table
    var sr = $("scanRows"); sr.innerHTML = "";
    entries.forEach(function (e) {
      var tr = el("tr");
      var name = el("td", null, e.name || ""); name.title = e.name || ""; tr.appendChild(name);
      tr.appendChild(el("td", null, e.platform || "-"));
      tr.appendChild(el("td", null, e.kind || "-"));
      var st = el("td"); st.appendChild(el("span", "chip chip-" + (e.status || "ignored"), e.status || "ignored")); tr.appendChild(st);
      tr.appendChild(el("td", null, e.message || ""));
      sr.appendChild(tr);
    });
    $("scanCount").textContent = entries.length + " file" + (entries.length === 1 ? "" : "s");

    $("navResults").disabled = false;
    $("mobileResults").hidden = false;
    show("results");
  }

  function copyText(text, btn) {
    function done() { var old = btn.innerHTML; btn.classList.add("copied"); btn.textContent = "Copied"; setTimeout(function () { btn.classList.remove("copied"); btn.innerHTML = old; }, 1800); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    function fallback() { var ta = el("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px"; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ } ta.remove(); }
  }

  $("newReturn").addEventListener("click", function () { setPicked([]); $("selCount").textContent = "No files yet"; show("upload"); });
})();
