import assert from "node:assert/strict";
import { test } from "node:test";
import { hawalaSample } from "./mobile-domain";
import { copyHawalaImageToChat } from "./hawala-whatsapp-image";
import { copyImageToWhatsApp, whatsappImageLink } from "./whatsapp-image";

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
    opened: unknown[][];
    browser: { open: (...args: unknown[]) => null };
  }) => Promise<void>,
) {
  const opened: unknown[][] = [];
  const browser = {
    open: (...args: unknown[]) => {
      opened.push(args);
      return null;
    },
  };
  const clipboard = {};
  const originals = new Map<string, PropertyDescriptor | undefined>();
  try {
    for (const [name, value] of Object.entries({
      navigator: { clipboard },
      ClipboardItem: FakeItem,
      window: browser,
    })) {
      originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, value });
    }
    await run({ clipboard, opened, browser });
  } finally {
    for (const [name, original] of originals) {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test("the exact preview PNG is copied before opening the selected WhatsApp chat with a manual fallback", async () => {
  await withBrowser(async ({ clipboard, opened, browser }) => {
    const { signal } = new AbortController();
    let finish!: () => void;
    let written: FakeItem[] = [];
    clipboard.write = (items) => {
      written = items;
      return new Promise((resolve) => {
        finish = resolve;
      });
    };
    const result = copyHawalaImageToChat(row, image, "recipient", signal);
    assert.equal(written.length, 1);
    assert.deepEqual(Object.keys(written[0].data), ["image/png"]);
    assert.equal(written[0].data["image/png"], image);
    assert.equal(opened.length, 0);
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal), { status: "busy" });
    assert.deepEqual(await copyImageToWhatsApp(image, null, "Gold", signal), { status: "busy" });
    finish();
    const recipient = "https://wa.me/93700200200";
    assert.deepEqual(await result, { status: "copied", href: recipient });
    assert.deepEqual(opened, [[recipient, "_blank", "noopener,noreferrer"]]);
    clipboard.write = async () => {};
    const sender = "https://wa.me/447712345678";
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal), {
      status: "copied",
      href: sender,
    });
    assert.deepEqual(opened[1], [sender, "_blank", "noopener,noreferrer"]);
    browser.open = () => {
      throw new Error("Popups blocked");
    };
    assert.deepEqual(await copyHawalaImageToChat(row, image, "sender", signal), {
      status: "copied",
      href: sender,
    });
  });
});

test("a billing PNG goes on the clipboard and only the localized message goes into the link", async () => {
  await withBrowser(async ({ clipboard, opened }) => {
    const { signal } = new AbortController();
    const message = "اشتراک کاتا گولد شما فعال شد ✅\n💛🙏 & # +";
    const invoice = new File(["Private details"], "invoice.png", { type: "image/png" });
    const writes: FakeItem[][] = [];
    clipboard.write = async (items) => {
      writes.push(items);
    };
    for (const phone of ["93700200200", null]) {
      const result = await copyImageToWhatsApp(invoice, phone, message, signal);
      const href = `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(message)}`;
      assert.deepEqual(result, { status: "copied", href });
      assert.deepEqual(opened.at(-1), [href, "_blank", "noopener,noreferrer"]);
      assert.deepEqual(writes.at(-1)?.[0].data, { "image/png": invoice });
    }
    assert.equal(writes.length, 2);
    assert.equal(opened.length, 2);
  });
});

test("a contact picker needs a message and malformed numbers never become links", () => {
  assert.equal(whatsappImageLink(null, "   "), null);
  for (const phone of ["", "123", "0712345678", "+93700200200", "93700200200?text=other"]) {
    assert.equal(whatsappImageLink(phone, "Invoice"), null);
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
