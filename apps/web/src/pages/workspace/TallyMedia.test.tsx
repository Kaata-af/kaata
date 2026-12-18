import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContextType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { MediaItem, MediaScope } from "../../lib/web-tally-media";
import { MediaPicker, useMediaDrafts } from "./TallyMedia";
import { WebProAccess } from "./WebPro";

function Editor({
  scope,
  existing,
  supportsPdf,
}: {
  scope: MediaScope;
  existing?: MediaItem[];
  supportsPdf?: boolean;
}) {
  const media = useMediaDrafts("test-book", scope);
  return <MediaPicker media={media} existing={existing} supportsPdf={supportsPdf} />;
}

function render(
  access: ContextType<typeof WebProAccess>,
  scope: MediaScope,
  existing?: MediaItem[],
  supportsPdf?: boolean,
) {
  return renderToStaticMarkup(
    <I18nProvider>
      <WebProAccess.Provider value={access}>
        <Editor scope={scope} existing={existing} supportsPdf={supportsPdf} />
      </WebProAccess.Provider>
    </I18nProvider>,
  );
}

for (const scope of ["private", "shared", "bill"] as const) {
  test(`${scope} composer only offers recording and file selection to Gold accounts`, () => {
    const active = render("active", scope);
    assert.match(active, /type="file"/);
    assert.match(active, /accept="application\/pdf,.pdf"/);
    assert.match(active, /accept="image\/jpeg/);
    assert.match(active, /Record voice/);
    assert.doesNotMatch(active, /media-upgrade/);
    const free = render("free", scope);
    assert.match(free, /href="\/app\/subscription" target="_blank" rel="noopener noreferrer"/);
    assert.match(free, /Add photos, PDFs and voice notes with Kaata Gold/);
    assert.doesNotMatch(free, /type="file"|Record voice/);
    for (const state of ["loading", "unavailable"] as const)
      assert.doesNotMatch(render(state, scope), /media-upgrade|type="file"|Record voice/);
  });
  test(`${scope} only offers one PDF and respects server support independently of photos and voice`, () => {
    const item: MediaItem = {
      scope,
      kind: "pdf",
      content_type: "application/pdf",
      byte_size: 48,
      can_delete: false,
      id: crypto.randomUUID(),
      entry_id: crypto.randomUUID(),
    };
    for (const active of [render("active", scope, [item]), render("active", scope, [], false)]) {
      assert.doesNotMatch(active, /application\/pdf/);
      assert.match(active, /accept="image\/jpeg/);
      assert.match(active, /Record voice/);
    }
  });
}
