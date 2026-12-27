// One form for everything that can be wrong in a saved tally, for recording it
// again, for a correction and for asking the other side. edit-delete-spec.md, 4.
import assert from "node:assert/strict";
import { calculatorDraft, calculatorKey, type CalculatorDraft } from "../calculator-input";
import { NO_FACTS } from "../record-view";
import * as form from "../tally-form";
import type { Entry } from "../types";
import {
  DAY,
  deferred,
  errors,
  link,
  meta,
  openForm,
  person,
  phone,
  plain,
  say,
  TabApiError,
  TabAuthUnavailableError,
  tally,
  words,
  type Options,
  type Phone,
} from "./edit-form-fixture";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

let checks = 0;
const done = (f: { unmount: () => void }) => {
  f.unmount();
  checks++;
};
/** A shared tally, as it stands on the phone. */
const sharedPhone = (
  change: Parameters<typeof meta>[0],
  account = {},
  entry: Partial<Entry> = {},
) => {
  const on = phone(null);
  on.links = [link(account)];
  on.rows = [
    tally({ ...entry, tab: meta({ recording_mode: on.links[0].recording_mode, ...change }) }),
  ];
  on.people = [
    person("karim", "Karim Ahmadi", 7900, { tab_id: "tab", tab_closed_at: null }),
    person("farid", "Farid Noori", 0),
  ];
  return on;
};
const open = async (on: Phone, options?: Options) => {
  const f = openForm(on, options);
  await f.settle();
  return f;
};

// ─── The sums, without a screen ──────────────────────────────────────────────

function amounts() {
  // The cursor stands behind the last digit.
  const old = calculatorDraft(form.plainAmount(500000));
  assert.equal(old.expression, "5000");
  assert.deepEqual(form.shownAmount(old), { text: "5,000", selection: { start: 5, end: 5 } });
  assert.equal(calculatorKey(old, "0").expression, "50000", "0 adds a zero");
  assert.equal(calculatorKey(old, "delete").expression, "500", "delete takes one away");
  assert.equal(calculatorKey(old, "AC").expression, "", "holding it clears the field");
  const sum = ["+", "2", "0", "0"].reduce((draft, key) => calculatorKey(draft, key as "+"), old);
  assert.equal(sum.expression, "5000+200", "an operator goes on with the number");
  assert.equal(form.typedAmount(sum.expression).minor, 520000);
  assert.equal(form.typedAmount(sum.expression).result, "5,200");
  assert.equal(form.typedAmount("5000").result, null, "a plain number has no second one");
  assert.equal(form.plainAmount(500050), "5000.5");
  assert.equal(form.plainAmount(500005), "5000.05");

  // A finger in the grouped number lands on the digit behind it.
  const middle = form.selectShown(old, 2, 2);
  assert.equal(middle.selection.start, 1, "in front of the 0 after the comma");
  assert.equal(calculatorKey(middle, "7").expression, "57000");
  assert.equal(form.typedInto("5,000", "5,0007").expression, "50007");

  // Everything of a long number can be read on a small phone, also with large text.
  assert.ok(form.amountSize("5,000", 180, 1) >= 28);
  const long = form.amountSize("9,999,999,999.99", 180, 1.4);
  assert.ok(long >= 17 && long < 28);
  checks++;
}

function corrections() {
  const wrote = { minor: 500000, side: "gave" } as const;
  const made = (amount: string, side: "gave" | "received") => {
    const should = form.shouldBe(form.typedAmount(amount));
    return should === null ? "?" : form.correctionOf(wrote, { minor: should, side });
  };
  assert.deepEqual(made("500", "gave"), { minor: 450000, side: "received" });
  assert.deepEqual(made("5000.01", "gave"), { minor: 1, side: "gave" }, "to the smallest unit");
  assert.deepEqual(made("4999.99", "gave"), { minor: 1, side: "received" });
  assert.deepEqual(
    made("5000", "received"),
    { minor: 1000000, side: "received" },
    "the wrong side",
  );
  assert.deepEqual(
    made("0", "gave"),
    wrote && { minor: 500000, side: "received" },
    "nothing at all",
  );
  assert.deepEqual(made("", "received"), { minor: 500000, side: "received" }, "empty is nothing");
  assert.equal(made("5000", "gave"), null, "it was right");
  assert.equal(made("5000+", "gave"), "?", "an unfinished sum says nothing");
  assert.equal(made("-5", "gave"), "?");
  // The other way round.
  const got = { minor: 1050, side: "received" } as const;
  assert.deepEqual(form.correctionOf(got, { minor: 1000, side: "received" }), {
    minor: 50,
    side: "gave",
  });
  assert.deepEqual(form.correctionOf(got, { minor: 0, side: "gave" }), {
    minor: 1050,
    side: "gave",
  });
  checks++;
}

function room() {
  const at = (
    height: number,
    fontScale = 1,
    more: Partial<Parameters<typeof form.formLayout>[0]> = {},
  ) =>
    form.formLayout({
      height,
      top: 24,
      bottom: 16,
      fontScale,
      sheet: false,
      above: form.aboveAmount({ customer: true, notice: false, button: false }, fontScale),
      ...more,
    });
  assert.equal(at(844).tall, true, "a usual phone opens with the calculator");
  assert.equal(at(568).tall, false, "a short one shows all five lines instead");
  assert.equal(at(844, 1.6).tall, false, "with large text there is no room for both");
  for (const height of [480, 568, 640, 720, 800, 844, 915])
    for (const fontScale of [0.85, 1, 1.3, 1.4, 2]) {
      const layout = at(height, fontScale);
      assert.ok(layout.keyHeight >= 44, "a key is never smaller than a finger");
      if (layout.tall) assert.ok(layout.keyHeight <= 52);
    }
  assert.ok(form.saveLineHeight(1) >= 44 && form.saveLineHeight(1.4) >= 56, "two lines always fit");
  checks++;
}

function kept() {
  const old = form.fieldsOf(tally(), { id: "karim", name: "Karim" }, { text: "rice", bill: "24" });
  assert.deepEqual(form.keptFields(JSON.parse(JSON.stringify(old))), old);
  for (const broken of [
    null,
    "x",
    {},
    { ...old, side: "left" },
    { ...old, date: null },
    { ...old, note: 3 },
  ])
    assert.equal(form.keptFields(broken), null, "a draft that can't be read is no draft");
  // Another phone changed the date and the amount, I typed another amount.
  const mine = { ...old, amount: "500" };
  const theirs = { ...old, amount: "700", date: DAY + 1, note: "tea" };
  assert.deepEqual(form.rebase(mine, old, theirs), { ...theirs, amount: "500" });
  checks++;
}

// ─── The lines of the form themselves ────────────────────────────────────────

/** The real lines, on a phone of this width with text of this size. */
function linesOf(width = 320, fontScale = 1) {
  const hooks = uiHooks();
  const parts = compileUI("../../components/TallyFormParts", {
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    react: hooks.react,
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "react-native": {
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 },
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      useWindowDimensions: () => ({ width, height: 568, fontScale, scale: 2 }),
    },
    "../lib/calculator-input": require("../calculator-input"),
    "../lib/colors": require("../colors"),
    "../lib/currency": {
      getCurrencyLabel: (code: string) => code,
      getCurrencyName: (code: string) => code,
      hasCurrencyChoice: (code: string, all: string[]) => all.some((other) => other !== code),
    },
    "../lib/direction": {
      bidiIsolate: (text: string) => text,
      ltrIsolate: (text: string) => text,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => true,
    },
    "../lib/edit-text": words,
    "../lib/fonts": {
      fonts: {},
      monoLineHeight: (_: number, height: number) => height,
      sansLineHeight: (_: number, height: number) => height,
    },
    "../lib/i18n": { t: (key: string) => key, getLocale: () => "en" },
    "../lib/metal-weight": require("../metal-weight"),
    "../lib/tally-form": form,
    "../lib/tokens": { icon: {}, radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/types": { ENTRY_NOTE_MAX_LENGTH: 500 },
    "./MetalMark": { MetalMark: "MetalMark" },
    "./OptionSheet": { OptionSheet: "OptionSheet" },
  }) as typeof import("../../components/TallyFormParts");
  return { hooks, parts };
}

function amountField() {
  for (const [width, fontScale] of [
    [320, 1],
    [320, 1.4],
    [390, 1],
  ] as const) {
    const { hooks, parts } = linesOf(width, fontScale);
    let draft: CalculatorDraft = calculatorDraft("5000");
    let opened = 0;
    const render = () =>
      hooks.render(
        () =>
          parts.AmountField({
            inputRef: null,
            draft,
            getDraft: () => draft,
            onDraft: (next) => (draft = next),
            label: "Amount",
            end: null,
            currency: "AFN",
            currencies: ["AFN", "USD"],
            onCurrency: () => {},
            onLeave: () => {},
            onFocus: () => opened++,
            onNext: () => {},
          }) as any,
      );
    const part = (id: string) => nodes(hooks.tree).find(({ props }) => props.testID === id)!.props;
    const cursor = (start: number, end = start) => {
      part("amount").onSelectionChange({ nativeEvent: { selection: { start, end } } });
      render();
    };
    const key = (name: string) => {
      draft = calculatorKey(draft, name);
      render();
    };
    render();
    assert.equal(part("amount").value, "5,000");
    assert.deepEqual(part("amount").selection, { start: 5, end: 5 }, "behind the last digit");
    assert.equal(part("amount").showSoftInputOnFocus, false, "the phone's keyboard stays away");
    assert.equal(part("amount").inputMode, "none");
    // Android reports the start of the field once, as it gets the cursor.
    cursor(0);
    key("0");
    assert.equal(part("amount").value, "50,000", "typed at the end all the same");
    // And the old place once more behind every key.
    cursor(5);
    key("delete");
    assert.equal(part("amount").value, "5,000");
    cursor(6);
    assert.deepEqual(part("amount").selection, { start: 5, end: 5 });
    // A finger moves it: 5|,000 and one more digit there.
    part("amount").onPressIn();
    assert.ok(opened > 0, "a tap opens the keys");
    render();
    cursor(1);
    key("2");
    assert.equal(part("amount").value, "52,000");
    cursor(5);
    assert.deepEqual(part("amount").selection, { start: 3, end: 3 }, "a key is no finger");
    // A keyboard or a paste in the field.
    part("amount").onChangeText("7,500");
    render();
    assert.equal(part("amount").value, "7,500");
    // The x clears it and stays where it is.
    assert.equal(part("clear-amount").accessibilityLabel, say("clearAmount"));
    part("clear-amount").onPress();
    render();
    assert.equal(part("amount").value, "");
    assert.equal(part("clear-amount").disabled, true);
    assert.equal(flattenStyle(part("clear-amount").style({ pressed: false })).opacity, 0);
    // The biggest number is smaller, never cut off by the currency or the x.
    draft = calculatorDraft("9999999999.99");
    render();
    const { fontSize } = flattenStyle(part("amount").style);
    assert.ok(fontSize < 28 && fontSize >= 17, `${fontSize} at ${width}/${fontScale}`);
    hooks.unmount();
    checks++;
  }
}

function sideTiles() {
  const { parts } = linesOf();
  const chosen: string[] = [];
  const tiles = (value: "gave" | "received", locked = false, disabled = false) =>
    nodes(
      parts.SideTiles({ value, locked, disabled, onChange: (side) => chosen.push(side) }) as any,
    ).filter(({ type }) => type === "Pressable");
  const [received, gave] = tiles("gave");
  assert.deepEqual([received.props.testID, gave.props.testID], ["side-received", "side-gave"]);
  assert.deepEqual(
    [received, gave].map(({ props }) => [
      props.accessibilityRole,
      props.accessibilityState.checked,
    ]),
    [
      ["radio", false],
      ["radio", true],
    ],
    "a screen reader hears which one it is",
  );
  gave.props.onPress();
  received.props.onPress();
  assert.deepEqual(chosen, ["received"]);
  const [closed, open] = tiles("gave", true);
  assert.equal(closed.props.disabled, true);
  assert.equal(closed.props.accessibilityHint, say("lockSide"), "and why it can't be chosen");
  assert.ok(!open.props.disabled, "the chosen one looks as always");
  checks++;
}

// ─── Changing a tally in my own book ─────────────────────────────────────────

async function firstFrame() {
  const f = openForm(phone());
  // Nothing was read yet.
  assert.equal(plain(f.get("CustomerLine").name), "Karim Ahmadi");
  assert.equal(f.get("AmountField").draft.expression, "5000");
  assert.equal(f.get("SideTiles").value, "gave");
  assert.equal(f.get("EntryDateField").value, DAY);
  assert.equal(f.get("NoteBox").value, "2 bags of rice");
  assert.deepEqual(f.lines(), [say("unchanged")]);
  assert.deepEqual(f.button(), {
    label: say("save"),
    disabled: true,
    loading: false,
    variant: "primary",
  });
  assert.equal(f.end().action, "delete", "Delete stands at the end from the first frame");
  assert.equal(f.get("EntryCalculator").visible, true);
  const look = () => {
    const parts = ["FormHeader", "CustomerLine", "SideTiles", "NoteBox", "EntryDateField"];
    return JSON.stringify([
      f.get("AmountField").currencies,
      parts.map((name) => f.get(name)),
      f.lines(),
      f.button(),
      f.end(),
    ]);
  };
  const before = look();
  await f.settle();
  assert.equal(look(), before, "reading the tally changes nothing that is on the screen");
  assert.deepEqual(f.get("AmountField").currencies, ["AFN", "USD"]);

  // The same order on every phone.
  const names = [
    "CustomerLine",
    "AmountField",
    "SideTiles",
    "EntryDateField",
    "NoteBox",
    "MoreRow",
    "RecordActions",
  ];
  const order = (g: typeof f) =>
    nodes(g.hooks.tree)
      .map((node) => node.type)
      .filter((type) => names.includes(type));
  assert.deepEqual(order(f), names);
  done(f);

  const short = await open(phone(), { height: 568, width: 320 });
  assert.equal(short.get("EntryCalculator").visible, false, "a short phone shows all five lines");
  assert.deepEqual(order(short), names);
  short.get("AmountField").onFocus();
  short.render();
  assert.equal(short.get("EntryCalculator").visible, true, "a tap on the amount opens the keys");
  assert.equal(short.pressBack(), true);
  assert.equal(short.get("EntryCalculator").visible, false, "back closes the keys first");
  assert.equal(short.pressBack(), false, "and then the page");
  done(short);

  // With products they stand in the form, otherwise behind "Show more".
  const on = phone();
  on.stock = [{ product_id: "rice", qty_milli: 1000, unit_minor: 5000 }];
  on.facts = { ...on.facts, stock: [{ name: "Rice", qty_milli: 1000, unit: "kg" }] };
  const goods = await open(on);
  assert.ok(goods.has("StockPicker"));
  done(goods);
}

async function edit() {
  const on = phone();
  const f = await open(on);
  f.key("0");
  assert.equal(f.get("AmountField").draft.expression, "50000");
  f.get("FormHeader").onPress();
  f.render();
  assert.equal(f.get("ConfirmDialog").emphasizeCancel, true);
  f.get("ConfirmDialog").onCancel();
  f.render();
  assert.equal(f.get("AmountField").draft.expression, "50000");
  f.key("delete");
  assert.deepEqual(f.lines(), [say("unchanged")], "back at the old number nothing differs");
  assert.equal(f.button().disabled, true);
  f.key("delete");
  assert.equal(plain(f.get("AmountField").end), "Before: 5,000 AFN");
  assert.deepEqual(f.lines(), ["Then Karim owes you 3,400 AFN"]);
  assert.equal(f.button().disabled, false);
  f.side("received");
  assert.deepEqual(
    f.lines(),
    ["Then Karim owes you 2,400 AFN"],
    "7,900 without 5,000 given, less 500",
  );
  f.note("1 bag of rice");
  assert.equal(plain(f.get("NoteBox").was), "Before: 2 bags of rice");
  f.date(DAY - 86_400_000);
  assert.ok(f.get("EntryDateField").was, "the date says what it was");
  await f.save();
  const [name, id, amount, note, at, currency, options] = f.writes()[0];
  assert.deepEqual(
    [name, id, amount, note, at, currency, options.type],
    ["updateEntry", "old", 500, "1 bag of rice", DAY - 86_400_000, "AFN", "payment"],
  );
  assert.equal(
    options.original.current_event_id,
    "event-1",
    "compared with what was on the screen",
  );
  assert.equal("receiptMethod" in options, false, "an edit keeps how it was paid");
  assert.deepEqual(
    on.toasts.map(({ text, kind }) => [text, kind]),
    [["entry.updated", "success"]],
  );
  assert.deepEqual(on.saved, [["karim", "old"]], "the list opens this row");
  assert.deepEqual(on.routes, ["back"]);
  done(f);

  // Only the note: amount, date and the paid mark stay to the letter.
  const noteOnly = phone(tally({ receipt_method: "bank", note: "Tea\nبل № 024" }));
  const g = await open(noteOnly);
  assert.equal(g.get("NoteBox").value, "Tea", "the bill number has its own field");
  g.note("Sugar");
  await g.save();
  assert.deepEqual(g.writes()[0].slice(1, 5), ["old", 5000, "Sugar\nبل № 024", DAY]);
  done(g);

  // A bad number, a note that is too long, an unfinished sum: Save is off, and says why.
  const h = await open(phone(tally({ note: "Tea\nبل № 024" })));
  for (const [typed, why] of [
    ["", "entry.invalidAmount"],
    ["5000+", "calculator.incomplete"],
    ["1/0", "calculator.divisionByZero"],
    ["-5", "calculator.positiveAmount"],
    ["99999999999", "calculator.tooLarge"],
  ]) {
    h.amount(typed);
    assert.deepEqual(h.lines(), [why]);
    assert.equal(h.button().disabled, true);
  }
  h.amount("5000");
  h.note("x".repeat(500));
  assert.equal(h.button().disabled, true, "never cut off to make room for the bill number");
  await h.save();
  assert.deepEqual(h.writes(), []);
  done(h);

  // Another unit is another number to look at, never a conversion.
  const i = await open(phone());
  i.get("AmountField").onCurrency("USD");
  i.render();
  assert.equal(i.get("AmountField").draft.expression, "5000");
  assert.equal(plain(i.get("AmountField").end), "Before: 5,000 AFN");
  await i.save();
  assert.equal(i.writes()[0][5], "USD");
  done(i);

  // What is saved stands on the screen, also when a third decimal is dropped.
  for (const [typed, shown, saved] of [
    ["1.234", "≈ 1.23", 1.23],
    ["10/3", "≈ 3.33", 3.33],
    ["5000+200", "= 5,200", 5200],
  ] as const) {
    const round = await open(phone());
    round.amount(typed);
    assert.equal(plain(round.get("AmountField").end), shown);
    await round.save();
    assert.equal(round.writes()[0][2], saved);
    done(round);
  }

  // Of a currency that is switched off in the meantime. It stays offered, also after
  // another one was chosen.
  const euro = phone(tally({ currency: "EUR", amount_afn: 125.5 }));
  const l = await open(euro);
  assert.deepEqual(l.get("AmountField").currencies, ["AFN", "USD", "EUR"]);
  assert.equal(l.get("AmountField").draft.expression, "125.5");
  l.get("AmountField").onCurrency("USD");
  l.render();
  assert.ok(l.get("AmountField").currencies.includes("EUR"));
  l.get("AmountField").onCurrency("EUR");
  l.render();
  assert.equal(l.button().disabled, true, "back where it was");
  l.note("tea");
  await l.save();
  assert.deepEqual(l.writes()[0].slice(2, 6), [125.5, "tea", DAY, "EUR"]);
  done(l);

  // The products move with the day of their tally, and come along with its version.
  const stocked = phone();
  stocked.stock = [{ product_id: "rice", qty_milli: 1000, unit_minor: 5000 }];
  stocked.facts = { ...stocked.facts, stock: [{ name: "Rice", qty_milli: 1000, unit: "kg" }] };
  const j = await open(stocked);
  j.date(DAY - 86_400_000);
  await j.save();
  assert.equal(j.writes()[0][6].inventory.original.id, "old");
  assert.deepEqual(j.writes()[0][6].inventory.stock, stocked.stock);
  done(j);

  // Two quick presses are one save, and nothing can be typed under it.
  const slow = phone();
  const gate = deferred<any>();
  slow.answer.updateEntry = () => gate.promise;
  const k = await open(slow);
  k.amount("600");
  const { onPress } = k.get("Button");
  onPress();
  onPress();
  await k.settle();
  assert.equal(k.writes().length, 1);
  assert.equal(k.button().loading, true);
  k.amount("9");
  assert.equal(k.get("AmountField").draft.expression, "600");
  assert.equal(k.pressBack(), true, "back waits for the save");
  gate.resolve({ pending: true, credit_pending: true });
  await k.settle();
  assert.deepEqual(
    slow.toasts.map(({ text }) => text),
    ["credit.pendingChange"],
    "the limit is asked first: nobody says that it was changed",
  );
  done(k);
}

async function move() {
  const on = phone();
  const f = await open(on);
  f.get("CustomerLine").onChange();
  f.render();
  assert.equal(f.get("FormHeader").title, say("pickTitle"));
  assert.equal(f.get("FormHeader").way, "back");
  assert.equal(f.get("TallyCustomerPanel").allowShared, false, "it can't go to a shared account");
  assert.equal(f.pressBack(), true, "back returns to the form");
  assert.equal(f.has("TallyCustomerPanel"), false);
  f.amount("4500");
  await f.customer("farid");
  assert.equal(plain(f.get("CustomerLine").name), "Farid Noori");
  assert.equal(plain(f.get("CustomerLine").was), "Before: Karim Ahmadi");
  assert.equal(f.get("AmountField").draft.expression, "4500", "nothing that was typed is lost");
  assert.deepEqual(f.lines(), ["Moves to Farid Noori", "Then Karim owes you 2,900 AFN"]);
  await f.save();
  const [name, id, to, draft, seen] = f.writes()[0];
  assert.deepEqual([name, id, to], ["moveEntryToPerson", "old", "farid"]);
  assert.deepEqual(draft, {
    type: "debt",
    amountAfn: 4500,
    note: "2 bags of rice",
    occurredAtMs: DAY,
    currency: "AFN",
  });
  assert.equal(seen.updated_at, 10);
  assert.equal(on.toasts[0].text, "Moved to Farid Noori");
  on.toasts[0].action!.run();
  assert.deepEqual(on.routes, ["back", { pathname: "/person/[id]", params: { id: "farid" } }]);
  done(f);

  for (const [reason, text] of [
    ["shared", say("moveWhyShared", { name: "Farid Noori" })],
    ["credit_limit", say("overLimit", { name: "Farid Noori" })],
    ["atomic_move_unavailable", say("failed")],
  ] as const) {
    const refused = phone();
    refused.answer.moveEntryToPerson = () => ({ ok: false, reason });
    const g = await open(refused);
    await g.customer("farid");
    await g.save();
    assert.deepEqual(g.lines(), [`! ${text}`]);
    assert.equal(plain(g.get("CustomerLine").name), "Farid Noori");
    assert.deepEqual(refused.routes, [], "the form stays with what was typed");
    assert.equal(g.button().disabled, false, "and Save can be tried again");
    done(g);
  }
}

/** Whatever the data layer or the server answers, there is a sentence, what was typed
 *  is still there and the form is not stuck. */
async function everyRefusal() {
  const REASONS = [
    ...["changed", "missing", "role", "limited", "archived", "settled", "shared", "transfer"],
    ...["hawala", "bill", "stock", "attachment", "attachment_unverified", "cash", "invalid"],
    ...["currency_disabled", "atomic_move_unavailable", "credit_limit", "pending", "storage"],
    ...["refused", "too_late", "unverified"],
  ];
  const CODES = [
    ...["invalid_correction", "invalid_amount", "correction_ineligible", "correction_stock"],
    ...["correction_cash", "correction_conflict", "removal_conflict", "stale_review"],
    ...["correction_wrong_party", "role_insufficient", "credit_limit_exceeded", "tab_closed"],
    ...["settled_record", "recorded_history_final", "already_voided", "settlement_pending"],
    ...["proposal_requester_unavailable", "account_changed", "too_late", "one_way_read_only"],
    ...["shared_history_changed", "review_final", "written_by_other_side", "local_pending"],
    ...["join_required", "a_code_from_tomorrow"],
  ];
  const said = (f: Awaited<ReturnType<typeof open>>, code: string) => {
    const [line] = f.lines();
    assert.match(line, /^! \S/, `${code}: it says why`);
    assert.doesNotMatch(line, /[a-z]_[a-z]/, `${code}: in words`);
    assert.equal(f.get("AmountField").draft.expression, "600", `${code}: nothing is lost`);
    assert.equal(f.button().loading, false, code);
    assert.equal(f.get("FormHeader").disabled, false, `${code}: the form can be closed`);
  };
  for (const reason of REASONS)
    for (const mode of ["edit", "again"] as const) {
      const on = phone();
      on.answer.moveEntryToPerson = on.answer.recordEntryAgain = () => ({ ok: false, reason });
      const f = await open(on, { mode });
      f.amount("600");
      await f.customer("farid");
      await f.save();
      assert.deepEqual(on.saved, [], reason);
      said(f, reason);
      done(f);
    }
  for (const code of CODES)
    for (const mode of ["edit", "request"] as const) {
      const on = sharedPhone({ status: mode === "edit" ? "pending" : "accepted" });
      on.answer.replaceTallyDirect = on.answer.requestCorrection = () => {
        throw new TabApiError(409, code, code);
      };
      const f = await open(on, { mode });
      f.amount("600");
      await f.save();
      assert.equal(f.writes().length, 1, code);
      assert.deepEqual(on.saved, [], code);
      assert.deepEqual(on.toasts, [], code);
      said(f, code);
      done(f);
    }
}

async function changedElsewhere() {
  // The other phone changed the amount. I typed a note.
  const on = phone();
  const f = await open(on);
  f.note("3 bags of rice");
  const { answer } = on;
  answer.updateEntry = () => {
    on.entry = tally({ amount_afn: 5500, updated_at: 11, current_event_id: "event-2" });
    throw new errors.EntryEditChangedError();
  };
  await f.save();
  assert.deepEqual(f.lines(), [`! ${say("changedElsewhere")}`]);
  assert.equal(f.get("AmountField").draft.expression, "5500", "what nobody touched follows");
  assert.equal(f.get("NoteBox").value, "3 bags of rice", "what was typed stays");
  delete answer.updateEntry;
  assert.equal(f.button().disabled, false);
  await f.save();
  assert.deepEqual(f.writes()[1].slice(1, 4), ["old", 5500, "3 bags of rice"]);
  assert.equal(f.writes()[1][6].original.current_event_id, "event-2", "compared with the new one");
  done(f);

  // The same while the form just stands there, through a download.
  const quiet = phone();
  const g = await open(quiet);
  quiet.entry = tally({ note: "tea", updated_at: 11 });
  await g.refresh();
  assert.deepEqual(g.lines(), [`! ${say("changedElsewhere")}`]);
  assert.equal(g.get("NoteBox").value, "tea");
  await g.refresh();
  g.amount("1");
  assert.ok(!g.lines()[0].startsWith("!"), "typing takes the message away");
  // Deleted there. There is nothing left to change.
  quiet.entry = null;
  await g.refresh();
  assert.deepEqual(g.lines(), [`! ${say("whyGone")}`]);
  assert.equal(g.button().disabled, true);
  assert.equal(g.end(), null, "and nothing to delete");
  done(g);

  // It changed between the row and the form: Save reads first and says so.
  const h = openForm(phone(tally({ amount_afn: 700, updated_at: 11 })), { row: tally() });
  h.note("typed at once");
  await h.save();
  assert.deepEqual(h.writes(), []);
  assert.deepEqual(h.lines(), [`! ${say("changedElsewhere")}`]);
  done(h);

  // Everything else that can go wrong leaves what was typed, with a sentence.
  for (const [error, text] of [
    [new errors.SettledChapterError(), "entry.settledLocked"],
    [new errors.RoleGateRejectionError(), say("whyAdd", { owner: say("ownerWord") })],
    [new Error("disk"), "entry.saveFailed"],
    [new errors.EntryCorrectionError("currency_disabled"), "entry.currency.disabled"],
  ] as const) {
    const broken = phone();
    broken.answer.updateEntry = () => {
      throw error;
    };
    const i = await open(broken);
    i.amount("600");
    await i.save();
    assert.deepEqual(i.lines(), [`! ${text}`]);
    assert.equal(i.get("AmountField").draft.expression, "600");
    assert.deepEqual(broken.routes, []);
    assert.equal(i.button().loading, false);
    done(i);
  }
}

async function signedOut() {
  // The same person signed in again while the form was open: it is simply saved.
  const on = phone();
  let first = true;
  on.answer.updateEntry = () => {
    if (first) {
      first = false;
      throw new errors.SessionChangedError();
    }
    return { pending: true, credit_pending: false };
  };
  const f = await open(on);
  f.amount("600");
  await f.save();
  assert.equal(f.writes().length, 2);
  assert.deepEqual(on.routes, ["back"]);
  done(f);

  // Another account is in this phone now. It is said, and nothing is written.
  const other = phone();
  other.answer.updateEntry = () => {
    other.account = "somebody else";
    throw new errors.SessionChangedError();
  };
  const g = await open(other);
  g.amount("600");
  await g.save();
  assert.equal(g.writes().length, 1);
  assert.deepEqual(g.lines(), ["! entry.saveFailed"], "never swallowed");
  done(g);

  // A shared account takes nothing without a sign-in, a private tally needs none.
  for (const lost of ["before", "saving"] as const) {
    const shared = sharedPhone({ status: "pending" });
    if (lost === "before") shared.signedOut = true;
    else
      shared.answer.replaceTallyDirect = () => {
        throw new TabAuthUnavailableError();
      };
    const h = await open(shared);
    h.amount("600");
    if (lost === "saving") await h.save();
    assert.deepEqual(h.lines(), [say("signedOut")]);
    assert.equal(h.button().label, say("signIn"));
    assert.equal(h.button().disabled, false);
    await h.press();
    assert.ok(h.has("SignInHere"), "over the form");
    shared.signedOut = false;
    delete shared.answer.replaceTallyDirect;
    h.get("SignInHere").onSignedIn();
    await h.settle();
    assert.equal(h.has("SignInHere"), false);
    assert.equal(h.get("AmountField").draft.expression, "600", "nothing is lost");
    assert.equal(h.button().label, say("save"));
    await h.save();
    assert.equal(h.writes().at(-1)![0], "replaceTallyDirect");
    assert.deepEqual(shared.routes, ["back"]);
    done(h);
  }
  const mine = phone();
  mine.signedOut = true;
  const i = await open(mine);
  assert.equal(i.button().label, say("save"));
  done(i);
}

async function remove() {
  const on = phone();
  const f = await open(on);
  f.amount("1");
  f.end().onPress();
  await f.settle();
  const { title, body, undo, confirm } = f.question();
  assert.deepEqual([title.key, undo, confirm], ["askDeleteTally", true, "delete"]);
  assert.deepEqual(
    title.values.what.tally.minor,
    500000,
    "the tally as it is written, not as typed",
  );
  assert.deepEqual(
    body.map(({ key }: { key: string }) => key),
    ["thenTheyOwe", "canUndo"],
  );
  await f.answer(false);
  assert.equal(f.question(), null);
  assert.deepEqual(f.writes(), [], "Keep it keeps it");
  assert.equal(f.get("AmountField").draft.expression, "1");
  f.end().onPress();
  await f.settle();
  await f.answer(true);
  assert.equal(f.writes()[0][0], "deleteTallies");
  assert.deepEqual(on.toasts, [], "the struck row on the customer's page says it");
  assert.deepEqual(on.routes, ["back"]);
  done(f);

  // Photos: for good, and the question says so. The same when it is only found out then.
  const photos = phone();
  photos.facts = { ...NO_FACTS, photos: 2 };
  const g = await open(photos);
  g.end().onPress();
  await g.settle();
  assert.equal(g.question().undo, false);
  await g.answer(true);
  const [name, id, scope, seen] = g.writes()[0];
  assert.deepEqual(
    [name, id, scope.vaultId, seen.updated_at],
    ["softDeleteEntry", "old", "vault", 10],
  );
  done(g);

  const found = phone();
  found.answer.deleteTallies = () => ({ ok: false, reason: "attachment_unverified" });
  const h = await open(found);
  h.end().onPress();
  await h.settle();
  await h.answer(true);
  assert.equal(h.question().undo, false, "asked once more with the true words");
  assert.deepEqual(found.routes, []);
  await h.answer(true);
  assert.equal(h.writes()[1][0], "softDeleteEntry");
  assert.deepEqual(found.routes, ["back"]);
  done(h);

  // Waiting for the credit limit: it still counts, so nobody says that it is gone.
  const limit = phone();
  limit.answer.deleteTallies = () => ({ ok: true, pending: true });
  const i = await open(limit);
  i.end().onPress();
  await i.settle();
  await i.answer(true);
  assert.deepEqual(
    limit.toasts.map(({ text }) => text),
    ["credit.pendingChange"],
  );
  done(i);

  // Deleted on another phone a second before.
  const stale = phone();
  stale.answer.deleteTallies = () => {
    stale.entry = tally({ amount_afn: 700, updated_at: 12 });
    return { ok: false, reason: "changed" };
  };
  const j = await open(stale);
  j.end().onPress();
  await j.settle();
  await j.answer(true);
  assert.deepEqual(j.lines(), [`! ${say("changedElsewhere")}`]);
  assert.equal(j.get("AmountField").draft.expression, "700");
  done(j);

  const clerk = phone();
  clerk.rights = { create: true, amend: true, remove: false };
  const k = await open(clerk);
  assert.equal(k.end(), null, "no Delete for somebody who may not");
  done(k);
}

// ─── Record again ────────────────────────────────────────────────────────────

async function again() {
  // Products lock customer and side. Record again unlocks both in the same form.
  const on = phone(tally({ note: "2 bags of rice" }));
  on.stock = [{ product_id: "rice", qty_milli: 1000, unit_minor: 5000 }];
  on.facts = { ...on.facts, stock: [{ name: "Rice", qty_milli: 1000, unit: "kg" }] };
  const f = await open(on);
  assert.equal(f.get("CustomerLine").locked, true);
  assert.equal(f.get("SideTiles").locked, true);
  assert.equal(plain(f.get("FormNotice").text), say("lockBoth"));
  assert.equal(f.get("FormNotice").action.label, say("recordAgain"));
  f.amount("4800");
  f.note("3 bags");
  f.get("FormNotice").action.onPress();
  await f.settle();
  assert.equal(f.get("FormHeader").title, say("recordAgain"));
  assert.equal(f.get("CustomerLine").locked, false);
  assert.equal(f.get("SideTiles").locked, false);
  assert.equal(f.get("AmountField").draft.expression, "4800", "nothing is typed twice");
  assert.equal(f.get("NoteBox").value, "3 bags");
  assert.equal(f.lines()[0], say("againHow"));
  assert.equal(f.lines()[1], "Then Karim owes you 7,700 AFN");
  assert.equal(f.button().label, say("saveNew"));

  // Closed, or the phone ran empty: it is all there when it is opened again.
  await f.after(400);
  await f.customer("farid");
  f.side("received");
  await f.after(400);
  await f.drafts.draftsWritten();
  f.unmount();
  await f.drafts.draftsWritten();
  assert.deepEqual([...f.drafts.openDrafts("vault")], [["old", "open"]], "the old row says so");
  const g = await open(on, { mode: "again" });
  assert.equal(plain(g.get("CustomerLine").name), "Farid Noori");
  assert.equal(g.get("SideTiles").value, "received");
  assert.equal(g.get("AmountField").draft.expression, "4800");
  assert.equal(g.get("NoteBox").value, "3 bags");
  assert.equal(g.end().action, "keepOld", "giving up is one press");
  await g.save();
  const [name, id, draft, seen] = g.writes()[0];
  assert.deepEqual([name, id, seen.updated_at], ["recordEntryAgain", "old", 10]);
  assert.deepEqual(draft, {
    type: "payment",
    amountAfn: 4800,
    note: "3 bags",
    occurredAtMs: DAY,
    currency: "AFN",
    personId: "farid",
  });
  assert.equal("inventory" in draft, false, "the products come along as they were");
  assert.deepEqual(on.saved, [["farid", "moved"]]);
  await g.drafts.draftsWritten();
  assert.equal(g.drafts.openDrafts("vault").size, 0, "saved: no draft is left");
  done(g);

  const give = phone();
  const h = await open(give, { mode: "again" });
  give.facts = { ...give.facts, draft: "open" };
  h.amount("1");
  await h.after(400);
  await h.drafts.draftsWritten();
  assert.equal(h.drafts.openDrafts("vault").size, 1);
  h.end().onPress();
  await h.settle();
  await h.drafts.draftsWritten();
  assert.equal(h.drafts.openDrafts("vault").size, 0, "Keep the old one leaves nothing behind");
  assert.deepEqual(give.routes, ["back"]);
  assert.deepEqual(h.writes(), []);
  done(h);

  // Photos or a cash mark lock only the customer.
  for (const [facts, what] of [
    [{ photos: 1 }, "whatPhoto"],
    [{ cash: true }, "whatCash"],
  ] as const) {
    const locked = phone();
    locked.facts = { ...locked.facts, ...facts };
    const i = await open(locked);
    assert.equal(i.get("CustomerLine").locked, true);
    assert.equal(i.get("SideTiles").locked, false);
    assert.equal(plain(i.get("FormNotice").text), say("lockMove", { what: say(what) }));
    done(i);
  }
  // This phone did not know it, the save does: the lock appears with its way out.
  const unknown = phone();
  unknown.answer.moveEntryToPerson = () => ({ ok: false, reason: "attachment" });
  const j = await open(unknown);
  await j.customer("farid");
  await j.save();
  assert.deepEqual(j.lines(), [`! ${say("lockMove", { what: say("whatPhoto") })}`]);
  j.get("FormNotice").action.onPress();
  await j.settle();
  assert.equal(plain(j.get("CustomerLine").name), "Farid Noori");
  await j.save();
  assert.equal(j.writes().at(-1)![0], "recordEntryAgain");
  done(j);

  // Without an old one it is a new tally: rejected, not sent, just deleted.
  const gone = sharedPhone({ status: "disputed" });
  const k = await open(gone, { mode: "again" });
  assert.ok(!k.lines().includes(say("againHow")), "nothing is deleted when this is saved");
  assert.equal(k.button().disabled, false, "it can be recorded as it is");
  assert.equal(k.end(), null);
  await k.save();
  const [create, who, type, amount, note, more] = k.writes()[0];
  assert.deepEqual(
    [create, who, type, amount, note],
    ["createEntryDetailed", "karim", "debt", 5000, "2 bags of rice"],
  );
  assert.equal(more.session.jwt, "session");
  assert.deepEqual(gone.saved, [["karim", "new"]]);
  done(k);
}

// ─── A correction, and asking the other side ─────────────────────────────────

async function correct() {
  const on = phone();
  const f = await open(on, { mode: "correction" });
  assert.equal(f.get("FormHeader").title, say("recordCorrection"));
  assert.equal(f.has("CustomerLine"), false, "it asks only how much it should have been");
  assert.equal(f.has("EntryDateField"), false);
  assert.equal(f.has("MoreRow"), false);
  assert.equal(f.end(), null);
  assert.match(plain(f.get("FormNotice").text), /^Written: I gave 5,000 AFN, /);
  assert.equal(f.get("AmountField").label, say("howMuch"));
  assert.match(f.get("NoteBox").value, /^Correction of .+, 5,000 AFN$/);
  assert.doesNotMatch(f.get("NoteBox").value, /[\u2066-\u2069]/, "read by others: no hidden marks");
  assert.deepEqual(f.lines(), [say("clearIfNothing")]);
  assert.equal(f.button().disabled, true);
  f.amount("4500");
  assert.deepEqual(f.lines(), [
    "This records: I received 500 AFN",
    "Then Karim owes you 7,400 AFN",
  ]);
  f.amount("5500");
  assert.deepEqual(f.lines(), ["This records: I gave 500 AFN", "Then Karim owes you 8,400 AFN"]);
  f.amount("5000");
  assert.deepEqual(f.lines(), [say("clearIfNothing")]);
  assert.equal(f.button().disabled, true, "it was right");
  f.amount("");
  assert.deepEqual(f.lines()[0], "This records: I received 5,000 AFN");
  f.amount("5000");
  f.side("received");
  assert.deepEqual(f.lines(), [
    "This records: I received 10,000 AFN",
    "Then you owe Karim 2,100 AFN",
  ]);
  f.amount("500");
  f.side("gave");
  await f.save();
  const [name, who, type, amount, note, more] = f.writes()[0];
  assert.deepEqual([name, who, type, amount], ["createEntryDetailed", "karim", "payment", 4500]);
  assert.match(note, /^Correction of /);
  assert.equal("occurredAtMs" in more, false, "today, at the moment it is saved");
  assert.equal(more.currency, "AFN");
  assert.deepEqual(
    on.toasts.map(({ text }) => text),
    ["entry.saved"],
  );
  done(f);

  const refused = phone();
  refused.answer.createEntryDetailed = () => ({ entry_id: "x", admission_status: "refused" });
  const g = await open(refused, { mode: "correction" });
  g.amount("1");
  await g.save();
  assert.deepEqual(refused.saved, [], "it is in no account, so no row is opened");
  assert.deepEqual(
    refused.toasts.map(({ text, kind }) => [text, kind]),
    [["credit.blocked", "error"]],
  );
  done(g);
}

async function ask() {
  const on = sharedPhone({ status: "accepted" });
  const f = await open(on, { mode: "request" });
  assert.equal(f.get("FormHeader").title, say("askCorrect"));
  assert.equal(plain(f.get("FormNotice").text), say("fixHow", { name: "Karim Ahmadi" }));
  assert.equal(f.has("CustomerLine"), false);
  assert.deepEqual(f.get("AmountField").currencies, ["AFN"], "the currency is fixed");
  assert.equal(f.button().label, say("sendRequest"));
  assert.equal(f.button().disabled, true);
  assert.equal(f.end(), null);
  f.amount("500");
  assert.deepEqual(f.lines(), ["Then Karim owes you 3,400 AFN"]);
  await f.save();
  const [name, , id, rev, terms] = f.writes()[0];
  assert.deepEqual([name, id, rev], ["requestCorrection", "old", 2]);
  assert.deepEqual(terms, {
    amount: "500",
    direction: "a_to_b",
    occurred_at_ms: DAY,
    note: "2 bags of rice",
  });
  assert.equal(on.toasts[0].text, "Sent to Karim Ahmadi");
  assert.equal(on.toasts[0].action!.label, say("takeBack"));
  done(f);

  // Without internet it says when it goes, and can be taken back at once.
  const later = sharedPhone({ status: "accepted" });
  later.answer.requestCorrection = () => {
    const [row] = later.rows;
    const proposal = {
      request_id: "request",
      requested_by: "a",
      requester_account_id: "account",
      waiting_for: "b",
      local_pending: true,
      kind: "correction",
      replacement: { amount: "500", direction: "a_to_b", occurred_at_ms: DAY, note: null },
    } as const;
    later.rows = [{ ...row, tab: { ...row.tab!, proposal } }];
    return "request";
  };
  const g = await open(later, { mode: "request" });
  g.amount("500");
  await g.save();
  assert.equal(later.toasts[0].text, "Goes to Karim Ahmadi when there is internet");
  later.toasts[0].action!.run();
  await g.settle();
  assert.deepEqual(g.writes()[1].slice(2), ["old", 2, "request", "correction"]);
  assert.equal(later.toasts[1].text, say("takenBack"));
  done(g);

  // The other side has linked products or cash. What was typed stays.
  const linked = sharedPhone({ status: "accepted" });
  linked.answer.requestCorrection = () => {
    throw new TabApiError(409, "correction_stock", "linked");
  };
  const h = await open(linked, { mode: "request" });
  h.amount("500");
  await h.save();
  assert.deepEqual(h.lines(), [`! ${say("whyLinkedTheirs", { name: "Karim Ahmadi" })}`]);
  assert.equal(h.button().label, say("askDelete"));
  assert.equal(h.get("AmountField").draft.expression, "500");
  await h.press();
  assert.equal(h.question().confirm, "sendRequest");
  await h.answer(true);
  assert.deepEqual(h.writes().at(-1)!.slice(0, 5), [
    "changeTallyRemoval",
    linked.links[0],
    "old",
    "request",
    "uuid",
  ]);
  assert.equal(linked.toasts[0].text, "Sent to Karim Ahmadi");
  done(h);

  const over = sharedPhone({ status: "accepted" });
  over.answer.requestCorrection = () => {
    throw new TabApiError(409, "credit_limit_exceeded", "limit");
  };
  const i = await open(over, { mode: "request" });
  i.amount("9000");
  await i.save();
  assert.deepEqual(i.lines(), [`! ${say("overLimit", { name: "Karim Ahmadi" })}`]);
  assert.equal(i.button().disabled, false);
  done(i);
}

// ─── A shared tally that may be changed without asking ───────────────────────

async function direct() {
  for (const [name, change, account, notice] of [
    ["nobody answered yet", { status: "pending" }, {}, "whyPendingMine"],
    [
      "still on this phone",
      { status: "pending", local_pending: true, seq: undefined, rev: 0 },
      {},
      "whySending",
    ],
    ["no answer needed", { status: "recorded" }, { recording_mode: "notify" }, null],
    ["only I write", { status: "recorded" }, { recording_mode: "notify_one_way" }, null],
    ["before linking", { status: "recorded", kind: "opening" }, { recording_mode: "notify" }, null],
  ] as const) {
    const on = sharedPhone(change as {}, account);
    const f = await open(on);
    assert.equal(f.has("CustomerLine"), false, name);
    assert.deepEqual(f.get("AmountField").currencies, ["AFN"], name);
    const shown = f.find("FormNotice");
    assert.equal(
      shown ? plain(shown.props.text) : null,
      notice && say(notice, { name: "Karim Ahmadi" }),
      name,
    );
    assert.equal(f.end().action, "delete", `${name}: Delete at the end`);
    f.amount("500");
    assert.equal(
      f.lines()[0].startsWith(change.status === "pending" ? "This records" : "Then"),
      true,
      name,
    );
    on.answer.replaceTallyDirect = () => {
      on.rows = [
        tally({ id: "new", amount_afn: 500, tab: meta({ ...change, replaces_entry_id: "old" }) }),
      ];
      return { requestId: "q", status: "done" };
    };
    await f.save();
    const [write, , id, rev, terms] = f.writes()[0];
    assert.deepEqual(
      [write, id, rev, terms.amount],
      ["replaceTallyDirect", "old", (change as any).rev ?? 2, "500"],
      name,
    );
    assert.equal(f.writes().length, 1, `${name}: one step, never deleted and written again`);
    assert.deepEqual(
      on.toasts.map(({ text }) => text),
      ["entry.updated"],
      name,
    );
    assert.deepEqual(on.saved, [["karim", "new"]], `${name}: the list opens the new one`);
    done(f);
  }

  // It is saved and waits: nobody says "changed" or "deleted" before the account has it.
  const waiting = sharedPhone({ status: "recorded" }, { recording_mode: "notify_one_way" });
  waiting.answer.replaceTallyDirect = () => ({ requestId: "q", status: "waiting" });
  waiting.answer.removeTallyDirect = () => ({ requestId: "q", status: "waiting" });
  const f = await open(waiting);
  f.amount("500");
  await f.save();
  assert.deepEqual(
    waiting.toasts.map(({ text, kind }) => [text, kind]),
    [[say("savedLater"), "info"]],
  );
  assert.deepEqual(waiting.saved, [["karim", "old"]], "the old row says what it becomes");
  assert.deepEqual(waiting.routes, ["back"]);
  done(f);
  waiting.toasts.length = 0;
  const g = await open(waiting);
  g.end().onPress();
  await g.settle();
  assert.equal(g.question().undo, false);
  await g.answer(true);
  assert.deepEqual(
    waiting.toasts.map(({ text, kind }) => [text, kind]),
    [[say("whyDeleting"), "info"]],
  );
  done(g);

  // Karim said yes while I was typing. What I typed goes on as a request.
  const late = sharedPhone({ status: "pending" });
  late.answer.replaceTallyDirect = () => {
    late.rows = [tally({ tab: meta({ status: "accepted", rev: 3 }) })];
    throw new TabApiError(409, "stale_review", "answered");
  };
  const h = await open(late);
  h.amount("500");
  await h.save();
  assert.deepEqual(h.lines(), [`! ${say("tooLate", { name: "Karim Ahmadi" })}`]);
  assert.equal(h.button().label, say("sendRequest"));
  assert.equal(h.get("AmountField").draft.expression, "500");
  await h.save();
  assert.deepEqual([h.writes()[1][0], h.writes()[1][3]], ["requestCorrection", 3]);
  done(h);

  // He rejected it: nothing here can change it any more.
  const rejected = sharedPhone({ status: "pending" });
  const i = await open(rejected);
  i.amount("500");
  rejected.rows = [tally({ tab: meta({ status: "disputed", rev: 3 }) })];
  await i.refresh();
  assert.deepEqual(i.lines(), [`! ${say("tooLate", { name: "Karim Ahmadi" })}`]);
  assert.equal(i.button().disabled, true);
  assert.equal(i.end(), null);
  done(i);

  // Nobody answers in an account that needs no yes, so it says what is true there.
  const moved = sharedPhone({ status: "recorded" }, { recording_mode: "notify" });
  moved.answer.replaceTallyDirect = () => {
    moved.rows = [
      tally({
        amount_afn: 700,
        tab: meta({ status: "recorded", rev: 3, recording_mode: "notify" }),
      }),
    ];
    throw new TabApiError(409, "stale_review", "changed");
  };
  const j = await open(moved);
  j.note("typed");
  await j.save();
  assert.deepEqual(j.lines(), [`! ${say("changedElsewhere")}`]);
  assert.equal(j.get("AmountField").draft.expression, "700");
  assert.equal(j.button().disabled, false);
  done(j);

  // Products hang on it: delete it, then record it again. Nobody has to be asked.
  const goods = sharedPhone({ status: "recorded" }, { recording_mode: "notify" });
  goods.answer.replaceTallyDirect = () => {
    throw new TabApiError(409, "correction_stock", "linked");
  };
  const k = await open(goods);
  k.amount("500");
  await k.save();
  assert.deepEqual(k.lines(), [`! ${say("whyLinkedDirect")}`]);
  assert.deepEqual([k.button().label, k.button().variant], [say("delete"), "dangerQuiet"]);
  await k.press();
  assert.equal(k.question().confirm, "delete");
  await k.answer(true);
  assert.equal(k.writes().at(-1)![0], "removeTallyDirect");
  done(k);

  // It is leaving the phone at this moment, or there is no internet: what was typed
  // stays, and Save can be pressed again.
  for (const [error, text] of [
    [new TabApiError(409, "too_late", "sent"), say("needsInternet")],
    [new TabApiError(0, "network", "offline"), "tab.needsConnection"],
  ] as const) {
    const off = sharedPhone({ status: "pending" });
    off.answer.replaceTallyDirect = () => {
      throw error;
    };
    const l = await open(off);
    l.amount("500");
    await l.save();
    assert.deepEqual(l.lines(), [`! ${text}`]);
    assert.equal(l.get("AmountField").draft.expression, "500");
    assert.equal(l.button().disabled, false);
    done(l);
  }
}

async function creditLimit() {
  const on = phone();
  on.overLimit = true;
  const f = await open(on);
  f.amount("6000");
  await f.after(250);
  assert.equal(f.lines()[0], say("overLimit", { name: "Karim" }), "said while typing");
  assert.equal(f.button().disabled, false, "the shop decides");
  const [, who, amount] = on.writes.find(([name]) => name === "limitForEdit")!;
  assert.deepEqual([who, amount], ["old", 6000]);
  f.side("received");
  await f.after(250);
  assert.deepEqual(on.writes.at(-1)!.slice(0, 4), ["limit", "karim", "payment", 11000]);
  done(f);
}

async function main() {
  amounts();
  corrections();
  room();
  kept();
  amountField();
  sideTiles();
  await firstFrame();
  await edit();
  await move();
  await everyRefusal();
  await changedElsewhere();
  await signedOut();
  await remove();
  await again();
  await correct();
  await ask();
  await direct();
  await creditLimit();
  console.log(`edit-form selftest: ${checks} cases passed`);
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
