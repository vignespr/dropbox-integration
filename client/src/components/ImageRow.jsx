import React, { useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Copy, GripVertical, Link2, RefreshCw, Trash2 } from "lucide-react";
import Thumb from "./Thumb.jsx";
import Checkbox from "./Checkbox.jsx";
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
        title="Drag to reorder (or focus and use Space, then arrow keys)"
        {...attributes}
        {...listeners}
        aria-label={`Image ${index + 1}: ${file.name}. Drag to reorder.`}
      >
        <Thumb path={file.path} alt={file.name} />
        <span className="image-index">{index + 1}</span>
        <span className="image-grip" aria-hidden="true">
          <GripVertical size={14} />
        </span>
      </div>

      <div className="image-name truncate" title={file.name}>
        {file.name}
      </div>

      <div className="image-actions">
        <button type="button" className="icon-btn" disabled={index === 0} onClick={() => onMove(index, -1)} aria-label="Move left" title="Move left">
          <ChevronLeft size={17} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={index === count - 1}
          onClick={() => onMove(index, 1)}
          aria-label="Move right"
          title="Move right"
        >
          <ChevronRight size={17} />
        </button>
        <span className="spacer" />
        {file.url && (
          <button
            type="button"
            className={`icon-btn ${copied ? "ok" : ""}`}
            onClick={() => onCopy(file.url)}
            aria-label={copied ? "Link copied" : "Copy link"}
            title={copied ? "Copied!" : "Copy link"}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
          </button>
        )}
        <button
          type="button"
          className="icon-btn danger remove-btn"
          onClick={() => setConfirming(true)}
          aria-label="Remove image"
          title="Remove from list"
        >
          <Trash2 size={16} />
        </button>
      </div>

      {confirming && (
        <div className="confirm">
          <button type="button" className="btn btn-danger confirm-remove" onClick={() => onRemove(index)}>
            Remove
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>
            Keep
          </button>
        </div>
      )}

      {file.url ? (
        <a className="image-link" href={file.url} target="_blank" rel="noreferrer" title={file.url}>
          <Link2 size={13} /> <span className="truncate">Link ready</span>
        </a>
      ) : file.error ? (
        <div className="image-link failed" title={file.error}>
          <AlertCircle size={13} /> <span className="truncate">{file.error}</span>
        </div>
      ) : (
        <div className="image-link pending">
          <Link2 size={13} /> No link yet
        </div>
      )}
    </div>
  );
}

function refreshNote({ added, gone, error }) {
  if (error) return { type: "error", text: error };
  const parts = [];
  if (added) parts.push(`${added} image${added === 1 ? "" : "s"} restored`);
  if (gone) parts.push(`${gone} no longer in Dropbox`);
  return { type: "ok", text: parts.length ? parts.join(" · ") : "Already up to date" };
}

export default function ImageRow({ style, included = true, onToggle, onCommit, onRefresh }) {
  const [copied, setCopied] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState(null); // { type, text }

  const refresh = async () => {
    setRefreshing(true);
    setNote(null);
    const result = await onRefresh(style);
    setRefreshing(false);
    setNote(refreshNote(result));
    if (!result.error) setTimeout(() => setNote((n) => (n?.type === "ok" ? null : n)), 4000);
  };
  const files = style.files;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const commit = (next) => onCommit(style.code, next);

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
  const allCopied = allLinks.length > 0 && copied === allLinks.join("\n");

  return (
    <section className={`image-row ${included ? "" : "excluded"}`} aria-label={`Style ${style.code}`} data-code={style.code}>
      <div className="image-row-head">
        {onToggle && (
          <Checkbox
            checked={included}
            onChange={onToggle}
            label={`Include ${style.code} in links and export`}
            className="style-check"
          />
        )}
        <div className="grow">
          <div className="image-row-title">{style.code}</div>
          <div className="small muted image-count">
            {files.length} image{files.length === 1 ? "" : "s"}
            {files.length > 0 && ` · ${allLinks.length} with links`}
            {!included && <span> · not selected</span>}
            {note && <span className={`refresh-note ${note.type}`}> · {note.text}</span>}
          </div>
        </div>
        {included && onRefresh && (
          <button
            type="button"
            className="btn btn-secondary btn-sm refresh-btn"
            onClick={refresh}
            disabled={refreshing}
            title="Reload this style's images from Dropbox. Brings back removed images and keeps your order."
          >
            <RefreshCw size={15} className={refreshing ? "spin" : ""} /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        )}
        {included && allLinks.length > 0 && (
          <button type="button" className={`btn btn-sm ${allCopied ? "btn-success" : "btn-secondary"}`} onClick={() => copy(allLinks.join("\n"))}>
            {allCopied ? <Check size={15} /> : <Copy size={15} />} {allCopied ? "Copied" : "Copy All Links"}
          </button>
        )}
      </div>
      {included && (
      <div className="image-row-body">
        {files.length === 0 ? (
          <div className="image-row-empty">No images. This style will be exported with empty link columns.</div>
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
      )}
    </section>
  );
}
