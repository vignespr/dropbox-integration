import React, { useState } from "react";

export default function ManualAdd({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  const add = async (e) => {
    e.preventDefault();
    const codes = input.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (!codes.length) return;
    setBusy(true);
    if (await onAdd(codes)) {
      setInput("");
      setOpen(false);
    }
    setBusy(false);
  };

  return (
    <section className="card narrow-sm">
      <div className="flex items-center justify-between gap-12">
        <div>
          <div className="strong">➕ Add Style Codes Manually</div>
          <div className="text-sm text-muted">For styles that aren't in Dropbox. They're included in the export with no links.</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm nowrap" onClick={() => setOpen(!open)}>
          {open ? "Cancel" : "Add Codes"}
        </button>
      </div>
      {open && (
        <form onSubmit={add} className="mt-16">
          <div className="form-group">
            <label htmlFor="manual-codes">Style codes (one per line or comma-separated)</label>
            <textarea
              id="manual-codes"
              className="input"
              rows={4}
              placeholder={"STYLE001\nSTYLE002"}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!input.trim() || busy}>
            Add Codes
          </button>
        </form>
      )}
    </section>
  );
}
