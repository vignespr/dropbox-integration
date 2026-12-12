import React, { useCallback, useEffect, useState } from "react";
import { api, isAuthError } from "./api.js";
import SetupStep from "./components/SetupStep.jsx";
import StylesStep from "./components/StylesStep.jsx";

const STEPS = [
  { id: 1, label: "Dropbox Setup", icon: "📦" },
  { id: 2, label: "Link Generator", icon: "🔗" },
];

function Stepper({ current, canOpen, onNavigate }) {
  return (
    <nav className="stepper-bar" aria-label="Steps">
      {STEPS.map((s, i) => {
        const done = current > s.id;
        const enabled = canOpen(s.id);
        return (
          <React.Fragment key={s.id}>
            <button
              type="button"
              className={`step-item ${current === s.id ? "active" : ""} ${done ? "done" : ""}`}
              disabled={!enabled}
              aria-current={current === s.id ? "step" : undefined}
              onClick={() => onNavigate(s.id)}
            >
              <span className="step-circle">{done ? "✓" : s.icon}</span>
              <span>{s.label}</span>
            </button>
            {i < STEPS.length - 1 && <div className={`step-connector ${done ? "done" : ""}`} />}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export default function App() {
  const [session, setSession] = useState(null); // { connected, account, root, styles }
  const [bootError, setBootError] = useState("");
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState(() => new Set());
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api
      .session()
      .then((s) => {
        setSession(s);
        setSelected(new Set(s.styles.map((x) => x.code)));
        if (s.connected && s.styles.length) setStep(2);
      })
      .catch((err) => setBootError(err.message));
  }, []);

  const updateStyles = useCallback((fn) => setSession((s) => ({ ...s, styles: fn(s.styles) })), []);

  // Any call that finds the token invalid/expired sends the user back to Step 1.
  const handleError = useCallback((err) => {
    if (isAuthError(err)) {
      setSession((s) => ({ ...s, connected: false }));
      setNotice(err.message);
      setStep(1);
    }
    return err.message;
  }, []);

  const onConnected = (s) => {
    setNotice("");
    // The server drops the catalogue when a different account connects; mirror that in the selection.
    if (session?.account?.id !== s.account?.id) setSelected(new Set(s.styles.map((x) => x.code)));
    setSession(s);
  };

  const onDisconnect = async () => {
    try {
      setSession(await api.disconnect());
      setSelected(new Set());
      setStep(1);
    } catch (err) {
      setNotice(err.message);
    }
  };

  const onScanned = ({ root, styles }) => {
    setSession((s) => ({ ...s, root, styles }));
    setSelected(new Set(styles.map((x) => x.code)));
  };

  if (!session) {
    return (
      <div className="boot-screen">
        <div className="boot-logo">🔗 Dropbox Link Generator</div>
        {bootError ? <div className="alert alert-error">{bootError}</div> : <div className="text-muted">Loading…</div>}
      </div>
    );
  }

  const canOpen = (id) => id === 1 || (session.connected && session.styles.length > 0);

  return (
    <div className="app-root">
      <header className="app-header">
        <div className="header-logo">
          <span className="logo-icon">🔗</span>
          <span className="logo-text">Dropbox Link Generator</span>
        </div>
        {session.connected && (
          <div className="header-right">
            <span className="account-pill" title={session.account?.email || ""}>
              ● {session.account?.name}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDisconnect}>
              Disconnect
            </button>
          </div>
        )}
      </header>

      <Stepper current={step} canOpen={canOpen} onNavigate={setStep} />

      <main className="app-main">
        {notice && (
          <div className="alert alert-warn mb-20" role="alert">
            {notice}
          </div>
        )}
        {step === 1 ? (
          <SetupStep
            session={session}
            onConnected={onConnected}
            onScanned={onScanned}
            onError={handleError}
            onNext={() => setStep(2)}
          />
        ) : (
          <StylesStep
            styles={session.styles}
            updateStyles={updateStyles}
            selected={selected}
            setSelected={setSelected}
            onError={handleError}
            onBack={() => setStep(1)}
          />
        )}
      </main>
    </div>
  );
}
