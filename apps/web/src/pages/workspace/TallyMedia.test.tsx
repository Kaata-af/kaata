import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContextType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import type { MediaScope } from "../../lib/web-tally-media";
import { MediaPicker, useMediaDrafts } from "./TallyMedia";
import { WebProAccess } from "./WebPro";

function Editor({ scope }: { scope: MediaScope }) {
  const media = useMediaDrafts("test-book", scope);
  return <MediaPicker media={media} />;
}

function render(access: ContextType<typeof WebProAccess>, scope: MediaScope) {
  return renderToStaticMarkup(
    <I18nProvider>
      <WebProAccess.Provider value={access}>
        <Editor scope={scope} />
      </WebProAccess.Provider>
    </I18nProvider>,
  );
}

for (const scope of ["private", "shared"] as const) {
  test(`${scope} composer only offers recording and file selection to Pro accounts`, () => {
    const active = render("active", scope);
    assert.match(active, /type="file"/);
    assert.match(active, /Record voice/);
    assert.doesNotMatch(active, /media-upgrade/);
    const trial = render("trial", scope);
    assert.match(trial, /href="\/app\/subscription" target="_blank" rel="noopener noreferrer"/);
    assert.match(trial, /Add photos and voice notes with Kaata Pro/);
    assert.doesNotMatch(trial, /type="file"|Record voice/);
    for (const state of ["loading", "unavailable"] as const)
      assert.doesNotMatch(render(state, scope), /media-upgrade|type="file"|Record voice/);
  });
}
