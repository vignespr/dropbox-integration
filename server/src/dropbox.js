// Thin Dropbox HTTP API client: retries (429 / 5xx / network), timeouts,
// pagination and share-link reuse. Every call takes the caller's token.
const config = require("./config");

class DropboxError extends Error {
  constructor(status, body, text) {
    const summary =
      body?.error_summary ||
      (typeof body?.error === "string" ? body.error : null) ||
      (text || "").slice(0, 300) ||
      `HTTP ${status}`;
    super(summary);
    this.name = "DropboxError";
    this.status = status;
    this.body = body;
    this.tag = body?.error?.[".tag"];
  }
}

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });

function retryDelayMs(res, body, attempt) {
  const header = Number(res?.headers.get("retry-after"));
  const seconds = header > 0 ? header : body?.error?.retry_after > 0 ? body.error.retry_after : 0;
  if (seconds) return seconds * 1000;
  const backoff = Math.min(30000, config.retryBaseMs * 2 ** attempt);
  return backoff * (0.5 + Math.random() / 2);
}

async function request(url, init, { signal, attempts = config.maxAttempts } = {}) {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(config.requestTimeoutMs);
    let res;
    try {
      res = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (attempt + 1 >= attempts) {
        throw new DropboxError(0, null, `Could not reach Dropbox: ${err.cause?.message || err.message}`);
      }
      await sleep(retryDelayMs(null, null, attempt), signal);
      continue;
    }
    if (res.ok) return res;

    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt + 1 < attempts && !signal?.aborted) {
      await sleep(retryDelayMs(res, body, attempt), signal);
      continue;
    }
    throw new DropboxError(res.status, body, text);
  }
}

async function rpc(token, endpoint, args, opts) {
  const res = await request(
    `${config.apiBase}/2/${endpoint}`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args ?? null),
    },
    opts,
  );
  return res.json();
}

// Dropbox-API-Arg is an HTTP header, so non-ASCII characters must be \u-escaped.
function headerSafeJson(value) {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

// "" is the Dropbox root; everything else is "/a/b" with no trailing slash.
function normalizePath(input) {
  const trimmed = String(input ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed.startsWith("/") ? trimmed : "/" + trimmed;
}

function getAccount(token, opts) {
  return rpc(token, "users/get_current_account", null, opts);
}

async function listFolder(token, path, opts) {
  let page = await rpc(token, "files/list_folder", { path: normalizePath(path), limit: 2000 }, opts);
  const entries = [...page.entries];
  while (page.has_more) {
    page = await rpc(token, "files/list_folder/continue", { cursor: page.cursor }, opts);
    entries.push(...page.entries);
  }
  return entries;
}

// Shared links: keep the page URL form (dl=0, no raw=1), same as the original app.
function normalizeShareUrl(url) {
  try {
    const u = new URL(url);
    u.searchParams.delete("raw");
    u.searchParams.set("dl", "0");
    return u.toString();
  } catch {
    return url;
  }
}

async function findShareLink(token, path, opts) {
  const data = await rpc(token, "sharing/list_shared_links", { path, direct_only: true }, opts);
  return data.links?.[0]?.url || null;
}

// Reuse an existing public link if there is one, otherwise create it.
async function getShareLink(token, path, opts) {
  const existing = await findShareLink(token, path, opts);
  if (existing) return normalizeShareUrl(existing);
  try {
    const created = await rpc(
      token,
      "sharing/create_shared_link_with_settings",
      { path, settings: { requested_visibility: "public" } },
      opts,
    );
    return normalizeShareUrl(created.url);
  } catch (err) {
    if (err instanceof DropboxError && err.tag === "shared_link_already_exists") {
      const url = err.body.error.shared_link_already_exists?.metadata?.url || (await findShareLink(token, path, opts));
      if (url) return normalizeShareUrl(url);
    }
    throw err;
  }
}

const THUMB_SIZES = new Set([
  "w32h32", "w64h64", "w128h128", "w256h256", "w480h320", "w640h480", "w960h640", "w1024h768", "w2048h1536",
]);

async function getThumbnail(token, path, size, opts) {
  const res = await request(
    `${config.contentBase}/2/files/get_thumbnail_v2`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Dropbox-API-Arg": headerSafeJson({
          resource: { ".tag": "path", path },
          format: { ".tag": "jpeg" },
          size: { ".tag": size },
          mode: { ".tag": "fitone_bestfit" },
        }),
      },
    },
    { attempts: 3, ...opts },
  );
  return Buffer.from(await res.arrayBuffer());
}

module.exports = {
  DropboxError,
  THUMB_SIZES,
  normalizePath,
  normalizeShareUrl,
  headerSafeJson,
  getAccount,
  listFolder,
  getShareLink,
  getThumbnail,
};
