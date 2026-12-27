import { createContext, useRef, useState } from "react";
import { localDigits } from "../lib/customer-dates";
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

// The photos and the voice note of one tally. They look as they do through
// CustomerView.css, like the rest of the bill.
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
  const [photo, setPhoto] = useState<{ path: string; name: string }>();
  const [failed, setFailed] = useState<string>();
  let photos = 0;
  return (
    <div className="billfiles">
      {files.map((file) => {
        // Never follow an address from a bill: only this bill's own files.
        const path = sharedMediaPath(token, file.id);
        if (!path) return null;
        if (file.kind === "voice") {
          return (
            <div key={file.id} className="billvoice">
              <p>{c.voice}</p>
              {failed === path ? (
                <a href={path} download rel="noreferrer">
                  {c.download}
                </a>
              ) : (
                <audio
                  controls
                  preload="none"
                  src={path}
                  aria-label={c.voice}
                  onError={() => setFailed(path)}
                />
              )}
            </div>
          );
        }
        const name = c.photo + " " + localDigits(++photos, lang);
        return (
          <a
            key={file.id}
            className="billphoto"
            href={path}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              // A browser without <dialog>, or a tap that asks for a new tab,
              // follows the link itself.
              if (
                !dialog.current?.showModal ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              setPhoto({ path, name });
              dialog.current.showModal();
            }}
          >
            <img
              src={path}
              alt={name}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
          </a>
        );
      })}
      <dialog
        ref={dialog}
        className="photo-view"
        aria-label={photo?.name ?? c.photo}
        onClose={() => setPhoto(undefined)}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="photo-toolbar">
          {photo ? (
            <a href={photo.path} target="_blank" rel="noreferrer">
              {c.large}
            </a>
          ) : null}
          <button type="button" onClick={() => dialog.current?.close()}>
            {c.close}
          </button>
        </div>
        {photo ? <img src={photo.path} alt={photo.name} referrerPolicy="no-referrer" /> : null}
      </dialog>
    </div>
  );
}
