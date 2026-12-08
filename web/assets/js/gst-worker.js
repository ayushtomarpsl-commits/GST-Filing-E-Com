/* GST Helper worker: runs the Python engine in the browser with Pyodide. Classic worker. */
var PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.27.7/full/";
var ENGINE_DIR = "/home/pyodide/gst";

var pyodide = null;
var browserEntry = null;
var engineVersion = "";
var loadState = "idle"; // idle | loading | ready | failed
var loadError = null;
var queue = [];

function progress(stage, pct, label) {
  self.postMessage({ type: "progress", stage: stage, pct: pct, label: label });
}

function friendly(err, fallback) {
  var raw = String((err && err.message) || err || "");
  if (/fetch|network|Failed to|importScripts|NetworkError|load/i.test(raw) && fallback) return fallback;
  return raw || fallback || "Something went wrong.";
}

var LOAD_MSG = "Could not load the Python engine. Check your internet connection and reload the page.";

async function fetchOk(url, kind) {
  var r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status + " for " + url);
  return kind === "json" ? r.json() : r.arrayBuffer();
}

async function loadEngine() {
  if (loadState !== "idle") return;
  loadState = "loading";
  try {
    progress("runtime", 3, "Loading Python engine\u2026");
    importScripts(PYODIDE_BASE + "pyodide.js");
    pyodide = await loadPyodide({ indexURL: PYODIDE_BASE });
    progress("runtime", 30, "Loading Python engine\u2026");

    progress("packages", 32, "Loading data tools (pandas)\u2026");
    await pyodide.loadPackage(["pandas", "openpyxl"]).catch(async function (e) {
      console.warn("loadPackage failed, trying micropip for openpyxl", e);
      await pyodide.loadPackage(["pandas", "micropip"]);
      await pyodide.runPythonAsync("import micropip\nawait micropip.install('openpyxl')");
    });
    // Make sure openpyxl really is importable (it may have been absent from the build).
    try {
      pyodide.runPython("import openpyxl");
    } catch (e) {
      await pyodide.loadPackage("micropip");
      await pyodide.runPythonAsync("import micropip\nawait micropip.install('openpyxl')");
    }
    progress("packages", 75, "Loading data tools (pandas)\u2026");

    progress("engine", 78, "Loading GST engine\u2026");
    var manifestUrl = new URL("../../py/manifest.json", self.location);
    var manifest = await fetchOk(manifestUrl.href + "?t=" + Date.now(), "json");
    engineVersion = manifest.version;
    try { pyodide.FS.mkdirTree(ENGINE_DIR); } catch (e) { /* exists */ }
    var done = 0;
    await Promise.all(manifest.files.map(async function (name) {
      var u = new URL("../../py/" + name, self.location);
      var buf = await fetchOk(u.href + "?v=" + encodeURIComponent(manifest.version));
      pyodide.FS.writeFile(ENGINE_DIR + "/" + name, new Uint8Array(buf));
      done++;
      progress("engine", 78 + Math.round((done / manifest.files.length) * 12), "Loading GST engine\u2026");
    }));
    pyodide.runPython("import sys\nif '" + ENGINE_DIR + "' not in sys.path: sys.path.insert(0, '" + ENGINE_DIR + "')");
    browserEntry = pyodide.pyimport("browser_entry");
    progress("engine", 100, "Loading GST engine\u2026");
    loadState = "ready";
    self.postMessage({ type: "ready", version: engineVersion });
    var jobs = queue; queue = [];
    for (var i = 0; i < jobs.length; i++) await runJob(jobs[i]);
  } catch (e) {
    console.error("Engine load failed:", e);
    loadState = "failed";
    loadError = e;
    var msg = (e && e.type === "PythonError")
      ? "The GST engine failed to start. Please reload the page and try again."
      : LOAD_MSG;
    self.postMessage({ type: "error", message: msg });
    var failed = queue; queue = [];
    failed.forEach(function (j) { self.postMessage({ type: "error", id: j.id, message: msg }); });
  }
}

async function runJob(job) {
  var proxies = [];
  try {
    progress("processing", 10, "Reading your reports\u2026");
    var helper = pyodide.runPython(
      "def _gst_to_files(items):\n" +
      "    return [(str(n), bytes(b.to_py())) for n, b in items]\n" +
      "_gst_to_files"
    );
    proxies.push(helper);
    var jsItems = job.files.map(function (f) {
      var u8 = new Uint8Array(f.buffer);
      return [f.name, u8];
    });
    var pyFiles = helper(pyodide.toPy(jsItems, { depth: 1 }));
    proxies.push(pyFiles);
    progress("processing", 30, "Reading your reports\u2026");
    var pyResult = browserEntry.run(pyFiles, job.period || "");
    proxies.push(pyResult);
    progress("processing", 90, "Reading your reports\u2026");
    var result = pyResult.toJs({ dict_converter: Object.fromEntries, create_pyproxies: false });
    var transfer = [];
    (result.downloads || []).forEach(function (d) {
      var data = d.data, ab;
      if (data instanceof ArrayBuffer) ab = data;
      else if (ArrayBuffer.isView(data)) ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      else ab = new Uint8Array(data || []).buffer;
      d.data = ab;
      transfer.push(ab);
    });
    progress("processing", 100, "Reading your reports\u2026");
    self.postMessage({ type: "result", id: job.id, result: result }, transfer);
  } catch (e) {
    console.error("Processing failed:", e && e.stack ? e.stack : e);
    self.postMessage({
      type: "error", id: job.id,
      message: "Something went wrong while reading your reports. Please check the files and try again."
    });
  } finally {
    proxies.forEach(function (p) { try { if (p && p.destroy) p.destroy(); } catch (e) { /* ignore */ } });
  }
}

self.onmessage = function (ev) {
  var msg = ev.data || {};
  if (msg.type === "init") {
    loadEngine();
  } else if (msg.type === "process") {
    if (loadState === "ready") runJob(msg);
    else if (loadState === "failed") self.postMessage({ type: "error", id: msg.id, message: LOAD_MSG });
    else { queue.push(msg); loadEngine(); }
  }
};
