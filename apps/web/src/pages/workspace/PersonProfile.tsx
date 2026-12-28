import { ArrowLeft, ArrowRight, ChevronDown, UserMinus, UserPlus, UserRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { GoldIcon } from "../../components/GoldIcon";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  changeDirectoryFriendship,
  readDirectoryProfile,
  type DirectoryProfile,
  type FriendshipAction,
} from "../../lib/web-people";
import { ACCOUNT_SETTINGS_PATHS, WEB_ROUTES } from "../../lib/web-routes";
import { ActivityCalendar } from "./ActivityCalendar";
import { ConfirmDelete } from "./ConfirmDelete";
import { ActionMenu } from "./MenuSheet";
import { PageLink } from "./PageLink";
import { PersonPhoto } from "./PersonPhoto";
import { ProfileInKaata, type OpenKaata } from "./ProfileInKaata";
import { peopleDirectoryCopy } from "./people-directory-copy";
import { personProfileCopy } from "./person-profile-copy";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Button, Notice } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";
import { navigationCopy } from "./workspace-navigation";
import "./PersonProfile.css";

type Result = { session: WebSession; profile?: DirectoryProfile; error?: "gone" | "failed" };

export function PersonProfile({
  accountId,
  session,
  vaultId,
  kaata,
  online,
}: {
  accountId: string;
  session: WebSession;
  vaultId?: string;
  /** The kaata that is open, when this seat may see all of it. */
  kaata?: OpenKaata;
  online: boolean;
}) {
  const { lang, isRTL } = useI18n();
  const copy = peopleDirectoryCopy[lang];
  const c = personProfileCopy[lang];
  const Back = isRTL ? ArrowRight : ArrowLeft;
  const [result, setResult] = useState<Result | null>(null);
  const [retry, setRetry] = useState(0);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const work = useRef<AbortController | null>(null);
  const current = online && isSameWebSession(result?.session, session) ? result : null;
  const profile = current?.profile;

  useEffect(() => {
    setResult(null);
    setError("");
    if (!online) return;
    const reader = new AbortController();
    void readDirectoryProfile(accountId, session, vaultId, reader.signal).then(
      (profile) => {
        if (!reader.signal.aborted) setResult({ session, profile });
      },
      (cause: unknown) => {
        if (
          reader.signal.aborted ||
          (cause instanceof WebApiError && cause.code === "session_changed")
        )
          return;
        setResult({
          session,
          error: cause instanceof WebApiError && cause.status === 404 ? "gone" : "failed",
        });
      },
    );
    return () => {
      reader.abort();
      work.current?.abort();
      work.current = null;
      setActing(false);
    };
  }, [accountId, online, session, retry, vaultId]);

  // After an invitation, the page keeps what it shows until the news arrives.
  const reread = useCallback(async () => {
    const reader = new AbortController();
    try {
      const profile = await readDirectoryProfile(accountId, session, vaultId, reader.signal);
      setResult((shown) =>
        shown?.profile && shown.session === session ? { session, profile } : shown,
      );
    } catch {
      // The next visit reads it again.
    }
  }, [accountId, session, vaultId]);

  async function change(kind: FriendshipAction) {
    if (!profile || work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setActing(true);
    setError("");
    try {
      const friendship = await changeDirectoryFriendship(kind, profile, session, controller.signal);
      if (controller.signal.aborted) return;
      setResult({ session, profile: { ...profile, friendship } });
      // Only friends may invite a person who hides from search.
      void reread();
    } finally {
      if (work.current === controller) {
        work.current = null;
        setActing(false);
      }
    }
  }

  function update(kind: FriendshipAction) {
    change(kind).catch((cause: unknown) => {
      const code = cause instanceof WebApiError ? cause.code : "";
      if (code === "session_changed" || (cause as Error)?.name === "AbortError") return;
      setError(
        code === "friend_request_cooldown"
          ? c.cooldown
          : code === "friend_request_limit"
            ? c.requestLimit
            : cause instanceof WebApiError && cause.status === 429
              ? c.rateLimited
              : c.actionFailed,
      );
    });
  }

  if (!online || !current || !profile)
    return (
      <Page title={copy.profile} back={<Back aria-hidden="true" />}>
        <div className="directory-message" role="status">
          {online && !current ? (
            <span className="workspace-spinner" />
          ) : (
            <UserRound aria-hidden="true" />
          )}
          <p>
            {!online
              ? copy.profileOffline
              : !current
                ? copy.loadingProfile
                : current.error === "gone"
                  ? copy.unavailable
                  : copy.profileFailed}
          </p>
          {current?.error === "gone" && <p>{copy.unavailableHint}</p>}
          {current?.error === "failed" && (
            <Button type="button" size="sm" onClick={() => setRetry((value) => value + 1)}>
              {workspaceCopy[lang].retry}
            </Button>
          )}
        </div>
      </Page>
    );

  const { person, friendship } = profile;
  const own = person.accountId === session.account_id;
  const name = person.name || person.username || copy.unnamed;
  const [beforeName, afterName] = c.incoming.split("{name}");
  return (
    <Page title={copy.profile} back={<Back aria-hidden="true" />}>
      <article className="profile">
        <header className="profile-top">
          <PersonPhoto name={person.name} url={person.pictureUrl} />
          <div className="profile-name">
            <h2>
              <bdi>{name}</bdi>
              {person.isGold && (
                <span className="profile-badge gold">
                  <GoldIcon />
                  {c.gold}
                </span>
              )}
            </h2>
            {person.username && person.name && (
              <p>
                <bdi dir="ltr">@{person.username}</bdi>
              </p>
            )}
          </div>
          <div className="profile-actions" aria-busy={acting}>
            {own ? (
              <PageLink to={ACCOUNT_SETTINGS_PATHS.general} className="workspace-button">
                {c.ownSettings}
              </PageLink>
            ) : friendship.state === "friends" ? (
              <ActionMenu
                label={c.friend}
                icon={<ChevronDown />}
                text={c.friend}
                disabled={acting}
                className="profile-friend"
              >
                {(close) => (
                  <button
                    type="button"
                    className="nav-menu-row danger"
                    onClick={() => {
                      close();
                      setRemoving(true);
                    }}
                  >
                    <UserMinus />
                    {c.remove}
                  </button>
                )}
              </ActionMenu>
            ) : friendship.state === "outgoing" ? (
              <Button type="button" disabled={acting} onClick={() => update("dismiss")}>
                {c.cancelRequest}
              </Button>
            ) : friendship.state === "incoming" ? (
              <>
                <Button
                  type="button"
                  variant="brand"
                  disabled={acting}
                  onClick={() => update("accept")}
                >
                  {c.accept}
                </Button>
                <Button type="button" disabled={acting} onClick={() => update("dismiss")}>
                  {c.decline}
                </Button>
              </>
            ) : (
              profile.canReceiveRequests && (
                <Button
                  type="button"
                  variant="brand"
                  disabled={acting}
                  onClick={() => update("send")}
                >
                  <UserPlus />
                  {c.add}
                </Button>
              )
            )}
          </div>
          {(own || friendship.state === "incoming" || friendship.state === "outgoing") && (
            <p className="profile-status" role="status">
              {own ? (
                c.own
              ) : friendship.state === "outgoing" ? (
                c.sent
              ) : (
                <>
                  {beforeName}
                  <bdi>{name}</bdi>
                  {afterName}
                </>
              )}
            </p>
          )}
          {error && (
            <div className="profile-status">
              <Notice error>{error}</Notice>
            </div>
          )}
        </header>
        {profile.activityCalendar && (
          <section className="profile-section">
            <ActivityCalendar calendar={profile.activityCalendar} />
          </section>
        )}
        {kaata && !own && (
          <ProfileInKaata
            profile={profile}
            name={name}
            session={session}
            kaata={kaata}
            online={online}
            onChanged={reread}
          />
        )}
      </article>
      {removing && (
        <ConfirmDelete
          title={c.removeTitle}
          body={c.removeBody.replace("{name}", `\u2068${name}\u2069`)}
          confirm={c.remove}
          onConfirm={() => change("remove")}
          onClose={() => setRemoving(false)}
        />
      )}
    </Page>
  );
}

function Page({ title, back, children }: { title: string; back: ReactNode; children: ReactNode }) {
  const { lang } = useI18n();
  return (
    <>
      <WorkspaceHeader id="web-person-heading" title={title} />
      <section className="workspace-report directory" aria-labelledby="web-person-heading">
        <PageLink to={WEB_ROUTES.people} className="workspace-button ghost directory-back">
          {back}
          {navigationCopy[lang].people}
        </PageLink>
        {children}
      </section>
    </>
  );
}
