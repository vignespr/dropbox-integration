import React from "react";
import { Check, Link2, Loader2, LogOut, Unplug } from "lucide-react";

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        <Link2 size={19} strokeWidth={2.4} />
      </span>
      <span className="brand-name">Dropbox Link Generator</span>
    </div>
  );
}

export function LoadingScreen({ error }) {
  return (
    <div className="center-screen">
      <div className="loading">
        <Brand />
        {error ? (
          <div className="alert alert-error">{error}</div>
        ) : (
          <div className="row small">
            <Loader2 size={18} className="spin" /> Loading…
          </div>
        )}
      </div>
    </div>
  );
}

export function Header({ account, user, onDisconnect, onSignOut }) {
  return (
    <header className="app-header">
      <Brand />
      <div className="header-right">
        {account && (
          <>
          <span className="chip-status" title={account.email ? `Dropbox: ${account.email}` : "Dropbox connected"}>
            <span className="dot" aria-hidden="true" />
            <span className="truncate">{account.name}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDisconnect} title="Forget the Dropbox token">
              <Unplug size={15} /> Disconnect
            </button>
          </span>
          <span className="header-divider" aria-hidden="true" />
          </>
        )}
        <span className="user-chip" title="Signed in to this app">
          <span className="avatar" aria-hidden="true">
            {user.username.slice(0, 1)}
          </span>
          <span className="name">{user.username}</span>
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onSignOut}>
          <LogOut size={15} /> Sign out
        </button>
      </div>
    </header>
  );
}

const STEPS = [
  { id: 1, label: "Connect & scan", hint: "Dropbox token and product folder" },
  { id: 2, label: "Links & export", hint: "Choose styles, get links, download" },
];

export function Stepper({ current, canOpen, onNavigate }) {
  return (
    <nav className="stepper" aria-label="Progress">
      {STEPS.map((s, i) => {
        const done = current > s.id;
        return (
          <React.Fragment key={s.id}>
            <button
              type="button"
              className={`step ${current === s.id ? "active" : ""} ${done ? "done" : ""}`}
              disabled={!canOpen(s.id)}
              aria-current={current === s.id ? "step" : undefined}
              onClick={() => onNavigate(s.id)}
            >
              <span className="step-num">{done ? <Check size={16} strokeWidth={3} /> : s.id}</span>
              <span className="step-text">
                <span className="step-label">{s.label}</span>
                <span className="step-hint">{s.hint}</span>
              </span>
            </button>
            {i < STEPS.length - 1 && <span className={`step-line ${done ? "done" : ""}`} aria-hidden="true" />}
          </React.Fragment>
        );
      })}
    </nav>
  );
}
