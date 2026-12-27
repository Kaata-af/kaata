import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n";
import { getWebSession, WebApiError } from "../../lib/web-auth";
import { WEB_ROUTES } from "../../lib/web-routes";
import {
  MAX_MEDIA_BYTES,
  deleteTallyMedia,
  fetchTallyMedia,
  preparePdf,
  preparePhoto,
  readTallyMedia,
  uploadTallyMedia,
  voiceFormat,
  type MediaContext,
  type MediaDraft,
  type MediaItem,
  type MediaRow,
  type MediaScope,
} from "../../lib/web-tally-media";
import { LedgerRefresh } from "./ledger-refresh";
import { tallyMediaCopy } from "./tally-media-copy";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import "./TallyMedia.css";

function useMediaCopy() {
  return tallyMediaCopy[useI18n().lang];
}

// Files are kept only for this editor. Once the tally itself has been confirmed,
// each upload can be retried with its original ID, without resaving the amount.
export function useMediaDrafts(vaultID: string, scope: MediaScope) {
  const c = useMediaCopy();
  const access = useContext(WebProAccess);
  const [session] = useState(getWebSession);
  const [drafts, setDrafts] = useState<MediaDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current?.abort();
  }, [scope, vaultID]);
  function context(): MediaContext {
    return { vaultID, scope, session, signal: controller.current!.signal };
  }
  function remove(id: string) {
    setDrafts((prev) => prev.filter((draft) => draft.id !== id));
  }
  async function upload(entryID: string, confirmed?: (saved: MediaItem) => void) {
    if (access !== "active") return false;
    setError("");
    try {
      const ctx = context();
      for (const draft of drafts) {
        const saved = await uploadTallyMedia(ctx, entryID, draft);
        remove(draft.id);
        confirmed?.(saved);
      }
      return true;
    } catch (cause) {
      if (controller.current && !controller.current.signal.aborted) {
        if (cause instanceof WebApiError && cause.code === "pro_required") {
          setError(c.proRequired);
          refreshWebProDisplays();
          return false;
        }
        setError(
          cause instanceof WebApiError && [403, 409, 413, 415].includes(cause.status)
            ? c.blocked
            : c.uploadError,
        );
      }
      return false;
    }
  }
  return {
    c,
    context,
    drafts,
    setDrafts,
    remove,
    busy,
    setBusy,
    error,
    setError,
    upload,
    scope,
    access,
    needsPro: drafts.length > 0 && access !== "active",
  };
}

function MediaView({ file, full }: { file: Blob; full?: boolean }) {
  const c = useMediaCopy();
  const [url, setURL] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setURL(src);
    setFailed(false);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  if (!url) return null;
  const type = file.type.split(";")[0];
  // Match the API's attachment disposition. Do not embed user PDFs in Kaata.
  if (type === "application/pdf")
    return (
      <a className="workspace-button" href={url} download="kaata.pdf">
        {c.downloadPdf} · <bdi>{Math.ceil(file.size / 1024)} KB</bdi>
      </a>
    );
  if (failed) return <small role="alert">{c.openError}</small>;
  return type === "image/jpeg" ? (
    <img
      src={url}
      alt={c.photo}
      className={full ? "media-full" : "media-thumb"}
      onError={() => setFailed(true)}
    />
  ) : (
    <audio
      controls
      preload="metadata"
      aria-label={c.voice}
      src={url}
      onError={() => setFailed(true)}
    />
  );
}

export function MediaPicker({
  media,
  existing = [],
  supportsPdf = true,
  disabled,
  retryOnly,
}: {
  media: ReturnType<typeof useMediaDrafts>;
  existing?: readonly MediaItem[];
  supportsPdf?: boolean;
  disabled?: boolean;
  retryOnly?: boolean;
}) {
  const { c, drafts, setDrafts, busy, setBusy, error, setError, remove, access } = media;
  const canUpload = access === "active";
  const photo = useRef<HTMLInputElement>(null);
  const pdf = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const current = useRef(0);
  const files = [...drafts, ...existing];
  const imageSlots = 4 - files.filter((row) => row.kind === "image").length;
  const canRecord = !files.some((row) => row.kind === "voice");
  const canAddPdf = supportsPdf && !files.some((row) => row.kind === "pdf");
  const recording = elapsed !== null;
  function stop() {
    const active = recorder.current;
    if (!active) return;
    if (active.state !== "inactive") active.stop();
    active.stream.getTracks().forEach((track) => track.stop());
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      ++current.current;
      stop();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useEffect(() => {
    // Stop recording and invalidate pending permission prompts if the membership
    // lapses. Already selected files stay in the draft until the user removes them.
    if (!canUpload) {
      ++current.current;
      stop();
      recorder.current = null;
      setBusy(false);
      setElapsed(null);
    }
  }, [canUpload, setBusy]);
  async function pickFiles(values: File[], kind: "image" | "pdf") {
    if (!canUpload || !values.length || busy || disabled || retryOnly) return;
    if (kind === "pdf" && !canAddPdf) return;
    const slots = kind === "pdf" ? 1 : imageSlots;
    const attempt = ++current.current;
    setBusy(true);
    setError("");
    try {
      for (const file of values.slice(0, slots)) {
        const draft = await (kind === "pdf" ? preparePdf(file) : preparePhoto(file));
        if (attempt !== current.current) return;
        setDrafts((prev) => [...prev, draft]);
      }
      if (values.length > slots) setError(c.limit);
    } catch {
      if (attempt === current.current) setError(kind === "pdf" ? c.pdfError : c.fileError);
    } finally {
      if (attempt === current.current) setBusy(false);
    }
  }

  async function record() {
    if (!canUpload || disabled || busy || retryOnly || !canRecord) return;
    const attempt = ++current.current;
    setBusy(true);
    setError("");
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    const release = () => {
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (attempt === current.current) {
        recorder.current = null;
        setBusy(false);
        setElapsed(null);
      }
    };
    try {
      const type = voiceFormat((mime) => MediaRecorder.isTypeSupported(mime));
      if (!type) throw new Error("Unsupported recorder");
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== current.current || document.hidden) {
        release();
        return;
      }
      const active = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 96000 });
      recorder.current = active;
      const chunks: Blob[] = [];
      let failed = false;
      active.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      active.onerror = () => {
        failed = true;
        stop();
      };
      active.onstop = () => {
        release();
        if (attempt !== current.current) return;
        const file = new Blob(chunks, { type: type.split(";")[0] });
        if (failed || file.size > MAX_MEDIA_BYTES || file.size === 0) setError(c.voiceError);
        else {
          const draft: MediaDraft = { id: crypto.randomUUID(), kind: "voice", file };
          setDrafts((prev) => [...prev, draft]);
        }
      };
      active.start();
      const start = Date.now();
      setElapsed(0);
      timer = window.setInterval(() => {
        const seconds = Math.floor((Date.now() - start) / 1000);
        if (seconds >= 120) stop();
        else if (attempt === current.current) setElapsed(seconds);
      }, 250);
    } catch {
      release();
      if (attempt === current.current) setError(c.voiceError);
    }
  }
  return (
    <div className="tally-media" role="group" aria-label={c.attachments}>
      {!canUpload &&
        (!retryOnly || drafts.length > 0) &&
        (access === "loading" ? (
          <small role="status">{c.checking}</small>
        ) : access === "unavailable" ? (
          <button type="button" className="media-secondary" onClick={refreshWebProDisplays}>
            {c.retryPro}
          </button>
        ) : (
          // Checkout can leave Kaata. Keep the editor and any pending uploads in this tab.
          <a
            className="media-upgrade"
            href={WEB_ROUTES.subscription}
            target="_blank"
            rel="noopener noreferrer"
          >
            {c.upgrade} <span aria-hidden="true">↗</span>
            <span className="sr-only">{c.newTab}</span>
          </a>
        ))}
      {canUpload && !retryOnly && (
        <div className="media-actions">
          <input
            ref={photo}
            type="file"
            hidden
            disabled={disabled || busy}
            multiple={imageSlots > 1}
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
            onChange={(event) => {
              const values = Array.from(event.target.files ?? []);
              event.target.value = "";
              void pickFiles(values, "image");
            }}
          />
          {imageSlots > 0 && !recording && (
            <button
              type="button"
              className="media-secondary"
              disabled={disabled || busy}
              onClick={() => photo.current?.click()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <circle cx="9" cy="10" r="2" />
                <path d="m4 18 5-4 3 2 4-5 5 6" />
              </svg>
              {c.photo} {files.some((f) => f.kind === "image") && <bdi>{4 - imageSlots}/4</bdi>}
            </button>
          )}
          {canAddPdf && !recording && (
            <>
              <input
                ref={pdf}
                type="file"
                hidden
                accept="application/pdf,.pdf"
                disabled={disabled || busy}
                onChange={(event) => {
                  const values = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  void pickFiles(values, "pdf");
                }}
              />
              <button
                type="button"
                className="media-secondary"
                disabled={disabled || busy}
                onClick={() => pdf.current?.click()}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5" />
                </svg>
                PDF
              </button>
            </>
          )}
          {recording ? (
            <button type="button" className="media-secondary is-recording" onClick={stop}>
              {c.stop}{" "}
              <bdi>
                {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} / 2:00
              </bdi>
            </button>
          ) : (
            canRecord && (
              <button
                type="button"
                className="media-secondary"
                disabled={disabled || busy}
                onClick={() => void record()}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="13" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0m-7 7v4m-4 0h8" />
                </svg>
                {c.record}
              </button>
            )
          )}
          {busy && !recording && <small>{c.loading}</small>}
        </div>
      )}
      {drafts.length > 0 && (
        <>
          <div className="media-drafts">
            {drafts.map((item, index) => (
              <div key={item.id} className={item.kind === "image" ? "media-image" : "media-voice"}>
                <MediaView file={item.file} />
                {!retryOnly && (
                  <button
                    type="button"
                    className="media-discard"
                    aria-label={c.remove + " · " + (index + 1)}
                    disabled={busy || disabled}
                    onClick={() => remove(item.id)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {media.scope === "shared" && <small>{c.share}</small>}
        </>
      )}
      {error && (
        <span className="media-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function StoredItem({
  item,
  ctx,
  remove,
}: {
  item: MediaItem;
  ctx: MediaContext;
  remove?: () => void;
}) {
  const c = useMediaCopy();
  const [file, setFile] = useState<Blob | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void readTallyMedia(ctx, item).then(
      (blob) => {
        if (active) setFile(blob);
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [ctx, item.id]);
  return (
    <div className="media-stored">
      {file ? (
        <MediaView file={file} full />
      ) : (
        <small role="status">{error ? c.openError : c.loading}</small>
      )}
      {item.can_delete && (
        <button type="button" className="media-remove" disabled={!remove} onClick={remove}>
          {c.remove}
        </button>
      )}
    </div>
  );
}

function MediaDialog({
  vaultID,
  scope,
  entryID,
  row,
  close,
}: {
  vaultID: string;
  scope: MediaScope;
  entryID: string;
  row: MediaRow;
  close: () => void;
}) {
  const { lang } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const media = useMediaDrafts(vaultID, scope);
  const { c } = media;
  const [ctx, setContext] = useState<MediaContext | null>(null);
  const [added, setAdded] = useState<MediaItem[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const items = [
    ...row.items,
    ...added.filter((item) => !row.items.some((saved) => saved.id === item.id)),
  ].filter((item) => !removed.includes(item.id));
  const [saving, setSaving] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    setContext(media.context());
    return () => node?.close();
  }, []);
  const busy = saving || media.busy;
  async function upload() {
    if (busy || !ctx || !media.drafts.length) return;
    setSaving(true);
    const complete = await media.upload(entryID, (saved) => setAdded((prev) => [...prev, saved]));
    if (!ctx.signal.aborted) {
      setSaving(false);
      if (complete) close();
    }
  }
  async function remove(item: MediaItem) {
    if (
      !ctx ||
      busy ||
      !window.confirm(item.kind === "pdf" || scope === "bill" ? c.confirmRemove : c.confirm)
    )
      return;
    setRemoveError(false);
    setSaving(true);
    try {
      await deleteTallyMedia(ctx, item);
      setRemoved((prev) => [...prev, item.id]);
    } catch {
      if (!ctx.signal.aborted) setRemoveError(true);
    } finally {
      if (!ctx.signal.aborted) setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog media-dialog"
      aria-label={c.attachments}
      dir={lang === "en" ? "ltr" : "rtl"}
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2>{c.attachments}</h2>
        <button
          type="button"
          className="workspace-icon-button"
          disabled={saving}
          onClick={close}
          aria-label={c.close}
        >
          <Icon name="close" />
        </button>
      </div>
      {ctx &&
        items.map((item) => (
          <StoredItem
            item={item}
            key={item.id}
            ctx={ctx}
            remove={busy ? undefined : () => void remove(item)}
          />
        ))}
      {removeError && (
        <p role="alert" className="media-error">
          {c.removeError}
        </p>
      )}
      {row.writable && (
        <>
          <MediaPicker
            media={media}
            existing={items}
            supportsPdf={row.supportsPdf}
            disabled={saving}
          />
          {media.drafts.length > 0 && (
            <div className="workspace-dialog-footer">
              <button
                type="button"
                className="workspace-button primary"
                disabled={busy || media.needsPro}
                onClick={() => void upload()}
              >
                {saving ? c.loading : c.save}
              </button>
            </div>
          )}
        </>
      )}
    </dialog>
  );
}

// One batched metadata lookup per visible statement. Files are only fetched
// when a specific tally is opened. Unsupported servers leave rows unchanged.
export function useMediaHistory(
  vaultID: string,
  scope: MediaScope,
  ids: readonly string[],
  refresh: unknown,
) {
  const c = useMediaCopy();
  const access = useContext(WebProAccess);
  const download = useContext(LedgerRefresh);
  const [session] = useState(getWebSession);
  const [index, setIndex] = useState<{ key: string; rows: Map<string, MediaRow> } | null>(null);
  const [entry, setEntry] = useState("");
  const [revision, bump] = useState(0);
  const key = JSON.stringify([vaultID, scope]);
  const targets = ids.join(",");
  useEffect(() => {
    if (!ids.length || !session) return;
    const controller = new AbortController();
    const ctx = { vaultID, scope, session, signal: controller.signal };
    void fetchTallyMedia(ctx, ids).then(
      (rows) => {
        if (!ctx.signal.aborted) setIndex({ key, rows });
      },
      (cause) => {
        // Without a connection the answer from before stays, and with it whether a
        // deletion can be undone.
        const away = cause instanceof WebApiError && cause.status === 0;
        if (!ctx.signal.aborted && !away) setIndex(null);
      },
    );
    return () => controller.abort();
  }, [key, targets, refresh, download, revision, session]);
  const rows = index?.key === key ? index.rows : undefined;
  const selected = entry && ids.includes(entry) ? rows?.get(entry) : undefined;
  // Both stay the same until the files change, so a long list is not drawn again.
  const button = useCallback(
    (id: string) => {
      const row = rows?.get(id);
      if (!row || (!row.items.length && (!row.writable || access !== "active"))) return null;
      const count = row.items.length;
      return (
        <button
          type="button"
          className={count ? "media-chip has-files" : "media-chip"}
          aria-label={count ? c.attachments + " · " + count : c.add}
          title={count ? c.attachments : c.add}
          onClick={() => setEntry(id)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m18 10-8 8a4 4 0 0 1-5.66-5.66l9-9a5.5 5.5 0 1 1 7.78 7.78l-9.5 9.5a7 7 0 0 1-9.9-9.9l8-8M8 14l8-8" />
          </svg>
          <span aria-hidden="true">{count || "+"}</span>
        </button>
      );
    },
    [rows, access, c],
  );
  /** How many files a tally has, or null while that is not known. */
  const count = useCallback((id: string) => rows?.get(id)?.items.length ?? null, [rows]);
  return {
    button,
    count,
    dialog:
      selected &&
      (selected.writable || selected.items.length > 0) &&
      typeof document !== "undefined"
        ? createPortal(
            <MediaDialog
              key={entry}
              vaultID={vaultID}
              scope={scope}
              entryID={entry}
              row={selected}
              close={() => {
                setEntry("");
                bump((n) => n + 1);
              }}
            />,
            document.body,
          )
        : null,
  };
}
