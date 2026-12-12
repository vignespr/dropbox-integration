import React, { useState } from "react";
import { thumbnailUrl } from "../api.js";

// Thumbnails come from the server's Dropbox proxy; the browser caches them and loads them lazily.
export default function Thumb({ path, alt }) {
  const [state, setState] = useState("loading"); // loading | loaded | failed
  if (!path || state === "failed") return <span className="thumb-placeholder" aria-hidden="true">🖼</span>;
  return (
    <>
      {state === "loading" && <span className="thumb-placeholder faint" aria-hidden="true">🖼</span>}
      <img
        className={`thumb-img ${state === "loaded" ? "visible" : ""}`}
        src={thumbnailUrl(path)}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => setState("loaded")}
        onError={() => setState("failed")}
      />
    </>
  );
}
