import React, { useCallback, useEffect, useState } from "react";
import { Check, ChevronRight, CornerLeftUp, Folder, FolderOpen, Home, Loader2, X } from "lucide-react";
import { api } from "../api.js";
import Alert from "./Alert.jsx";
import Checkbox from "./Checkbox.jsx";

export default function FolderBrowser({ initialPath, onSelect, onClose, onError }) {
  const [path, setPath] = useState(initialPath || "");
  const [folders, setFolders] = useState(null);
  const [error, setError] = useState("");
  // Folders ticked for adding; kept while browsing between folders. path -> display path
  const [picked, setPicked] = useState(() => new Map());
  const togglePick = (folderPath, on) =>
    setPicked((prev) => {
      const next = new Map(prev);
      on ? next.set(folderPath.toLowerCase(), folderPath) : next.delete(folderPath.toLowerCase());
      return next;
    });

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
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="browse-title">
        <div className="modal-header">
          <div>
            <h2 id="browse-title" className="modal-title">
              Choose a folder
            </h2>
            <p className="small muted">Open a folder by clicking its name. Tick folders to add several at once.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <nav className="breadcrumbs" aria-label="Current folder">
          {crumbs.map((c, i) => (
            <React.Fragment key={c.path}>
              {i > 0 && <ChevronRight size={14} className="crumb-sep" aria-hidden="true" />}
              <button type="button" className="crumb" onClick={() => open(c.path)} disabled={i === crumbs.length - 1}>
                {i === 0 ? <Home size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} /> : null}
                {c.name}
              </button>
            </React.Fragment>
          ))}
        </nav>

        <div className="modal-body">
          {folders === null ? (
            <div className="empty">
              <Loader2 size={22} className="spin" /> Loading folders…
            </div>
          ) : (
            <>
              {error && <Alert type="error" className="mb-16">{error}</Alert>}
              {path && (
                <button type="button" className="folder-row up" onClick={() => open(crumbs[crumbs.length - 2].path)}>
                  <CornerLeftUp size={18} /> Up one level
                </button>
              )}
              {folders.map((f) => (
                <div key={f.path} className="folder-item">
                  <Checkbox
                    checked={picked.has(f.path.toLowerCase())}
                    onChange={(on) => togglePick(f.path, on)}
                    label={`Tick ${f.name} to add it`}
                    className="folder-pick"
                  />
                  <button type="button" className="folder-row" onClick={() => open(f.path)} title={`Open ${f.name}`}>
                    <Folder size={20} fill="#dbeafe" /> <span className="truncate">{f.name}</span>
                    <ChevronRight size={16} className="chev" />
                  </button>
                </div>
              ))}
              {folders.length === 0 && !error && (
                <div className="empty">
                  <FolderOpen size={26} /> No subfolders here. You can still select this folder.
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <span className="modal-path" title={picked.size ? [...picked.values()].join("\n") : path || "/"}>
            {picked.size ? `${picked.size} folder${picked.size === 1 ? "" : "s"} ticked` : path || "/"}
          </span>
          <div className="row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Cancel
            </button>
            {picked.size > 0 ? (
              <button type="button" className="btn btn-primary btn-sm add-picked" onClick={() => onSelect([...picked.values()])}>
                <Check size={16} /> Add {picked.size} Folder{picked.size === 1 ? "" : "s"}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onSelect([path])} disabled={folders === null}>
                <Check size={16} /> Select This Folder
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
