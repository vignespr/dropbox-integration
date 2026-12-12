// When a thumbnail <img> fails, the browser doesn't tell us why. On the first few failures,
// re-request the same URL with fetch() to read the server's { code, error } reply, and publish
// one message the app can show instead of a grid of silent broken-image icons:
// - a cause that affects every preview (missing permission, expired token, signed out), or
// - any other cause, when previews keep failing and none has loaded.
import { useSyncExternalStore } from "react";

const APP_WIDE = new Set(["missing_scope", "token_invalid", "not_connected", "unauthenticated"]);
const MAX_CHECKS = 3;
const GENERIC_AFTER = 2; // failed checks, with no preview loaded, before showing the server's reason

let issue = null; // { code, message, generic? }
let checks = 0;
let failedChecks = 0;
let loaded = 0;
const listeners = new Set();

const publish = (next) => {
  issue = next;
  listeners.forEach((l) => l());
};

export function reportThumbFailure(url) {
  // Previews tend to fail all at once, so up to MAX_CHECKS checks may run in parallel.
  if (checks >= MAX_CHECKS || (issue && !issue.generic)) return;
  checks++;
  fetch(url)
    .then(async (res) => {
      const data = res.ok ? {} : await res.json().catch(() => ({}));
      if (APP_WIDE.has(data.code)) return publish({ code: data.code, message: data.error || "" });
      failedChecks++;
      if (loaded === 0 && failedChecks >= GENERIC_AFTER && !issue) {
        const reason = res.ok
          ? "the server sent back something that isn't an image"
          : data.error || `the server answered HTTP ${res.status}`;
        publish({ code: data.code || `http_${res.status}`, message: reason, generic: true });
      }
    })
    .catch(() => {
      failedChecks++;
      if (loaded === 0 && failedChecks >= GENERIC_AFTER && !issue) {
        publish({ code: "network", message: "the server couldn't be reached", generic: true });
      }
    });
}

// A preview loaded, so failures are per-file rather than app-wide.
export function reportThumbLoaded() {
  loaded++;
  if (issue?.generic) publish(null);
}

// Call after connecting a new token, so previews get a fresh chance.
export function resetThumbIssue() {
  checks = 0;
  failedChecks = 0;
  loaded = 0;
  if (issue) publish(null);
}

const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const getThumbIssue = () => issue;
export const useThumbIssue = () => useSyncExternalStore(subscribe, getThumbIssue);

// One line a person can act on.
export function describeThumbIssue(i) {
  if (i.code === "missing_scope") {
    const scope = /"([^"]+)"/.exec(i.message)?.[1] || "files.content.read";
    return `Image previews are unavailable because your Dropbox token is missing the "${scope}" permission. Enable it in the Dropbox App Console, generate a new token and paste it in Step 1. Links and export still work.`;
  }
  return `Image previews couldn't be loaded: ${i.message.replace(/\.$/, "")}. Links and export still work.`;
}
