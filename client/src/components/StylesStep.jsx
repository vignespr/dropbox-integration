import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, downloadExport, stream } from "../api.js";
import StyleCard from "./StyleCard.jsx";
import ImageRow from "./ImageRow.jsx";
import ManualAdd from "./ManualAdd.jsx";
import ProgressBar from "./ProgressBar.jsx";

// Case- and accent-insensitive, so "uni" finds "Ünïcode".
const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const countFiles = (styles) => {
  let total = 0;
  let linked = 0;
  for (const s of styles) {
    total += s.files.length;
    for (const f of s.files) if (f.url) linked++;
  }
  return { total, linked };
};

function SelectView({ styles, selected, setSelected, onAdd }) {
  const [search, setSearch] = useState("");
  const filtered = useMemo(() => {
    const q = fold(search.trim());
    return q ? styles.filter((s) => fold(s.code).includes(q)) : styles;
  }, [styles, search]);
  const allFilteredSelected = filtered.length > 0 && filtered.every((s) => selected.has(s.code));

  const toggle = (code) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(code) ? next.delete(code) : next.add(code);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const s of filtered) allFilteredSelected ? next.delete(s.code) : next.add(s.code);
      return next;
    });

  return (
    <>
      <div className="flex items-center justify-between gap-12 mb-12">
        <input
          className="input search"
          type="search"
          placeholder="🔍 Search style codes…"
          aria-label="Search style codes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAll} disabled={!filtered.length}>
          {allFilteredSelected ? "Deselect All" : "Select All"}
          {search && " (filtered)"}
        </button>
      </div>
      {filtered.length === 0 ? (
        <div className="alert alert-info mb-20">No style codes match "{search}".</div>
      ) : (
        <div className="style-grid">
          {filtered.map((s) => (
            <StyleCard key={s.code} style={s} isSelected={selected.has(s.code)} onToggle={() => toggle(s.code)} />
          ))}
        </div>
      )}
      <ManualAdd onAdd={onAdd} />
    </>
  );
}

function ExportCard({ selectedCount, totalCount, onExport }) {
  const [scope, setScope] = useState("selected");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true);
    setError("");
    setError((await onExport(scope)) || "");
    setBusy(false);
  };

  return (
    <section className="card card-accent mb-20">
      <div className="flex items-start justify-between gap-20 wrap">
        <div className="flex-1">
          <div className="strong text-accent mb-4">📥 Export Image Links</div>
          <div className="text-sm text-muted mb-12">
            Downloads an Excel file. The <strong>Image Links</strong> sheet has a Style Code column followed by Image Link 1,
            Image Link 2 and so on, in the order shown below. A <strong>Summary</strong> sheet lists link counts per style.
          </div>
          <div className="flex items-center gap-8 wrap" role="radiogroup" aria-label="Export scope">
            <span className="text-sm text-muted strong">Export:</span>
            {[
              { id: "selected", label: `Selected styles (${selectedCount})` },
              { id: "all", label: `All styles (${totalCount})` },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={scope === opt.id}
                className={`chip ${scope === opt.id ? "active" : ""}`}
                onClick={() => setScope(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {error && <div className="alert alert-error mt-12">{error}</div>}
        </div>
        <button
          type="button"
          className="btn btn-primary nowrap"
          onClick={run}
          disabled={busy || (scope === "selected" && selectedCount === 0)}
        >
          {busy ? (
            <>
              <span className="spinner" /> Exporting…
            </>
          ) : (
            "⬇ Download Excel"
          )}
        </button>
      </div>
    </section>
  );
}

function LinksView({ styles, selected, updateStyles, onError }) {
  const shown = useMemo(() => styles.filter((s) => selected.has(s.code)), [styles, selected]);
  const { total, linked } = countFiles(shown);
  const [progress, setProgress] = useState(null); // { done, total }
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Link results arrive fast; buffer them and apply to state a few times a second.
  const applyResults = (results) => {
    if (!results.size) return;
    const batch = new Map(results);
    results.clear();
    updateStyles((all) =>
      all.map((s) =>
        s.files.some((f) => batch.has(f.path))
          ? { ...s, files: s.files.map((f) => (batch.has(f.path) ? { ...f, ...batch.get(f.path) } : f)) }
          : s,
      ),
    );
  };

  const fetchLinks = async () => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const pending = new Map();
    const timer = setInterval(() => applyResults(pending), 300);
    setError("");
    setSummary(null);
    setProgress({ done: 0, total: 0 });
    try {
      const done = await stream(
        "/links",
        { codes: shown.map((s) => s.code) },
        (event, data) => {
          if (event === "start") setProgress({ done: 0, total: data.total });
          if (event === "progress") {
            pending.set(data.path, data.url ? { url: data.url, error: undefined } : { error: data.error });
            setProgress({ done: data.done, total: data.total });
          }
        },
        ctrl.signal,
      );
      setSummary(done);
    } catch (err) {
      if (!ctrl.signal.aborted) setError(onError(err));
    } finally {
      clearInterval(timer);
      applyResults(pending);
      setProgress(null);
    }
  };

  const onCommit = async (code, files, previous) => {
    const setFiles = (next) => updateStyles((all) => all.map((s) => (s.code === code ? { ...s, files: next } : s)));
    setFiles(files);
    try {
      await api.setFiles(code, files.map((f) => f.path));
      return true;
    } catch (err) {
      onError(err);
      setFiles(previous);
      return false;
    }
  };

  const onExport = async (scope) => {
    try {
      await downloadExport(scope === "all" ? null : [...selected]);
      return "";
    } catch (err) {
      return onError(err);
    }
  };

  const fetching = progress !== null;
  const missing = total - linked;

  if (shown.length === 0) {
    return <div className="alert alert-warn">No styles selected. Pick some in the Select Styles tab.</div>;
  }

  return (
    <div>
      <section className="card mb-20 flex items-center gap-20 wrap">
        <div className="flex-1">
          <div className="strong">🔗 Public Dropbox Share Links</div>
          <div className="text-sm text-muted mt-4">
            Creates (or reuses) a public share link for every image in the {shown.length} selected style
            {shown.length === 1 ? "" : "s"}. Drag images, or use ← →, to set the order used in the export.
          </div>
          {fetching ? (
            <div className="flex items-center gap-12 mt-8">
              <ProgressBar done={progress.done} total={progress.total} />
              <span className="text-sm text-muted nowrap">
                {progress.done}/{progress.total} links
              </span>
            </div>
          ) : (
            <div className={`text-sm strong mt-8 ${missing === 0 && total > 0 ? "text-green" : "text-muted"}`}>
              {linked}/{total} image links ready.
              {summary?.failed > 0 && <span className="text-red"> {summary.failed} failed; fetch again to retry them.</span>}
            </div>
          )}
          {error && <div className="alert alert-error mt-12">{error}</div>}
        </div>
        {fetching ? (
          <button type="button" className="btn btn-ghost" onClick={() => abortRef.current?.abort()}>
            Stop
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={fetchLinks} disabled={missing === 0}>
            {linked === 0 ? "🔗 Fetch Image Links" : missing === 0 ? "✓ All Links Fetched" : `🔗 Fetch ${missing} Remaining`}
          </button>
        )}
      </section>

      {styles.some((s) => s.files.some((f) => f.url)) && (
        <ExportCard selectedCount={selected.size} totalCount={styles.length} onExport={onExport} />
      )}

      <div className="image-table">
        <div className="image-table-head">
          <div>Style Code</div>
          <div>Images & Links</div>
        </div>
        {shown.map((s) => (
          <ImageRow key={s.code} style={s} onCommit={onCommit} />
        ))}
      </div>
    </div>
  );
}

export default function StylesStep({ styles, updateStyles, selected, setSelected, onError, onBack }) {
  const [view, setView] = useState("select");
  const [addError, setAddError] = useState("");

  const onAdd = async (codes) => {
    setAddError("");
    try {
      const { styles: next } = await api.addStyles(codes);
      updateStyles(() => next);
      setSelected((prev) => new Set([...prev, ...codes]));
      return true;
    } catch (err) {
      setAddError(onError(err));
      return false;
    }
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">🏷️ Style Codes & Image Links</h1>
          <p className="section-desc">Choose styles, fetch their share links, set image order and export.</p>
        </div>
        <div className="flex items-center gap-12">
          <span className="badge badge-accent">
            {selected.size} of {styles.length} selected
          </span>
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={view === "select"} className={`tab ${view === "select" ? "active" : ""}`} onClick={() => setView("select")}>
              ✅ Select Styles
            </button>
            <button type="button" role="tab" aria-selected={view === "links"} className={`tab ${view === "links" ? "active" : ""}`} onClick={() => setView("links")}>
              🔗 Image Links
            </button>
          </div>
        </div>
      </div>

      {addError && <div className="alert alert-error mb-20">{addError}</div>}

      {view === "select" ? (
        <SelectView styles={styles} selected={selected} setSelected={setSelected} onAdd={onAdd} />
      ) : (
        <LinksView styles={styles} selected={selected} updateStyles={updateStyles} onError={onError} />
      )}

      <div className="nav-row">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          ← Back
        </button>
        {view === "select" && (
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setView("links")} disabled={selected.size === 0}>
            Next: Image Links → ({selected.size})
          </button>
        )}
      </div>
    </div>
  );
}
