import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

export default function FolderBrowser({ initialPath, onSelect, onClose, onError }) {
  const [path, setPath] = useState(initialPath || "");
  const [folders, setFolders] = useState(null);
  const [error, setError] = useState("");

  const open = useCallback(
    async (target) => {
      setFolders(null);
      setError("");
      try {
        const data = await api.browse(target);
        setPath(data.path);
        setFolders(data.folders);
      } catch (err) {
        const message = onError(err);
        // A typed-in path that doesn't exist: fall back to the root.
        if (err.code === "not_found" && target) return open("");
        setError(message);
        setFolders([]);
      }
    },
    [onError],
  );

  useEffect(() => {
    open(initialPath || "");
  }, [open, initialPath]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const parts = path.split("/").filter(Boolean);
  const crumbs = [{ name: "Dropbox", path: "" }, ...parts.map((name, i) => ({ name, path: "/" + parts.slice(0, i + 1).join("/") }))];

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Browse Dropbox folders">
        <div className="modal-header">
          <div>
            <div className="card-title m-0">📂 Browse Dropbox</div>
            <div className="breadcrumbs">
              {crumbs.map((c, i) => (
                <React.Fragment key={c.path}>
                  {i > 0 && <span className="text-muted">/</span>}
                  <button type="button" className="crumb" onClick={() => open(c.path)} disabled={i === crumbs.length - 1}>
                    {c.name}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {folders === null ? (
            <div className="empty">
              <span className="spinner" /> Loading…
            </div>
          ) : (
            <>
              {error && <div className="alert alert-error m-12">{error}</div>}
              {path && (
                <button type="button" className="folder-row text-muted" onClick={() => open(crumbs[crumbs.length - 2].path)}>
                  ⬆️ <span className="mono">.. (up one level)</span>
                </button>
              )}
              {folders.map((f) => (
                <button type="button" key={f.path} className="folder-row" onClick={() => open(f.path)}>
                  📁 <span className="mono">{f.name}</span>
                </button>
              ))}
              {folders.length === 0 && !error && <div className="empty">No subfolders here</div>}
            </>
          )}
        </div>

        <div className="modal-footer">
          <span className="mono text-sm text-accent truncate">{path || "/"}</span>
          <div className="flex gap-8">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onSelect(path)} disabled={folders === null}>
              ✓ Select This Folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
