import React, { useCallback, useEffect, useState } from "react";
import { api, isAuthError } from "./api.js";
import { clearCatalog, loadCatalog, saveCatalog } from "./catalog.js";
import { describeThumbIssue, resetThumbIssue, useThumbIssue } from "./thumbIssues.js";
import LoginPage from "./components/LoginPage.jsx";
import Alert from "./components/Alert.jsx";
import { Header, LoadingScreen, Stepper } from "./components/Shell.jsx";
import SetupStep from "./components/SetupStep.jsx";
import StylesStep from "./components/StylesStep.jsx";

function Workspace({ user, onSignOut, onAuthLost }) {
  // session: { connected, account } from the server, plus the catalogue { root, styles } kept in the browser.
  const [session, setSession] = useState(null);
  const [bootError, setBootError] = useState("");
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState(() => new Set());
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api
      .session()
      .then((s) => {
        const saved = loadCatalog();
        const keep = saved && (!s.account || saved.accountId === s.account.id);
        setSession({ ...s, roots: keep ? saved.roots : [], styles: keep ? saved.styles : [], catalogAccount: keep ? saved.accountId : null });
        setSelected(new Set(keep ? saved.selected : []));
        if (s.connected && keep && saved.styles.length) setStep(2);
      })
      .catch((err) => setBootError(err.message));
  }, []);

  // Keep the catalogue for this browser tab (survives reloads, gone when the tab closes).
  useEffect(() => {
    if (session) saveCatalog(session, selected);
  }, [session, selected]);

  const updateStyles = useCallback((fn) => setSession((s) => ({ ...s, styles: fn(s.styles) })), []);

  // Any call that finds the token invalid/expired sends the user back to Step 1.
  // The catalogue is kept, so reconnecting the same account picks up where it left off.
  const handleError = useCallback((err) => {
    if (err?.code === "unauthenticated") {
      onAuthLost();
      return err.message;
    }
    if (isAuthError(err)) {
      setSession((s) => ({ ...s, connected: false }));
      setNotice(err.message);
      setStep(1);
    }
    return err.message;
  }, [onAuthLost]);

  // A failed preview can reveal a problem that affects the whole app.
  const thumbIssue = useThumbIssue();
  useEffect(() => {
    if (thumbIssue && !thumbIssue.generic && thumbIssue.code !== "missing_scope") {
      // Expired token or signed out: same handling as any other request that finds it.
      handleError({ code: thumbIssue.code, message: thumbIssue.message });
      resetThumbIssue();
    }
  }, [thumbIssue, handleError]);

  const onConnected = (s) => {
    resetThumbIssue();
    setNotice("");
    if (session.catalogAccount && session.catalogAccount !== s.account.id) {
      // A different Dropbox account: the old catalogue's paths mean nothing here.
      setSession({ ...s, roots: [], styles: [], catalogAccount: null });
      setSelected(new Set());
    } else {
      setSession((prev) => ({ ...prev, ...s }));
    }
  };

  const onDisconnect = async () => {
    try {
      const s = await api.disconnect();
      setSession({ ...s, roots: [], styles: [], catalogAccount: null });
      setSelected(new Set());
      setStep(1);
    } catch (err) {
      setNotice(err.message);
    }
  };

  const onScanned = ({ roots, styles }) => {
    setSession((s) => {
      // Keep links already fetched for files that are still there.
      const known = new Map(s.styles.flatMap((x) => x.files.map((f) => [f.path, f.url])));
      const merged = styles.map((x) => ({ ...x, files: x.files.map((f) => ({ ...f, url: known.get(f.path) || null })) }));
      return { ...s, roots, styles: merged, catalogAccount: s.account.id };
    });
    setSelected(new Set(styles.map((x) => x.code)));
  };

  if (!session) return <LoadingScreen error={bootError} />;

  const canOpen = (id) => id === 1 || (session.connected && session.styles.length > 0);

  return (
    <div className="app-root">
      <Header
        account={session.connected ? session.account : null}
        user={user}
        onDisconnect={onDisconnect}
        onSignOut={onSignOut}
      />
      <main className="app-main">
        <Stepper current={step} canOpen={canOpen} onNavigate={setStep} />
        {notice && (
          <Alert type="warn" className="mb-20">
            {notice}
          </Alert>
        )}
        {thumbIssue && (thumbIssue.code === "missing_scope" || thumbIssue.generic) && (
          <Alert type="warn" className="mb-20 thumb-issue">
            {describeThumbIssue(thumbIssue)}
          </Alert>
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
            roots={session.roots}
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

// Top level: the login gate. The workspace only mounts once signed in.
export default function App() {
  const [auth, setAuth] = useState(null); // { authenticated, user }
  const [bootError, setBootError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api
      .authSession()
      .then(setAuth)
      .catch((err) => setBootError(err.message));
  }, []);

  const onSignOut = async () => {
    try {
      await api.logout();
    } catch {
      // Even if the request fails, drop local state; the cookie expires on its own.
    }
    clearCatalog();
    setNotice("");
    setAuth({ authenticated: false, user: null });
  };

  // Sign-in expired mid-session. Keep the tab's catalogue so signing back in resumes.
  const onAuthLost = useCallback(() => {
    setNotice("Your sign-in has expired. Please sign in again.");
    setAuth({ authenticated: false, user: null });
  }, []);

  if (!auth) return <LoadingScreen error={bootError} />;
  if (!auth.authenticated) {
    return (
      <LoginPage
        notice={notice}
        onLoggedIn={(a) => {
          setNotice("");
          setAuth(a);
        }}
      />
    );
  }
  return <Workspace user={auth.user} onSignOut={onSignOut} onAuthLost={onAuthLost} />;
}
