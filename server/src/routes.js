// Stateless API. The browser holds the scanned catalogue and sends back what each request needs;
// the server only holds the Dropbox token, inside the encrypted session cookie.
const express = require("express");
const config = require("./config");
const dbx = require("./dropbox");
const { runPool } = require("./pool");
const { sessionMiddleware, startSession, endSession, ConfigError } = require("./sessions");
const { buildImageLinksWorkbook } = require("./export");
const auth = require("./auth");

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Turn a failure into something a user can act on.
function describeError(err) {
  if (err instanceof HttpError) return { status: err.status, code: err.code, error: err.message };
  if (err instanceof ConfigError) return { status: 503, code: "server_config", error: err.message };
  if (err instanceof dbx.DropboxError) {
    if (err.tag === "missing_scope") {
      const scope = err.body?.error?.required_scope;
      return {
        status: 403,
        code: "missing_scope",
        error: `This token is missing the "${scope}" permission. Enable it under Permissions in the Dropbox App Console, then generate a new token.`,
      };
    }
    if (err.status === 401) {
      return {
        status: 401,
        code: "token_invalid",
        error: "The Dropbox token is invalid or has expired. Paste a new token in Step 1.",
      };
    }
    if (err.status === 409 && /not_found/.test(err.message)) {
      return { status: 404, code: "not_found", error: "That path doesn't exist in Dropbox." };
    }
    if (err.status === 429) {
      return { status: 429, code: "rate_limited", error: "Dropbox is rate-limiting requests. Wait a minute and try again." };
    }
    if (err.status === 400) {
      return { status: 400, code: "bad_request", error: `Dropbox rejected the request: ${err.message}` };
    }
    return { status: 502, code: "dropbox_error", error: `Dropbox error: ${err.message}` };
  }
  console.error(err);
  return { status: 500, code: "internal", error: "Something went wrong on the server." };
}

function requireToken(req, _res, next) {
  if (!req.session) return next(new HttpError(401, "Connect Dropbox with a token first.", "not_connected"));
  next();
}

const publicSession = (s) => ({ connected: Boolean(s), account: s?.account ?? null });

// Server-sent events over a POST response. `signal` aborts if the client disconnects.
function openStream(res) {
  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const ctrl = new AbortController();
  res.on("close", () => ctrl.abort());
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
  return {
    signal: ctrl.signal,
    send(event, data) {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      clearInterval(heartbeat);
      if (!res.writableEnded) res.end();
    },
  };
}

function stringArray(value, field, max) {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new HttpError(400, `"${field}" must be an array of strings.`, "bad_request");
  }
  if (value.length > max) throw new HttpError(413, `Too many items in "${field}" (max ${max}).`, "too_large");
  return value;
}

const isDropboxFilePath = (p) => typeof p === "string" && p.startsWith("/") && p.length <= 1024;

const router = express.Router();
// Inside the router so their errors reach the JSON error handler below.
router.use(auth.authMiddleware, sessionMiddleware);

router.get("/health", (_req, res) => res.json({ ok: true }));

// ── App login ───────────────────────────────────────────────────────────────
router.get("/auth/session", (req, res) => {
  res.json({ authenticated: Boolean(req.user), user: req.user });
});

router.post("/auth/login", async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!username || !password) throw new HttpError(400, "Enter your username and password.", "bad_request");
  if (username.length > 256 || password.length > 1024) throw new HttpError(400, "Username or password is too long.", "bad_request");
  auth.credentials(); // 503 if login isn't configured
  const ip = req.ip || "unknown";
  if (auth.isLockedOut(ip)) {
    const minutes = Math.round(config.loginLockoutMs / 60000);
    throw new HttpError(429, `Too many failed sign-in attempts. Wait ${minutes} minutes and try again.`, "locked_out");
  }
  if (!auth.checkCredentials(username, password)) {
    auth.recordFailure(ip);
    await new Promise((r) => setTimeout(r, config.loginFailureDelayMs));
    throw new HttpError(401, "Incorrect username or password.", "login_failed");
  }
  auth.clearFailures(ip);
  auth.startLogin(req, res, username);
  res.json({ authenticated: true, user: req.user });
});

// Signing out also forgets the Dropbox token.
router.post("/auth/logout", (req, res) => {
  auth.endLogin(req, res);
  endSession(req, res);
  res.json({ authenticated: false, user: null });
});

// Everything below needs a signed-in user.
router.use((req, _res, next) => {
  if (!req.user) return next(new HttpError(401, "Please sign in.", "unauthenticated"));
  next();
});

router.get("/session", (req, res) => res.json(publicSession(req.session)));

// Step 1: verify a pasted token and seal it into the session cookie.
router.post("/token", async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (!token) throw new HttpError(400, "Paste a Dropbox access token.", "bad_request");
  if (/\s/.test(token) || token.length > 2000) {
    throw new HttpError(400, "That doesn't look like a Dropbox access token.", "bad_request");
  }
  let acct;
  try {
    acct = await dbx.getAccount(token);
  } catch (err) {
    // A mistyped token is a form error: leave any working session alone.
    const { status, code, error } = describeError(err);
    if (code === "token_invalid") {
      throw new HttpError(401, "Dropbox rejected this token. Check it was copied in full and hasn't expired.", "token_rejected");
    }
    throw new HttpError(status, error, code);
  }
  const account = { id: acct.account_id, name: acct.name?.display_name || "Dropbox user", email: acct.email || null };
  startSession(req, res, { token, account });
  res.json(publicSession(req.session));
});

router.delete("/token", (req, res) => {
  endSession(req, res);
  res.json(publicSession(null));
});

// Step 1: folder picker (folders only).
router.post("/browse", requireToken, async (req, res) => {
  const path = dbx.normalizePath(req.body?.path);
  const entries = await dbx.listFolder(req.session.token, path);
  const folders = entries
    .filter((e) => e[".tag"] === "folder")
    .map((e) => ({ name: e.name, path: e.path_display }))
    .sort((a, b) => naturalSort(a.name, b.name));
  res.json({ path, folders });
});

// Step 1: scan. Each subfolder is a style code; its image files are the style's images.
router.post("/scan", requireToken, async (req, res) => {
  const token = req.session.token;
  const root = dbx.normalizePath(req.body?.path);

  // List the top level before opening the stream, so a dead token or bad path is an
  // ordinary JSON error (and an expired token's cookie can still be cleared).
  const folders = (await dbx.listFolder(token, root))
    .filter((e) => e[".tag"] === "folder")
    .sort((a, b) => naturalSort(a.name, b.name));
  if (folders.length === 0) {
    throw new HttpError(422, "No subfolders (style codes) found in this folder.", "empty_folder");
  }

  const stream = openStream(res);
  stream.send("start", { total: folders.length });
  const found = new Array(folders.length);
  let done = 0;
  try {
    await runPool(
      folders,
      config.scanConcurrency,
      async (folder, i) => {
        const files = (await dbx.listFolder(token, folder.path_lower, { signal: stream.signal }))
          .filter((e) => e[".tag"] === "file" && IMAGE_EXT.test(e.name))
          .sort((a, b) => naturalSort(a.name, b.name))
          .map((e) => ({ name: e.name, path: e.path_lower }));
        found[i] = { code: folder.name, files };
        stream.send("progress", { done: ++done, total: folders.length, code: folder.name, imageCount: files.length });
      },
      { signal: stream.signal },
    );
    if (stream.signal.aborted) return;
    const styles = found.filter((s) => s.files.length > 0);
    stream.send("done", { root: root || "/", styles, emptyFolders: folders.length - styles.length });
  } catch (err) {
    if (!stream.signal.aborted) stream.send("error", describeError(err));
  } finally {
    stream.end();
  }
});

// Step 2: create or reuse a public share link for each posted file path, streaming results.
router.post("/links", requireToken, async (req, res) => {
  const token = req.session.token;
  const paths = [...new Set(stringArray(req.body?.paths, "paths", config.maxPathsPerRequest))];
  if (!paths.every(isDropboxFilePath)) {
    throw new HttpError(400, "Every path must be a Dropbox path starting with /.", "bad_request");
  }

  // Check the token before streaming, for the same reason as /scan.
  if (paths.length) await dbx.getAccount(token);

  const stream = openStream(res);
  let done = 0;
  let failed = 0;
  stream.send("start", { total: paths.length });
  try {
    await runPool(
      paths,
      config.linkConcurrency,
      async (path) => {
        try {
          const url = await dbx.getShareLink(token, path, { signal: stream.signal });
          stream.send("progress", { done: ++done, total: paths.length, path, url });
        } catch (err) {
          if (stream.signal.aborted) return;
          if (err.status === 401) throw err; // token died mid-run: stop everything
          failed++;
          stream.send("progress", { done: ++done, total: paths.length, path, error: describeError(err).error });
        }
      },
      { signal: stream.signal },
    );
    if (!stream.signal.aborted) stream.send("done", { total: paths.length, failed });
  } catch (err) {
    if (!stream.signal.aborted) stream.send("error", describeError(err));
  } finally {
    stream.end();
  }
});

// Thumbnail proxy for image files in the connected Dropbox.
router.get("/thumbnail", requireToken, async (req, res) => {
  const path = String(req.query.path || "");
  const size = dbx.THUMB_SIZES.has(req.query.size) ? req.query.size : "w256h256";
  if (!isDropboxFilePath(path) || !IMAGE_EXT.test(path)) throw new HttpError(404, "Not an image path.", "not_found");
  try {
    const image = await dbx.getThumbnail(req.session.token, path, size);
    res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" }).send(image);
  } catch (err) {
    const { status, code, error } = describeError(err);
    if (status === 401) {
      endSession(req, res);
      return res.status(401).json({ code, error });
    }
    res.status(404).json({ code, error });
  }
});

// Step 2: Excel export. The browser posts the styles in order, each with its links in order.
router.post("/export", async (req, res) => {
  const raw = req.body?.styles;
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "No styles to export.", "bad_request");
  if (raw.length > config.maxPathsPerRequest) throw new HttpError(413, "Too many styles to export.", "too_large");
  const styles = raw.map((s) => {
    if (typeof s?.code !== "string" || !s.code.trim()) throw new HttpError(400, "Each style needs a code.", "bad_request");
    const links = stringArray(s.links ?? [], "links", 1000).map((l) => l.slice(0, 2048));
    return { code: s.code.slice(0, 255), files: links.map((url) => ({ url })) };
  });
  const wb = buildImageLinksWorkbook(styles);
  const filename = `image_links_${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.set({
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
  });
  await wb.xlsx.write(res);
  res.end();
});

router.use((_req, _res, next) => next(new HttpError(404, "Not found.", "not_found")));

// eslint-disable-next-line no-unused-vars
router.use((err, req, res, _next) => {
  if (err.type === "entity.parse.failed") err = new HttpError(400, "Invalid JSON body.", "bad_request");
  if (err.type === "entity.too.large") err = new HttpError(413, "Request is too large.", "too_large");
  const { status, code, error } = describeError(err);
  if (res.headersSent) return res.end();
  if (code === "token_invalid") endSession(req, res); // Dropbox says the token is dead: forget it
  res.status(status).json({ code, error });
});

module.exports = { router };
