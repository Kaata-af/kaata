# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code.

The app is on **Expo SDK 58 / React Native 0.88 / React 19.3**, and the **New
Architecture is mandatory** — SDK 54 was the last release that could run the
legacy architecture, and `newArchEnabled` no longer exists as a config option.
Anything written against the legacy architecture, or against SDK 54 and
earlier, may be wrong here.

Two SDK 56 changes bite silently — they type-check and bundle cleanly, then
fail at runtime. Do not undo either:

- **`expo-file-system`**: `File.move()` / `File.copy()` are now **async**
  (`Promise<void>`). Use `moveSync()` / `copySync()` in synchronous code, or
  `await`. An unawaited promise in a void context is not a type error, so
  nothing catches this but a device test. See `lib/db-backup.ts`.
- **`expo-contacts`**: the root import is the new class-based API; the
  function-style API moved to **`expo-contacts/legacy`**. The root still
  exports the old names with their old signatures, but the bodies throw. See
  `lib/contacts-sync.ts`.

SDK 58 also makes `File.write()` async. Use `writeSync()` when callers need
the file contents immediately, as in `apps/mobile/lib/export/data.ts`.

Toolchain floors: **Node >= 22.13**, iOS >= 16.4, Xcode >= 26.4, Android 7+.

## Kaata visual direction

- Web direction (2026-12-17): follow dub.co across marketing, sign-in and the workspace. Use white and neutral gray surfaces, fine borders, restrained shadows and black actions. Use Dub's blue for the current page in workspace navigation. Reserve red and green for financial direction and the glass balance card. Keep other selection states, focus, avatars and decorative backgrounds neutral.
- Web workspace colors (2026-12-25): Matee picked a mint green with faint graph paper and asked for a rose that matches it. In the workspace this replaces the glass balance card. Use the `--collect-*` and `--pay-*` tokens and `.money-paper` in `apps/web/src/globals.css`. The layout rules are under "Web workspace" in `DESIGN.md`.
- Phone app balances (2026-12-27): Matee asked for the web's multi-currency look on the phone. Home, a customer's balance, the cash book, the summary and closing a kaata use the same mint and rose graph paper (`MoneyPaper.tsx`), currency strip (`CurrencyRail.tsx`) and turning digits (`RollingNumber.tsx`). This replaces the glass balance card there.
- A person's profile (2026-12-26): only this page takes after vamotalent.com, with a soft mint and lilac light behind the name. Don't use that look on other pages.
- Dark look (2026-12-26): only the web workspace has one, and it starts light. Take its colors from the tokens in `apps/web/src/globals.css` and check a new screen in both looks. Landing pages, bills and the admin stay light.

- Current direction, confirmed by Matee on 2026-12-03: soft red and green tones, blurred gradients/glows, and frosted-glass blur. Do not describe Kaata as purple/Aubergine or reuse the old Aubergine/Saffron palette for new work.
- The app keeps neutral reading surfaces and black primary actions. Red/garnet and green/emerald carry the give/pay and receive/collect meanings; keep labels and arrows so color is not the only cue. Use the glass treatment on decorative surfaces without blurring important text or controls, and respect reduced-transparency settings.
- For implementation values, follow `apps/mobile/lib/colors.ts`, `apps/mobile/components/MoneyPaper.tsx`, and `apps/web/src/theme.ts`. `apps/_shared/brand-palette.json`, its Aubergine marketing logo, and the existing flyer/social generators are legacy assets; use them only to reproduce old artwork. Older Canva work (including a blue-and-glass release post) is historical and does not override this newer direction.

# Git workflow

Commit and push directly to `main` by default. Use another branch only when
the user explicitly asks for one. Keep unrelated changes out of the commit.
