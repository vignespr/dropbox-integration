import React from "react";
import { Check, Minus } from "lucide-react";

// checked: true | false | "mixed" (some, not all)
export default function Checkbox({ checked, onChange, label, className = "", children }) {
  const mixed = checked === "mixed";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? "mixed" : Boolean(checked)}
      aria-label={children ? undefined : label}
      className={`checkbox ${checked ? "on" : ""} ${className}`}
      onClick={() => onChange(mixed ? true : !checked)}
    >
      <span className="checkbox-box" aria-hidden="true">
        {mixed ? <Minus size={14} strokeWidth={3} /> : checked ? <Check size={14} strokeWidth={3} /> : null}
      </span>
      {children}
    </button>
  );
}
