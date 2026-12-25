import assert from "node:assert/strict";
import { test } from "node:test";
import { hawalaSample } from "./mobile-domain";
import { copyHawalaImageToChat } from "./hawala-whatsapp-image";
import { copyImageToWhatsApp, whatsAppImageDraft } from "./whatsapp-image";
import type { WhatsAppDraft } from "./whatsapp";

const row = {
  ...hawalaSample,
  recipient: { ...hawalaSample.recipient, phone: "۰۷۰۰ ۲۰۰ ۲۰۰" },
  sender: { ...hawalaSample.sender, phone: "+44 7712 345678" },
};
const image = new File(["fixture"], "slip.png", { type: "image/png" });

class FakeItem {
  constructor(readonly data: Record<string, Blob>) {}
}

async function withBrowser(
  run: (mock: {
    clipboard: { write?: (items: FakeItem[]) => Promise<void> };
    opened: [WhatsAppDraft, boolean | undefined][];
    open: (draft: WhatsAppDraft, keepClipboard?: boolean) => Promise<void>;
  }) => Promise<void>,
) {
  const opened: [WhatsAppDraft, boolean | undefined][] = [];
  const open = async (draft: WhatsAppDraft, keepClipboard?: boolean) => {
    opened.push([draft, keepClipboard]);
  };
  const clipboard = {};
  const originals = new Map<string, PropertyDescriptor | undefined>();
  try {
    for (const [name, value] of Object.entries({
      navigator: { clipboard },
      ClipboardItem: FakeItem,
    })) {
      originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    await run({ clipboard, opened, open });
  } finally {
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test("the exact preview PNG is copied before the selected chat opens in the app", async () => {
  await withBrowser(async ({ clipboard, opened, open }) => {
    const { signal } = new AbortController();
    let finish!: () => void;
    let written: FakeItem[] = [];
    clipboard.write = (items) => {
      written = items;
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const result = copyHawalaImageToChat(row, image, "recipient", signal, open);
    assert.equal(written.length, 1);
    assert.deepEqual(Object.keys(written[0].data), ["image/png"]);
    assert.equal(written[0].data["image/png"], image);
    assert.equal(opened.length, 0);
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal, open), {
      status: "busy",
    });
    assert.deepEqual(await copyImageToWhatsApp(image, { text: "Gold" }, signal, undefined, open), {
      status: "busy",
    });
    finish();
    assert.deepEqual(await result, { status: "copied" });
    // The picture stays on the clipboard for the chat.
    assert.deepEqual(opened, [[{ phone: "93700200200", text: "" }, true]]);
    clipboard.write = async () => {};
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal, open), {
      status: "copied",
    });
    assert.deepEqual(opened[1], [{ phone: "447712345678", text: "" }, true]);
  });
});

test("a billing PNG goes on the clipboard and only the localized message goes into the link", async () => {
  await withBrowser(async ({ clipboard, opened, open }) => {
    const { signal } = new AbortController();
    const message = "اشتراک کاتا گولد شما فعال شد ✅\n💛🙏 & # +";
    const invoice = new File(["Private details"], "invoice.png", { type: "image/png" });
    const writes: FakeItem[][] = [];
    clipboard.write = async (items) => {
      writes.push(items);
    };
    for (const phone of ["93700200200", null]) {
      const draft = whatsAppImageDraft(phone, message);
      const result = await copyImageToWhatsApp(invoice, draft, signal, undefined, open);
      assert.deepEqual(result, { status: "copied" });
      assert.deepEqual(opened.at(-1), [{ phone, text: message }, true]);
      assert.deepEqual(writes.at(-1)?.[0].data, { "image/png": invoice });
    }
    assert.equal(writes.length, 2);
    assert.equal(opened.length, 2);
  });
});

test("a contact picker needs a message and malformed numbers never become chats", () => {
  assert.equal(whatsAppImageDraft(null, "   "), null);
  for (const phone of ["", "123", "0712345678", "+93700200200", "93700200200?text=other"]) {
    assert.equal(whatsAppImageDraft(phone, "Invoice"), null);
  }
});

test("unsupported clipboard access, denial, missing phones and invalid files never open a chat", async () => {
  await withBrowser(async ({ clipboard, opened }) => {
    const { signal } = new AbortController();
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal), {
      status: "unavailable",
    });
    let writes = 0;
    clipboard.write = async () => {
      writes++;
      throw new DOMException("Denied", "NotAllowedError");
    };
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal), {
      status: "failed",
    });
    const invalid = { ...row, sender: { ...row.sender, phone: "123" } };
    assert.deepEqual(await copyHawalaImageToChat(invalid, image, "sender", signal), {
      status: "failed",
    });
    assert.deepEqual(
      await copyHawalaImageToChat(
        row,
        new File(["text"], "wrong.txt", { type: "text/plain" }),
        "sender",
        signal,
      ),
      { status: "failed" },
    );
    assert.deepEqual(
      await copyHawalaImageToChat({ ...row, cancelled: true }, image, "recipient", signal),
      { status: "stale" },
    );
    assert.equal(writes, 1);
    assert.equal(opened.length, 0);
  });
});

test("an old clipboard permission prompt cannot navigate after unmount, replacement or cancellation", async () => {
  await withBrowser(async ({ clipboard, opened }) => {
    for (const reason of ["unmount", "changed", "cancelled"]) {
      const slip = { ...row, cancelled: false };
      const controller = new AbortController();
      let finish!: () => void;
      clipboard.write = () =>
        new Promise((resolve) => {
          finish = resolve;
        });
      const pending = copyHawalaImageToChat(slip, image, "recipient", controller.signal);
      if (reason === "unmount") controller.abort();
      if (reason === "changed") slip.recipient = { ...row.recipient, phone: "0700123456" };
      if (reason === "cancelled") slip.cancelled = true;
      finish();
      assert.deepEqual(await pending, { status: "stale" });
    }
    assert.equal(opened.length, 0);
  });
});
