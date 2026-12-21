import { createContext, useContext, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { workspaceCopy } from "./copy";

type BookStatus = {
  book: string;
  message: string;
  online: boolean;
  refreshing: boolean;
  showRefresh: boolean;
  onRefresh: () => void;
};
export const WorkspaceStatus = createContext<BookStatus | null>(null);

// The active page supplies its own primary actions. Book context and sync
// stay in one place, including when the side rail is collapsed.
export function WorkspaceHeader({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  const { lang } = useI18n();
  const refresh = workspaceCopy[lang].refresh;
  const status = useContext(WorkspaceStatus);
  return (
    <header className="workspace-header">
      <div className="workspace-title">
        <h1 id={id}>
          {status?.book && (
            <span className="workspace-current-book">
              <bdi>{status.book}</bdi>
            </span>
          )}
          {title}
        </h1>
        {status && (
          <div className="workspace-sync">
            <span role="status">{status.message}</span>
            <button
              type="button"
              aria-label={refresh}
              title={refresh}
              disabled={!status.online || status.refreshing}
              aria-busy={status.refreshing && status.showRefresh}
              onClick={status.onRefresh}
            >
              <RefreshCw aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {children}
      {hint && <p>{hint}</p>}
    </header>
  );
}
