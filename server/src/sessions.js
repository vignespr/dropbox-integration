// Stateless sessions: the Dropbox token and account live in an AES-256-GCM encrypted,
// httpOnly cookie. Nothing is stored on the server, so any serverless instance can
// handle any request. The browser can't read or alter the cookie's contents.
const crypto = require("crypto");
const config = require("./config");

const COOKIE = "dbx_session";
let devKey = null;

class ConfigError extends Error {}

function key() {
  if (config.sessionSecret) {
    if (config.sessionSecret.length < 32) throw new ConfigError("SESSION_SECRET must be at least 32 characters.");
    return Buffer.from(crypto.hkdfSync("sha256", config.sessionSecret, "dbx-link-generator", "session-cookie-v1", 32));
  }
  if (config.production) throw new ConfigError("SESSION_SECRET is not set. Add it to the server's environment variables.");
  // Local development only: a random key per process (restarting the server signs you out).
  devKey ??= crypto.randomBytes(32);
  return devKey;
}

function seal(payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

function unseal(value) {
  try {
    const raw = Buffer.from(value, "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    return JSON.parse(text);
  } catch (err) {
    if (err instanceof ConfigError) throw err;
    return null; // tampered, truncated, or sealed with another key
  }
}

function readCookie(header, name) {
  for (const part of (header || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: "strict", secure: req.secure, path: "/" });

// Sets req.session to { token, account } or null.
function sessionMiddleware(req, _res, next) {
  const value = readCookie(req.headers.cookie, COOKIE);
  const data = value && unseal(value);
  req.session = data && data.exp > Date.now() && data.token ? data : null;
  next();
}

function startSession(req, res, { token, account }) {
  const session = { token, account, exp: Date.now() + config.sessionTtlMs };
  res.cookie(COOKIE, seal(session), { ...cookieOptions(req), maxAge: config.sessionTtlMs });
  req.session = session;
}

function endSession(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
  req.session = null;
}

module.exports = { sessionMiddleware, startSession, endSession, ConfigError, seal, unseal, readCookie, cookieOptions };
