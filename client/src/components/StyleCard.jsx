import React from "react";
import { Check } from "lucide-react";
import Thumb from "./Thumb.jsx";

export default function StyleCard({ style, isSelected, onToggle }) {
  const first = style.files[0];
  const count = style.files.length;
  return (
    <button type="button" className={`style-card ${isSelected ? "selected" : ""}`} aria-pressed={isSelected} onClick={onToggle}>
      <span className="style-card-thumb">
        <Thumb path={first?.path} alt="" />
        <span className="style-card-check" aria-hidden="true">
          {isSelected && <Check size={15} strokeWidth={3} />}
        </span>
      </span>
      <span className="style-card-body">
        <span className="style-card-code truncate" style={{ display: "block" }}>
          {style.code}
        </span>
        <span className="style-card-meta">
          {count > 0 ? `${count} image${count === 1 ? "" : "s"}` : style.manual ? "Added manually" : "No images"}
        </span>
      </span>
    </button>
  );
}
