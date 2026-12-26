import { createContext, useContext, type ReactNode, type Ref } from "react";
import * as Popover from "@radix-ui/react-popover";
import { CircleHelp } from "lucide-react";
import { useI18n } from "../../lib/i18n";

// The shell hands every page its menu button, its help, its Kaata switcher and
// its status messages, so they sit in the same place whichever section, or
// loading state, is showing.
export type WorkspacePage = {
  book: string;
  notices?: ReactNode;
  support?: ReactNode;
  switcher?: ReactNode;
  navigationOpen?: boolean;
  openNavigation?: () => void;
};
export const WorkspacePageContext = createContext<WorkspacePage>({ book: "" });

function NavigationToggle() {
  const { t } = useI18n();
  const { openNavigation, navigationOpen = false } = useContext(WorkspacePageContext);
  if (!openNavigation) return null;
  return (
    <button
      type="button"
      className="workspace-nav-toggle"
      aria-label={t("nav.menu")}
      aria-haspopup="dialog"
      aria-expanded={navigationOpen}
      onClick={openNavigation}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2" y="3.5" width="16" height="13" rx="3.75" />
        <path d="M7.75 3.5v13" />
      </svg>
    </button>
  );
}

export function WorkspaceHeader({
  id,
  title,
  hint,
  action,
  headingRef,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  // The page's one main task. Phones keep it within reach of a thumb.
  action?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const page = useContext(WorkspacePageContext);
  const { isRTL } = useI18n();
  return (
    <>
      <header className="workspace-header">
        <NavigationToggle />
        <div className="workspace-heading">
          <h1 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {title}
          </h1>
          {page.book && (
            <p className="workspace-current-book">
              <bdi>{page.book}</bdi>
            </p>
          )}
        </div>
        {hint && (
          <Popover.Root>
            <Popover.Trigger className="workspace-hint-toggle" aria-label={title + " · " + hint}>
              <CircleHelp />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                className="workspace-hint"
                dir={isRTL ? "rtl" : "ltr"}
                align="start"
                sideOffset={6}
                collisionPadding={12}
              >
                {hint}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
        {(children || action || page.support || page.switcher) && (
          <div className="workspace-header-actions">
            {page.support}
            {children}
            {action && <div className="workspace-primary">{action}</div>}
            {page.switcher}
          </div>
        )}
      </header>
      {page.notices}
    </>
  );
}
