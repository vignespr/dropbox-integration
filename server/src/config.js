// All runtime settings come from environment variables; nothing secret lives in code.
const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

module.exports = {
  port: int("PORT", 3001),
  production: process.env.NODE_ENV === "production",
  // Set when running behind a reverse proxy / load balancer (e.g. "1" or "loopback").
  trustProxy: process.env.TRUST_PROXY || false,

  sessionTtlMs: int("SESSION_TTL_HOURS", 12) * 60 * 60 * 1000,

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
