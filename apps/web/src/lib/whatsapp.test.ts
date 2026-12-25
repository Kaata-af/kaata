import assert from "node:assert/strict";
import { test } from "node:test";
import type { MouseEvent } from "react";
import {
  APP_LINK_LIMIT,
  contactHref,
  openWhatsApp,
  openWhatsAppApp,
  openWhatsAppContact,
  openWhatsAppWeb,
  showWhatsAppNotice,
  whatsAppLink,
  whatsAppNotice,
  whatsAppWebLink,
} from "./whatsapp";

const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0";
const phone = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143.0 Mobile";

type Browser = {
  opened: string[];
  tabs: string[];
  copied: string[];
  saved: Map<string, string>;
  leave: () => void;
  wait: () => void;
  guarded: () => boolean;
};
async function withBrowser(
  run: (browser: Browser) => Promise<void>,
  { userAgent = windows, clipboard = true, popups = true } = {},
) {
  const opened: string[] = [];
  const tabs: string[] = [];
  const copied: string[] = [];
  const saved = new Map<string, string>();
  const timers = new Map<number, () => void>();
  let timer = 0;
  const page = new EventTarget();
  const browser = Object.assign(page, {
    setTimeout: (callback: () => void) => {
      timers.set(++timer, callback);
      return timer;
    },
    clearTimeout: (id: number) => timers.delete(id),
    open: (url: string) => {
      if (!popups) return null;
      tabs.push(url);
      return { opener: page };
    },
  });
  const document = Object.assign(new EventTarget(), {
    body: { append: () => {} },
    createElement: () => {
      const link = { href: "", hidden: false, click: () => opened.push(link.href), remove() {} };
      return link;
    },
  });
  const values = {
    window: browser,
    document,
    navigator: {
      userAgent,
      clipboard: {
        writeText: async (text: string) => {
          if (!clipboard) throw new DOMException("Denied", "NotAllowedError");
          copied.push(text);
        },
      },
    },
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    },
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  try {
    for (const [name, value] of Object.entries(values)) {
      originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    await run({
      opened,
      tabs,
      copied,
      saved,
      leave: () => page.dispatchEvent(new Event("blur")),
      wait: () => {
        const due = [...timers.values()];
        timers.clear();
        for (const callback of due) callback();
      },
      guarded: () => {
        let asked = false;
        const ask = () => (asked = true);
        page.addEventListener("beforeunload", ask);
        page.dispatchEvent(new Event("beforeunload"));
        page.removeEventListener("beforeunload", ask);
        return !asked;
      },
    });
  } finally {
    showWhatsAppNotice(null);
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test("a link hands the app the number and every letter, sign and emoji", () => {
  const text = "سلام 👋🏽\n🔴 قرض شما: −1,200 AFN & 50% + # ?";
  const link = whatsAppLink({ phone: "+93 700-200-200", text });
  assert.match(link, /^whatsapp:\/\/send\?phone=93700200200&text=/);
  assert.equal(decodeURIComponent(link.split("&text=")[1]), text);
  assert.doesNotMatch(link, /[ +]|%EF%BF%BD/);
  for (const [phoneApp, host] of [
    [true, "api.whatsapp.com"],
    [false, "web.whatsapp.com"],
  ] as const) {
    const web = new URL(whatsAppWebLink({ phone: "93700200200", text }, phoneApp));
    assert.equal(web.host, host);
    assert.equal(web.pathname, "/send/");
    assert.equal(web.searchParams.get("phone"), "93700200200");
    assert.equal(web.searchParams.get("text"), text);
  }
});

test("half an emoji is left out, and a chat without a text or a number still opens", () => {
  assert.equal(
    whatsAppLink({ text: "a\ud83d b\udfe2 🟢" }),
    "whatsapp://send?text=a%20b%20%F0%9F%9F%A2",
  );
  assert.equal(whatsAppLink({ phone: "93700200200" }), "whatsapp://send?phone=93700200200");
  assert.equal(whatsAppLink({ phone: null, text: "" }), "whatsapp://send?");
});

test("the app opens in place, without a tab or a question about leaving the page", async () => {
  await withBrowser(async ({ opened, tabs, leave, wait, guarded }) => {
    const draft = { phone: "93700200200", text: "سلام 🟢" };
    assert.equal(guarded(), false);
    await openWhatsApp(draft);
    assert.deepEqual(opened, [whatsAppLink(draft)]);
    assert.equal(guarded(), true);
    leave();
    wait();
    assert.equal(guarded(), false);
    assert.equal(whatsAppNotice(), null);
    assert.deepEqual(tabs, []);
  });
});

test("a computer without the app is offered WhatsApp Web, and remembers that choice", async () => {
  await withBrowser(async ({ opened, tabs, saved, wait, leave }) => {
    const draft = { phone: "93700200200", text: "سلام 🟢" };
    await openWhatsApp(draft, true);
    wait();
    assert.deepEqual(whatsAppNotice(), { kind: "missing", draft, keepClipboard: true });
    openWhatsAppWeb(draft);
    assert.deepEqual(tabs, [whatsAppWebLink(draft)]);
    assert.equal(whatsAppNotice()?.kind, "web");
    await openWhatsApp(draft);
    assert.equal(opened.length, 1);
    assert.equal(tabs.length, 2);
    // Back to the app from the same card.
    await openWhatsAppApp(draft);
    leave();
    assert.equal(opened.length, 2);
    assert.equal(saved.size, 0);
  });
});

test("a phone goes through the browser once, without remembering it", async () => {
  await withBrowser(
    async ({ tabs, saved }) => {
      const draft = { text: "سلام" };
      openWhatsAppWeb(draft);
      assert.deepEqual(tabs, [whatsAppWebLink(draft, true)]);
      assert.equal(saved.size, 0);
      assert.equal(whatsAppNotice(), null);
    },
    { userAgent: phone },
  );
});

test("a question for us opens our chat with its first line", async () => {
  const text = "سلام، دربارهٔ کاتا یک سوال دارم. 50% & ?";
  const href = contactHref(text);
  assert.match(href, /^https:\/\/wa\.me\/\d+\?text=/);
  assert.equal(new URL(href).searchParams.get("text"), text);
  const click = (to: string) => {
    let stopped = false;
    openWhatsAppContact({
      currentTarget: { href: to },
      preventDefault: () => (stopped = true),
    } as unknown as MouseEvent<HTMLAnchorElement>);
    return stopped;
  };
  const number = /\d+/.exec(href)![0];
  await withBrowser(async ({ opened }) => {
    assert.equal(click(href), true);
    assert.equal(click(`https://wa.me/${number}`), true);
    assert.deepEqual(opened, [
      whatsAppLink({ phone: number, text }),
      whatsAppLink({ phone: number }),
    ]);
  });
  // A phone follows the link itself. It opens the app there.
  await withBrowser(
    async ({ opened }) => {
      assert.equal(click(href), false);
      assert.deepEqual(opened, []);
    },
    { userAgent: phone },
  );
});

test("a text too long for a Windows link is copied whole and never cut", async () => {
  const text = "سلام ".repeat(100) + "🟢";
  const draft = { phone: "93700200200", text };
  assert.ok(whatsAppLink(draft).length > APP_LINK_LIMIT);
  await withBrowser(async ({ opened, copied }) => {
    await openWhatsApp(draft);
    assert.deepEqual(copied, [text]);
    assert.deepEqual(opened, ["whatsapp://send?phone=93700200200"]);
    assert.equal(whatsAppNotice()?.kind, "paste");
    // A picture for this chat is already on the clipboard: it must stay there.
    await openWhatsApp(draft, true);
    assert.equal(copied.length, 1);
    assert.deepEqual(whatsAppNotice(), { kind: "copy", draft, keepClipboard: true });
  });
  await withBrowser(
    async ({ opened }) => {
      await openWhatsApp(draft);
      assert.equal(whatsAppNotice()?.kind, "copy");
      assert.deepEqual(opened, ["whatsapp://send?phone=93700200200"]);
    },
    { clipboard: false },
  );
  await withBrowser(
    async ({ opened, copied }) => {
      await openWhatsApp(draft);
      assert.deepEqual(opened, [whatsAppLink(draft)]);
      assert.deepEqual(copied, []);
    },
    { userAgent: phone },
  );
});
