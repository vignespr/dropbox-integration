import React, { useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Thumb from "./Thumb.jsx";
import { copyText } from "../clipboard.js";

function SortableImage({ file, index, count, onMove, onRemove, copied, onCopy }) {
  const [confirming, setConfirming] = useState(false);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: file.path,
  });

  return (
    <div
      ref={setNodeRef}
      className={`image-card ${isDragging ? "dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <div
        ref={setActivatorNodeRef}
        className="image-card-thumb"
        title="Drag to reorder (or focus and use Space + arrow keys)"
        {...attributes}
        {...listeners}
        aria-label={`Image ${index + 1}: ${file.name}. Drag to reorder.`}
      >
        <Thumb path={file.path} alt={file.name} />
        <span className="image-index">#{index + 1}</span>
        <span className="image-grip" aria-hidden="true">⣿</span>
      </div>

      <div className="image-name truncate" title={file.name}>
        {file.name}
      </div>

      <div className="flex gap-4 mb-4">
        <button type="button" className="mini-btn flex-1" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label="Move left">
          ←
        </button>
        <button
          type="button"
          className="mini-btn flex-1"
          disabled={index === count - 1}
          onClick={() => onMove(index, 1)}
          aria-label="Move right"
        >
          →
        </button>
      </div>

      {confirming ? (
        <div className="flex gap-4 mb-4">
          <button type="button" className="mini-btn danger flex-1" onClick={() => onRemove(index)}>
            Remove
          </button>
          <button type="button" className="mini-btn flex-1" onClick={() => setConfirming(false)}>
            Keep
          </button>
        </div>
      ) : (
        <button type="button" className="mini-btn dashed w-full mb-4" onClick={() => setConfirming(true)}>
          🗑 Remove
        </button>
      )}

      {file.error && !file.url && (
        <div className="image-error" title={file.error}>
          ⚠ {file.error}
        </div>
      )}
      {file.url ? (
        <>
          <div className="image-link mono truncate" title={file.url}>
            {file.url.replace("https://www.dropbox.com/", "dropbox.com/")}
          </div>
          <button type="button" className={`mini-btn w-full ${copied ? "success" : "accent"}`} onClick={() => onCopy(file.url)}>
            {copied ? "✓ Copied!" : "📋 Copy Link"}
          </button>
        </>
      ) : (
        !file.error && <div className="text-xs text-muted center">No link yet</div>
      )}
    </div>
  );
}

export default function ImageRow({ style, onCommit }) {
  const [status, setStatus] = useState(null); // saving | saved | error
  const [copied, setCopied] = useState(null);
  const files = style.files;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const commit = async (next) => {
    setStatus("saving");
    const ok = await onCommit(style.code, next, files);
    setStatus(ok ? "saved" : "error");
    if (ok) setTimeout(() => setStatus((s) => (s === "saved" ? null : s)), 1800);
  };

  const onDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    const from = files.findIndex((f) => f.path === active.id);
    const to = files.findIndex((f) => f.path === over.id);
    commit(arrayMove(files, from, to));
  };

  const copy = async (text) => {
    if (await copyText(text)) {
      setCopied(text);
      setTimeout(() => setCopied((c) => (c === text ? null : c)), 1500);
    }
  };

  const allLinks = files.map((f) => f.url).filter(Boolean);

  return (
    <div className="image-row">
      <div className="image-row-head">
        <div className="text-accent strong">{style.code}</div>
        <div className="text-sm text-muted">
          {files.length} image{files.length === 1 ? "" : "s"}
        </div>
        {status && (
          <div className={`text-xs strong ${status === "saved" ? "text-green" : status === "error" ? "text-red" : "text-gold"}`}>
            {status === "saving" ? "Saving order…" : status === "saved" ? "✓ Order saved" : "Couldn't save"}
          </div>
        )}
        {allLinks.length > 0 && (
          <button type="button" className="btn btn-ghost btn-xs mt-8" onClick={() => copy(allLinks.join("\n"))}>
            {copied === allLinks.join("\n") ? "✓ Copied" : "📋 Copy All Links"}
          </button>
        )}
      </div>
      <div className="image-row-body">
        {files.length === 0 ? (
          <div className="text-muted text-sm self-center">No images</div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={files.map((f) => f.path)} strategy={horizontalListSortingStrategy}>
              {files.map((file, i) => (
                <SortableImage
                  key={file.path}
                  file={file}
                  index={i}
                  count={files.length}
                  onMove={(idx, dir) => commit(arrayMove(files, idx, idx + dir))}
                  onRemove={(idx) => commit(files.filter((_, j) => j !== idx))}
                  copied={copied === file.url}
                  onCopy={copy}
                />
              ))}
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  );
}
