import React, { useState } from "react";
import { Eye, EyeOff, Loader2, LockKeyhole } from "lucide-react";
import { api } from "../api.js";
import { Brand } from "./Shell.jsx";
import Alert from "./Alert.jsx";

export default function LoginPage({ notice, onLoggedIn }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onLoggedIn(await api.login(username.trim(), password));
    } catch (err) {
      setError(err.message);
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="center-screen">
      <form className="login-card" onSubmit={submit} aria-labelledby="login-title">
        <Brand />
        <h1 id="login-title" className="login-title">
          Welcome back
        </h1>
        <p className="login-sub">Sign in to generate Dropbox image links.</p>

        {notice && !error && (
          <Alert type="warn" className="mb-16">
            {notice}
          </Alert>
        )}

        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            className="input"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <div className="input-wrap">
            <input
              id="password"
              className="input"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="reveal"
              onClick={() => setShow(!show)}
              aria-label={show ? "Hide password" : "Show password"}
              title={show ? "Hide password" : "Show password"}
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

        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy || !username.trim() || !password}>
          {busy ? (
            <>
              <Loader2 size={18} className="spin" /> Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </button>
        <p className="login-foot">
          <LockKeyhole size={14} /> Internal tool · access is restricted
        </p>
      </form>
    </div>
  );
}
