import { useState } from "react";
import { Button } from "../../components/ui/button";
import type { Lang } from "../../lib/i18n";
import { chromeIntent, type EmbeddedBrowser } from "../../lib/web-embedded";

const copy = {
  en: {
    title: "Google sign-in doesn’t work here",
    android:
      "Kaata is open inside another app, such as Facebook. Open it in Chrome and sign in there.",
    ios: "Kaata is open inside another app, such as Facebook. Copy the link, open Safari and paste it there.",
    open: "Open in Chrome",
    copy: "Copy link",
    copied: "Link copied",
  },
  fa: {
    title: "ورود با Google این‌جا کار نمی‌کند",
    android:
      "کاتا داخل یک اپ دیگر، مثل فیسبوک، باز شده است. آن را در کروم باز کنید و همان‌جا وارد شوید.",
    ios: "کاتا داخل یک اپ دیگر، مثل فیسبوک، باز شده است. لینک را کاپی کنید و در سفاری باز کنید.",
    open: "باز کردن در کروم",
    copy: "کاپی لینک",
    copied: "لینک کاپی شد",
  },
  ps: {
    title: "د Google ننوتل دلته کار نه کوي",
    android: "کاټه د بل اپ دننه، لکه فېسبوک، پرانیستل شوې ده. په کروم کې یې پرانیزئ او هلته ننوځئ.",
    ios: "کاټه د بل اپ دننه، لکه فېسبوک، پرانیستل شوې ده. لینک کاپي کړئ او په سفاري کې یې پرانیزئ.",
    open: "په کروم کې پرانیزئ",
    copy: "لینک کاپي کړئ",
    copied: "لینک کاپي شو",
  },
};

async function copyLink(href: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(href);
    return true;
  } catch {
    // Browsers inside other apps often refuse the new way and allow the old one.
    const field = document.createElement("textarea");
    field.value = href;
    field.readOnly = true;
    field.style.cssText = "position:fixed;opacity:0";
    document.body.append(field);
    field.select();
    const done = document.execCommand("copy");
    field.remove();
    return done;
  }
}

/** Stands where Google's button would, in a browser where Google refuses it. */
export function OpenInBrowser({ browser, lang }: { browser: EmbeddedBrowser; lang: Lang }) {
  const c = copy[lang];
  const [copied, setCopied] = useState(false);
  const href = window.location.href;
  return (
    <div className="web-auth-outside" role="note">
      <h2>{c.title}</h2>
      <p>{c[browser]}</p>
      <div>
        {browser === "android" && (
          <Button asChild variant="brand" className="rounded-full">
            <a href={chromeIntent(href)}>{c.open}</a>
          </Button>
        )}
        <Button
          type="button"
          variant={browser === "ios" ? "brand" : "outline"}
          className="rounded-full"
          aria-live="polite"
          onClick={() => void copyLink(href).then(setCopied)}
        >
          {copied ? c.copied : c.copy}
        </Button>
      </div>
    </div>
  );
}
