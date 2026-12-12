const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { createFakeDropbox } = require("./fake-dropbox");

let fake;
let fakeServer;
let appServer;
let base;

before(async () => {
  fake = createFakeDropbox();
  fakeServer = await listen(fake.app);
  const fakeUrl = `http://127.0.0.1:${fakeServer.address().port}`;
  process.env.DROPBOX_API_BASE = fakeUrl;
  process.env.DROPBOX_CONTENT_BASE = fakeUrl;
  process.env.DROPBOX_RETRY_BASE_MS = "5";
  const { createApp } = require("../src/app");
  appServer = await listen(createApp());
  base = `http://127.0.0.1:${appServer.address().port}/api`;
});

after(() => {
  appServer?.close();
  fakeServer?.close();
});

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

// A browser-like client that keeps the session cookie.
function client() {
  let cookie = "";
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };
  return {
    call,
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

async function connectedAndScanned() {
  const c = client();
  await c.json("POST", "/token", { token: "good" });
  const events = await c.events("/scan", { path: "/Products/" });
  return { c, events };
}

test("rejects an invalid token with a token_invalid code", async () => {
  const c = client();
  const { status, body } = await c.json("POST", "/token", { token: "nope" });
  assert.equal(status, 401);
  assert.equal(body.code, "token_invalid");
});

test("explains a missing permission scope", async () => {
  const { status, body } = await client().json("POST", "/token", { token: "noscope" });
  assert.equal(status, 403);
  assert.equal(body.code, "missing_scope");
  assert.match(body.error, /files\.metadata\.read/);
});

test("endpoints that need Dropbox refuse before a token is connected", async () => {
  const { status, body } = await client().json("POST", "/browse", { path: "" });
  assert.equal(status, 401);
  assert.equal(body.code, "not_connected");
});

test("connect, then browse lists folders only", async () => {
  const c = client();
  const connected = await c.json("POST", "/token", { token: "good" });
  assert.equal(connected.body.connected, true);
  assert.equal(connected.body.account.name, "Test User");
  assert.equal(connected.body.token, undefined, "token never sent back to the browser");

  const { body } = await c.json("POST", "/browse", { path: "/Products" });
  assert.deepEqual(
    body.folders.map((f) => f.name),
    ["EMPTY", "STYLE2", "STYLE10", "Ünïcode"],
  );
  assert.equal(body.folders[0].path, "/Products/EMPTY");
});

test("browse of a missing folder returns not_found", async () => {
  const c = client();
  await c.json("POST", "/token", { token: "good" });
  const { status, body } = await c.json("POST", "/browse", { path: "/Nope" });
  assert.equal(status, 404);
  assert.equal(body.code, "not_found");
});

test("scan follows pagination, keeps only images, sorts naturally and skips empty folders", async () => {
  const { c, events } = await connectedAndScanned();
  assert.equal(events[0].event, "start");
  assert.equal(events[0].data.total, 4);
  assert.equal(events.filter((e) => e.event === "progress").length, 4);
  const done = events.at(-1);
  assert.equal(done.event, "done");
  assert.equal(done.data.root, "/Products");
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

  const session = await c.json("GET", "/session");
  assert.equal(session.body.styles.length, 3);
});

test("scan of a folder without subfolders reports an error event", async () => {
  const c = client();
  await c.json("POST", "/token", { token: "good" });
  const events = await c.events("/scan", { path: "/Products/STYLE2" });
  assert.equal(events.at(-1).event, "error");
  assert.equal(events.at(-1).data.code, "empty_folder");
});

test("links: reuses existing links, retries 429s, handles already-exists, normalises URLs", async () => {
  const { c } = await connectedAndScanned();
  const events = await c.events("/links", { codes: ["STYLE2", "STYLE10"] });
  const progress = events.filter((e) => e.event === "progress");
  assert.equal(events[0].data.total, 5);
  assert.equal(progress.length, 5);
  assert.ok(progress.every((p) => p.data.url && !p.data.error), JSON.stringify(progress));
  assert.deepEqual(events.at(-1), { event: "done", data: { total: 5, failed: 0 } });

  const urls = Object.fromEntries(progress.map((p) => [p.data.path, p.data.url]));
  assert.equal(urls["/products/style2/x.webp"], "https://www.dropbox.com/scl/fi/existing/x.webp?rlkey=k&dl=0");
  for (const url of Object.values(urls)) {
    assert.match(url, /dl=0/);
    assert.doesNotMatch(url, /raw=1/);
  }

  // Second run has nothing left to fetch; the unselected style was never touched.
  const again = await c.events("/links", {});
  assert.equal(again[0].data.total, 1, "only the Ünïcode image is still missing");
});

test("links: a single failing file is reported without stopping the rest", async () => {
  fake.state.links.delete("/products/style10/b.jpg"); // may exist from an earlier test
  fake.state.failCreate.add("/products/style10/b.jpg");
  try {
    const { c } = await connectedAndScanned();
    const events = await c.events("/links", { codes: ["STYLE10"] });
    const failed = events.filter((e) => e.event === "progress" && e.data.error);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].data.path, "/products/style10/b.jpg");
    assert.equal(events.at(-1).data.failed, 1);
  } finally {
    fake.state.failCreate.clear();
  }
});

test("thumbnails: only catalogue paths are proxied, unicode paths are header-safe", async () => {
  const { c } = await connectedAndScanned();
  const ok = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/products/ünïcode/café.jpg")}&size=w128h128`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/jpeg");
  assert.equal(await ok.text(), "JPEG:/products/ünïcode/café.jpg:w128h128");
  assert.match(fake.state.lastThumbnailArg, /\\u00e9/);

  const badSize = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}&size=huge`);
  assert.equal(await badSize.text(), "JPEG:/products/style2/x.webp:w256h256");

  const outside = await c.call("GET", `/thumbnail?path=${encodeURIComponent("/secret/passport.jpg")}`);
  assert.equal(outside.status, 404);
});

test("sessions are isolated from each other", async () => {
  await connectedAndScanned();
  const stranger = client();
  const { body } = await stranger.json("GET", "/session");
  assert.equal(body.connected, false);
  assert.deepEqual(body.styles, []);
  const thumb = await stranger.call("GET", `/thumbnail?path=${encodeURIComponent("/products/style2/x.webp")}`);
  assert.equal(thumb.status, 401);
});

test("reorder and remove images, rejecting unknown paths", async () => {
  const { c } = await connectedAndScanned();
  const order = ["/products/style10/b.jpg", "/products/style10/2.png", "/products/style10/a.jpg"];
  const { status, body } = await c.json("PUT", "/styles/STYLE10/files", { paths: order });
  assert.equal(status, 200);
  assert.deepEqual(body.style.files.map((f) => f.path), order);

  const bad = await c.json("PUT", "/styles/STYLE10/files", { paths: ["/products/style10/10.png"] });
  assert.equal(bad.status, 400, "removed image can't come back");
  const dup = await c.json("PUT", "/styles/STYLE10/files", { paths: [order[0], order[0]] });
  assert.equal(dup.status, 400);
  const missing = await c.json("PUT", "/styles/NOPE/files", { paths: [] });
  assert.equal(missing.status, 404);
});

test("manual styles are added once", async () => {
  const { c } = await connectedAndScanned();
  const { body } = await c.json("POST", "/styles", { codes: ["MANUAL1", " MANUAL1 ", "STYLE2", ""] });
  assert.deepEqual(
    body.styles.map((s) => s.code),
    ["STYLE2", "STYLE10", "Ünïcode", "MANUAL1"],
  );
  const bad = await c.json("POST", "/styles", { codes: "MANUAL2" });
  assert.equal(bad.status, 400);
});

test("export writes Style Code + Image Link columns in the chosen order", async () => {
  const { c } = await connectedAndScanned();
  await c.events("/links", { codes: ["STYLE10", "STYLE2"] });
  await c.json("PUT", "/styles/STYLE10/files", {
    paths: ["/products/style10/b.jpg", "/products/style10/a.jpg", "/products/style10/2.png"],
  });
  await c.json("POST", "/styles", { codes: ["MANUAL1"] });

  const res = await c.call("POST", "/export", { codes: ["STYLE10", "STYLE2", "MANUAL1"] });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /image_links_\d{4}-\d{2}-\d{2}\.xlsx/);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const sheet = wb.getWorksheet("Image Links");
  const rows = [];
  sheet.eachRow((row) => rows.push(row.values.slice(1)));
  assert.deepEqual(rows[0], ["Style Code", "Image Link 1", "Image Link 2", "Image Link 3"]);
  // Rows follow the catalogue order shown in the UI; links follow the user's image order.
  assert.equal(rows[1][0], "STYLE2");
  assert.equal(rows[2][0], "STYLE10");
  assert.match(rows[2][1], /b\.jpg/);
  assert.match(rows[2][2], /a\.jpg/);
  assert.match(rows[2][3], /2\.png/);
  assert.equal(rows[3][0], "MANUAL1");
  assert.equal(rows.length, 4, "Ünïcode was not requested");

  const summary = [];
  wb.getWorksheet("Summary").eachRow((row) => summary.push(row.values.slice(1)));
  assert.deepEqual(summary[2], ["STYLE10", 3, 3, "Complete"]);
  assert.deepEqual(summary[3], ["MANUAL1", 0, 0, "Not fetched"]);
});

test("switching to a different Dropbox account clears the catalogue; disconnect clears everything", async () => {
  const { c } = await connectedAndScanned();
  const same = await c.json("POST", "/token", { token: "good" });
  assert.equal(same.body.styles.length, 3, "re-entering the same account keeps the catalogue");
  const other = await c.json("POST", "/token", { token: "other" });
  assert.equal(other.body.account.name, "Other User");
  assert.deepEqual(other.body.styles, []);
  const out = await c.json("DELETE", "/token");
  assert.equal(out.body.connected, false);
});

test("a wrong token doesn't disconnect a working session", async () => {
  const c = client();
  await c.json("POST", "/token", { token: "good" });
  const res = await c.json("POST", "/token", { token: "typo" });
  assert.equal(res.body.code, "token_invalid");
  const session = await c.json("GET", "/session");
  assert.equal(session.body.connected, true);
});

test("a token that expires mid-session sends the user back to connect", async () => {
  const { c } = await connectedAndScanned();
  fake.state.revoked.add("good");
  try {
    const res = await c.json("POST", "/browse", { path: "" });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "token_invalid");
    const session = await c.json("GET", "/session");
    assert.equal(session.body.connected, false);
    assert.equal(session.body.styles.length, 3, "catalogue survives so a new token can pick up where it left off");
  } finally {
    fake.state.revoked.clear();
  }
});
