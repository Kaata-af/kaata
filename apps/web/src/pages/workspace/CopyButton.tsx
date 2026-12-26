import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { copyWhatsAppText } from "../../lib/whatsapp";
import { accountCopy } from "./account-copy";

export function CopyButton({ text }: { text: string }) {
  const { lang } = useI18n();
  const c = accountCopy[lang];
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="workspace-button small"
      onClick={() => void copyWhatsAppText(text).then(setCopied)}
      onBlur={() => setCopied(false)}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span role="status">{copied ? c.copied : c.copy}</span>
    </button>
  );
}
