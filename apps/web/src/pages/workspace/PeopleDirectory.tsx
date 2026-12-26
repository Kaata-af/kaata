import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  UserRound,
  UserRoundSearch,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GoldIcon } from "../../components/GoldIcon";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  changeDirectoryFriendship,
  peopleDirectoryQuery,
  readDirectoryProfile,
  searchPeopleDirectory,
  type DirectoryPerson,
  type DirectoryProfile,
  type FriendshipAction,
} from "../../lib/web-people";
import { personPath, WEB_ROUTES, type PeopleRoute } from "../../lib/web-routes";
import { SearchField } from "./ListToolbar";
import { PageLink } from "./PageLink";
import { ProfileActivityCalendar } from "./ProfileActivityCalendar";
import { peopleDirectoryCopy } from "./people-directory-copy";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Button, Notice } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";
import { initials, navigationCopy } from "./workspace-navigation";
import "./PeopleDirectory.css";

type DirectoryContext = {
  session: WebSession;
  vaultId?: string;
  online: boolean;
  canOpenContact: (relationshipId: string) => boolean;
  openContact: (relationshipId: string) => void;
};

export function PeopleDirectory({ route, ...context }: DirectoryContext & { route: PeopleRoute }) {
  const [input, setInput] = useState("");
  return route.accountId ? (
    <OtherProfile
      key={`${route.accountId}:${context.vaultId ?? ""}`}
      accountId={route.accountId}
      {...context}
    />
  ) : (
    <DirectorySearch input={input} onInput={setInput} {...context} />
  );
}

type SearchResult = {
  key: string;
  session: WebSession;
  people: DirectoryPerson[];
  hasMore: boolean;
  error?: "failed" | "limited";
};

function Avatar({ name }: { name: string }) {
  const letters = initials(name);
  return (
    <span className="directory-avatar" aria-hidden="true">
      {letters || <UserRound />}
    </span>
  );
}

function DirectorySearch({
  session,
  vaultId,
  online,
  canOpenContact,
  input,
  onInput,
}: DirectoryContext & { input: string; onInput: (input: string) => void }) {
  const { lang, isRTL } = useI18n();
  const copy = peopleDirectoryCopy[lang];
  const query = peopleDirectoryQuery(input);
  const scope = JSON.stringify([vaultId, query]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [retry, setRetry] = useState(0);
  const current =
    online && result?.key === scope && isSameWebSession(result.session, session) ? result : null;

  useEffect(() => {
    setResult(null);
    if (!query || !online) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      void searchPeopleDirectory(query, session, vaultId, signal).then(
        (page) => {
          if (!signal.aborted) setResult({ key: scope, session, ...page });
        },
        (error: unknown) => {
          if (signal.aborted || (error instanceof WebApiError && error.code === "session_changed"))
            return;
          setResult({
            key: scope,
            session,
            people: [],
            hasMore: false,
            error: error instanceof WebApiError && error.status === 429 ? "limited" : "failed",
          });
        },
      );
    }, 260);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [online, query, retry, scope, session, vaultId]);

  const Chevron = isRTL ? ChevronLeft : ChevronRight;
  return (
    <>
      <WorkspaceHeader id="web-people-heading" title={navigationCopy[lang].people} />
      <section className="workspace-report directory" aria-labelledby="web-people-heading">
        <div className="directory-search">
          <SearchField label={copy.search} value={input} onChange={onInput} />
        </div>
        {!online || !query || !current ? (
          <div className="directory-message" role="status">
            {online && query ? (
              <span className="workspace-spinner" />
            ) : (
              <UserRoundSearch aria-hidden="true" />
            )}
            <p>{!online ? copy.searchOffline : !query ? copy.shortQuery : copy.searching}</p>
          </div>
        ) : current.error ? (
          <Notice error>
            {current.error === "limited" ? copy.rateLimited : copy.searchFailed}{" "}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setResult(null);
                setRetry((value) => value + 1);
              }}
            >
              {workspaceCopy[lang].retry}
            </Button>
          </Notice>
        ) : current.people.length ? (
          <>
            <div className="workspace-list" aria-live="polite">
              <ul className="workspace-rows" aria-label={navigationCopy[lang].people}>
                {current.people.map((person) => (
                  <li key={person.accountId}>
                    <PageLink className="directory-person" to={personPath(person.accountId)}>
                      <Avatar name={person.name} />
                      <span className="directory-person-text">
                        <strong>
                          <bdi>{person.name}</bdi>
                          {person.isGold && <GoldIcon className="directory-gold" />}
                        </strong>
                        <span className="directory-meta">
                          {person.username && <bdi dir="ltr">@{person.username}</bdi>}
                          {person.isFriend && <span>{copy.friend}</span>}
                          {person.relationshipId && canOpenContact(person.relationshipId) && (
                            <span>{copy.inKaata}</span>
                          )}
                        </span>
                      </span>
                      <Chevron className="directory-chevron" size={18} aria-hidden="true" />
                    </PageLink>
                  </li>
                ))}
              </ul>
            </div>
            {current.hasMore && <p className="directory-footnote">{copy.refine}</p>}
          </>
        ) : (
          <div className="directory-message" role="status">
            <UserRoundSearch aria-hidden="true" />
            <strong>{copy.noResults}</strong>
            <p>{copy.noResultsHint}</p>
          </div>
        )}
      </section>
    </>
  );
}

function OtherProfile({
  accountId,
  session,
  vaultId,
  online,
  canOpenContact,
  openContact,
}: DirectoryContext & { accountId: string }) {
  const { lang, isRTL } = useI18n();
  const copy = peopleDirectoryCopy[lang];
  const Back = isRTL ? ArrowRight : ArrowLeft;
  const [result, setResult] = useState<{
    session: WebSession;
    profile?: DirectoryProfile;
    error?: "gone" | "failed";
  } | null>(null);
  const [retry, setRetry] = useState(0);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<"failed" | "limited" | null>(null);
  const action = useRef<AbortController | null>(null);
  const current = online && isSameWebSession(result?.session, session) ? result : null;
  const profile = current?.profile;

  useEffect(() => {
    setResult(null);
    setActionError(null);
    setActing(false);
    if (!online) return;
    const reader = new AbortController();
    void readDirectoryProfile(accountId, session, vaultId, reader.signal).then(
      (profile) => {
        if (!reader.signal.aborted) setResult({ session, profile });
      },
      (error: unknown) => {
        if (
          reader.signal.aborted ||
          (error instanceof WebApiError && error.code === "session_changed")
        )
          return;
        setResult({
          session,
          error: error instanceof WebApiError && error.status === 404 ? "gone" : "failed",
        });
      },
    );
    return () => {
      reader.abort();
      action.current?.abort();
      action.current = null;
    };
  }, [accountId, online, session, retry, vaultId]);

  async function update(kind: FriendshipAction) {
    if (!profile || action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setActing(true);
    setActionError(null);
    try {
      const friendship = await changeDirectoryFriendship(kind, profile, session, controller.signal);
      if (controller.signal.aborted) return;
      setResult({ session, profile: { ...profile, friendship } });
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof WebApiError && error.code === "session_changed")
      )
        return;
      setActionError(error instanceof WebApiError && error.status === 429 ? "limited" : "failed");
    } finally {
      if (action.current === controller) {
        action.current = null;
        setActing(false);
      }
    }
  }

  const contact = profile?.person.relationshipId;
  return (
    <>
      <WorkspaceHeader id="web-person-heading" title={copy.profile} />
      <section className="workspace-report directory" aria-labelledby="web-person-heading">
        <PageLink to={WEB_ROUTES.people} className="workspace-button ghost directory-back">
          <Back aria-hidden="true" />
          {navigationCopy[lang].people}
        </PageLink>
        {!online || !current || !profile ? (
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
        ) : (
          <>
            <div className="directory-profile">
              <div className="directory-identity">
                <Avatar name={profile.person.name} />
                <div className="directory-person-text">
                  <h2>
                    <bdi>{profile.person.name || copy.unnamed}</bdi>
                    {profile.person.isGold && <GoldIcon className="directory-gold" />}
                  </h2>
                  {profile.person.username && (
                    <bdi dir="ltr" className="directory-handle">
                      @{profile.person.username}
                    </bdi>
                  )}
                </div>
              </div>
              <div className="directory-actions" aria-busy={acting}>
                {contact && canOpenContact(contact) && (
                  <Button type="button" onClick={() => openContact(contact)}>
                    {copy.openContact}
                  </Button>
                )}
                {profile.friendship.state === "none" && profile.canReceiveRequests && (
                  <Button
                    type="button"
                    variant="brand"
                    disabled={acting}
                    onClick={() => void update("send")}
                  >
                    {copy.add}
                  </Button>
                )}
                {profile.friendship.state === "incoming" && (
                  <>
                    <Button
                      type="button"
                      variant="brand"
                      disabled={acting}
                      onClick={() => void update("accept")}
                    >
                      {copy.accept}
                    </Button>
                    <Button type="button" disabled={acting} onClick={() => void update("dismiss")}>
                      {copy.decline}
                    </Button>
                  </>
                )}
                {profile.friendship.state === "outgoing" && (
                  <Button type="button" disabled={acting} onClick={() => void update("dismiss")}>
                    {copy.cancel}
                  </Button>
                )}
              </div>
              {profile.friendship.state !== "none" && (
                <p className="directory-footnote" role="status">
                  {profile.friendship.state === "friends"
                    ? copy.friend
                    : profile.friendship.state === "incoming"
                      ? copy.incoming
                      : copy.sent}
                </p>
              )}
              {actionError && (
                <Notice error>
                  {actionError === "limited" ? copy.rateLimited : copy.actionFailed}
                </Notice>
              )}
            </div>
            <ProfileActivityCalendar calendar={profile.activityCalendar} />
          </>
        )}
      </section>
    </>
  );
}
