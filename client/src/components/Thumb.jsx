import React, { useState } from "react";
import { ImageIcon, ImageOff } from "lucide-react";
import { thumbnailUrl } from "../api.js";
import { reportThumbFailure, reportThumbLoaded } from "../thumbIssues.js";

// Thumbnails come from the server's Dropbox proxy; the browser caches them and loads them lazily.
export default function Thumb({ path, alt }) {
  const [state, setState] = useState("loading"); // loading | loaded | failed
  if (!path || state === "failed") {
    return <ImageOff size={26} className="thumb-placeholder" aria-hidden="true" />;
  }
  return (
    <>
      {state === "loading" && <ImageIcon size={26} className="thumb-placeholder" aria-hidden="true" />}
      <img
        className={`thumb-img ${state === "loaded" ? "visible" : ""}`}
        src={thumbnailUrl(path)}
        alt={alt}
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={() => {
          setState("loaded");
          reportThumbLoaded();
        }}
        onError={() => {
          setState("failed");
          reportThumbFailure(thumbnailUrl(path));
        }}
      />
    </>
  );
}
