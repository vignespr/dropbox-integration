// All calls go to the same origin; the session cookie carries the Dropbox token server-side.
export class ApiError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function errorFrom(res) {
  let data = {};
  try {
    data = await res.json();
  } catch {}
  return new ApiError(data.error || `Request failed (HTTP ${res.status}).`, data.code, res.status);
}

async function send(method, url, body) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Is it running?", "network");
  }
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export const api = {
  session: () => send("GET", "/session"),
  connect: (token) => send("POST", "/token", { token }),
  disconnect: () => send("DELETE", "/token"),
  browse: (path) => send("POST", "/browse", { path }),
  addStyles: (codes) => send("POST", "/styles", { codes }),
  setFiles: (code, paths) => send("PUT", `/styles/${encodeURIComponent(code)}/files`, { paths }),
};

export const thumbnailUrl = (path, size = "w256h256") =>
  `/api/thumbnail?path=${encodeURIComponent(path)}&size=${size}`;

/**
 * POST to a server-sent-events endpoint and call onEvent(name, data) per event.
 * Resolves with the "done" payload; rejects with ApiError on an "error" event or dropped connection.
 */
export async function stream(url, body, onEvent, signal) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError("Can't reach the server. Is it running?", "network");
  }
  if (!res.ok) throw await errorFrom(res);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let split;
    while ((split = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      let event = "message";
      let data = "";
      for (const line of chunk.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue; // heartbeat comment
      const payload = JSON.parse(data);
      if (event === "error") throw new ApiError(payload.error, payload.code);
      if (event === "done") return payload;
      onEvent(event, payload);
    }
  }
  throw new ApiError("The connection to the server dropped before finishing. Try again.", "stream_closed");
}

export async function downloadExport(codes) {
  let res;
  try {
    res = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ codes }),
    });
  } catch {
    throw new ApiError("Can't reach the server. Is it running?", "network");
  }
  if (!res.ok) throw await errorFrom(res);
  const name =
    /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "image_links.xlsx";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const isAuthError = (err) => err?.code === "token_invalid" || err?.code === "not_connected";
