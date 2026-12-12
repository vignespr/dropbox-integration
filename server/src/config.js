// All runtime settings come from environment variables; nothing secret lives in code.
const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

module.exports = {
  port: int("PORT", 3001),
  production: process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL),
  // Behind a proxy that terminates HTTPS (Vercel always is), so cookies can be marked Secure.
  trustProxy: process.env.TRUST_PROXY || (process.env.VERCEL ? true : false),

  // Encrypts the session cookie. Required in production; generate with: openssl rand -base64 48
  sessionSecret: process.env.SESSION_SECRET || "",

  sessionTtlMs: int("SESSION_TTL_HOURS", 12) * 60 * 60 * 1000,

  // App login, checked against these. Required: without them nobody can sign in.
  appUsername: process.env.APP_USERNAME || "",
  appPassword: process.env.APP_PASSWORD || "",
  loginTtlMs: int("LOGIN_TTL_HOURS", 12) * 60 * 60 * 1000,
  loginMaxAttempts: int("LOGIN_MAX_ATTEMPTS", 10),
  loginLockoutMs: int("LOGIN_LOCKOUT_MINUTES", 15) * 60 * 1000,
  loginFailureDelayMs: int("LOGIN_FAILURE_DELAY_MS", 500),

  // Request size caps (Vercel rejects request bodies over 4.5 MB).
  bodyLimit: "4mb",
  maxPathsPerRequest: int("MAX_PATHS_PER_REQUEST", 20000),

  // Dropbox request tuning.
  linkConcurrency: int("LINK_CONCURRENCY", 20),
  scanConcurrency: int("SCAN_CONCURRENCY", 8),
  requestTimeoutMs: int("DROPBOX_TIMEOUT_MS", 30000),
  maxAttempts: int("DROPBOX_MAX_ATTEMPTS", 5),
  retryBaseMs: int("DROPBOX_RETRY_BASE_MS", 500),

  // Overridable so tests can point at a fake Dropbox.
  apiBase: process.env.DROPBOX_API_BASE || "https://api.dropboxapi.com",
  contentBase: process.env.DROPBOX_CONTENT_BASE || "https://content.dropboxapi.com",
};
