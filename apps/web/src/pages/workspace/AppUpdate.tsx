import { Component, useState, useSyncExternalStore, type ReactNode } from "react";
import { newVersionOffered, reloadNewest, watchNewVersion } from "../../lib/app-worker";
import { useI18n } from "../../lib/i18n";
import { FormDialog } from "./FormDialog";
import { unsentCopy } from "./unsent-copy";
import { Notice } from "./WorkspaceUI";

/** Opens the newest version. A plain reload would show the saved page again. */
export function ReloadButton() {
  const { lang } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="workspace-button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void reloadNewest();
      }}
    >
      {unsentCopy[lang].reload}
    </button>
  );
}

/** Only for a tab that has been open for long. Opening Kaata updates it anyway. */
export function NewVersionNotice() {
  const { lang } = useI18n();
  const offered = useSyncExternalStore(watchNewVersion, newVersionOffered, newVersionOffered);
  return offered ? (
    <Notice>
      {unsentCopy[lang].newVersion} <ReloadButton />
    </Notice>
  ) : null;
}

function MissingPart({ onClose }: { onClose?: () => void }) {
  const { lang } = useI18n();
  const t = unsentCopy[lang];
  const [busy, setBusy] = useState(false);
  if (!onClose)
    return (
      <Notice error>
        {t.notOpened}. {t.notOpenedHelp} <ReloadButton />
      </Notice>
    );
  return (
    <FormDialog
      title={t.notOpened}
      submit={t.reload}
      busy={busy}
      onSubmit={() => {
        setBusy(true);
        void reloadNewest();
      }}
      onClose={onClose}
    >
      <p className="workspace-dialog-description">{t.notOpenedHelp}</p>
    </FormDialog>
  );
}

/**
 * A part of the page with a file of its own. After an update that file can be
 * gone, and only a reload brings the new one. Whatever else is open, such as a
 * form, stays as it is. With `onClose` the part would have opened over the page,
 * and so does the message.
 */
export class LaterPart extends Component<
  { onClose?: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { onClose, children } = this.props;
    return this.state.failed ? <MissingPart onClose={onClose} /> : children;
  }
}
