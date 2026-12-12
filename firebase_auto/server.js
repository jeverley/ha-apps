"use strict";
// Add-on backend: serves the ingress UI + the internal /signin page, and drives
// a real Chromium (inside this container, origin http://localhost) through the
// Firebase sign-in. The browser doing the reCAPTCHA is on localhost, which is an
// authorised Firebase domain, so the token it mints is accepted.

const http = require("http");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const PORT = parseInt(process.env.PORT || "8099", 10);
const HEADLESS = process.env.HEADLESS === "1"; // ship headful (via xvfb); set for local tests
const SHARE_FILE = "/share/firebase_refresh_token.txt";

const UI = fs.readFileSync(path.join(__dirname, "ui.html"));
const SIGNIN = fs.readFileSync(path.join(__dirname, "signin.html"));

let session = { status: "idle", token: null, error: null };
let browser = null;
let page = null;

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
  session = { status: "starting", token: null, error: null };
  try {
    if (!browser) {
      browser = await chromium.launch({
        headless: HEADLESS,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
      });
    }
    page = await browser.newPage();
    await page.goto(`http://localhost:${PORT}/signin`, { waitUntil: "load", timeout: 20000 });
    await page.waitForFunction(() => window.__ready === true, { timeout: 15000 });
    session.status = "running";
    await page.evaluate(({ e, p }) => window.startSignIn(e, p), { e: email, p: password });

    const st = await pollUntil(["sms_sent", "token", "error"], 60000);
    if (!st) {
      session.status = "challenged";
      session.error = "Invisible reCAPTCHA did not pass within 60s (most likely challenged).";
      await cleanup();
      return;
    }
    if (st.s === "token") { await finishToken(st.tok); }
    else if (st.s === "error") { session.status = "error"; session.error = st.err; await cleanup(); }
    else { session.status = "sms_sent"; }
  } catch (err) {
    session.status = "error";
    session.error = String(err && err.message ? err.message : err);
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
  }
  await cleanup();
}

async function finishToken(token) {
  session.status = "token";
  session.token = token;
  console.log("FIREBASE_REFRESH_TOKEN:", token);
  try { fs.writeFileSync(SHARE_FILE, token); console.log("Wrote", SHARE_FILE); }
  catch (e) { console.log("Could not write /share:", String(e)); }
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

server.listen(PORT, "0.0.0.0", () => console.log(`Firebase auto sign-in listening on ${PORT} (headless=${HEADLESS})`));
