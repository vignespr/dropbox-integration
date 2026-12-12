const express = require("express");
const config = require("./config");
const dbx = require("./dropbox");
const { runPool } = require("./pool");
const { resetSession } = require("./sessions");
const { buildImageLinksWorkbook } = require("./export");

const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp)$/i;
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Turn a Dropbox failure into something a user can act on.
function describeError(err, session) {
  if (err instanceof HttpError) return { status: err.status, code: err.code, error: err.message };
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
      if (session) session.token = null;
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
  if (!req.session.token) {
    return next(new HttpError(401, "Connect Dropbox with a token first.", "not_connected"));
  }
  next();
}

function publicSession(s) {
  return { connected: Boolean(s.token), account: s.account, root: s.root, styles: s.styles };
}

// Server-sent events over a POST response. Aborts `signal` if the client disconnects.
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

// One running job of each kind per session: a new scan cancels the old scan.
function startJob(session, kind, streamSignal) {
  session.jobs[kind]?.abort();
  const ctrl = new AbortController();
  session.jobs[kind] = ctrl;
  return {
    signal: AbortSignal.any([ctrl.signal, streamSignal]),
    finish() {
      if (session.jobs[kind] === ctrl) delete session.jobs[kind];
    },
  };
}

function findStyle(session, code) {
  const style = session.styles.find((s) => s.code === code);
  if (!style) throw new HttpError(404, `Style "${code}" isn't in the current catalogue.`, "not_found");
  return style;
}

function stringArray(value, field) {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new HttpError(400, `"${field}" must be an array of strings.`, "bad_request");
  }
  return value;
}

const router = express.Router();

router.get("/health", (_req, res) => res.json({ ok: true }));

router.get("/session", (req, res) => res.json(publicSession(req.session)));

// Step 1: verify and store a pasted token.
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
    // Describe without the session, so a mistyped token doesn't disconnect a working one.
    const { status, code, error } = describeError(err);
    if (code === "token_invalid") {
      throw new HttpError(401, "Dropbox rejected this token. Check it was copied in full and hasn't expired.", code);
    }
    throw new HttpError(status, error, code);
  }
  const session = req.session;
  if (session.account?.id !== acct.account_id) resetSession(session); // different account: drop old catalogue
  session.token = token;
  session.account = { id: acct.account_id, name: acct.name?.display_name || "Dropbox user", email: acct.email || null };
  res.json(publicSession(session));
});

router.delete("/token", (req, res) => {
  resetSession(req.session);
  res.json(publicSession(req.session));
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

// Step 1: scan — each subfolder is a style code, its image files are the style's images.
router.post("/scan", requireToken, async (req, res) => {
  const session = req.session;
  const token = session.token;
  const root = dbx.normalizePath(req.body?.path);
  const stream = openStream(res);
  const job = startJob(session, "scan", stream.signal);
  try {
    const folders = (await dbx.listFolder(token, root, { signal: job.signal }))
      .filter((e) => e[".tag"] === "folder")
      .sort((a, b) => naturalSort(a.name, b.name));
    if (folders.length === 0) {
      throw new HttpError(422, "No subfolders (style codes) found in this folder.", "empty_folder");
    }
    stream.send("start", { total: folders.length });

    const found = new Array(folders.length);
    let done = 0;
    await runPool(
      folders,
      config.scanConcurrency,
      async (folder, i) => {
        const files = (await dbx.listFolder(token, folder.path_lower, { signal: job.signal }))
          .filter((e) => e[".tag"] === "file" && IMAGE_EXT.test(e.name))
          .sort((a, b) => naturalSort(a.name, b.name))
          .map((e) => ({ name: e.name, path: e.path_lower, url: null }));
        found[i] = { code: folder.name, files };
        stream.send("progress", { done: ++done, total: folders.length, code: folder.name, imageCount: files.length });
      },
      { signal: job.signal },
    );
    if (job.signal.aborted) return;

    // Keep links already fetched for files that are still present.
    const knownUrls = new Map(session.styles.flatMap((s) => s.files.map((f) => [f.path, f.url])));
    const styles = found.filter((s) => s.files.length > 0);
    for (const style of styles) for (const f of style.files) f.url = knownUrls.get(f.path) || null;

    session.root = root || "/";
    session.styles = styles;
    session.paths = new Set(styles.flatMap((s) => s.files.map((f) => f.path)));
    stream.send("done", { root: session.root, styles, emptyFolders: folders.length - styles.length });
  } catch (err) {
    if (!job.signal.aborted) {
      const { code, error } = describeError(err, session);
      stream.send("error", { code, error });
    }
  } finally {
    job.finish();
    stream.end();
  }
});

// Step 2: add style codes that aren't in Dropbox.
router.post("/styles", (req, res) => {
  const codes = stringArray(req.body?.codes, "codes").map((c) => c.trim()).filter(Boolean);
  const existing = new Set(req.session.styles.map((s) => s.code));
  for (const code of codes) {
    if (!existing.has(code)) {
      req.session.styles.push({ code, manual: true, files: [] });
      existing.add(code);
    }
  }
  res.json({ styles: req.session.styles });
});

// Step 2: set a style's image list (reorder and/or remove). Paths must be a subset of the current list.
router.put("/styles/:code/files", (req, res) => {
  const style = findStyle(req.session, req.params.code);
  const paths = stringArray(req.body?.paths, "paths");
  const byPath = new Map(style.files.map((f) => [f.path, f]));
  if (new Set(paths).size !== paths.length || paths.some((p) => !byPath.has(p))) {
    throw new HttpError(400, "Image list doesn't match this style's images. Reload and try again.", "bad_request");
  }
  style.files = paths.map((p) => byPath.get(p)); // same objects, so in-flight link fetches still land
  res.json({ style });
});

// Step 2: fetch public share links for every image without one, streaming progress.
router.post("/links", requireToken, async (req, res) => {
  const session = req.session;
  const token = session.token;
  const wanted = req.body?.codes == null ? null : new Set(stringArray(req.body.codes, "codes"));
  const tasks = [];
  for (const style of session.styles) {
    if (wanted && !wanted.has(style.code)) continue;
    for (const file of style.files) if (!file.url) tasks.push({ code: style.code, file });
  }

  const stream = openStream(res);
  const job = startJob(session, "links", stream.signal);
  let done = 0;
  let failed = 0;
  stream.send("start", { total: tasks.length });
  try {
    await runPool(
      tasks,
      config.linkConcurrency,
      async ({ code, file }) => {
        try {
          file.url = await dbx.getShareLink(token, file.path, { signal: job.signal });
          stream.send("progress", { done: ++done, total: tasks.length, code, path: file.path, url: file.url });
        } catch (err) {
          if (job.signal.aborted) return;
          if (err.status === 401) throw err; // token is dead: stop everything
          failed++;
          const { error } = describeError(err);
          stream.send("progress", { done: ++done, total: tasks.length, code, path: file.path, error });
        }
      },
      { signal: job.signal },
    );
    if (!job.signal.aborted) stream.send("done", { total: tasks.length, failed });
  } catch (err) {
    if (!job.signal.aborted) {
      const { code, error } = describeError(err, session);
      stream.send("error", { code, error });
    }
  } finally {
    job.finish();
    stream.end();
  }
});

// Thumbnail proxy: only for files in this session's scanned catalogue.
router.get("/thumbnail", requireToken, async (req, res) => {
  const path = String(req.query.path || "");
  const size = dbx.THUMB_SIZES.has(req.query.size) ? req.query.size : "w256h256";
  if (!req.session.paths.has(path)) throw new HttpError(404, "Unknown image.", "not_found");
  try {
    const image = await dbx.getThumbnail(req.session.token, path, size);
    res.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" }).send(image);
  } catch (err) {
    const { status, code, error } = describeError(err, req.session);
    res.status(status === 401 ? 401 : 404).json({ code, error });
  }
});

// Step 2: Excel export (Style Code + Image Link columns).
router.post("/export", async (req, res) => {
  const wanted = req.body?.codes == null ? null : new Set(stringArray(req.body.codes, "codes"));
  const styles = req.session.styles.filter((s) => !wanted || wanted.has(s.code));
  if (styles.length === 0) throw new HttpError(400, "No styles to export.", "bad_request");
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
  const { status, code, error } = describeError(err, req.session);
  if (res.headersSent) return res.end();
  res.status(status).json({ code, error });
});

module.exports = { router };
