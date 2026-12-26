import { lazy, Suspense, useId, useLayoutEffect, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n, type Lang } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import type { AccountSettingsSection } from "../../lib/web-routes";
import { AccountNumberCard, DeleteAccountCard, UsernameCard } from "./AccountGeneral";
import { AppearanceCards } from "./AppearanceChoice";
import { LaterPart } from "./AppUpdate";
import { inventoryCopy } from "./inventory-copy";
import { OwnProfileActivity } from "./OwnProfileActivity";
import { webProfileCopy } from "./web-profile-copy";
import { WebDiscoverySetting } from "./WebDiscoverySetting";
import { WebEntryActionSetting } from "./WebEntryActionSetting";
import { languageOptions, ProfileForm, ProfileLoad, useProfileFlow } from "./WebProfile";
import { workspaceModules, type ModuleVisibility, type WorkspaceModule } from "./workspace-modules";

const AccountSecurity = lazy(() => import("./AccountSecurity"));

type ModuleSettings = {
  modules: ModuleVisibility;
  onModuleChange: (module: WorkspaceModule, visible: boolean) => void;
};

/** The settings of the account, one page at a time. */
export function AccountPages({
  online,
  section,
  modules,
  onModuleChange,
}: {
  online: boolean;
  section: AccountSettingsSection;
} & ModuleSettings) {
  const { lang } = useI18n();
  const c = webProfileCopy[lang];
  const toast = useToast();
  const { flow, profile, loading, failed } = useProfileFlow();
  const editing = section === "general";
  // An admitted account already has a profile. Keep its editor mounted while
  // refreshing, but don't let stale details overwrite a newer phone edit.
  useLayoutEffect(() => {
    if (editing) void flow.load();
  }, [flow, editing]);
  // The Security page has a file of its own, which can't be fetched offline.
  const [security, setSecurity] = useState(false);
  if (section === "security" && online && !security) setSecurity(true);

  async function save(values: { name: string; phone: string }) {
    const next = await flow.save(values);
    if (!next) return false;
    toast.push(next.has_onboarded ? c.saved : c.kaataNext, "success");
    return true;
  }

  if (section === "preferences")
    return <ProfilePreferences modules={modules} onModuleChange={onModuleChange} />;
  if (section === "security") {
    const opening = <ProfileLoad loading failed={false} online={online} onRetry={flow.load} />;
    if (!security) return opening;
    return (
      <LaterPart>
        <Suspense fallback={opening}>
          <AccountSecurity session={flow.session} online={online} />
        </Suspense>
      </LaterPart>
    );
  }
  if (!profile)
    return <ProfileLoad loading={loading} failed={failed} online={online} onRetry={flow.load} />;
  return (
    <div className="web-profile-settings">
      <OwnProfileActivity session={flow.session} online={online} />
      <ProfileForm profile={profile} online={online} onSave={save} inline />
      {profile.username !== undefined && (
        <UsernameCard
          session={flow.session}
          online={online}
          username={profile.username}
          onSaved={(username) => flow.update({ username })}
        />
      )}
      {profile.account_number && <AccountNumberCard number={profile.account_number} />}
      <div className="settings-card">
        <div className="settings-card-body">
          <WebDiscoverySetting session={flow.session} online={online} disabled={false} standalone />
        </div>
      </div>
      <DeleteAccountCard session={flow.session} online={online} />
    </div>
  );
}

function ProfilePreferences({ modules, onModuleChange }: ModuleSettings) {
  const { lang, setLang } = useI18n();
  const c = webProfileCopy[lang];
  const language = useId();
  return (
    <div className="web-profile-settings">
      <WorkspaceModuleSettings modules={modules} onModuleChange={onModuleChange} />
      <div className="settings-card">
        <div className="settings-card-body">
          <div className="web-profile-preference">
            <h2>
              <label htmlFor={language}>{c.language}</label>
            </h2>
            <p id={`${language}-hint`} className="web-profile-hint">
              {c.webLanguageHint}
            </p>
            <SelectField
              id={language}
              aria-describedby={`${language}-hint`}
              dir={lang === "en" ? "ltr" : "rtl"}
              value={lang}
              onValueChange={(value) => setLang(value as Lang)}
              options={languageOptions}
            />
          </div>
        </div>
      </div>
      <div className="settings-card">
        <div className="settings-card-body">
          <div className="web-profile-preference">
            <AppearanceCards />
          </div>
        </div>
      </div>
      <div className="settings-card">
        <div className="settings-card-body">
          <WebEntryActionSetting lang={lang} disabled={false} />
        </div>
      </div>
    </div>
  );
}

const moduleCopy = {
  en: {
    title: "Workspace sidebar",
    hint: "Choose which available tools to show across your kaatas in this browser.",
    failed: "Couldn’t save your sidebar preferences.",
  },
  fa: {
    title: "نوار کناری کاتا",
    hint: "انتخاب کنید کدام ابزارهای در دسترس در نوار کناری کاتاهای شما در این مرورگر نمایش داده شوند.",
    failed: "ترجیحات نوار کناری ذخیره نشد.",
  },
  ps: {
    title: "د کاټې اړخ پټه",
    hint: "وټاکئ چې په دې براوزر کې ستاسو د کاټو په اړخ پټه کې کوم شته وسایل ښکاره شي.",
    failed: "د اړخ پټې غوره توبونه خوندي نه شول.",
  },
};

function WorkspaceModuleSettings({ modules, onModuleChange }: ModuleSettings) {
  const { lang } = useI18n();
  const c = moduleCopy[lang];
  const heading = useId();
  const [failed, setFailed] = useState(false);
  const labels = { inventory: inventoryCopy[lang].title, hawala: hawalaCopy[lang].title };
  return (
    <section className="settings-card" aria-labelledby={heading}>
      <div className="settings-card-body">
        <h2 id={heading}>{c.title}</h2>
        <p>{c.hint}</p>
        {workspaceModules.map((module) => (
          <label className="settings-switch" key={module}>
            {labels[module]}
            <input
              type="checkbox"
              role="switch"
              className="workspace-switch"
              checked={modules[module]}
              onChange={(event) => {
                try {
                  onModuleChange(module, event.target.checked);
                  setFailed(false);
                } catch {
                  setFailed(true);
                }
              }}
            />
          </label>
        ))}
        {failed && <p role="alert" className="web-profile-error">{c.failed}</p>}
      </div>
    </section>
  );
}
