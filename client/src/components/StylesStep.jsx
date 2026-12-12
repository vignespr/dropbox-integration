import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Download, FileSpreadsheet, Images, Link2, ListChecks, Loader2, Search, SquareCheck, X } from "lucide-react";
import { api, downloadExport, stream } from "../api.js";
import StyleCard from "./StyleCard.jsx";
import ImageRow from "./ImageRow.jsx";
import ManualAdd from "./ManualAdd.jsx";
import ProgressBar from "./ProgressBar.jsx";
import Checkbox from "./Checkbox.jsx";
import Alert from "./Alert.jsx";

// Case- and accent-insensitive, so "uni" finds "Ünïcode".
const fold = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const countFiles = (styles) => {
  let total = 0;
  let linked = 0;
  let failed = 0;
  for (const s of styles) {
    total += s.files.length;
    for (const f of s.files) {
      if (f.url) linked++;
      else if (f.error) failed++;
    }
  }
  return { total, linked, failed };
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
      <div className="toolbar">
        <div className="input-icon">
          <Search size={17} />
          <input
            className="input"
            type="search"
            placeholder="Search style codes"
            aria-label="Search style codes"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button type="button" className="btn btn-secondary" onClick={toggleAll} disabled={!filtered.length}>
          <SquareCheck size={17} />
          {allFilteredSelected ? "Deselect All" : "Select All"}
          {search && " (filtered)"}
        </button>
        <span className="toolbar-spacer" />
        <span className="selection-note">
          <strong>{selected.size}</strong> of {styles.length} selected
        </span>
      </div>
      {filtered.length === 0 ? (
        <div className="empty card mb-20">
          <Search size={26} />
          No style codes match “{search}”.
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSearch("")}>
            <X size={15} /> Clear search
          </button>
        </div>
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
    <section className="card">
      <div className="summary">
        <div className="summary-main">
          <div className="row">
            <FileSpreadsheet size={20} color="var(--success)" />
            <h2 className="card-title">Export to Excel</h2>
          </div>
          <p className="card-desc mt-8">
            One row per style: the style code, then <strong>Image Link 1</strong>, <strong>Image Link 2</strong>… in the
            order shown below. A Summary sheet shows how many links each style has.
          </p>
          <div className="scope mt-12" role="radiogroup" aria-label="Which styles to export">
            {[
              { id: "selected", label: `Selected styles (${selectedCount})` },
              { id: "all", label: `All styles (${totalCount})` },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={scope === opt.id}
                className={`scope-option ${scope === opt.id ? "active" : ""}`}
                onClick={() => setScope(opt.id)}
              >
                <span className="radio" aria-hidden="true" />
                {opt.label}
              </button>
            ))}
          </div>
          {error && (
            <Alert type="error" className="mt-12">
              {error}
            </Alert>
          )}
        </div>
        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={run}
          disabled={busy || (scope === "selected" && selectedCount === 0)}
        >
          {busy ? (
            <>
              <Loader2 size={18} className="spin" /> Preparing…
            </>
          ) : (
            <>
              <Download size={18} /> Download Excel
            </>
          )}
        </button>
      </div>
    </section>
  );
}

// A style's Dropbox folder(s): remembered since the scan (several when a code was in more than
// one scanned folder), or for older catalogues worked out from the single scanned folder.
// Manually added styles have none.
const styleFolders = (style, roots) => {
  if (style.manual) return null;
  if (style.folders?.length) return style.folders;
  if (style.folder) return [style.folder];
  return roots?.length === 1 ? [`${roots[0] === "/" ? "" : roots[0]}/${style.code}`] : null;
};

function LinksView({ styles, roots, selected, setSelected, updateStyles, onError }) {
  const shown = useMemo(() => styles.filter((s) => selected.has(s.code)), [styles, selected]);
  const { total, linked, failed } = countFiles(shown);
  const [progress, setProgress] = useState(null); // { done, total }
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
    setProgress({ done: 0, total: 0 });
    try {
      await stream(
        "/links",
        { paths: shown.flatMap((s) => s.files.filter((f) => !f.url).map((f) => f.path)) },
        (event, data) => {
          if (event === "start") setProgress({ done: 0, total: data.total });
          if (event === "progress") {
            pending.set(data.path, data.url ? { url: data.url, error: undefined } : { error: data.error });
            setProgress({ done: data.done, total: data.total });
          }
        },
        ctrl.signal,
      );
    } catch (err) {
      if (!ctrl.signal.aborted) setError(onError(err));
    } finally {
      clearInterval(timer);
      applyResults(pending);
      setProgress(null);
    }
  };

  // Reorder / remove is local: the catalogue lives in the browser and the export uses this order.
  const onCommit = (code, files) => updateStyles((all) => all.map((s) => (s.code === code ? { ...s, files } : s)));

  // Re-read one style folder. Images still there keep their current order and links; images
  // that came back (or are new in Dropbox) go at the end; images deleted in Dropbox drop out.
  const onRefresh = async (style) => {
    const folders = styleFolders(style, roots);
    try {
      const { files: fresh } = await api.refreshStyle(folders);
      const freshPaths = new Set(fresh.map((f) => f.path));
      const kept = style.files.filter((f) => freshPaths.has(f.path));
      const keptPaths = new Set(kept.map((f) => f.path));
      const added = fresh.filter((f) => !keptPaths.has(f.path)).map((f) => ({ ...f, url: null }));
      updateStyles((all) =>
        all.map((s) => {
          if (s.code !== style.code) return s;
          // Re-merge against the latest state, in case links arrived meanwhile.
          const latest = new Map(s.files.map((f) => [f.path, f]));
          return { ...s, folders, files: [...kept.map((f) => latest.get(f.path) || f), ...added] };
        }),
      );
      return { added: added.length, gone: style.files.length - kept.length };
    } catch (err) {
      return { error: onError(err) };
    }
  };

  const onExport = async (scope) => {
    try {
      await downloadExport(scope === "all" ? styles : styles.filter((s) => selected.has(s.code)));
      return "";
    } catch (err) {
      return onError(err);
    }
  };

  const fetching = progress !== null;
  const missing = total - linked;

  const none = shown.length === 0;
  const allChecked = selected.size === 0 || none ? false : styles.every((s) => selected.has(s.code)) ? true : "mixed";
  const setAll = (on) => setSelected(on ? new Set(styles.map((s) => s.code)) : new Set());
  const toggleStyle = (code, on) =>
    setSelected((prev) => {
      const next = new Set(prev);
      on ? next.add(code) : next.delete(code);
      return next;
    });

  return (
    <div className="stack">
      <section className="card">
        <div className="summary">
          <div className="summary-main">
            <div className="row">
              <Link2 size={20} color="var(--primary)" />
              <h2 className="card-title">Public share links</h2>
            </div>
            <p className="card-desc mt-8">
              {none
                ? "No styles are ticked. Tick the styles below whose links you want."
                : `Creates a public Dropbox link for every image in the ${shown.length} selected style${shown.length === 1 ? "" : "s"}, reusing links that already exist.`}
            </p>
            {fetching ? (
              <div className="mt-16">
                <ProgressBar
                  done={progress.done}
                  total={progress.total}
                  label={progress.total ? `${progress.done} of ${progress.total} links` : "Starting…"}
                />
              </div>
            ) : (
              <div className="stats">
                <div>
                  <div className={`stat-value ${missing === 0 && total > 0 ? "ok" : ""}`}>
                    {linked}/{total}
                  </div>
                  <div className="stat-label">image links ready</div>
                </div>
                {failed > 0 && (
                  <div>
                    <div className="stat-value bad">{failed}</div>
                    <div className="stat-label">failed · fetch again to retry</div>
                  </div>
                )}
              </div>
            )}
            {error && (
              <Alert type="error" className="mt-12">
                {error}
              </Alert>
            )}
          </div>
          {fetching ? (
            <button type="button" className="btn btn-secondary btn-lg" onClick={() => abortRef.current?.abort()}>
              Stop
            </button>
          ) : none ? (
            <button type="button" className="btn btn-primary btn-lg" disabled>
              <Link2 size={18} /> Fetch Image Links
            </button>
          ) : missing === 0 ? (
            <span className="btn btn-success btn-lg" role="status" style={{ cursor: "default" }}>
              <CheckCircle2 size={18} /> All Links Fetched
            </span>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" onClick={fetchLinks}>
              <Link2 size={18} /> {linked === 0 ? "Fetch Image Links" : `Fetch ${missing} Remaining`}
            </button>
          )}
        </div>
      </section>

      {styles.some((s) => s.files.some((f) => f.url)) && (
        <ExportCard selectedCount={selected.size} totalCount={styles.length} onExport={onExport} />
      )}

      <div>
        <div className="row mb-16 mt-16">
          <h2 className="card-title grow">Images per style</h2>
          <span className="small muted">Drag an image (or use the arrows) to change its position in the export.</span>
        </div>
        <div className="select-all-bar">
          <Checkbox checked={allChecked} onChange={setAll} className="select-all">
            <span className="strong">Select all</span>
          </Checkbox>
          <span className="small muted">
            {shown.length} of {styles.length} style{styles.length === 1 ? "" : "s"} selected · unticked styles are left out of
            links and export
          </span>
        </div>
        <div className="style-rows">
          {styles.map((s) => (
            <ImageRow
              key={s.code}
              style={s}
              included={selected.has(s.code)}
              onToggle={(on) => toggleStyle(s.code, on)}
              onCommit={onCommit}
              onRefresh={styleFolders(s, roots) ? onRefresh : null}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function StylesStep({ styles, roots, updateStyles, selected, setSelected, onError, onBack }) {
  const [view, setView] = useState("select");

  const onAdd = (codes) => {
    const existing = new Set(styles.map((s) => s.code));
    const added = [...new Set(codes)].filter((c) => !existing.has(c));
    updateStyles((all) => [...all, ...added.map((code) => ({ code, manual: true, files: [] }))]);
    setSelected((prev) => new Set([...prev, ...codes]));
    return true;
  };

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Style Codes & Image Links</h1>
          <p className="page-desc">Choose the styles you need, create their share links, set the image order and export.</p>
        </div>
        <div className="segmented" role="tablist" aria-label="View">
          <button
            type="button"
            role="tab"
            aria-selected={view === "select"}
            className={`tab ${view === "select" ? "active" : ""}`}
            onClick={() => setView("select")}
          >
            <Images size={16} /> Select Styles <span className="count">{selected.size}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "links"}
            className={`tab ${view === "links" ? "active" : ""}`}
            onClick={() => setView("links")}
          >
            <Link2 size={16} /> Image Links
          </button>
        </div>
      </div>

      {view === "select" ? (
        <SelectView styles={styles} selected={selected} setSelected={setSelected} onAdd={onAdd} />
      ) : (
        <LinksView styles={styles} roots={roots} selected={selected} setSelected={setSelected} updateStyles={updateStyles} onError={onError} />
      )}

      <div className="nav-row">
        <button type="button" className="btn btn-secondary" onClick={view === "links" ? () => setView("select") : onBack}>
          <ArrowLeft size={17} /> Back
        </button>
        {view === "select" && (
          <button type="button" className="btn btn-primary btn-lg" onClick={() => setView("links")} disabled={selected.size === 0}>
            Continue with {selected.size} style{selected.size === 1 ? "" : "s"} <ArrowRight size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
