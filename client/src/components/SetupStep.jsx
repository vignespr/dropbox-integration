import React, { useEffect, useRef, useState } from "react";
import { api, stream } from "../api.js";
import FolderBrowser from "./FolderBrowser.jsx";
import ProgressBar from "./ProgressBar.jsx";

const LOCAL_PATH = /^([A-Za-z]:[\\/]|\\\\|~\/|\/Users\/|\/home\/)/;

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

  return (
    <section className="card mb-20">
      <h2 className="card-title">🔑 Dropbox API Token</h2>
      {session.connected && !editing ? (
        <div className="flex items-center justify-between gap-12">
          <div className="alert alert-success flex-1">
            ✓ Connected as <strong>{session.account.name}</strong>
            {session.account.email && <span className="text-muted"> · {session.account.email}</span>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
            Use a different token
          </button>
        </div>
      ) : (
        <form onSubmit={connect}>
          <p className="card-subtitle">
            In the{" "}
            <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer">
              Dropbox App Console
            </a>
            , open your app → <strong>Permissions</strong> and enable <code>files.metadata.read</code>,{" "}
            <code>files.content.read</code>, <code>sharing.read</code> and <code>sharing.write</code>, then go to{" "}
            <strong>Settings</strong> → <strong>Generate access token</strong>. Generated tokens expire after about 4
            hours.
          </p>
          <div className="form-group">
            <label htmlFor="token">Access token</label>
            <div className="flex gap-8">
              <input
                id="token"
                className="input mono"
                type={show ? "text" : "password"}
                placeholder="sl.xxxxxxxxxxxxxxxxxxxx…"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow(!show)}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </div>
          <div className="flex gap-8">
            <button type="submit" className="btn btn-primary" disabled={!token.trim() || busy}>
              {busy ? (
                <>
                  <span className="spinner" /> Verifying…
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
          {error && <div className="alert alert-error mt-12">{error}</div>}
        </form>
      )}
    </section>
  );
}

function ScanCard({ session, onScanned, onError }) {
  const [folder, setFolder] = useState(session.root || "");
  const [browsing, setBrowsing] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total, code }
  const [result, setResult] = useState(null); // { count, emptyFolders }
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const scan = async (e) => {
    e.preventDefault();
    const path = folder.trim();
    if (LOCAL_PATH.test(path)) {
      setError(
        "That looks like a path on this computer. Use the Dropbox path instead, for example /Products/Season2025. Browse helps you find it.",
      );
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError("");
    setResult(null);
    setProgress({ done: 0, total: 0 });
    try {
      const done = await stream(
        "/scan",
        { path },
        (event, data) => {
          if (event === "start") setProgress({ done: 0, total: data.total });
          if (event === "progress") setProgress(data);
        },
        ctrl.signal,
      );
      onScanned(done);
      setResult({ count: done.styles.length, emptyFolders: done.emptyFolders });
    } catch (err) {
      if (!ctrl.signal.aborted) setError(onError(err));
    }
    setProgress(null);
  };

  const scanning = progress !== null;

  return (
    <section className="card mb-20">
      <h2 className="card-title">📂 Scan Product Folder</h2>
      <p className="card-subtitle">
        Choose the Dropbox folder that holds one subfolder per style code (for example <code>/Products/Season2025</code>
        ). Each subfolder's name becomes a style code and the images inside it are catalogued.
      </p>
      <form onSubmit={scan}>
        <div className="form-group">
          <label htmlFor="folder">Dropbox folder path</label>
          <div className="flex gap-8">
            <input
              id="folder"
              className="input mono"
              placeholder="/YourFolder/StyleCodeParent"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              disabled={!session.connected || scanning}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm nowrap"
              onClick={() => setBrowsing(true)}
              disabled={!session.connected || scanning}
            >
              📂 Browse
            </button>
          </div>
        </div>
        {scanning ? (
          <div className="flex items-center gap-12">
            <ProgressBar done={progress.done} total={progress.total} />
            <span className="text-sm text-muted nowrap">
              {progress.total ? `${progress.done}/${progress.total} folders` : "Listing folders…"}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!session.connected || !folder.trim()}>
            🔍 Scan Folder
          </button>
        )}
      </form>
      {error && <div className="alert alert-error mt-12">{error}</div>}
      {result && (
        <div className="alert alert-success mt-12">
          Found {result.count} style code{result.count === 1 ? "" : "s"} with images.
          {result.emptyFolders > 0 &&
            ` ${result.emptyFolders} subfolder${result.emptyFolders === 1 ? " has" : "s have"} no images and ${result.emptyFolders === 1 ? "was" : "were"} skipped.`}
        </div>
      )}
      {browsing && session.connected && (
        <FolderBrowser
          initialPath={folder.trim().startsWith("/") ? folder.trim() : ""}
          onError={onError}
          onClose={() => setBrowsing(false)}
          onSelect={(path) => {
            setFolder(path || "/");
            setBrowsing(false);
          }}
        />
      )}
    </section>
  );
}

function ScanResults({ styles }) {
  return (
    <section className="card mb-20">
      <div className="flex items-center gap-12 mb-16">
        <h2 className="card-title m-0">✅ Scan Results</h2>
        <span className="badge badge-green">{styles.length} style codes</span>
      </div>
      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Style Code</th>
              <th>Images</th>
              <th>Files</th>
            </tr>
          </thead>
          <tbody>
            {styles.map((s, i) => (
              <tr key={s.code}>
                <td className="text-muted mono">{i + 1}</td>
                <td className="text-accent strong">{s.code}</td>
                <td>
                  <span className="badge badge-accent">{s.files.length}</span>
                </td>
                <td className="text-muted text-sm">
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
      <div className="section-header">
        <div>
          <h1 className="section-title">📁 Connect Dropbox</h1>
          <p className="section-desc">Connect with an access token, then scan your product image folder.</p>
        </div>
      </div>
      <div className="narrow">
        <TokenCard session={session} onConnected={onConnected} />
        <ScanCard key={session.account?.id || "none"} session={session} onScanned={onScanned} onError={onError} />
        {session.styles.length > 0 && <ScanResults styles={session.styles} />}
      </div>
      <div className="nav-row">
        <div />
        <button type="button" className="btn btn-primary btn-lg" onClick={onNext} disabled={!canProceed}>
          Next: Select Styles →
        </button>
      </div>
    </div>
  );
}
