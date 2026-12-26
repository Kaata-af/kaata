import { ChevronLeft, ChevronRight, UserRoundSearch } from "lucide-react";
import { useEffect, useState } from "react";
import { GoldIcon } from "../../components/GoldIcon";
import { useI18n } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import {
  peopleDirectoryQuery,
  searchPeopleDirectory,
  type DirectoryPerson,
} from "../../lib/web-people";
import { personPath, type PeopleRoute } from "../../lib/web-routes";
import { SearchField } from "./ListToolbar";
import { PageLink } from "./PageLink";
import { PersonPhoto } from "./PersonPhoto";
import { PersonProfile } from "./PersonProfile";
import type { OpenKaata } from "./ProfileInKaata";
import { peopleDirectoryCopy } from "./people-directory-copy";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Button, Notice } from "./WorkspaceUI";
import { workspaceCopy } from "./copy";
import { navigationCopy } from "./workspace-navigation";
import "./PeopleDirectory.css";

type DirectoryContext = {
  session: WebSession;
  vaultId?: string;
  online: boolean;
  canOpenContact: (relationshipId: string) => boolean;
};

export function PeopleDirectory({
  route,
  kaata,
  ...context
}: DirectoryContext & { route: PeopleRoute; kaata?: OpenKaata }) {
  const [input, setInput] = useState("");
  return route.accountId ? (
    <PersonProfile
      key={`${route.accountId}:${context.vaultId ?? ""}`}
      accountId={route.accountId}
      session={context.session}
      vaultId={context.vaultId}
      kaata={kaata}
      online={context.online}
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
                      <PersonPhoto name={person.name} url={person.pictureUrl} />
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
