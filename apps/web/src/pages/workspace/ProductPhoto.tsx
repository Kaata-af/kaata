import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import {
  fetchTallyMedia,
  readTallyMedia,
  type MediaDraft,
  type MediaItem,
  type MediaRow,
} from "../../lib/web-tally-media";
import { refreshWebProDisplays } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import { inventoryCopy } from "./inventory-copy";
import { workspaceCopy } from "./copy";

function checkGold(cause: unknown) {
  if (cause instanceof WebApiError && cause.code === "pro_required") refreshWebProDisplays();
}

export function useProductPhotos(
  vaultID: string,
  session: WebSession | null,
  ids: readonly string[],
  refreshVersion: number,
) {
  const [revision, bump] = useState(0);
  const [index, setIndex] = useState<{
    vaultID: string;
    session: WebSession;
    rows: Map<string, MediaRow> | null;
  }>();
  const targets = [...new Set(ids)].join(",");
  useEffect(() => {
    if (!session || !targets) {
      setIndex(undefined);
      return;
    }
    const controller = new AbortController();
    const ctx = { vaultID, scope: "product" as const, session, signal: controller.signal };
    void fetchTallyMedia(ctx, ids).then(
      (rows) => {
        if (!ctx.signal.aborted) setIndex({ vaultID, session, rows });
      },
      (error) => {
        if (ctx.signal.aborted) return;
        checkGold(error);
        setIndex({ vaultID, session, rows: null });
      },
    );
    return () => controller.abort();
  }, [vaultID, session, targets, revision, refreshVersion]);
  const rows = index?.vaultID === vaultID && index.session === session ? index.rows : undefined;
  return { rows, failed: rows === null, refresh: () => bump((value) => value + 1) };
}

type PhotoProps = {
  vaultID: string;
  session: WebSession;
  item?: MediaItem;
  draft?: MediaDraft;
  thumbnail?: boolean;
};

export function ProductPhoto(props: PhotoProps) {
  // Discard old pixels synchronously when a replacement is selected.
  const { vaultID, session, item, draft } = props;
  const key = [vaultID, session.account_id, session.install_id, item?.id, draft?.id].join(":");
  return <PhotoView key={key} {...props} />;
}

function PhotoView({ vaultID, session, item, draft, thumbnail }: PhotoProps) {
  const { lang } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!thumbnail);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const id = item?.id;
  useEffect(() => {
    if (!thumbnail || !id) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    // Avoid downloading the full catalogue. Release bytes for rows scrolled away.
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "120px",
    });
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, [thumbnail, id]);
  useEffect(() => {
    if (!visible || (!draft && !item)) {
      setUrl("");
      return;
    }
    const controller = new AbortController();
    const ctx = { vaultID, session, scope: "product" as const, signal: controller.signal };
    let src = "";
    setFailed(false);
    setUrl("");
    void (async () => {
      try {
        const blob = draft ? draft.file : await readTallyMedia(ctx, item!);
        if (ctx.signal.aborted) return;
        src = URL.createObjectURL(blob);
        setUrl(src);
      } catch (error) {
        if (ctx.signal.aborted) return;
        checkGold(error);
        setFailed(true);
      }
    })();
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [visible, vaultID, session, id, draft, retry]);
  return (
    <div className="inventory-photo" data-thumbnail={!!thumbnail} ref={container}>
      {failed && !thumbnail ? (
        <button type="button" className="workspace-button" onClick={() => setRetry((n) => n + 1)}>
          {workspaceCopy[lang].retry}
        </button>
      ) : visible && url && !failed ? (
        <img
          src={url}
          alt={thumbnail ? "" : inventoryCopy[lang].photo}
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon name="inventory" />
      )}
    </div>
  );
}
