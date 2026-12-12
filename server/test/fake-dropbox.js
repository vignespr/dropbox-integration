// A small in-process stand-in for the Dropbox HTTP API, enough for the endpoints the app uses.
const express = require("express");

const ACCOUNTS = {
  good: { account_id: "dbid:1", name: { display_name: "Test User" }, email: "test@example.com" },
  // Valid account, but its app lacks files.content.read, so thumbnails are refused.
  nothumbs: { account_id: "dbid:1", name: { display_name: "Test User" }, email: "test@example.com" },
  // Same, but refused the way Dropbox really answers get_thumbnail_v2: plain-text HTTP 400.
  nothumbs400: { account_id: "dbid:1", name: { display_name: "Test User" }, email: "test@example.com" },
  other: { account_id: "dbid:2", name: { display_name: "Other User" }, email: "other@example.com" },
};

function createFakeDropbox() {
  const state = {
    calls: [],
    revoked: new Set(),
    links: new Map([["/products/style2/x.webp", "https://www.dropbox.com/scl/fi/existing/x.webp?rlkey=k&dl=0"]]),
    rateLimitOnce: new Set(["/products/style10/a.jpg"]),
    alreadyExists: new Set(["/products/style10/10.png"]),
    failCreate: new Set(),
    pageSize: 2,
    tree: {
      "/products": [
        ["folder", "STYLE10"],
        ["folder", "STYLE2"],
        ["folder", "EMPTY"],
        ["folder", "Ünïcode"],
        ["file", "catalog.pdf"],
      ],
      "/products/style10": [
        ["file", "b.jpg"],
        ["file", "a.JPG"],
        ["file", "10.png"],
        ["file", "2.png"],
        ["file", "notes.txt"],
      ],
      "/products/style2": [["file", "x.webp"]],
      "/products/empty": [["file", "readme.txt"]],
      "/products/ünïcode": [["file", "café.jpg"]],
      "": [["folder", "Products"], ["folder", "More"]],
      "/more": [
        ["folder", "style2"],
        ["folder", "NEW1"],
      ],
      "/more/style2": [["file", "y.png"]],
      "/more/new1": [["file", "n.jpg"]],
    },
  };

  const app = express();
  app.use(express.json({ type: () => true, strict: false }));

  app.use((req, res, next) => {
    state.calls.push(req.path);
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    if (token === "noscope") {
      return res.status(401).json({
        error_summary: "missing_scope/..",
        error: { ".tag": "missing_scope", required_scope: "files.metadata.read" },
      });
    }
    if (state.revoked.has(token)) {
      return res.status(401).json({ error_summary: "expired_access_token/..", error: { ".tag": "expired_access_token" } });
    }
    if (!ACCOUNTS[token]) {
      return res.status(401).json({ error_summary: "invalid_access_token/..", error: { ".tag": "invalid_access_token" } });
    }
    req.account = ACCOUNTS[token];
    next();
  });

  app.post("/2/users/get_current_account", (req, res) => res.json(req.account));

  const entry = (dir, [tag, name]) => {
    const display = (dir ? state.displayOf(dir) : "") + "/" + name;
    return { ".tag": tag, name, path_lower: display.toLowerCase(), path_display: display };
  };
  state.displayOf = (lower) => {
    const parts = lower.split("/").filter(Boolean);
    let cur = "";
    let display = "";
    for (const part of parts) {
      const match = state.tree[cur].find(([, n]) => n.toLowerCase() === part);
      display += "/" + match[1];
      cur += "/" + part;
    }
    return display;
  };

  const page = (dir, offset) => {
    const all = state.tree[dir].map((e) => entry(dir, e));
    const entries = all.slice(offset, offset + state.pageSize);
    const next = offset + state.pageSize;
    return { entries, has_more: next < all.length, cursor: JSON.stringify({ dir, offset: next }) };
  };

  app.post("/2/files/list_folder", (req, res) => {
    const dir = req.body.path.toLowerCase();
    if (!(dir in state.tree)) {
      return res.status(409).json({
        error_summary: "path/not_found/..",
        error: { ".tag": "path", path: { ".tag": "not_found" } },
      });
    }
    res.json(page(dir, 0));
  });

  app.post("/2/files/list_folder/continue", (req, res) => {
    const { dir, offset } = JSON.parse(req.body.cursor);
    res.json(page(dir, offset));
  });

  app.post("/2/sharing/list_shared_links", (req, res) => {
    const url = state.links.get(req.body.path);
    res.json({ links: url ? [{ url, path_lower: req.body.path }] : [], has_more: false });
  });

  app.post("/2/sharing/create_shared_link_with_settings", (req, res) => {
    const path = req.body.path;
    if (state.rateLimitOnce.delete(path)) {
      return res.status(429).json({ error_summary: "too_many_requests/..", error: { ".tag": "too_many_requests" } });
    }
    if (state.failCreate.has(path)) {
      return res.status(409).json({
        error_summary: "access_denied/..",
        error: { ".tag": "access_denied" },
      });
    }
    const url = `https://www.dropbox.com/scl/fi/${encodeURIComponent(path)}?rlkey=k&dl=1&raw=1`;
    if (state.alreadyExists.has(path)) {
      return res.status(409).json({
        error_summary: "shared_link_already_exists/..",
        error: { ".tag": "shared_link_already_exists", shared_link_already_exists: { ".tag": "metadata", metadata: { url } } },
      });
    }
    state.links.set(path, url);
    res.json({ url, path_lower: path });
  });

  app.post("/2/files/get_thumbnail_v2", (req, res) => {
    if (req.headers.authorization === "Bearer nothumbs400") {
      return res
        .status(400)
        .type("text/plain")
        .send(
          `Error in call to API function "files/get_thumbnail_v2": Your app (ID: 1) is not permitted to access this endpoint because it does not have the required scope 'files.content.read'. The owner of the app can enable the scope for the app using the Permissions tab on the App Console.`,
        );
    }
    if (req.headers.authorization === "Bearer nothumbs") {
      return res.status(401).json({
        error_summary: "missing_scope/..",
        error: { ".tag": "missing_scope", required_scope: "files.content.read" },
      });
    }
    const arg = JSON.parse(req.headers["dropbox-api-arg"]);
    state.lastThumbnailArg = req.headers["dropbox-api-arg"];
    res.type("application/octet-stream").send(Buffer.from(`JPEG:${arg.resource.path}:${arg.size[".tag"]}`));
  });

  return { app, state };
}

module.exports = { createFakeDropbox };
