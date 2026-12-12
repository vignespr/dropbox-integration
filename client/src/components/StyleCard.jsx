import React from "react";
import Thumb from "./Thumb.jsx";

export default function StyleCard({ style, isSelected, onToggle }) {
  const first = style.files[0];
  const count = style.files.length;
  return (
    <button type="button" className={`style-card ${isSelected ? "selected" : ""}`} aria-pressed={isSelected} onClick={onToggle}>
      <span className="style-card-thumb">
        <Thumb path={first?.path} alt={style.code} />
      </span>
      <span className={`checkbox ${isSelected ? "checked" : ""}`} aria-hidden="true">
        {isSelected && "✓"}
      </span>
      <span className="style-card-text">
        <span className="style-card-code truncate">{style.code}</span>
        <span className="text-sm text-muted">
          {count > 0 ? `${count} image${count === 1 ? "" : "s"}` : style.manual ? "Added manually" : "No images"}
        </span>
        {first && <span className="text-sm text-muted truncate">{first.name}</span>}
      </span>
    </button>
  );
}
