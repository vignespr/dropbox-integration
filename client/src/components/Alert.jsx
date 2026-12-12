import React from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

const ICONS = { info: Info, success: CheckCircle2, warn: AlertTriangle, error: XCircle };

export default function Alert({ type = "info", children, className = "" }) {
  const Icon = ICONS[type];
  return (
    <div className={`alert alert-${type} ${className}`} role={type === "error" || type === "warn" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}
