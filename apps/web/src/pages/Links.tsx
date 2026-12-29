import { ArrowUpRight, Check, Play, Share2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import team from "../assets/marketing/shop-team.webp";
import { BrandLogo } from "../components/BrandLogo";
import { GUIDE_URL } from "../components/DownloadDemo";
import { SiteFooter, SiteHeader } from "../components/SiteChrome";
import { profileHandle, SOCIAL_PROFILES } from "../components/SocialProfiles";
import { WhatsAppGlyph } from "../components/WhatsApp";
import { campaignStoreHref } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { canonicalHref, LANGUAGE_BASES } from "../lib/language";
import { currentPhonePlatform } from "../lib/web-phone";
import { WEB_ROUTES } from "../lib/web-routes";
import { contactHref, copyWhatsAppText, openWhatsAppContact } from "../lib/whatsapp";
import { linksCopy } from "./links-copy";
import { ProviderLogo } from "./workspace/ProviderLogo";
import "../components/Marketing.css";
import "./Links.css";

/** Google Play's mark, in the colors of its badge. */
function PlayMark() {
  return (
    <svg viewBox="11.4 9.5 32.6 34.3" aria-hidden="true">
      <path
        fill="#eb3131"
        d="m27.622 25.899-14.194 15.066c.436 1.645 1.93 2.85 3.705 2.85.709 0 1.375-.192 1.945-.528l16.023-9.247-7.479-8.141"
      />
      <path
        fill="#f6b60b"
        d="m41.983 23.334-6.912-4.008-7.772 6.915 7.799 7.798 6.862-3.959c1.203-.65 2.02-1.918 2.02-3.38 0-1.453-.806-2.714-1.997-3.366"
      />
      <path
        fill="#5778c5"
        d="M13.426 12.37c-.085.315-.13.644-.13.987v26.623c0 .341.044.672.13.985L28.11 26.284 13.426 12.37"
      />
      <path
        fill="#3bad49"
        d="m27.727 26.668 7.347-7.345-15.96-9.254c-.58-.347-1.257-.548-1.981-.548-1.774 0-3.27 1.207-3.706 2.845v.004l14.3 14.298"
      />
    </svg>
  );
}

function Row({
  mark,
  title,
  note,
  end,
  apple,
  ...link
}: {
  mark: ReactNode;
  title: string;
  note?: string;
  /** The name on that profile, such as "@kaata.af". */
  end?: string;
  /** An iPhone shows this row first. Links.css does it, before any script runs. */
  apple?: boolean;
  href: string;
  /** Kaata itself opens here, everything else beside this page. */
  here?: boolean;
  onClick?: typeof openWhatsAppContact;
}) {
  const { here, ...rest } = link;
  return (
    <li className={apple ? "links-apple" : undefined}>
      <a {...rest} {...(!here && { target: "_blank", rel: "noopener noreferrer" })}>
        <span className="links-mark" aria-hidden>
          {mark}
        </span>
        <span className="links-name">
          <strong>{title}</strong>
          {note && <small>{note}</small>}
          {end && <bdi dir="ltr">{end}</bdi>}
        </span>
        <ArrowUpRight className="links-open rtl:-scale-x-100" aria-hidden />
      </a>
    </li>
  );
}

/** The address of this page, to send to somebody else. */
function Share() {
  const { lang } = useI18n();
  const copy = linksCopy[lang];
  const [copied, setCopied] = useState(false);
  const shown = useRef<HTMLElement>(null);
  const address = canonicalHref(LANGUAGE_BASES[lang], "/links");
  async function share() {
    if (navigator.share && currentPhonePlatform()) {
      try {
        await navigator.share({ url: address });
        return;
      } catch (error) {
        // Closing the phone's own menu again is no mistake.
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    if (await copyWhatsAppText(address)) return setCopied(true);
    // Browsers inside other apps often refuse. The address stays selected, so
    // that it can be copied by hand when the older way doesn't work either.
    if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
    setCopied(document.execCommand("copy"));
  }
  return (
    <div className="links-share">
      <bdi ref={shown} dir="ltr">
        {address.replace("https://", "")}
      </bdi>
      <button type="button" onClick={() => void share()} onBlur={() => setCopied(false)}>
        {copied ? <Check aria-hidden /> : <Share2 aria-hidden />}
        <span role="status">{copied ? copy.copied : copy.share}</span>
      </button>
    </div>
  );
}

export function Links() {
  const { t, lang, isRTL } = useI18n();
  const { title, ask, get, help, follow } = linksCopy[lang];
  return (
    <div className="marketing" lang={lang} dir={isRTL ? "rtl" : "ltr"}>
      <SiteHeader marketing page="links" />
      <main className="links-page">
        <div className="links-intro">
          <h1>{title}</h1>
          <p>{t("links.sub")}</p>
          <Share />
          <img src={team} alt="" loading="lazy" />
        </div>
        <div className="links-groups">
          <section>
            <h2>{get.title}</h2>
            <ul>
              <Row
                href={campaignStoreHref("play")}
                mark={<PlayMark />}
                title={get.android[0]}
                note={get.android[1]}
              />
              <Row
                apple
                href={campaignStoreHref("appstore")}
                mark={<ProviderLogo provider="apple" />}
                title={get.iphone[0]}
                note={get.iphone[1]}
              />
              <Row
                here
                href={WEB_ROUTES.workspace}
                mark={<BrandLogo className="size-full" />}
                title={get.web[0]}
                note={get.web[1]}
              />
            </ul>
          </section>
          <section>
            <h2>{help.title}</h2>
            <ul>
              <Row
                href={GUIDE_URL}
                mark={<Play fill="currentColor" />}
                title={help.guide[0]}
                note={help.guide[1]}
              />
              <Row
                href={contactHref(ask)}
                onClick={openWhatsAppContact}
                mark={<WhatsAppGlyph />}
                title={help.whatsapp[0]}
                note={help.whatsapp[1]}
              />
            </ul>
          </section>
          <section>
            <h2>{follow}</h2>
            <ul>
              {SOCIAL_PROFILES.map(({ name, href, Icon }) => (
                <Row
                  key={name}
                  href={href}
                  mark={<Icon />}
                  title={name}
                  end={profileHandle(href)}
                />
              ))}
            </ul>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
