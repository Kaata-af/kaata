// Carton, tray and piece of one product. One line is one sentence: «1 کارتن = 6 پتنوس».
// The first size of a whole kaata closes its Inventory on older phones for good, so the
// owner sees every phone before that.
import { AlertCircle, CheckCircle2, CircleHelp, CloudUpload, Lock, Smartphone } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  convertMilli,
  metalUnitLabel,
  originalFactor,
  transactionTime,
  type InventoryRecord,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import {
  catalogCopy,
  countDigits,
  countOf,
  growLadder,
  heldSizes,
  howManyText,
  insertUnit,
  ladderSizes,
  likelyName,
  lostSizeLine,
  misfit,
  nameChoices,
  parsePrice,
  removeUnit,
  say,
  sizeSentence,
  startLadder,
  stepHeld,
  stockText,
  suggestedSizePrice,
  unevenMilli,
  unitSuggestions,
  writeStep,
  type LadderUnit,
  type SizeLadder,
} from "../../lib/mobile-stock";
import type { WebSession } from "../../lib/web-auth";
import {
  checkInventoryDevices,
  inventoryChange,
  type InventoryChange,
} from "../../lib/web-inventory";
import type { WebLedger } from "../../lib/web-ledger";
import { saveStock } from "../../lib/web-record-saves";
import type { Transaction } from "../../lib/web-transactions";
import type { WebVaultMember } from "../../lib/web-vault-settings";
import { useArmedPress } from "./armed-press";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { priceText } from "./inventory-list";
import { Chips, numberText, StockDialog, StockMoney, useStockWords } from "./StockParts";
import { Fields } from "./StockMove";
import { stockWebCopy } from "./stock-web-copy";
import { TallyDialog, type FormLine } from "./TallyFields";
import { useTallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { useFocusKept } from "./use-focus-kept";
import { useOneSave } from "./use-one-save";
import { Icon } from "./WorkspaceUI";
import "./StockMove.css";
import "./StockForm.css";

/** More than a product can have. */
const MOST = 12;
const newId = () => crypto.randomUUID();

type Props = {
  product: Product;
  movements: readonly Movement[];
  ledger: WebLedger;
  /** For the names beside their phones. */
  members?: readonly WebVaultMember[] | null;
  session: WebSession;
  photo: ReactNode;
  canWrite: boolean;
  records?: ReadonlyMap<string, InventoryRecord>;
  transactions?: ReadonlyMap<string, Transaction>;
  onSaved: (saved: InventoryRecord, sent: boolean) => void;
  onRefresh: () => void;
  onClose: () => void;
};

/** Whether this kaata has sizes already, or this person may give it the first one. */
export function maySetSizes(
  ledger: Pick<WebLedger, "role">,
  records: ReadonlyMap<string, InventoryRecord> | undefined,
) {
  if (ledger.role === "owner") return true;
  return hasSizes(records);
}
function hasSizes(records: ReadonlyMap<string, InventoryRecord> | undefined) {
  for (const row of records?.values() ?? []) if (row.kind === "product" && row.sizes) return true;
  return false;
}

export function StockSizes(props: Props) {
  const { ledger, members, records, onClose } = props;
  if (maySetSizes(ledger, records)) return <SizesForm {...props} />;
  return (
    <AskOwner
      owner={members?.find(({ role }) => role === "owner")?.name?.trim()}
      onClose={onClose}
    />
  );
}

function SizesForm({
  product: live,
  movements,
  ledger,
  members,
  session,
  photo,
  canWrite,
  records,
  transactions,
  onSaved,
  onRefresh,
  onClose,
}: Props) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const words = useTallyWords();
  const [base] = useState(live);
  const [first] = useState(() => startLadder(live, newId, unitSuggestions[lang]));
  const [ladder, setLadder] = useState(first);
  /** What waits for the look at every phone. */
  const [asked, setAsked] = useState<InventoryChange>();
  const { busy, error, setError, again, save } = useOneSave({
    session,
    ledger,
    send: (place, change: InventoryChange) => saveStock(place, change, base, base.name),
    arrived(change) {
      const row = records?.get(`product:${change.id}`);
      return row?.mutation_id === change.mutation_id ? row : undefined;
    },
    onSaved,
    onRefresh,
  });
  const changed = !busy && !again && live.mutation_id !== base.mutation_id;
  const product = base;
  const mine = useMemo(
    () => movements.filter(({ product_id }) => product_id === product.id),
    [movements, product.id],
  );
  const held = useMemo(() => heldSizes(product, mine), [product, mine]);
  const used = !!product.opening_milli || mine.length > 0;
  const uneven = product.sizes ? undefined : unevenMilli(ladder, product, mine);
  // First sizes that were thrown away can leave a change behind that was written in them.
  // Nothing can be saved over that, so it is named before anybody fills this in.
  const lost = useMemo(
    () => lostSizeLine(product, [...(records?.values() ?? []), ...(transactions?.values() ?? [])]),
    [product, records, transactions],
  );

  // A price that can't be one waits at its own field. Without it the sizes are known.
  const mispriced = new Set(
    ladder.units.filter(({ price }) => parsePrice(price) === null).map(({ id }) => id),
  );
  const sizes = ladderSizes(
    {
      ...ladder,
      units: ladder.units.map((unit) => (mispriced.has(unit.id) ? { ...unit, price: "" } : unit)),
    },
    product,
  );
  const names = ladder.units.map(({ name }) => name.trim());
  const dirty = JSON.stringify(ladder) !== JSON.stringify(first);
  // The last extra size may go again as long as nothing was sold in it.
  const complete = !!sizes && sizes.length >= (product.sizes ? 1 : 2) && !uneven && !mispriced.size;
  // What the first count was written in holds as many as now, for good. The smallest one
  // holds nothing, so then every number stays free.
  const original = sizes?.find(({ id }) => id === ladder.original);
  const fixes = used && !held.size && sizes && original && original.factor > 1;

  function change(next: SizeLadder) {
    setError("");
    setLadder(next);
  }
  function submit() {
    if (again) return void save(again);
    if (!sizes) return;
    const next = inventoryChange({ ...product, sizes }, product.id, live.revision);
    // The owner's own first size may still wait to be sent. It isn't asked about twice.
    if (product.sizes || hasSizes(records)) return void save(next);
    setError("");
    setAsked(next);
  }
  const line: FormLine = !canWrite
    ? { text: w.forbidden, alert: true }
    : changed
      ? { text: words.edit("changedSince"), alert: true }
      : error
        ? { text: error, alert: true }
        : mispriced.size
          ? { text: catalogCopy[lang].invalidPrice, alert: true }
          : lost
            ? {
                text: say(lang, "sizeGone", {
                  what: `${
                    lost.kind === "adjustment" || lost.kind === "private" || lost.kind === "shared"
                      ? catalogCopy[lang][lost.kind]
                      : transactionsCopy[lang][lost.kind]
                  } · ${words.date(transactionTime(lost.date))}`,
                }),
                alert: true,
              }
            : { text: "" };
  return (
    <TallyDialog
      className={`stock-move ${line.text ? "" : "stock-move-quiet"}`}
      title={c.sizes}
      submit={busy ? w.saving : again ? w.retry : c.save}
      ready={!!again || (canWrite && !changed && !lost && complete && dirty)}
      busy={busy}
      touched={!!again || dirty}
      line={line}
      cover={
        asked &&
        ((titleId) => (
          <TurnOn
            titleId={titleId}
            vaultID={ledger.vault_id}
            members={members}
            session={session}
            busy={busy}
            again={!!again}
            error={error}
            onBack={() => setAsked(undefined)}
            onTurnOn={() => void save(again ?? asked)}
          />
        ))
      }
      onBack={() => setAsked(undefined)}
      onSubmit={submit}
      onClose={onClose}
    >
      <Fields
        locked={!!again}
        product={product}
        photo={photo}
        about={
          <small>
            {c.original}: <bdi>{product.unit}</bdi>
          </small>
        }
      >
        <Ladder ladder={ladder} product={product} held={held} onChange={change} />
        {sizes && sizes.length > 1 && !uneven && (
          <div className="stock-size-prices">
            <h3>{c.unitPrices}</h3>
            {ladder.units.map((unit) => (
              <label key={unit.id}>
                <bdi>{unit.name}</bdi>
                {unit.id === ladder.original ? (
                  <span>
                    {product.price_minor ? (
                      <StockMoney minor={product.price_minor} currency={product.currency} />
                    ) : (
                      c.noPrice
                    )}
                  </span>
                ) : (
                  <span className="workspace-joined">
                    <input
                      dir="ltr"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={18}
                      aria-label={`${c.sellingPrice} · ${unit.name}`}
                      aria-invalid={mispriced.has(unit.id) || undefined}
                      placeholder={priceText(suggestedSizePrice(product, sizes, unit.id))}
                      value={unit.price}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) =>
                        change(
                          withUnit(ladder, unit.id, {
                            price: numberText(event.currentTarget.value),
                          }),
                        )
                      }
                    />
                    <span dir="ltr">{metalUnitLabel(product.currency, lang)}</span>
                  </span>
                )}
              </label>
            ))}
            <p>{c.workedOut}</p>
          </div>
        )}
      </Fields>
      <aside className="stock-after stock-size-result" aria-live="polite">
        {uneven ? (
          <p className="stock-after-warning">
            {say(lang, "uneven", {
              count: countOf(lang, product.unit, uneven),
              small: names.at(-1)!,
            })}
          </p>
        ) : sizes && sizes.length > 1 ? (
          <>
            <strong className="stock-size-sentence">{sizeSentence(lang, sizes)}</strong>
            <p>{say(lang, "stockThen", { count: stockThen(lang, product, sizes) })}</p>
            {fixes && (
              <p className="stock-after-warning">
                <Lock aria-hidden="true" />
                {say(lang, "fixedAfter", { sentence: sizeSentence(lang, [sizes[0], original]) })}
              </p>
            )}
          </>
        ) : (
          <Question ladder={ladder} held={held} />
        )}
      </aside>
    </TallyDialog>
  );
}

const withUnit = (ladder: SizeLadder, id: string, fields: Partial<LadderUnit>): SizeLadder => ({
  ...ladder,
  units: ladder.units.map((unit) => (unit.id === id ? { ...unit, ...fields } : unit)),
});
const stockThen = (
  lang: Parameters<typeof stockText>[0],
  product: Product,
  sizes: NonNullable<Product["sizes"]>,
) => {
  const then = { unit: product.unit, sizes };
  return stockText(
    lang,
    then,
    convertMilli(product.on_hand_milli, originalFactor(then), originalFactor(product)),
  );
};

/** What is still missing, in the place where the answer will stand. */
function Question({ ladder, held }: { ladder: SizeLadder; held: ReadonlySet<string> }) {
  const { c, lang } = useStockWords();
  if (!ladder.steps.length) return null;
  const names = ladder.units.map(({ name }) => name.trim());
  const twice = names.some((name, i) => name && names.indexOf(name) !== i);
  const wrong = misfit(ladder, held);
  const open = ladder.steps.findIndex((step, i) => !step.trim() && names[i] && names[i + 1]);
  if (twice) return <p>{c.sameName}</p>;
  if (wrong >= 0)
    return (
      <p>
        {say(lang, "misfit", {
          sentence: `${countOf(lang, names[wrong - 1], 1000)} = ${countOf(
            lang,
            names[wrong + 1],
            Number(ladder.units[wrong].within!.count) * 1000,
          )}`,
        })}
      </p>
    );
  if (open >= 0)
    return (
      <strong className="stock-size-sentence">
        {howManyText(lang, names[open], names[open + 1])}
      </strong>
    );
  return <p>{names.includes("") ? c.nameIt : c.unfinished}</p>;
}

/** The units from large to small, each with how many of the next one it holds. */
function Ladder({
  ladder,
  product,
  held,
  onChange,
}: {
  ladder: SizeLadder;
  product: Product;
  /** Saved sizes that were already counted in. */
  held: ReadonlySet<string>;
  onChange: (ladder: SizeLadder) => void;
}) {
  const { c, lang } = useStockWords();
  // The unit whose name is being chosen.
  const [naming, setNaming] = useState<string>();
  const place = useRef<HTMLDivElement>(null);
  const fresh = useRef<string>(undefined);
  const { units, steps } = ladder;
  const names = units.map(({ name }) => name.trim());
  const last = units.length - 1;
  const free = nameChoices(names, unitSuggestions[lang]);
  const more = units.length + ladder.retired.length < MOST;
  const keyboard = () => window.matchMedia("(hover: hover)").matches;
  const focus = (what: string) =>
    place.current?.parentElement?.querySelector<HTMLInputElement>(what)?.focus();

  // At a real keyboard the first missing number can be typed at once. Where none is
  // missing, somebody most likely came for a price.
  useEffect(() => {
    if (keyboard()) focus("[data-count]:placeholder-shown, .stock-size-prices input");
  }, []);
  useEffect(() => {
    if (fresh.current && keyboard()) focus(`[data-name="${fresh.current}"]`);
    fresh.current = undefined;
  }, [ladder]);

  /** A new unit comes in with its names open, the likely one already chosen. */
  function add(above: string | undefined, below: string | undefined, step?: number) {
    const name = likelyName(above, below, names, unitSuggestions[lang]);
    const unit = { id: newId(), name, price: "" };
    fresh.current = unit.id;
    setNaming(unit.id);
    onChange(
      step === undefined
        ? growLadder(ladder, above ? "smaller" : "bigger", unit)
        : insertUnit(ladder, step, unit),
    );
  }
  const Add = ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" className="workspace-button ghost small" onClick={onPress}>
      <Icon name="plus" />
      {label}
    </button>
  );
  const nameField = (unit: LadderUnit) => (
    <input
      data-name={unit.id}
      dir="auto"
      autoComplete="off"
      maxLength={20}
      aria-label={c.unitName}
      placeholder={c.unitName}
      value={unit.name}
      onFocus={(event) => {
        event.currentTarget.select();
        setNaming(unit.id);
      }}
      onChange={(event) => onChange(withUnit(ladder, unit.id, { name: event.currentTarget.value }))}
    />
  );
  const remove = (unit: LadderUnit) => {
    const at = units.indexOf(unit);
    // Without the smallest one, all that was counted in it would be wrong.
    if (at === last && held.size) return null;
    const saved = held.has(unit.id) ? product.sizes?.find(({ id }) => id === unit.id) : undefined;
    const label = say(lang, "removeUnit", { unit: unit.name || c.unitName });
    return (
      <button
        type="button"
        className="workspace-icon-button"
        aria-label={label}
        title={label}
        onClick={() => onChange(removeUnit(ladder, at, saved))}
      >
        <Icon name="close" />
      </button>
    );
  };
  return (
    <div ref={place} className="stock-ladder">
      {more && !!names[0] && (
        <Add
          label={say(lang, "bigger", { unit: names[0] })}
          onPress={() => add(undefined, names[0])}
        />
      )}
      {steps.map((step, i) => {
        const [big, small] = [units[i], units[i + 1]];
        // Every unit is named and removed in one place: the largest one in the first line,
        // any other where it is counted. The original unit stays as it is.
        const top = i === 0 && big.id !== ladder.original;
        const own = small.id !== ladder.original;
        const named = [top && big, own && small].find((unit) => unit && unit.id === naming);
        const fixed = stepHeld(ladder, held, i);
        const loose = !!big.within || !!small.within;
        return (
          <div key={small.id} className="stock-step">
            <div data-wide={(top && own) || undefined}>
              <span>
                <b>{countDigits(1)}</b>
                {top ? nameField(big) : <bdi>{big.name || "…"}</bdi>}
                {top && own && remove(big)}
              </span>
              <span>
                <i aria-hidden="true">=</i>
                {fixed && !loose ? (
                  <b dir="ltr">{countDigits(step)}</b>
                ) : (
                  <input
                    data-count
                    dir="ltr"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={7}
                    placeholder="0"
                    aria-label={`${c.howMany} ${small.name}`}
                    value={step}
                    onFocus={(event) => {
                      event.currentTarget.select();
                      setNaming(undefined);
                    }}
                    onChange={(event) =>
                      onChange(writeStep(ladder, held, i, numberText(event.currentTarget.value)))
                    }
                  />
                )}
                {own ? nameField(small) : <bdi>{small.name}</bdi>}
                {own ? remove(small) : top && remove(big)}
              </span>
            </div>
            {named && free.length > 0 && (
              <Chips
                label={c.unitName}
                options={free.slice(0, 6)}
                onChoose={(name) => {
                  onChange(withUnit(ladder, named.id, { name: name ?? "" }));
                  setNaming(undefined);
                }}
              />
            )}
            {/* What was counted already holds one new unit at a time. */}
            {more && !!names[i] && !!names[i + 1] && !(fixed && loose) && (
              <Add
                label={say(lang, "between", { big: names[i], small: names[i + 1] })}
                onPress={() => add(names[i], names[i + 1], i)}
              />
            )}
          </div>
        );
      })}
      {more && !held.size && !!names[last] && (
        <Add
          label={say(lang, "smaller", { unit: names[last] })}
          onPress={() => add(names[last], undefined)}
        />
      )}
      {steps.some((_, i) => stepHeld(ladder, held, i)) && <p>{c.counted}</p>}
    </div>
  );
}

type Phone = {
  key: string;
  name: string;
  platform: string;
  version: string;
  /** Must update, or nobody can tell. */
  older: boolean | null;
};
const platforms: Record<string, string> = { android: "Android", ios: "iPhone" };
// Those that need somebody stand first.
const rank = (phone: Phone) => (phone.older ? 0 : phone.older === null ? 1 : 2);

/** Between Save and the first size of a kaata. */
function TurnOn({
  titleId,
  vaultID,
  members,
  session,
  busy,
  again,
  error,
  onBack,
  onTurnOn,
}: {
  titleId: string;
  vaultID: string;
  members: Props["members"];
  session: WebSession;
  busy: boolean;
  again: boolean;
  error: string;
  onBack: () => void;
  onTurnOn: () => void;
}) {
  const { c, lang, rtl } = useStockWords();
  const w = workspaceCopy[lang];
  const more = stockWebCopy[lang];
  const armed = useArmedPress(null);
  const quiet = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => quiet.current?.focus(), []);
  useFocusKept(busy);
  const [look, setLook] = useState(0);
  const [phones, setPhones] = useState<Phone[] | "failed">();
  useEffect(() => {
    const controller = new AbortController();
    setPhones(undefined);
    checkInventoryDevices({ session, vaultID, signal: controller.signal }).then(
      (found) => {
        if (controller.signal.aborted) return;
        const people = new Map((members ?? []).map((one) => [one.account_id, one.name]));
        setPhones(
          found
            .map((phone, i) => ({
              key: `${phone.account_id}-${i}`,
              name:
                phone.account_id === session.account_id
                  ? more.you
                  : people.get(phone.account_id)?.trim() || more.member,
              platform: platforms[phone.platform.toLowerCase()] ?? phone.platform,
              version: phone.version,
              older: phone.older,
            }))
            .sort((a, z) => rank(a) - rank(z)),
        );
      },
      () => {
        if (!controller.signal.aborted) setPhones("failed");
      },
    );
    return () => controller.abort();
  }, [look]);
  const quoted = (name: string) => (rtl ? `«${name}»` : `“${name}”`);
  const closed = {
    inventory: quoted(inventoryCopy[lang].title),
    daybook: quoted(transactionsCopy[lang].title),
  };
  // An iPhone can be too old while the App Store has nothing newer. Then waiting is the
  // better answer, and there is no way back from the other one.
  const wait =
    Array.isArray(phones) && phones.some((phone) => phone.older && phone.platform === "iPhone");
  return (
    <div className="workspace-question stock-turn-on" role="group" aria-labelledby={titleId}>
      <div className="workspace-dialog-heading">
        <h2 id={titleId}>{c.turnOnTitle}</h2>
      </div>
      <div className="stock-turn-on-body">
        <ul role="list">
          <li>
            <CloudUpload aria-hidden="true" />
            {c.turnOnSync}
          </li>
          <li>
            <Lock aria-hidden="true" />
            {say(lang, "turnOnClosed", closed)}
          </li>
        </ul>
        <h3>
          {c.phones}
          <button
            type="button"
            className="workspace-button ghost small"
            disabled={busy || !phones}
            onClick={() => setLook((n) => n + 1)}
          >
            <Icon name="refresh" />
            {c.checkAgain}
          </button>
        </h3>
        <div role="status">
          {!phones ? (
            <p className="stock-phones-wait">
              <span className="workspace-spinner" aria-hidden="true" />
              {c.checking}
            </p>
          ) : phones === "failed" ? (
            <p className="stock-phones-hint">
              <AlertCircle aria-hidden="true" />
              {c.checkFailed}
            </p>
          ) : (
            <ul role="list" className="stock-phones">
              {phones.map((phone) => {
                const Mark =
                  phone.older === false ? CheckCircle2 : phone.older ? AlertCircle : CircleHelp;
                return (
                  <li key={phone.key} data-act={phone.older !== false || undefined}>
                    <Mark aria-hidden="true" />
                    <div>
                      <strong>
                        <bdi>{phone.name}</bdi>
                      </strong>
                      <small>
                        {phone.platform && `${phone.platform} · `}
                        {phone.version ? <bdi dir="ltr">{phone.version}</bdi> : c.noVersion}
                      </small>
                    </div>
                    <span>
                      {phone.older === false
                        ? c.ready
                        : phone.older
                          ? c.mustUpdate
                          : c.lookYourself}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {wait && (
            <p className="stock-phones-hint">
              <Smartphone aria-hidden="true" />
              {say(lang, "turnOnIphone", closed)}
            </p>
          )}
        </div>
      </div>
      <div className="workspace-dialog-footer tally-form-footer">
        <div className="tally-form-line" data-alert>
          <Icon name="info" />
          <p role={error ? "alert" : undefined}>{error || c.noWayBack}</p>
        </div>
        <button
          ref={quiet}
          type="button"
          className={`workspace-button ${wait ? "primary" : ""}`}
          disabled={busy}
          onClick={onBack}
        >
          {more.notNow}
        </button>
        <button
          type="button"
          className={`workspace-button ${wait ? "" : "primary"}`}
          disabled={busy}
          onPointerDown={armed.onPointerDown}
          onClick={(event) => {
            if (armed.takes(event)) onTurnOn();
          }}
        >
          {busy && <span className="workspace-spinner" aria-hidden="true" />}
          {again && !busy ? w.retry : c.turnOn}
        </button>
      </div>
    </div>
  );
}

/** Staff who manage goods see this instead of a form that the server would refuse. */
function AskOwner({ owner, onClose }: { owner?: string; onClose: () => void }) {
  const { c, lang } = useStockWords();
  const id = useId();
  const words = useTallyWords();
  return (
    <StockDialog titleId={id} onClose={onClose}>
      <div className="workspace-question">
        <div className="workspace-dialog-heading">
          <h2 id={id}>{c.askOwnerTitle}</h2>
        </div>
        <div className="workspace-dialog-description">
          <p>{say(lang, "askOwner", { name: owner || words.edit("ownerWord") })}</p>
        </div>
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button primary" onClick={onClose}>
            {c.understood}
          </button>
        </div>
      </div>
    </StockDialog>
  );
}
