import { useId, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import type { Lang } from "../../lib/i18n";
import { ENTRY_ACTION_PRESETS } from "../../lib/mobile-domain";
import {
  setWebEntryPreset,
  useWebEntryPreset,
  webEntryLabels,
} from "../../lib/web-entry-action-labels";
import { workspaceCopy } from "./copy";
import { webProfileCopy } from "./web-profile-copy";

export function WebEntryActionSetting({ lang, disabled }: { lang: Lang; disabled: boolean }) {
  const c = webProfileCopy[lang];
  const id = useId();
  const preset = useWebEntryPreset();
  const [failed, setFailed] = useState(false);

  function select(value: string) {
    const next = ENTRY_ACTION_PRESETS.find((choice) => choice === value);
    if (!next) return;
    try {
      setWebEntryPreset(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="web-profile-preference">
      <h2>
        <label htmlFor={id}>{c.tallyLabels}</label>
      </h2>
      <p id={`${id}-hint`} className="web-profile-hint">
        {c.tallyHint}
      </p>
      <SelectField
        id={id}
        aria-describedby={`${id}-hint`}
        dir={lang === "en" ? "ltr" : "rtl"}
        value={preset}
        disabled={disabled}
        onValueChange={select}
        options={ENTRY_ACTION_PRESETS.map((value) => {
          const { incoming, outgoing } = webEntryLabels(lang, value, workspaceCopy[lang]);
          const suffix = value === "default" ? ` (${c.tallyDefault})` : "";
          return { value, label: `↓ ${incoming} / ↑ ${outgoing}${suffix}` };
        })}
      />
      {failed && (
        <p role="alert" className="web-profile-error">
          {c.tallyError}
        </p>
      )}
    </div>
  );
}
