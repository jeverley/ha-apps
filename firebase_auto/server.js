"use strict";
// Add-on backend: serves the ingress UI + the internal /signin page, and drives
// a real Chromium (inside this container, origin http://localhost) through the
// Firebase sign-in. The browser doing the reCAPTCHA is on localhost, which is an
// authorised Firebase domain, so the token it mints is accepted.
//
// Diagnostic build: the HTTP server always starts first, Playwright is required
// lazily, and startup runs a credential-free browser self-test. Everything is
// logged to memory, /share/firebase_auto.log and GET /log so failures are visible
// even when the container's stdout is not retrievable.

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = parseInt(process.env.PORT || "8099", 10);
// Headless by default: this build runs without xvfb. Set HEADLESS=0 only when a
// display is available (a later headful build under xvfb).
const HEADLESS = process.env.HEADLESS !== "0";
const SHARE_FILE = "/share/firebase_refresh_token.txt";
const LOG_FILE = "/share/firebase_auto.log";
const VIEWPORT = { width: 400, height: 640 };
const INTERACTIVE_MS = 5 * 60 * 1000;

const UI = safeRead("ui.html");
const SIGNIN = safeRead("signin.html");

let session = { status: "idle", token: null, error: null };
let browser = null;
let page = null;
let chromium = null;

const logBuf = [];
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.map(String).join(" ")}`;
  logBuf.push(line);
  if (logBuf.length > 500) logBuf.shift();
  try { console.log(line); } catch (e) {}
  try { fs.appendFileSync(LOG_FILE, line + "\n"); } catch (e) {}
}

function safeRead(name) {
  try { return fs.readFileSync(path.join(__dirname, name)); }
  catch (e) { return Buffer.from(`<!doctype html><p>Missing ${name}: ${String(e)}`); }
}

const diag = {
  node: process.version,
  arch: process.arch,
  platform: process.platform,
  cwd: process.cwd(),
  dirname: __dirname,
  files: null,
  playwrightRequire: null,
  browserPath: null,
  browserPathExists: null,
  selfTest: "pending",
  selfTestError: null,
};

function loadChromium() {
  if (chromium) return chromium;
  const pw = require("playwright"); // may throw; caller catches
  chromium = pw.chromium;
  return chromium;
}

async function selfTest() {
  try { diag.files = fs.readdirSync(__dirname); } catch (e) { diag.files = String(e); }
  try {
    loadChromium();
    diag.playwrightRequire = "ok";
  } catch (e) {
    diag.playwrightRequire = String(e && e.message ? e.message : e);
    diag.selfTest = "failed";
    diag.selfTestError = "require(playwright): " + diag.playwrightRequire;
    log("SELFTEST require(playwright) FAILED:", diag.selfTestError);
    return;
  }
  try {
    diag.browserPath = chromium.executablePath();
    diag.browserPathExists = fs.existsSync(diag.browserPath);
    log("SELFTEST browser path", diag.browserPath, "exists=", diag.browserPathExists);
  } catch (e) {
    diag.browserPath = String(e);
  }
  try {
    const b = await chromium.launch({
      headless: HEADLESS,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
    });
    const v = b.version();
    await b.close();
    diag.selfTest = "ok";
    log("SELFTEST launch OK, chromium", v, "headless=", HEADLESS);
  } catch (e) {
    diag.selfTest = "failed";
    diag.selfTestError = String(e && e.message ? e.message : e);
    log("SELFTEST launch FAILED:", diag.selfTestError);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readState() {
  return page.evaluate(() => ({ s: window.__state, err: window.__error, tok: window.__token }));
}

async function pollUntil(statuses, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const st = await readState();
    if (statuses.includes(st.s)) return st;
    await sleep(1000);
  }
  return null;
}

async function startSignIn(email, password) {
  await cleanup();
  session = { status: "starting", token: null, error: null };
  log("startSignIn requested");
  try {
    loadChromium();
    if (!browser) {
      browser = await chromium.launch({
        headless: HEADLESS,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
      });
    }
    page = await browser.newPage({ viewport: VIEWPORT });
    page.on("console", (m) => log("console", m.type(), m.text()));
    page.on("pageerror", (e) => log("pageerror", e.message));
    page.on("requestfailed", (r) => log("reqfail", r.url().slice(0, 160), r.failure() && r.failure().errorText));
    page.on("response", async (r) => {
      const u = r.url();
      if (!/identitytoolkit|securetoken|recaptcha\/api2/.test(u)) return;
      let bodyNote = "";
      if (r.status() >= 400 && /identitytoolkit|securetoken/.test(u)) {
        try { bodyNote = " body=" + (await r.text()).slice(0, 400); } catch (e) {}
      }
      log("resp", r.status(), u.slice(0, 120), bodyNote);
    });
    await page.goto(`http://localhost:${PORT}/signin`, { waitUntil: "load", timeout: 20000 });
    await page.waitForFunction(() => window.__ready === true, { timeout: 15000 });
    session.status = "running";
    await page.evaluate(({ e, p }) => window.startSignIn(e, p), { e: email, p: password });
    // The user now solves the visible reCAPTCHA through /frame and /click.
    session.status = "interactive";

    const st = await pollUntil(["sms_sent", "token", "error"], INTERACTIVE_MS);
    if (!st) {
      session.status = "error";
      session.error = "Timed out waiting for the reCAPTCHA to be completed.";
      log("timed out in interactive step");
      await cleanup();
      return;
    }
    if (st.s === "token") { await finishToken(st.tok); }
    else if (st.s === "error") { session.status = "error"; session.error = st.err; log("page error:", st.err); await cleanup(); }
    else { session.status = "sms_sent"; log("sms_sent"); }
  } catch (err) {
    session.status = "error";
    session.error = String(err && err.message ? err.message : err);
    log("startSignIn error:", session.error);
    await cleanup();
  }
}

async function submitCode(code) {
  try {
    session.status = "verifying";
    await page.evaluate((c) => window.submitCode(c), code);
    const st = await pollUntil(["token", "error"], 30000);
    if (!st) { session.status = "error"; session.error = "Timed out verifying the code."; }
    else if (st.s === "token") { await finishToken(st.tok); }
    else { session.status = "error"; session.error = st.err; }
  } catch (err) {
    session.status = "error";
    session.error = String(err && err.message ? err.message : err);
    log("submitCode error:", session.error);
  }
  await cleanup();
}

async function finishToken(token) {
  session.status = "token";
  session.token = token;
  log("FIREBASE_REFRESH_TOKEN obtained (len " + String(token ? token.length : 0) + ")");
  try { fs.writeFileSync(SHARE_FILE, token); log("Wrote", SHARE_FILE); }
  catch (e) { log("Could not write /share:", String(e)); }
  await cleanup();
}

async function cleanup() {
  try { if (page) await page.close(); } catch (e) {}
  page = null;
  try { if (browser) await browser.close(); } catch (e) {}
  browser = null;
}

function body(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch (e) { resolve({}); } });
  });
}
function send(res, code, type, payload) {
  res.writeHead(code, { "Content-Type": type });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  const url = (req.url || "/").split("?")[0];
  if (req.method === "GET" && url === "/signin") return send(res, 200, "text/html; charset=utf-8", SIGNIN);
  if (req.method === "GET" && url === "/status")
    return send(res, 200, "application/json", JSON.stringify({ status: session.status, token: session.token, error: session.error }));
  if (req.method === "GET" && url === "/diag")
    return send(res, 200, "application/json", JSON.stringify(diag, null, 2));
  if (req.method === "GET" && url === "/log")
    return send(res, 200, "text/plain; charset=utf-8", logBuf.join("\n"));
  if (req.method === "GET" && url === "/frame") {
    if (!page) return send(res, 404, "text/plain", "no page");
    try {
      const img = await page.screenshot({ type: "jpeg", quality: 70 });
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "no-store" });
      return res.end(img);
    } catch (e) { return send(res, 500, "text/plain", String(e)); }
  }
  if (req.method === "GET" && url === "/dom") {
    if (!page) return send(res, 404, "text/plain", "no page");
    try {
      const d = await page.evaluate(() => ({
        state: window.__state,
        error: window.__error,
        iframes: Array.from(document.querySelectorAll("iframe")).map((f) => ({ src: f.src.slice(0, 200), w: f.offsetWidth, h: f.offsetHeight })),
        recaptchaHtml: (document.getElementById("recaptcha") || {}).innerHTML ? document.getElementById("recaptcha").innerHTML.slice(0, 1500) : "",
        grecaptcha: typeof window.grecaptcha,
      }));
      return send(res, 200, "application/json", JSON.stringify(d, null, 2));
    } catch (e) { return send(res, 500, "text/plain", String(e)); }
  }
  if (req.method === "POST" && url === "/click") {
    const b = await body(req);
    if (!page) return send(res, 409, "application/json", '{"ok":false}');
    const x = Number(b.x), y = Number(b.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return send(res, 400, "application/json", '{"ok":false}');
    try { await page.mouse.click(x, y); log("click", Math.round(x), Math.round(y)); }
    catch (e) { log("click error:", String(e)); }
    return send(res, 200, "application/json", '{"ok":true}');
  }
  if (req.method === "POST" && url === "/start") {
    const b = await body(req);
    send(res, 200, "application/json", '{"ok":true}');
    startSignIn(b.email || "", b.password || ""); // async, do not await
    return;
  }
  if (req.method === "POST" && url === "/code") {
    const b = await body(req);
    send(res, 200, "application/json", '{"ok":true}');
    submitCode(b.code || "");
    return;
  }
  // default: the ingress UI
  return send(res, 200, "text/html; charset=utf-8", UI);
});

server.listen(PORT, "0.0.0.0", () => {
  log(`Firebase auto sign-in listening on ${PORT} (headless=${HEADLESS}) node ${process.version} ${process.arch}`);
  selfTest(); // credential-free; records whether Chromium launches at all
});

process.on("uncaughtException", (e) => log("uncaughtException:", String(e && e.stack ? e.stack : e)));
process.on("unhandledRejection", (e) => log("unhandledRejection:", String(e && e.stack ? e.stack : e)));
