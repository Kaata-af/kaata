import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import {
  BOOK_SETTINGS_PATHS,
  type BookSettingsSection,
  type SettingsRoute,
} from "../../lib/web-routes";
import { settingsArea, settingsCopy } from "./settings-navigation";
import { SMALL_SCREEN, useMedia } from "./use-media";
import { WorkspaceHeader } from "./WorkspaceHeader";
import "./WorkspaceSettings.css";

export function WorkspaceSettings({
  route,
  bookSections,
  children,
}: {
  route: SettingsRoute;
  bookSections: readonly BookSettingsSection[];
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const c = settingsCopy[lang];
  const heading = useRef<HTMLHeadingElement>(null);
  const tabs = useRef<HTMLElement>(null);
  const active = route.section;
  const previous = useRef(active);
  useLayoutEffect(() => {
    if (previous.current !== active) heading.current?.focus({ preventScroll: true });
    previous.current = active;
    // Keep the open section visible in the strip that phones scroll sideways.
    tabs.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "instant" });
  }, [active]);
  // Beside a product's own pages there is only its own section.
  const area = route.product ? undefined : settingsArea(route.scope, lang, bookSections);
  // Without the column beside it, the page itself says whose settings these are.
  const small = useMedia(SMALL_SCREEN);
  return (
    <>
      <WorkspaceHeader
        id="workspace-settings-heading"
        title={!area ? hawalaCopy[lang].settings : small ? area.title : c[active]}
        headingRef={heading}
      />
      {area && (
        <nav className="settings-tabs" aria-label={area.title} ref={tabs}>
          {area.pages.map(({ id, icon: Icon, label, to }) => (
            <Link key={id} to={to} aria-current={active === id ? "page" : undefined}>
              <Icon />
              {label}
            </Link>
          ))}
        </nav>
      )}
      <section className="workspace-settings" aria-labelledby="workspace-settings-heading">
        {children}
      </section>
    </>
  );
}

export function SettingsBookLogo({ logo }: { logo: string }) {
  const { lang } = useI18n();
  const c = settingsCopy[lang];
  return (
    <article className="settings-card">
      <div className="settings-card-body">
        <h2>{c.logo}</h2>
        <p>{c.slipDescription}</p>
        {logo && <img className="settings-slip-logo" src={logo} alt="" />}
      </div>
      <footer className="settings-card-footer">
        <Link className="workspace-button" to={BOOK_SETTINGS_PATHS.hawala}>
          {c.editLogo}
        </Link>
      </footer>
    </article>
  );
}

export function SettingsUnavailable() {
  const { lang } = useI18n();
  return (
    <p className="settings-unavailable" role="status">
      {settingsCopy[lang].unavailable}
    </p>
  );
}
