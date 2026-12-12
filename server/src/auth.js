// App login: one username/password pair from the environment (APP_USERNAME / APP_PASSWORD).
// A successful login sets an encrypted, httpOnly "app_auth" cookie; every API route except
// /health and /auth/* requires it.
const crypto = require("crypto");
const config = require("./config");
const { seal, unseal, readCookie, cookieOptions, ConfigError } = require("./sessions");

const COOKIE = "app_auth";

function credentials() {
  const { appUsername: username, appPassword: password } = config;
  if (!username || !password) {
    throw new ConfigError("Login isn't configured. Set APP_USERNAME and APP_PASSWORD in the server's environment variables.");
  }
  return { username, password };
}

// Compare digests so the time taken doesn't depend on where the strings differ, or their length.
function safeEqual(a, b) {
  const digest = (s) => crypto.createHash("sha256").update(String(s), "utf8").digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function checkCredentials(username, password) {
  const expected = credentials();
  // Evaluate both, so a wrong username takes as long as a wrong password.
  const userOk = safeEqual(username, expected.username);
  const passOk = safeEqual(password, expected.password);
  return userOk && passOk;
}

// Slow down password guessing: after too many failures from one IP, refuse for a while.
// Counts are per server instance, so on serverless this is a speed bump, not a hard limit.
const failures = new Map(); // ip -> { count, resetAt }

function isLockedOut(ip) {
  const entry = failures.get(ip);
  if (!entry) return false;
  if (entry.resetAt < Date.now()) {
    failures.delete(ip);
    return false;
  }
  return entry.count >= config.loginMaxAttempts;
}

function recordFailure(ip) {
  const now = Date.now();
  const entry = failures.get(ip);
  if (!entry || entry.resetAt < now) failures.set(ip, { count: 1, resetAt: now + config.loginLockoutMs });
  else entry.count++;
  if (failures.size > 10000) failures.clear(); // bound memory
}

const clearFailures = (ip) => failures.delete(ip);

// Sets req.user to { username } or null. A cookie only counts while it matches the current
// APP_USERNAME, so changing the username signs everyone out.
function authMiddleware(req, _res, next) {
  const value = readCookie(req.headers.cookie, COOKIE);
  const data = value && unseal(value);
  req.user = data && data.exp > Date.now() && data.user === config.appUsername ? { username: data.user } : null;
  next();
}

function startLogin(req, res, username) {
  res.cookie(COOKIE, seal({ user: username, exp: Date.now() + config.loginTtlMs }), {
    ...cookieOptions(req),
    maxAge: config.loginTtlMs,
  });
  req.user = { username };
}

function endLogin(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
  req.user = null;
}

module.exports = { authMiddleware, checkCredentials, credentials, startLogin, endLogin, isLockedOut, recordFailure, clearFailures };
