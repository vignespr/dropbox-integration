const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { createFakeDropbox } = require("./fake-dropbox");

const USER = "admin";
const PASS = "correct horse battery staple";
let fake;
let fakeServer;
let appServer;
let appServer2;
let base;
let base2; // a second, independent app instance: stands in for another serverless instance
let config;
let sessions;

before(async () => {
  fake = createFakeDropbox();
  fakeServer = await listen(fake.app);
  const fakeUrl = `http://127.0.0.1:${fakeServer.address().port}`;
  process.env.DROPBOX_API_BASE = fakeUrl;
  process.env.DROPBOX_CONTENT_BASE = fakeUrl;
  process.env.DROPBOX_RETRY_BASE_MS = "5";
  process.env.SESSION_SECRET = "test-secret-that-is-at-least-32-characters-long";
  process.env.APP_USERNAME = USER;
  process.env.APP_PASSWORD = PASS;
  process.env.LOGIN_FAILURE_DELAY_MS = "1";
  const { createApp } = require("../src/app");
  config = require("../src/config");
  sessions = require("../src/sessions");
  appServer = await listen(createApp());
  appServer2 = await listen(createApp());
  base = `http://127.0.0.1:${appServer.address().port}/api`;
  base2 = `http://127.0.0.1:${appServer2.address().port}/api`;
});

after(() => {
  appServer?.close();
  appServer2?.close();
  fakeServer?.close();
});

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// A browser-like client that keeps the session cookie.
function client() {
  const jar = new Map(); // cookie name -> value
  let target = base;
  const call = async (method, path, body) => {
    const res = await fetch(target + path, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    res.setCookies = res.headers.getSetCookie();
    for (const header of res.setCookies) {
      const [pair, ...attrs] = header.split(";");
      const [name, ...rest] = pair.split("=");
      const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim())) || rest.join("=") === "";
      if (expired) jar.delete(name.trim());
      else jar.set(name.trim(), rest.join("="));
    }
    return res;
  };
  return {
    call,
    getCookie: (name) => jar.get(name),
    setCookie: (name, value) => jar.set(name, value),
    useServer(url) {
      target = url;
    },
    json: async (method, path, body) => {
      const res = await call(method, path, body);
      return { status: res.status, body: await res.json() };
    },
    events: async (path, body) => {
      const res = await call("POST", path, body);
      assert.match(res.headers.get("content-type"), /^text\/event-stream/);
      const text = await res.text();
      return text
        .split("\n\n")
        .filter((c) => c.startsWith("event:"))
        .map((c) => {
          const [ev, data] = c.split("\n");
          return { event: ev.slice(7), data: JSON.parse(data.slice(6)) };
        });
    },
  };
}

async function signedIn() {
  const c = client();
  const res = await c.json("POST", "/auth/login", { username: USER, password: PASS });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return c;
}

async function connected() {
  const c = await signedIn();
  await c.json("POST", "/token", { token: "good" });
  return c;
}

async function scanned() {
  const c = await connected();
  const events = await c.events("/scan", { path: "/Products/" });
  return { c, events };
}

test("rejects an invalid token without setting a session", async () => {
  const c = await signedIn();
  const { status, body } = await c.json("POST", "/token", { token: "nope" });
  assert.equal(status, 401);
  assert.equal(body.code, "token_rejected");
  assert.equal((await c.json("GET", "/session")).body.connected, false);
});

test("explains a missing permission scope", async () => {
  const { status, body } = await (await signedIn()).json("POST", "/token", { token: "noscope" });
  assert.equal(status, 403);
  assert.equal(body.code, "missing_scope");
  assert.match(body.error, /files\.metadata\.read/);
});

test("endpoints that need Dropbox refuse before a token is connected", async () => {
  const { status, body } = await (await signedIn()).json("POST", "/browse", { path: "" });
  assert.equal(status, 401);
  assert.equal(body.code, "not_connected");
});

test("the token is sealed in an httpOnly, SameSite=Strict cookie and never readable", async () => {
  const c = await signedIn();
  const res = await c.call("POST", "/token", { token: "good" });
  const body = await res.json();
  assert.equal(body.connected, true);
  assert.equal(body.account.name, "Test User");
  assert.doesNotMatch(JSON.stringify(body), /good/, "token never sent back");
  assert.match(res.setCookies[0], /^dbx_session=/);
  assert.match(res.setCookies[0], /HttpOnly/i);
  assert.match(res.setCookies[0], /SameSite=Strict/i);
  const value = c.getCookie("dbx_session");
  assert.doesNotMatch(Buffer.from(value, "base64url").toString("latin1"), /good|Test User/, "cookie is encrypted");
});

test("connect, then browse lists folders only", async () => {
  const c = await connected();
  const { body } = await c.json("POST", "/browse", { path: "/Products" });
  assert.deepEqual(
    body.folders.map((f) => f.name),
    ["EMPTY", "STYLE2", "STYLE10", "Ünïcode"],
  );
  assert.equal(body.folders[0].path, "/Products/EMPTY");
});

test("browse of a missing folder returns not_found", async () => {
  const c = await connected();
  const { status, body } = await c.json("POST", "/browse", { path: "/Nope" });
  assert.equal(status, 404);
  assert.equal(body.code, "not_found");
});

test("any server instance with the same secret accepts the session (serverless-safe)", async () => {
  const c = await connected();
  c.useServer(base2);
  const { body } = await c.json("GET", "/session");
  assert.equal(body.connected, true);
  const browse = await c.json("POST", "/browse", { path: "/Products" });
  assert.equal(browse.status, 200);
});

test("tampered or expired cookies are ignored", async () => {
  const c = await connected();
  const value = c.getCookie("dbx_session");
  const flipped = value.slice(0, -2) + (value.at(-2) === "A" ? "B" : "A") + value.at(-1);
  c.setCookie("dbx_session", flipped);
  assert.equal((await c.json("GET", "/session")).body.connected, false);

  const expired = sessions.seal({ token: "good", account: { id: "dbid:1" }, exp: Date.now() - 1000 });
  c.setCookie("dbx_session", expired);
  assert.equal((await c.json("GET", "/session")).body.connected, false);
});

test("a missing or short SESSION_SECRET in production is a clear 503", async () => {
  const c = await signedIn();
  const saved = { secret: config.sessionSecret, production: config.production };
  try {
    config.production = true;
    config.sessionSecret = "";
    const res = await c.json("POST", "/token", { token: "good" });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, "server_config");
    assert.match(res.body.error, /SESSION_SECRET/);
    config.sessionSecret = "too-short";
    assert.equal((await c.json("POST", "/token", { token: "good" })).status, 503);
  } finally {
    config.sessionSecret = saved.secret;
    config.production = saved.production;
  }
});

test("scan follows pagination, keeps only images, sorts naturally and skips empty folders", async () => {
  const { events } = await scanned();
  assert.equal(events[0].event, "start");
  assert.equal(events[0].data.total, 4);
  assert.equal(events.filter((e) => e.event === "progress").length, 4);
  const done = events.at(-1);
  assert.equal(done.event, "done");
  assert.deepEqual(done.data.roots, ["/Products"]);
  assert.equal(done.data.emptyFolders, 1);
  assert.deepEqual(
    done.data.styles.map((s) => s.code),
    ["STYLE2", "STYLE10", "Ünïcode"],
  );
  const style10 = done.data.styles.find((s) => s.code === "STYLE10");
  assert.deepEqual(
    style10.files.map((f) => f.name),
    ["2.png", "10.png", "a.JPG", "b.jpg"],
  );
  assert.equal(style10.files[2].path, "/products/style10/a.jpg");
  assert.deepEqual(style10.folders, ["/Products/STYLE10"], "each style remembers its folder(s) for Refresh");
  assert.equal(done.data.merged, 0);
});

test("scan errors before streaming are plain JSON", async () => {
  const c = await connected();
  const empty = await c.json("POST", "/scan", { path: "/Products/STYLE2" });
  assert.equal(empty.status, 422);
  assert.equal(empty.body.code, "empty_folder");
  const missing = await c.json("POST", "/scan", { path: "/Nope" });
  assert.equal(missing.status, 404);
});

const STYLE10 = ["/products/style10/2.png", "/products/style10/10.png", "/products/style10/a.jpg", "/products/style10/b.jpg"];

test("links: reuses existing links, retries 429s, handles already-exists, normalises URLs", async () => {
  const c = await connected();
  const events = await c.events("/links", { paths: ["/products/style2/x.webp", ...STYLE10, STYLE10[0]] });
  const progress = events.filter((e) => e.event === "progress");
  assert.equal(events[0].data.total, 5, "duplicates are dropped");
  assert.equal(progress.length, 5);
  assert.ok(progress.every((p) => p.data.url && !p.data.error), JSON.stringify(progress));
  assert.deepEqual(events.at(-1), { event: "done", data: { total: 5, failed: 0 } });

  const urls = Object.fromEntries(progress.map((p) => [p.data.path, p.data.url]));
  assert.equal(urls["/products/style2/x.webp"], "https://www.dropbox.com/scl/fi/existing/x.webp?rlkey=k&dl=0");
  for (const url of Object.values(urls)) {
    assert.match(url, /dl=0/);
    assert.doesNotMatch(url, /raw=1/);
  }
});

test("links: validates the posted paths", async () => {
  const c = await connected();
  assert.equal((await c.json("POST", "/links", { paths: ["relative/a.jpg"] })).status, 400);
  assert.equal((await c.json("POST", "/links", { paths: "nope" })).status, 400);
  const tooMany = Array.from({ length: config.maxPathsPerRequest + 1 }, (_, i) => `/p/${i}.jpg`);
  assert.equal((await c.json("POST", "/links", { paths: tooMany })).status, 413);
});

test("links: a single failing file is reported without stopping the rest", async () => {
  fake.state.links.delete("/products/style10/b.jpg"); // may exist from an earlier test
  fake.state.failCreate.add("/products/style10/b.jpg");
  try {
    const c = await connected();
    const events = await c.events("/links", { paths: STYLE10 });
    const failed = events.filter((e) => e.event === "progress" && e.data.error);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].data.path, "/products/style10/b.jpg");
    assert.equal(events.at(-1).data.failed, 1);
  } finally {
    fake.state.failCreate.clear();
  }
});

test("thumbnails: image paths only, unicode paths are header-safe", async () => {
  const c = await connected();
  const ok = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/products/ünïcode/café.jpg")}&size=w128h128`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.equal(await ok.text(), "JPEG:/products/ünïcode/café.jpg:w128h128");
  assert.match(fake.state.lastThumbnailArg, /\\u00e9/);

  const badSize = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}&size=huge`);
  assert.equal(await badSize.text(), "JPEG:/products/style2/x.webp:w256h256");

  const notImage = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/secret/passwords.txt")}`);
  assert.equal(notImage.status, 404);
  const notConnected = await (await signedIn()).call("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}`);
  assert.equal(notConnected.status, 401);
});

test("export writes Style Code + Image Link columns in the posted order", async () => {
  const c = await connected();
  const res = await c.call("POST", "/export", {
    styles: [
      { code: "STYLE10", links: ["https://l/b.jpg", "https://l/a.jpg", ""] },
      { code: "STYLE2", links: ["https://l/x.webp"] },
      { code: "MANUAL1", links: [] },
    ],
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /image_links_\d{4}-\d{2}-\d{2}\.xlsx/);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const rows = [];
  wb.getWorksheet("Image Links").eachRow((row) => rows.push(row.values.slice(1)));
  assert.deepEqual(rows[0], ["Style Code", "Image Link 1", "Image Link 2", "Image Link 3"]);
  assert.deepEqual(rows[1].slice(0, 3), ["STYLE10", "https://l/b.jpg", "https://l/a.jpg"]);
  assert.deepEqual(rows[2], ["STYLE2", "https://l/x.webp"]);
  assert.deepEqual(rows[3], ["MANUAL1"]);

  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1)));
  assert.deepEqual(summary[1], ["STYLE10", 3, 2, "Partial"]);
  assert.deepEqual(summary[2], ["STYLE2", 1, 1, "Complete"]);
  assert.deepEqual(summary[3], ["MANUAL1", 0, 0, "Not fetched"]);
});

test("export validates its input", async () => {
  const c = await signedIn();
  assert.equal((await c.json("POST", "/export", { styles: [] })).status, 400);
  assert.equal((await c.json("POST", "/export", { styles: [{ code: "" }] })).status, 400);
  assert.equal((await c.json("POST", "/export", { styles: [{ code: "A", links: [1] }] })).status, 400);
});

test("disconnect clears the cookie", async () => {
  const c = await connected();
  const out = await c.json("DELETE", "/token");
  assert.equal(out.body.connected, false);
  assert.equal((await c.json("GET", "/session")).body.connected, false);
});

test("a wrong token doesn't disconnect a working session", async () => {
  const c = await connected();
  const res = await c.json("POST", "/token", { token: "typo" });
  assert.equal(res.body.code, "token_rejected");
  assert.equal((await c.json("GET", "/session")).body.connected, true);
});

test("a token that expires mid-session clears the cookie and asks to reconnect", async () => {
  const c = await connected();
  fake.state.revoked.add("good");
  try {
    const res = await c.json("POST", "/browse", { path: "" });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "token_invalid");
    assert.equal((await c.json("GET", "/session")).body.connected, false);
    const links = await c.json("POST", "/links", { paths: ["/products/style2/x.webp"] });
    assert.equal(links.body.code, "not_connected");
  } finally {
    fake.state.revoked.clear();
  }
});

test("an expired token is caught before a links stream starts", async () => {
  const c = await connected();
  fake.state.revoked.add("good");
  try {
    const res = await c.json("POST", "/links", { paths: ["/products/style2/x.webp"] });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "token_invalid");
  } finally {
    fake.state.revoked.clear();
  }
});

// ── App login ────────────────────────────────────────────────────────────────

test("login: every API route except health and auth needs a signed-in user", async () => {
  const c = client();
  assert.equal((await c.json("GET", "/health")).status, 200);
  assert.deepEqual((await c.json("GET", "/auth/session")).body, { authenticated: false, user: null });
  for (const [method, path, body] of [
    ["GET", "/session"],
    ["POST", "/token", { token: "good" }],
    ["POST", "/browse", { path: "" }],
    ["POST", "/scan", { path: "/Products" }],
    ["POST", "/links", { paths: ["/products/style2/x.webp"] }],
    ["GET", "/thumbnail?path=%2Fa.jpg"],
    ["POST", "/export", { styles: [{ code: "A", links: [] }] }],
    ["GET", "/nope"],
  ]) {
    const res = await c.json(method, path, body);
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.body.code, "unauthenticated", `${method} ${path}`);
  }
});

test("login: correct credentials set an httpOnly cookie and unlock the API", async () => {
  const c = client();
  const res = await c.call("POST", "/auth/login", { username: USER, password: PASS });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { authenticated: true, user: { username: USER } });
  assert.match(res.setCookies[0], /^app_auth=/);
  assert.match(res.setCookies[0], /HttpOnly/i);
  assert.match(res.setCookies[0], /SameSite=Strict/i);
  assert.doesNotMatch(Buffer.from(c.getCookie("app_auth"), "base64url").toString("latin1"), new RegExp(USER));
  assert.equal((await c.json("GET", "/auth/session")).body.authenticated, true);
  assert.equal((await c.json("GET", "/session")).status, 200);
  c.useServer(base2);
  assert.equal((await c.json("GET", "/session")).status, 200, "accepted by another instance");
});

test("login: wrong username or password is rejected with one generic message", async () => {
  for (const [username, password] of [[USER, "wrong"], ["someone", PASS], [USER.toUpperCase(), PASS], [USER, PASS + " "]]) {
    const c = client();
    const res = await c.call("POST", "/auth/login", { username, password });
    assert.equal(res.status, 401, `${username}/${password}`);
    assert.deepEqual(await res.json(), { code: "login_failed", error: "Incorrect username or password." });
    assert.equal(res.setCookies.length, 0);
  }
  assert.equal((await client().json("POST", "/auth/login", { username: USER })).status, 400);
});

test("login: unconfigured credentials are a clear 503, never an open door", async () => {
  const saved = config.appPassword;
  try {
    config.appPassword = "";
    const res = await client().json("POST", "/auth/login", { username: USER, password: "" + PASS });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /APP_USERNAME and APP_PASSWORD/);
    const empty = await client().json("POST", "/auth/login", { username: USER, password: "x" });
    assert.equal(empty.status, 503, "an empty configured password can't be matched");
  } finally {
    config.appPassword = saved;
  }
});

test("login: repeated failures from one address are locked out", async () => {
  const saved = config.loginMaxAttempts;
  config.loginMaxAttempts = 3;
  try {
    // Requests come from 127.0.0.1, which earlier tests also used; start from a clean slate.
    require("../src/auth").clearFailures("::ffff:127.0.0.1");
    require("../src/auth").clearFailures("127.0.0.1");
    for (let i = 0; i < 3; i++) {
      assert.equal((await client().json("POST", "/auth/login", { username: USER, password: "nope" })).status, 401);
    }
    const locked = await client().json("POST", "/auth/login", { username: USER, password: PASS });
    assert.equal(locked.status, 429, "even the right password is refused while locked out");
    assert.equal(locked.body.code, "locked_out");
  } finally {
    config.loginMaxAttempts = saved;
    require("../src/auth").clearFailures("::ffff:127.0.0.1");
    require("../src/auth").clearFailures("127.0.0.1");
  }
});

test("login: tampered, expired or stale-username cookies don't count", async () => {
  const c = await signedIn();
  const value = c.getCookie("app_auth");
  c.setCookie("app_auth", value.slice(0, -2) + (value.at(-2) === "A" ? "B" : "A") + value.at(-1));
  assert.equal((await c.json("GET", "/session")).status, 401);

  c.setCookie("app_auth", sessions.seal({ user: USER, exp: Date.now() - 1000 }));
  assert.equal((await c.json("GET", "/session")).status, 401);

  c.setCookie("app_auth", sessions.seal({ user: "old-admin", exp: Date.now() + 60000 }));
  assert.equal((await c.json("GET", "/session")).status, 401, "changing APP_USERNAME signs old sessions out");
});

test("logout clears both the login and the Dropbox token", async () => {
  const c = await connected();
  const out = await c.call("POST", "/auth/logout", {});
  assert.equal(out.status, 200);
  assert.equal(c.getCookie("app_auth"), undefined);
  assert.equal(c.getCookie("dbx_session"), undefined);
  assert.equal((await c.json("GET", "/auth/session")).body.authenticated, false);
  const again = await signedIn();
  assert.equal((await again.json("GET", "/session")).body.connected, false);
});

test("thumbnails: a token without files.content.read gets a 403 naming the permission", async () => {
  const c = await signedIn();
  await c.json("POST", "/token", { token: "nothumbs" });
  const res = await c.json("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}`);
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "missing_scope");
  assert.match(res.body.error, /files\.content\.read/);
  assert.equal((await c.json("GET", "/session")).body.connected, true, "the token still works for links");
});

test("thumbnails: Dropbox's plain-text 400 for a missing scope is recognised too", async () => {
  const c = await signedIn();
  await c.json("POST", "/token", { token: "nothumbs400" });
  const res = await c.json("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}`);
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "missing_scope");
  assert.match(res.body.error, /"files\.content\.read" permission/);
});

test("refresh re-reads one style folder: images only, natural order, pagination followed", async () => {
  const c = await connected();
  const res = await c.json("POST", "/styles/refresh", { folder: "/Products/STYLE10" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.folders, ["/Products/STYLE10"]);
  assert.deepEqual(
    res.body.files.map((f) => f.name),
    ["2.png", "10.png", "a.JPG", "b.jpg"],
  );
  assert.equal((await c.json("POST", "/styles/refresh", { folder: "" })).status, 400);
  assert.equal((await c.json("POST", "/styles/refresh", { folder: "/Nope" })).status, 404);
  assert.equal((await (await signedIn()).json("POST", "/styles/refresh", { folder: "/Products/STYLE10" })).body.code, "not_connected");
});

test("scan several folders: styles combined, a code in two folders merged into one style", async () => {
  const c = await connected();
  const events = await c.events("/scan", { paths: ["/Products", "/More", "/products"] });
  const done = events.at(-1);
  assert.equal(done.event, "done", JSON.stringify(done));
  assert.deepEqual(done.data.roots, ["/Products", "/More"], "the same folder twice counts once");
  assert.equal(events[0].data.total, 6, "4 subfolders in /Products + 2 in /More");
  assert.deepEqual(
    done.data.styles.map((s) => s.code),
    ["STYLE2", "STYLE10", "Ünïcode", "NEW1"],
  );
  const style2 = done.data.styles.find((s) => s.code === "STYLE2");
  assert.deepEqual(style2.folders, ["/Products/STYLE2", "/More/style2"]);
  assert.deepEqual(style2.files.map((f) => f.name), ["x.webp", "y.png"], "images from both folders, in folder order");
  assert.equal(done.data.merged, 1);
  assert.equal(done.data.emptyFolders, 1);

  // Refresh a merged style reads both of its folders.
  const refreshed = await c.json("POST", "/styles/refresh", { folders: style2.folders });
  assert.deepEqual(refreshed.body.files.map((f) => f.name), ["x.webp", "y.png"]);
});

test("scan several folders: a missing one is named, limits and validation apply", async () => {
  const c = await connected();
  const missing = await c.json("POST", "/scan", { paths: ["/Products", "/Nope"] });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /"\/Nope"/);
  assert.equal((await c.json("POST", "/scan", { paths: [] })).status, 400);
  assert.equal((await c.json("POST", "/scan", { paths: [1] })).status, 400);
  assert.equal((await c.json("POST", "/scan", { paths: Array.from({ length: 21 }, (_, i) => `/f${i}`) })).status, 413);
});
