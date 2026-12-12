import React from "react";

export default function ProgressBar({ done, total, label }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="progress">
      <div className="progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className="progress-bar-fill" style={{ width: `${total > 0 ? pct : 4}%` }} />
      </div>
      {label && <span className="progress-label">{label}</span>}
    </div>
  );
}
