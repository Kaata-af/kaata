import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Check, Copy, Plus, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useRef, useState, type CSSProperties } from "react";
import { fetchAdmin, postAdmin, useAdminToken } from "./api";
import { afghani, ago, compact, count, shortDay } from "./format";
import { TimeChart } from "./kit/chart";
import { Delta, Dialog, Head, Loading, Segments } from "./kit/parts";
import { ErrorCard } from "./ui";

// Types of internal/admin/{links,links_report}.go.
type Counts = {
  clicks: number;
  store: number;
  installs: number;
  signups: number;
  gold: number;
  gold_minor: number;
};
type Result = { period: Counts; all_time: Counts; last_click_at: string | null };
type Link = Result & {
  id: number;
  key: string;
  title: string;
  campaign: string;
  channel: string;
  target: string;
  target_value: string;
  note: string;
  created_at: string;
  archived: boolean;
  apple_downloads: number | null;
};
type Share = { name: string; clicks: number };
type Report = {
  generated_at: string;
  days: number;
  links: Link[];
  tags: (Result & { key: string })[];
  total: Counts;
  previous: Counts | null;
  points: (Counts & { at: string })[];
  countries: Share[];
  systems: Share[];
  apps: Share[];
  referrers: Share[];
  scanned: number;
  skipped: { bot: number; own: number; repeat: number };
  exact_installs: number;
};
type Click = {
  id: number;
  at: string;
  key: string;
  title: string;
  country: string;
  os: string;
  app: string;
  referrer: string;
  scanned: boolean;
  skip: "" | "bot" | "own" | "repeat";
  store: string;
  installed: boolean;
};

const CHANNELS = {
  facebook_ads: "Facebook ad",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  sms: "SMS",
  flyer: "Flyer",
  person: "Person",
  bill: "Bill",
  other: "Other",
} as const;
type Channel = keyof typeof CHANNELS;
const channelName = (id: string) => CHANNELS[id as Channel] ?? "Other";
const TARGETS = [
  { value: "download", label: "Download page" },
  { value: "store", label: "App store" },
  { value: "page", label: "Page on kaata.af" },
  { value: "whatsapp", label: "WhatsApp chat" },
  { value: "url", label: "Other address" },
] as const;
const PLACEHOLDER: Record<string, string> = {
  page: "/shops",
  whatsapp: "+93 70 000 0000",
  url: "https://",
};
const METRICS = [
  { id: "clicks", label: "Clicks" },
  { id: "installs", label: "Installs" },
  { id: "signups", label: "Sign-ups" },
  { id: "gold", label: "Paid for Gold" },
] as const;
type Metric = (typeof METRICS)[number]["id"];
const SKIP = {
  bot: "Not counted: a robot or a chat preview",
  own: "Not counted: your own device",
  repeat: "Not counted: same phone, same link, within an hour",
} as const;
const RANGES = [
  { value: 1, label: "Today" },
  { value: 7, label: "7 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 0, label: "All time" },
] as const;

const NAMES: Record<string, string> = {
  android: "Android",
  ios: "iPhone",
  ipados: "iPad",
  macos: "Mac",
  windows: "Windows",
  linux: "Linux",
  tiktok: "TikTok",
  whatsapp: "WhatsApp",
  youtube: "YouTube",
};
const nice = (id: string) =>
  !id ? "Unknown" : (NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1));
const linkURL = (key: string) => "https://kaata.af/go/" + key;
const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);

export function Links() {
  const token = useAdminToken();
  const [days, setDays] = useState<number>(30);
  const [metric, setMetric] = useState<Metric>("clicks");
  const [chosen, setChosen] = useState<number | null>(null);
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<Link | { key: string } | null>(null);
  const [code, setCode] = useState<Link | null>(null);
  const report = useQuery({
    queryKey: ["admin", "links", token, days, chosen],
    enabled: !!token,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      fetchAdmin<Report>(`/v1/admin/links?days=${days}${chosen ? `&link=${chosen}` : ""}`, token, {
        signal,
        unavailable: [404],
      }),
  });
  const data = report.data;
  if (report.isPending) return <Loading />;
  if (!data)
    return (
      <ErrorCard
        message={
          report.isError
            ? "Links couldn’t be loaded."
            : "The server doesn’t have this report yet. Try again in a few minutes."
        }
        onRetry={() => void report.refetch()}
      />
    );
  const links = data.links
    .filter((link) => link.archived === archived)
    .sort((a, b) => b.period.clicks - a.period.clicks || b.created_at.localeCompare(a.created_at));
  const one = data.links.find((link) => link.id === chosen);
  const pointName = (at: string) => (at.includes("T") ? at.slice(11) + ":00" : shortDay(at));
  const notCounted = data.skipped.bot + data.skipped.own + data.skipped.repeat;
  return (
    <div className="ka-stack">
      <Head title="Links">
        <Segments label="Period" value={days} options={RANGES} onChange={setDays} />
        <button
          type="button"
          className="ka-btn"
          data-look="primary"
          onClick={() => setEditing({ key: "" })}
        >
          <Plus /> New link
        </button>
      </Head>
      {one && (
        <div className="ka-notice" data-tone="plain">
          <span className="min-w-0 flex-1">
            Only <strong dir="auto">{one.title}</strong>
          </span>
          <button type="button" className="ka-link" onClick={() => setChosen(null)}>
            Show all links
          </button>
        </div>
      )}
      <div className={report.isPlaceholderData ? "ka-stack ka-stale" : "ka-stack"}>
        <div className="ka-metrics" role="group" aria-label="Figure in the chart">
          {METRICS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className="ka-metric"
              aria-pressed={id === metric}
              onClick={() => setMetric(id)}
            >
              <span className="ka-metric-label">{label}</span>
              <span className="ka-metric-value">
                {count(data.total[id])}
                {id === "gold" && data.total.gold_minor > 0 && (
                  <small>{afghani(data.total.gold_minor)}</small>
                )}
              </span>
              <span className="ka-metric-note">
                <Delta now={data.total[id]} before={data.previous?.[id]} />{" "}
                {id === "clicks"
                  ? `${compact(data.total.store)} went on to a store`
                  : id === "installs" && data.total.installs > 0
                    ? `${count(data.exact_installs)} proven by Google Play`
                    : ""}
              </span>
            </button>
          ))}
        </div>
        <div className="ka-metrics-chart">
          <TimeChart
            label={METRICS.find(({ id }) => id === metric)!.label}
            points={data.points.map((point) => pointName(point.at))}
            series={[
              {
                label: METRICS.find(({ id }) => id === metric)!.label,
                values: data.points.map((point) => point[metric]),
              },
            ]}
            kind="bars"
            height={220}
            partial
          />
        </div>
        {notCounted > 0 && (
          <p className="ka-muted">
            {count(notCounted)} more taps are not counted: {count(data.skipped.bot)} robots and chat
            previews, {count(data.skipped.repeat)} repeats, {count(data.skipped.own)} from your own
            devices.
          </p>
        )}
        <div className="ka-toolbar">
          <h2>Your links</h2>
          {data.links.some((link) => link.archived) && (
            <Segments
              label="Which links"
              value={archived ? "archived" : "active"}
              options={[
                { value: "active", label: "In use" },
                { value: "archived", label: "Archived" },
              ]}
              onChange={(value) => setArchived(value === "archived")}
            />
          )}
        </div>
        <div className="ka-list">
          {!links.length && <p className="ka-empty">No links here.</p>}
          <ul className="ka-rows">
            {links.map((link) => (
              <li key={link.id} className="ka-row ka-link-row">
                <div className="ka-row-main">
                  <button
                    type="button"
                    className="ka-person-name"
                    aria-pressed={link.id === chosen}
                    onClick={() => setChosen(link.id === chosen ? null : link.id)}
                  >
                    <bdi>{link.title}</bdi>
                    <span className="ka-pill">{channelName(link.channel)}</span>
                  </button>
                  <span className="ka-person-sub">
                    kaata.af/go/{link.key} ·{" "}
                    {link.last_click_at ? `last click ${ago(link.last_click_at)}` : "no clicks yet"}
                  </span>
                </div>
                <dl className="ka-figures">
                  {METRICS.map(({ id, label }) => (
                    <div key={id}>
                      <dt>{label}</dt>
                      <dd>{compact(link.period[id])}</dd>
                    </div>
                  ))}
                </dl>
                <div className="ka-row-tools">
                  <CopyLink url={linkURL(link.key)} />
                  <button
                    type="button"
                    className="ka-btn"
                    data-small
                    data-icon
                    aria-label={`QR code for ${link.title}`}
                    onClick={() => setCode(link)}
                  >
                    <QrCode />
                  </button>
                  <button
                    type="button"
                    className="ka-btn"
                    data-small
                    onClick={() => setEditing(link)}
                  >
                    Edit
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
        {!chosen && data.tags.length > 0 && (
          <section className="ka-list" aria-label="Unsaved names">
            <header className="ka-list-head">
              <h2>Used, but not saved as a link</h2>
            </header>
            <ul className="ka-rows">
              {data.tags.map((tag) => (
                <li key={tag.key} className="ka-row">
                  <div className="ka-row-main">
                    <bdi className="font-medium">{tag.key}</bdi>
                    <span className="ka-person-sub">
                      {count(tag.all_time.clicks)} clicks and {count(tag.all_time.installs)}{" "}
                      installs ever
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ka-btn"
                    data-small
                    onClick={() => setEditing({ key: tag.key })}
                  >
                    Save as link
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="ka-grid">
          <Shares title="Countries" rows={data.countries} name={countryName} />
          <Shares title="Opened from" rows={data.apps} />
          <Shares title="Phones" rows={data.systems} />
          <Shares title="Websites" rows={data.referrers} name={(site) => site || "No website"} />
        </div>
      </div>
      <Clicks link={chosen} />
      <OwnDevice />
      {editing && <LinkEditor link={editing} onClose={() => setEditing(null)} />}
      {code && <LinkCode link={code} onClose={() => setCode(null)} />}
    </div>
  );
}

const regions = new Intl.DisplayNames("en", { type: "region" });
function countryName(code: string) {
  try {
    return /^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : code || "Unknown";
  } catch {
    return code;
  }
}

function Shares({
  title,
  rows,
  name = nice,
}: {
  title: string;
  rows: Share[];
  name?: (value: string) => string;
}) {
  if (!rows.length) return null;
  const top = Math.max(...rows.map((row) => row.clicks));
  return (
    <section className="ka-card">
      <header className="ka-list-head">
        <h2>{title}</h2>
        <span className="ka-muted">Clicks</span>
      </header>
      <ul className="ka-bars p-2">
        {rows.slice(0, 7).map((row) => (
          <li
            key={row.name}
            className="ka-bar"
            style={{ "--share": `${(100 * row.clicks) / top}%` } as CSSProperties}
          >
            <span className="ka-bar-label">{name(row.name)}</span>
            <span className="ka-bar-value">{count(row.clicks)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every tap as it happens, and why one does not count. */
function Clicks({ link }: { link: number | null }) {
  const token = useAdminToken();
  const [robots, setRobots] = useState(false);
  const clicks = useInfiniteQuery({
    queryKey: ["admin", "link-clicks", token, link, robots],
    enabled: !!token,
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      fetchAdmin<{ clicks: Click[]; more: boolean }>(
        "/v1/admin/links/clicks?" +
          new URLSearchParams({
            ...(link ? { link: String(link) } : {}),
            ...(pageParam ? { before: String(pageParam) } : {}),
            ...(robots ? { robots: "1" } : {}),
          }),
        token,
        { signal },
      ),
    getNextPageParam: (page) => (page.more ? page.clicks.at(-1)?.id : undefined),
  });
  const rows = clicks.data?.pages.flatMap((page) => page.clicks) ?? [];
  return (
    <section className="ka-list" aria-label="Latest clicks">
      <header className="ka-list-head">
        <h2>Latest clicks</h2>
        <label className="ka-muted flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-neutral-900"
            checked={robots}
            onChange={(event) => setRobots(event.target.checked)}
          />
          Show robots
        </label>
      </header>
      {clicks.isError && <p className="ka-empty">The clicks couldn’t be loaded.</p>}
      {!clicks.isPending && !clicks.isError && !rows.length && (
        <p className="ka-empty">No clicks yet. Open a link on another phone to test it.</p>
      )}
      <ul className="ka-rows">
        {rows.map((click) => (
          <li key={click.id} className="ka-row">
            <div className="ka-row-main">
              <bdi className="font-medium">{click.title || click.key}</bdi>
              <span className="ka-person-sub">
                {[
                  countryName(click.country),
                  click.os && nice(click.os),
                  click.app && nice(click.app),
                  click.scanned && "QR scan",
                  click.store &&
                    (click.store === "play" ? "went to Google Play" : "went to App Store"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {click.skip && <span className="ka-person-sub">{SKIP[click.skip]}</span>}
            </div>
            {click.installed && (
              <span className="ka-pill" data-tone="dark">
                Installed
              </span>
            )}
            <time className="ka-muted" dateTime={click.at}>
              {ago(click.at)}
            </time>
          </li>
        ))}
      </ul>
      {clicks.hasNextPage && (
        <button
          type="button"
          className="ka-more"
          disabled={clicks.isFetchingNextPage}
          onClick={() => void clicks.fetchNextPage()}
        >
          Show older clicks
        </button>
      )}
    </section>
  );
}

function CopyLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ka-btn"
      data-small
      onClick={() =>
        void navigator.clipboard.writeText(url).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          },
          () => window.prompt("Copy this link", url),
        )
      }
    >
      {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
    </button>
  );
}

function LinkEditor({ link, onClose }: { link: Link | { key: string }; onClose: () => void }) {
  const token = useAdminToken();
  const client = useQueryClient();
  const saved = "id" in link ? link : null;
  const [title, setTitle] = useState(saved?.title ?? link.key);
  const [name, setName] = useState(link.key);
  const [target, setTarget] = useState(saved?.target ?? "download");
  const [value, setValue] = useState(saved?.target_value ?? "");
  const [note, setNote] = useState(saved?.note ?? "");
  const [channels, setChannels] = useState<string[]>([saved?.channel ?? "facebook"]);
  const base = name || slug(title);
  // One post on three networks is three links, so each can be compared.
  const made = channels.map((channel) => ({
    key: channels.length > 1 ? slug(`${base}-${channel}`) : base,
    channel,
  }));
  const refresh = () =>
    Promise.all(
      ["links", "link-clicks"].map((kind) =>
        client.invalidateQueries({ queryKey: ["admin", kind] }),
      ),
    );
  const save = useMutation({
    mutationFn: (action: "save" | "archive" | "delete") => {
      const fields = {
        title: title.trim(),
        campaign: saved?.campaign ?? (channels.length > 1 ? title.trim() : ""),
        target,
        target_value: target in PLACEHOLDER ? value.trim() : "",
        note: note.trim(),
      };
      if (!saved) return postAdmin("/v1/admin/links", token, { ...fields, links: made });
      const path = `/v1/admin/links/${saved.id}`;
      if (action === "archive")
        return postAdmin(path + "/archive", token, { archived: !saved.archived });
      if (action === "delete") return postAdmin(path + "/delete", token, {});
      return postAdmin(path, token, { ...fields, channel: channels[0] }, "PUT");
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog title={saved ? "Edit link" : "New link"} busy={save.isPending} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate("save");
        }}
      >
        <div className="ka-dialog-body">
          <label className="ka-field">
            <span>Name for you</span>
            <input
              className="ka-input"
              autoFocus
              required
              dir="auto"
              maxLength={80}
              placeholder="Video about hawala"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <fieldset className="ka-field">
            <legend>{saved ? "Where you post it" : "Where you post it (one link for each)"}</legend>
            <div className="ka-chips">
              {(Object.keys(CHANNELS) as Channel[]).map((channel) => (
                <button
                  key={channel}
                  type="button"
                  className="ka-chip"
                  aria-pressed={channels.includes(channel)}
                  onClick={() =>
                    setChannels(
                      saved || link.key
                        ? [channel]
                        : channels.includes(channel)
                          ? channels.filter((id) => id !== channel)
                          : [...channels, channel],
                    )
                  }
                >
                  {CHANNELS[channel]}
                </button>
              ))}
            </div>
          </fieldset>
          {!saved && (
            <label className="ka-field">
              <span>Address</span>
              <input
                className="ka-input"
                dir="ltr"
                readOnly={!!link.key}
                placeholder={slug(title) || "hawala-video"}
                value={name}
                onChange={(event) => setName(slug(event.target.value))}
              />
              <small className="ka-muted">
                {base
                  ? made.map(({ key }) => (
                      <span key={key} className="block">
                        kaata.af/go/{key}
                      </span>
                    ))
                  : "English letters, numbers and hyphens."}
              </small>
            </label>
          )}
          <label className="ka-field">
            <span>Opens</span>
            <select
              className="ka-input"
              value={target}
              onChange={(event) => {
                setTarget(event.target.value);
                setValue("");
              }}
            >
              {TARGETS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {target in PLACEHOLDER && (
              <input
                className="ka-input"
                aria-label="Address, page or number"
                required
                dir="ltr"
                placeholder={PLACEHOLDER[target]}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
          </label>
          <label className="ka-field">
            <span>Note (optional)</span>
            <input
              className="ka-input"
              dir="auto"
              maxLength={240}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {save.error && (
            <p role="alert" className="ka-notice" data-tone="problem">
              {save.error.message.includes("409") || save.error.name === "ConflictError"
                ? "This address is taken, or the link already has clicks and can only be archived."
                : save.error.message}
            </p>
          )}
        </div>
        <footer className="ka-dialog-foot">
          {saved && (
            <button
              type="button"
              data-start
              className="ka-btn"
              data-look="ghost"
              disabled={save.isPending}
              onClick={() => save.mutate(saved.all_time.clicks ? "archive" : "delete")}
            >
              {!saved.all_time.clicks ? "Delete" : saved.archived ? "Use again" : "Archive"}
            </button>
          )}
          <button
            type="submit"
            className="ka-btn"
            data-look="primary"
            disabled={save.isPending || !title.trim() || !channels.length || !base}
          >
            {save.isPending
              ? "Saving…"
              : saved
                ? "Save"
                : made.length > 1
                  ? `Create ${made.length} links`
                  : "Create link"}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function LinkCode({ link, onClose }: { link: Link; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // "?q" says that the camera opened it, so scans can be told from taps.
  const url = linkURL(link.key) + "?q";
  const save = (kind: "svg" | "png") => {
    const svg = box.current?.querySelector("svg");
    if (!svg) return;
    const image =
      "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(new XMLSerializer().serializeToString(svg));
    const download = (href: string) =>
      Object.assign(document.createElement("a"), {
        href,
        download: `kaata-${link.key}.${kind}`,
      }).click();
    if (kind === "svg") return download(image);
    const picture = new Image();
    picture.onload = () => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 1024, height: 1024 });
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, 1024, 1024);
      context.drawImage(picture, 0, 0, 1024, 1024);
      download(canvas.toDataURL("image/png"));
    };
    picture.src = image;
  };
  return (
    <Dialog title={link.title} sub={`kaata.af/go/${link.key}`} onClose={onClose}>
      <div className="ka-dialog-body justify-items-center" ref={box}>
        <QRCodeSVG value={url} size={240} marginSize={2} title={`QR code for ${link.title}`} />
      </div>
      <footer className="ka-dialog-foot">
        <button type="button" className="ka-btn" onClick={() => save("svg")}>
          SVG for print
        </button>
        <button type="button" className="ka-btn" data-look="primary" onClick={() => save("png")}>
          Download PNG
        </button>
      </footer>
    </Dialog>
  );
}

// The cookie belongs to every kaata.af address, so the link itself sees it.
function OwnDevice() {
  const [own, setOwn] = useState(() => /(?:^|; )kaata_own=1/.test(document.cookie));
  return (
    <label className="ka-notice" data-tone="plain">
      <input
        type="checkbox"
        className="accent-neutral-900"
        checked={own}
        onChange={(event) => {
          const on = event.target.checked;
          const domain = location.hostname.endsWith("kaata.af") ? "; Domain=.kaata.af" : "";
          document.cookie = `kaata_own=1; Path=/; Max-Age=${on ? 34_560_000 : 0}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}${domain}`;
          setOwn(on);
        }}
      />
      This is my own device. Don’t count its clicks.
    </label>
  );
}
