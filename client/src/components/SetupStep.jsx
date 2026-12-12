import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, CircleHelp, Cloud, Eye, EyeOff, FolderOpen, Loader2, ScanSearch } from "lucide-react";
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
                On the <strong>Permissions</strong> tab, tick <code>files.metadata.read</code>,{" "}
                <code>files.content.read</code>, <code>sharing.read</code> and <code>sharing.write</code>, then{" "}
                <strong>Submit</strong>.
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

function ScanCard({ session, onScanned, onError }) {
  const [folder, setFolder] = useState(session.root || "");
  const [browsing, setBrowsing] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total, code }
  const [result, setResult] = useState(null); // { count, emptyFolders }
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Losing the connection closes the folder browser, so it doesn't reappear after reconnecting.
  useEffect(() => {
    if (!session.connected) setBrowsing(false);
  }, [session.connected]);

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
  const disabled = !session.connected;

  return (
    <section className="card">
      <CardHead
        num={2}
        done={session.styles.length > 0}
        title="Choose your product folder"
        desc="Pick the folder that has one subfolder per style code. Each subfolder name becomes a style code, and its images are collected."
      />
      {disabled && (
        <Alert type="info" className="mb-16">
          Connect Dropbox first, then you can browse your folders here.
        </Alert>
      )}
      <form onSubmit={scan}>
        <div className="field">
          <label htmlFor="folder">Dropbox folder</label>
          <div className="input-row">
            <input
              id="folder"
              className="input mono"
              placeholder="/Products/Season2025"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              disabled={disabled || scanning}
            />
            <button type="button" className="btn btn-secondary" onClick={() => setBrowsing(true)} disabled={disabled || scanning}>
              <FolderOpen size={17} /> Browse
            </button>
          </div>
          <p className="field-hint">
            Example layout: <code>/Products/Season2025/STYLE001/front.jpg</code>
          </p>
        </div>
        {scanning ? (
          <div className="row">
            <div className="grow">
              <ProgressBar
                done={progress.done}
                total={progress.total}
                label={progress.total ? `${progress.done} of ${progress.total} folders` : "Looking for style folders…"}
              />
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => abortRef.current?.abort()}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={disabled || !folder.trim()}>
            <ScanSearch size={17} /> Scan Folder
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
          Found <strong>{result.count}</strong> style code{result.count === 1 ? "" : "s"} with images.
          {result.emptyFolders > 0 &&
            ` ${result.emptyFolders} subfolder${result.emptyFolders === 1 ? " has" : "s have"} no images and ${result.emptyFolders === 1 ? "was" : "were"} skipped.`}
        </Alert>
      )}
      {browsing && (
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
  const images = styles.reduce((n, s) => n + s.files.length, 0);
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
              <th style={{ width: 90 }}>Images</th>
              <th>Files</th>
            </tr>
          </thead>
          <tbody>
            {styles.map((s, i) => (
              <tr key={s.code}>
                <td className="muted">{i + 1}</td>
                <td className="code-cell">{s.code}</td>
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
          <p className="page-desc">Two quick steps: connect your account, then pick the folder with your product images.</p>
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
