import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, CircleHelp, Cloud, Eye, EyeOff, Folder, FolderOpen, Loader2, Plus, ScanSearch, X } from "lucide-react";
import { api, stream } from "../api.js";
import FolderBrowser from "./FolderBrowser.jsx";
import ProgressBar from "./ProgressBar.jsx";
import Alert from "./Alert.jsx";

const LOCAL_PATH = /^([A-Za-z]:[\\/]|\\\\|~\/|\/Users\/|\/home\/)/;

function CardHead({ num, done, title, desc }) {
  return (
    <div className="card-head">
      <span className={`card-num ${done ? "done" : ""}`}>{done ? <Check size={16} strokeWidth={3} /> : num}</span>
      <div>
        <h2 className="card-title">{title}</h2>
        {desc && <p className="card-desc">{desc}</p>}
      </div>
    </div>
  );
}

function TokenCard({ session, onConnected }) {
  const [editing, setEditing] = useState(!session.connected);
  const [token, setToken] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session.connected) setEditing(true);
  }, [session.connected]);

  const connect = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onConnected(await api.connect(token));
      setToken("");
      setEditing(false);
    } catch (err) {
      // A rejected token here is just a form error: the server keeps any working connection.
      setError(err.message);
    }
    setBusy(false);
  };

  const connected = session.connected && !editing;

  return (
    <section className="card">
      <CardHead
        num={1}
        done={session.connected}
        title="Connect your Dropbox"
        desc={connected ? null : "Paste an access token from your Dropbox app. It stays on the server and is never shown again."}
      />
      {connected ? (
        <div className="connected">
          <span className="connected-icon">
            <Cloud size={20} />
          </span>
          <div className="connected-text">
            <strong>Connected as {session.account.name}</strong>
            {session.account.email && <span>{session.account.email}</span>}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
            Use a different token
          </button>
        </div>
      ) : (
        <form onSubmit={connect}>
          <details className="help">
            <summary>
              <CircleHelp size={17} /> How do I get a token?
              <ChevronRight size={16} className="chev" />
            </summary>
            <ol>
              <li>
                Open the{" "}
                <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer">
                  Dropbox App Console
                </a>{" "}
                and select your app (or create one).
              </li>
              <li>
                On the <strong>Permissions</strong> tab, tick only these five, then click <strong>Submit</strong>:
                <ul className="scope-list">
                  <li>
                    <code>account_info.read</code> shows which account is connected
                  </li>
                  <li>
                    <code>files.metadata.read</code> lists your folders and images
                  </li>
                  <li>
                    <code>files.content.read</code> shows image previews
                  </li>
                  <li>
                    <code>sharing.read</code> reuses links that already exist
                  </li>
                  <li>
                    <code>sharing.write</code> creates the public links
                  </li>
                </ul>
                Leave every other permission unticked. This app never edits, moves or deletes your files.
              </li>
              <li>
                On the <strong>Settings</strong> tab, click <strong>Generate</strong> under “Generated access token” and
                copy it here.
              </li>
              <li>Generated tokens expire after about 4 hours. If that happens, just paste a new one.</li>
            </ol>
          </details>
          <div className="field">
            <label htmlFor="token">Access token</label>
            <div className="input-wrap">
              <input
                id="token"
                className="input mono"
                type={show ? "text" : "password"}
                placeholder="sl.u.AbCdEf…"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <button
                type="button"
                className="reveal"
                onClick={() => setShow(!show)}
                aria-label={show ? "Hide token" : "Show token"}
                title={show ? "Hide token" : "Show token"}
              >
                {show ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>
          {error && (
            <Alert type="error" className="mb-16">
              {error}
            </Alert>
          )}
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={!token.trim() || busy}>
              {busy ? (
                <>
                  <Loader2 size={17} className="spin" /> Verifying…
                </>
              ) : (
                "Verify & Connect"
              )}
            </button>
            {session.connected && (
              <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

const displayPath = (p) => p || "/";

function ScanCard({ session, onScanned, onError }) {
  const [folders, setFolders] = useState(() => session.roots || []);
  const [typed, setTyped] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total, code }
  const [result, setResult] = useState(null); // { count, folders, emptyFolders, merged }
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Losing the connection closes the folder browser, so it doesn't reappear after reconnecting.
  useEffect(() => {
    if (!session.connected) setBrowsing(false);
  }, [session.connected]);

  // Add folders to the list (ignoring ones already there, in any letter case). Returns false if invalid.
  const addFolders = (paths) => {
    const cleaned = paths.map((p) => p.trim()).filter((p) => p !== "" || paths.length === 1);
    const local = cleaned.find((p) => LOCAL_PATH.test(p));
    if (local) {
      setError(
        "That looks like a path on this computer. Use the Dropbox path instead, for example /Products/Season2025. Browse helps you find it.",
      );
      return false;
    }
    setError("");
    setFolders((prev) => {
      const have = new Set(prev.map((p) => displayPath(p).toLowerCase()));
      const next = [...prev];
      for (const p of cleaned.map((x) => (x === "" || x.startsWith("/") ? x : "/" + x))) {
        const key = displayPath(p).toLowerCase();
        if (!have.has(key)) {
          have.add(key);
          next.push(displayPath(p));
        }
      }
      return next;
    });
    return true;
  };

  const addTyped = () => {
    if (typed.trim() && addFolders([typed])) setTyped("");
  };

  const scan = async (e) => {
    e.preventDefault();
    // A path typed but not yet added is included, so nothing is silently left out.
    let paths = folders;
    if (typed.trim()) {
      if (!addFolders([typed])) return;
      paths = [...folders, typed.trim()];
      setTyped("");
    }
    if (!paths.length) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError("");
    setResult(null);
    setProgress({ done: 0, total: 0 });
    try {
      const done = await stream(
        "/scan",
        { paths },
        (event, data) => {
          if (event === "start") setProgress({ done: 0, total: data.total });
          if (event === "progress") setProgress(data);
        },
        ctrl.signal,
      );
      onScanned(done);
      setFolders(done.roots);
      setResult({ count: done.styles.length, folders: done.roots.length, emptyFolders: done.emptyFolders, merged: done.merged || 0 });
    } catch (err) {
      if (!ctrl.signal.aborted) setError(onError(err));
    }
    setProgress(null);
  };

  const scanning = progress !== null;
  const disabled = !session.connected;
  const count = folders.length + (typed.trim() ? 1 : 0);

  return (
    <section className="card">
      <CardHead
        num={2}
        done={session.styles.length > 0}
        title="Choose your product folders"
        desc="Add one or more folders that each hold one subfolder per style code. Each subfolder name becomes a style code, and its images are collected."
      />
      {disabled && (
        <Alert type="info" className="mb-16">
          Connect Dropbox first, then you can browse your folders here.
        </Alert>
      )}
      <form onSubmit={scan}>
        {folders.length > 0 && (
          <ul className="folder-chips" aria-label="Folders to scan">
            {folders.map((f) => (
              <li key={f.toLowerCase()} className="folder-chip">
                <Folder size={17} fill="#dbeafe" color="#3b82f6" />
                <span className="mono truncate grow" title={f}>
                  {f}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setFolders((prev) => prev.filter((x) => x !== f))}
                  disabled={scanning}
                  aria-label={`Remove ${f}`}
                  title="Remove from the list"
                >
                  <X size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="field">
          <label htmlFor="folder">{folders.length ? "Add another folder" : "Dropbox folder"}</label>
          <div className="input-row">
            <input
              id="folder"
              className="input mono"
              placeholder="/Products/Season2025"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && typed.trim()) {
                  e.preventDefault();
                  addTyped();
                }
              }}
              disabled={disabled || scanning}
            />
            <button type="button" className="btn btn-secondary" onClick={addTyped} disabled={disabled || scanning || !typed.trim()}>
              <Plus size={17} /> Add
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setBrowsing(true)} disabled={disabled || scanning}>
              <FolderOpen size={17} /> Browse
            </button>
          </div>
          <p className="field-hint">
            Example layout: <code>/Products/Season2025/STYLE001/front.jpg</code>. In Browse you can tick several folders at
            once. A style code found in more than one folder is combined into one style.
          </p>
        </div>
        {scanning ? (
          <div className="row">
            <div className="grow">
              <ProgressBar
                done={progress.done}
                total={progress.total}
                label={progress.total ? `${progress.done} of ${progress.total} style folders` : "Looking for style folders…"}
              />
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="submit" className="btn btn-primary scan-btn" disabled={disabled || count === 0}>
            <ScanSearch size={17} /> {count > 1 ? `Scan ${count} Folders` : "Scan Folder"}
          </button>
        )}
      </form>
      {error && (
        <Alert type="error" className="mt-16">
          {error}
        </Alert>
      )}
      {result && (
        <Alert type="success" className="mt-16">
          Found <strong>{result.count}</strong> style code{result.count === 1 ? "" : "s"} with images
          {result.folders > 1 && ` across ${result.folders} folders`}.
          {result.merged > 0 &&
            ` ${result.merged} code${result.merged === 1 ? " was" : "s were"} in more than one folder and ${result.merged === 1 ? "was" : "were"} combined.`}
          {result.emptyFolders > 0 &&
            ` ${result.emptyFolders} subfolder${result.emptyFolders === 1 ? " has" : "s have"} no images and ${result.emptyFolders === 1 ? "was" : "were"} skipped.`}
        </Alert>
      )}
      {browsing && (
        <FolderBrowser
          initialPath={typed.trim().startsWith("/") ? typed.trim() : ""}
          onError={onError}
          onClose={() => setBrowsing(false)}
          onSelect={(paths) => {
            addFolders(paths);
            setBrowsing(false);
          }}
        />
      )}
    </section>
  );
}

const parentName = (p) => p.split("/").slice(0, -1).pop() || "/";

function ScanResults({ styles }) {
  const images = styles.reduce((n, s) => n + s.files.length, 0);
  const sources = new Set(styles.flatMap((s) => (s.folders || []).map(parentName)));
  const showFrom = sources.size > 1;
  return (
    <section className="card">
      <div className="row wrap mb-16">
        <h2 className="card-title grow">Scan Results</h2>
        <span className="badge badge-primary">{styles.length} style codes</span>
        <span className="badge">{images} images</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th style={{ width: 56 }}>#</th>
              <th>Style code</th>
              {showFrom && <th>From</th>}
              <th style={{ width: 90 }}>Images</th>
              <th>Files</th>
            </tr>
          </thead>
          <tbody>
            {styles.map((s, i) => (
              <tr key={s.code}>
                <td className="muted">{i + 1}</td>
                <td className="code-cell">{s.code}</td>
                {showFrom && <td className="muted small">{[...new Set((s.folders || []).map(parentName))].join(", ")}</td>}
                <td>{s.files.length}</td>
                <td className="muted small">
                  {s.files
                    .slice(0, 3)
                    .map((f) => f.name)
                    .join(", ")}
                  {s.files.length > 3 && ` +${s.files.length - 3} more`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function SetupStep({ session, onConnected, onScanned, onError, onNext }) {
  const canProceed = session.connected && session.styles.length > 0;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Connect Dropbox</h1>
          <p className="page-desc">Two quick steps: connect your account, then pick the folders with your product images.</p>
        </div>
      </div>
      <div className="narrow stack">
        <TokenCard session={session} onConnected={onConnected} />
        <ScanCard key={session.account?.id || "none"} session={session} onScanned={onScanned} onError={onError} />
        {session.styles.length > 0 && <ScanResults styles={session.styles} />}
      </div>
      <div className="nav-row">
        <span className="muted small">{canProceed ? "Ready when you are." : "Connect and scan a folder to continue."}</span>
        <button type="button" className="btn btn-primary btn-lg" onClick={onNext} disabled={!canProceed}>
          Next: Select Styles <ArrowRight size={18} />
        </button>
      </div>
    </div>
  );
}
