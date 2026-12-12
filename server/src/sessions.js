// Minimal in-memory sessions keyed by an httpOnly cookie. Nothing is persisted:
// a server restart (or the TTL passing) clears the token and catalogue.
const crypto = require("crypto");
const config = require("./config");

const COOKIE = "dbx_sid";
const store = new Map(); // sid -> { data, expires }

function emptySession() {
  return {
    token: null,
    account: null, // { id, name, email }
    root: null, // scanned Dropbox folder path
    styles: [], // [{ code, manual?, files: [{ name, path, url }] }]
    paths: new Set(), // every scanned file path, for thumbnail allow-listing
    jobs: {}, // running stream AbortControllers, by kind
  };
}

function readCookie(header, name) {
  for (const part of (header || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function sessionMiddleware(req, res, next) {
  const now = Date.now();
  let sid = readCookie(req.headers.cookie, COOKIE);
  let entry = sid && store.get(sid);
  if (!entry || entry.expires < now) {
    if (sid) store.delete(sid);
    sid = crypto.randomBytes(24).toString("base64url");
    entry = { data: emptySession() };
    store.set(sid, entry);
  }
  entry.expires = now + config.sessionTtlMs;
  res.cookie(COOKIE, sid, {
    httpOnly: true,
    sameSite: "strict",
    secure: req.secure,
    maxAge: config.sessionTtlMs,
    path: "/",
  });
  req.session = entry.data;
  next();
}

function abortJobs(session) {
  for (const ctrl of Object.values(session.jobs)) ctrl.abort();
  session.jobs = {};
}

function resetSession(session) {
  abortJobs(session);
  Object.assign(session, emptySession());
}

// Drop expired sessions periodically.
setInterval(() => {
  const now = Date.now();
  for (const [sid, entry] of store) {
    if (entry.expires < now) {
      abortJobs(entry.data);
      store.delete(sid);
    }
  }
}, 10 * 60 * 1000).unref();

module.exports = { sessionMiddleware, resetSession };
