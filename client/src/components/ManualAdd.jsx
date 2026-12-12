import React, { useState } from "react";
import { Plus } from "lucide-react";

export default function ManualAdd({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");

  const add = (e) => {
    e.preventDefault();
    const codes = input.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    if (!codes.length) return;
    onAdd(codes);
    setInput("");
    setOpen(false);
  };

  return (
    <section className="card card-muted narrow">
      <div className="row wrap">
        <div className="grow">
          <h2 className="card-title">Add style codes manually</h2>
          <p className="card-desc">For styles that aren't in Dropbox. They appear in the export with empty link columns.</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(!open)}>
          {open ? "Cancel" : (
            <>
              <Plus size={16} /> Add Codes
            </>
          )}
        </button>
      </div>
      {open && (
        <form onSubmit={add} className="mt-16">
          <div className="field">
            <label htmlFor="manual-codes">Style codes</label>
            <textarea
              id="manual-codes"
              className="input"
              rows={4}
              placeholder={"STYLE001\nSTYLE002, STYLE003"}
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <p className="field-hint">One per line, or separated by commas. Codes that already exist are skipped.</p>
          </div>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!input.trim()}>
            <Plus size={16} /> Add Codes
          </button>
        </form>
      )}
    </section>
  );
}
