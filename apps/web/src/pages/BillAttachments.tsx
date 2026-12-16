import { createContext, useRef, useState } from "react";
import type { Lang } from "../lib/language";
import { sharedMediaPath, type SharedAttachment } from "../lib/shared-ledger";

export const BillToken = createContext<string | undefined>(undefined);

const copy = {
  en: {
    photo: "Photo",
    large: "Open full size",
    voice: "Voice note",
    close: "Close",
    download: "Download voice note",
  },
  fa: {
    photo: "عکس",
    large: "دیدن عکس کامل",
    voice: "پیام صوتی",
    close: "بستن",
    download: "دانلود پیام صوتی",
  },
  ps: {
    photo: "انځور",
    large: "په بشپړه اندازه یې پرانیزئ",
    voice: "غږیز پیغام",
    close: "تړل",
    download: "غږیز پیغام ښکته کړئ",
  },
};

export function BillAttachments({
  token,
  files,
  lang,
}: {
  token: string;
  files: SharedAttachment[];
  lang: Lang;
}) {
  const c = copy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<string>();
  const [failed, setFailed] = useState<string>();
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-4 print:hidden">
      {files.map((file, index) => {
        const path = sharedMediaPath(token, file.id);
        if (!path) return null;
        if (file.kind === "voice") {
          return (
            <div key={file.id} className="w-full">
              <p className="mb-1 text-xs font-medium">{c.voice}</p>
              {failed === path ? (
                <a href={path} download rel="noreferrer" className="text-xs underline">
                  {c.download}
                </a>
              ) : (
                <audio
                  controls
                  preload="none"
                  src={path}
                  aria-label={c.voice}
                  className="h-11 w-full"
                  onError={() => setFailed(path)}
                />
              )}
            </div>
          );
        }
        return (
          <a
            key={file.id}
            className="rounded-lg border border-neutral-200"
            href={path}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              if (!dialog.current?.showModal || event.ctrlKey || event.metaKey || event.shiftKey)
                return;
              event.preventDefault();
              setPhoto(path);
              dialog.current.showModal();
            }}
          >
            <img
              src={path}
              alt={c.photo + " " + (index + 1)}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="size-16 rounded-lg object-cover"
            />
          </a>
        );
      })}
      <dialog
        ref={dialog}
        aria-label={c.photo}
        onClose={() => setPhoto(undefined)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
        className="fixed inset-0 m-auto max-w-[94vw] rounded-xl bg-neutral-950 p-2 text-white backdrop:bg-black/70"
      >
        <div className="flex items-center justify-between gap-3 text-sm">
          {photo && (
            <a href={photo} target="_blank" rel="noreferrer" className="px-2 underline">
              {c.large}
            </a>
          )}
          <button
            type="button"
            aria-label={c.close}
            onClick={() => dialog.current?.close()}
            className="size-11 text-2xl"
          >
            ×
          </button>
        </div>
        {photo && (
          <img
            src={photo}
            alt={c.photo}
            referrerPolicy="no-referrer"
            className="max-h-[75dvh] rounded object-contain"
          />
        )}
      </dialog>
    </div>
  );
}
