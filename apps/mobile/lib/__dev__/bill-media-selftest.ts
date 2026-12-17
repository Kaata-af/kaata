import assert from "node:assert/strict";
import type { SessionSnapshot } from "../auth";
import type { BillMediaReview } from "../bill-media";
import type { MediaTarget } from "../tally-media";
import type { Entry } from "../types";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function discovery() {
  const session: SessionSnapshot = { jwt: "token", accountId: "me", bindingVersion: 1 };
  let active = session;
  let current = true;
  let limited = false;
  let previousAccount: string | null = null;
  let retries = 0;
  const catalog: MediaTarget[][] = [];
  const files = [
    { id: "voice", scope: "shared", entry_id: "earlier", content_type: "audio/mp4" },
    { id: "photo", scope: "private", entry_id: "current", content_type: "image/jpeg" },
  ];
  let pending: { id: string; kind?: string }[] = [];
  const { reviewBillMedia } = compileUI("../bill-media", {
    "./auth": {
      captureCurrentSession: async () => active,
      applyForCurrentSession: async (snapshot: SessionSnapshot, fn: () => Promise<unknown>) => {
        if (snapshot !== active) throw new Error("session changed");
        return fn();
      },
    },
    "./db-tx": {
      isLimitedVault: () => limited,
      getDb: async () => ({}),
      getAppMetaInTx: async (_db: unknown, key: string) => {
        assert.equal(key, "account_id");
        return previousAccount;
      },
    },
    "./export/shared-record": require("../export/shared-record"),
    "./tally-media": {
      BILL_MEDIA_BATCH: 1000,
      mediaTargetKey: (row: MediaTarget) => row.scope + ":" + row.entry_id,
      flushTallyMedia: async () => {
        retries++;
      },
      queuedTallyMedia: async () => pending,
      queryTallyMedia: async (
        s: SessionSnapshot,
        vault: string,
        batch: MediaTarget[],
        purpose: string,
      ) => {
        assert.equal(s, session);
        assert.equal(vault, "vault");
        assert.ok(batch.length <= 1000);
        assert.equal(purpose, "bill");
        catalog.push(batch);
        return {
          attachments: [
            ...files,
            { id: "sale-photo", scope: "bill", entry_id: "current", kind: "image" },
          ].filter((file) =>
            batch.some(
              (row) =>
                row.entry_id === file.entry_id &&
                (row.scope === file.scope || file.scope === "bill"),
            ),
          ),
        };
      },
    },
  }) as typeof import("../bill-media");
  const row = (id: string, tab?: Record<string, unknown>) => ({ id, tab }) as Entry;
  const accepted = { kind: "entry", status: "accepted" };
  const run = (retry = false) =>
    reviewBillMedia(
      "vault",
      [
        {
          currency: "AFN",
          balance: 0,
          entries: [
            row("current"),
            row("opening", { ...accepted, kind: "opening" }),
            row("voided", { ...accepted, voided: true }),
            row("rejected", { ...accepted, status: "disputed" }),
            row("unsaved", { ...accepted, local_pending: true }),
          ],
          history: [
            { kind: "pre_link", entries: [row("private")] },
            { kind: "closed_shared", entries: [row("earlier", accepted)] },
          ],
        },
        {
          currency: "USD",
          balance: 1,
          entries: Array.from({ length: 1000 }, (_, i) => row("usd" + i)),
        },
      ],
      () => current,
      retry,
    );
  const ready = await run();
  assert.ok(ready?.state === "ready");
  assert.equal(ready.count, 2);
  assert.deepEqual(
    catalog.map((batch) => batch.length),
    [1000, 3],
  );
  assert.deepEqual(catalog[0].slice(0, 3), [
    { scope: "private", entry_id: "current" },
    { scope: "private", entry_id: "private" },
    { scope: "shared", entry_id: "earlier" },
  ]);
  assert.deepEqual(await ready.approve(), {
    session,
    vaultId: "vault",
    attachments: files.map(({ id, entry_id, scope }) => ({ id, entry_id, scope })),
  });
  current = false;
  await assert.rejects(ready.approve());
  current = true;
  limited = true;
  await assert.rejects(ready.approve());
  await assert.rejects(run());
  limited = false;
  pending = [{ id: "waiting-pdf", kind: "pdf" }];
  assert.equal((await run())?.state, "ready", "a queued PDF cannot hold up a public bill");
  pending = [{ id: "voice" }, { id: "waiting" }];
  assert.deepEqual(await run(), { state: "pending" });
  pending = [{ id: "voice" }];
  assert.equal(
    (await run(true))?.state,
    "ready",
    "an uploaded copy also in the queue is counted once",
  );
  assert.equal(retries, 1);
  active = { ...session, jwt: null, accountId: null };
  await assert.rejects(ready.approve());
  assert.deepEqual(await run(), { state: "signIn" });
  pending = [];
  previousAccount = "previously-synced";
  assert.deepEqual(await run(), { state: "signIn" });
  previousAccount = null;
  assert.equal(await run(), null, "local books with no queued files keep their existing flow");
  pending = [{ id: "waiting-pdf", kind: "pdf" }];
  assert.equal(await run(), null, "a private PDF alone does not require sign-in for public links");
}

function editor(loadMedia: (retry: boolean) => Promise<BillMediaReview>, links = true) {
  const hooks = uiHooks();
  const confirmed: unknown[][] = [];
  const { WhatsAppMessageEditor } = compileUI("../../components/WhatsAppMessageEditor", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Animated: { View: "AnimatedView" },
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (v: unknown) => v },
      Switch: "Switch",
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/colors": { colors: {} },
    "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => true },
    "../lib/i18n": {
      t: (key: string, vars?: { count: number }) => (vars ? key + vars.count : key),
    },
    "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography: {} },
    "../lib/use-overlay-animation": { useOverlayAnimation: () => ({}) },
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "FormField" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
  });
  hooks.render(() =>
    WhatsAppMessageEditor({
      initialMessage: "سلام",
      lang: "fa",
      includeBillLink: links,
      loadMedia,
      onConfirm: (...args: unknown[]) => confirmed.push(args),
    }),
  );
  const tree = () => nodes(hooks.render());
  const toggle = () => tree().find((n) => n.type === "Switch")?.props;
  const submit = () => tree().find((n) => n.props.label === "share.edit.open")!.props;
  const hint = () =>
    tree().find((n) => n.props.accessibilityLiveRegion === "polite")!.props.children;
  return { hooks, tree, confirmed, toggle, submit, hint };
}

async function consent() {
  const approve = async () => null;
  const ready = { state: "ready", count: 2, approve } as const;
  for (const include of [true, false]) {
    const e = editor(async () => ready);
    assert.equal(e.submit().disabled, true);
    e.submit().onPress();
    assert.equal(e.confirmed.length, 0);
    await settleUI();
    assert.equal(e.hint(), "share.media.permanent");
    assert.equal(e.toggle()?.accessibilityLabel, "share.media.files2");
    assert.equal(e.toggle()?.value, true);
    if (!include) e.toggle()!.onValueChange(false);
    e.submit().onPress();
    e.submit().onPress();
    assert.deepEqual(e.confirmed, [["سلام", include ? approve : undefined]]);
    e.hooks.unmount();
  }
  const pending = editor(async (retry) => (retry ? ready : { state: "pending" }));
  await settleUI();
  assert.equal(pending.hint(), "share.media.pending");
  assert.equal(pending.submit().disabled, true);
  pending
    .tree()
    .find((n) => n.type === "Pressable" && n.props.children.props.children === "common.retry")!
    .props.onPress();
  pending.hooks.render();
  await settleUI();
  assert.equal(pending.hint(), "share.media.permanent");
  assert.equal(pending.submit().disabled, false);
  pending.hooks.unmount();
  const failed = editor(async () => {
    throw new Error("offline");
  });
  await settleUI();
  assert.equal(failed.hint(), "share.media.failed");
  assert.equal(failed.submit().disabled, true);
  failed.toggle()!.onValueChange(false);
  failed.submit().onPress();
  assert.deepEqual(failed.confirmed, [["سلام", undefined]]);
  failed.hooks.unmount();
  let calls = 0;
  for (const links of [false, true]) {
    const e = editor(async () => {
      calls++;
      return null;
    }, links);
    await settleUI();
    assert.equal(calls, links ? 1 : 0);
    assert.equal(e.toggle(), undefined);
    assert.equal(e.submit().disabled, false);
    e.hooks.unmount();
  }
  const slow = deferred<BillMediaReview>();
  const closed = editor(() => slow.promise);
  closed.hooks.unmount();
  slow.resolve(ready);
  await settleUI();
  assert.equal(closed.hooks.lateWrites, 0);
}

void discovery()
  .then(consent)
  .then(() => {
    console.log(
      "PASS WhatsApp attachment selection, prior periods, privacy, local queue and review",
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
