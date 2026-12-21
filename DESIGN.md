---
name: Kaata Home and Download
description: The bazaar and ledger on Kaata’s two public marketing pages.
colors:
  action: "#0c0c0c"
  selected: "#171717"
  copy: "#525252"
  divider: "#e5e5e5"
  paper: "#ffffff"
typography:
  display:
    fontFamily: "Rethink Sans, Inter, sans-serif"
    fontSize: "clamp(3rem, 5.15vw, 5.7rem)"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  rtl-heading:
    fontFamily: "Vazirmatn, sans-serif"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: normal
  body:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "1.1rem"
    lineHeight: 1.7
rounded:
  pill: "999px"
  qr: "1.45rem"
spacing:
  section: "6rem"
  compact: "3.5rem"
components:
  download:
    backgroundColor: "{colors.action}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "0.58em 1.5em"
  guide:
    textColor: "{colors.copy}"
  toggle-selected:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
  account:
    textColor: "#101010"
  disclosure:
    textColor: "#101010"
    padding: "1.05rem 0"
---

# Kaata Home and Download

<!-- impeccable:design-map -->
Name: Kaata Home and Download
Colors: primary: action #0c0c0c; neutral: selected #171717; neutral: copy #525252; neutral: divider #e5e5e5; neutral: paper #ffffff
Fonts: Rethink Sans (display); Vazirmatn (rtl-heading); Inter (body)
Type sizes: display clamp(3rem, 5.15vw, 5.7rem), body 1.1rem
Spacing: section 6rem, compact 3.5rem
Radius: pill 999px, qr 1.45rem
Don't:
- Don't mirror a screenshot to switch languages.
- Don't tint the street, navigation or selected controls red or green.
Do:
- Do keep the status bar and amounts readable inside the phone frame.
- Do give keyboard focus a dark 2px outline with 4px clearance.
Components (8): Home, AppScreen, Comparison, Download, Video guide, Role selector, Example account, Feature disclosure
Map: apps/web/src/assets/marketing/
Full: .impeccable/design-full.md (read a section when you need its detail)

## Web workspace

A neutral rail holds the active book, the workspace sections and account controls. The white canvas gives customer lists, reports and the Hawala journal room to scan. Use Inter for English and Vazirmatn for Dari and Pashto. Align amounts with tabular numerals and isolate their currency codes from surrounding RTL text.

- Primary actions use `#171717` and a short action label. Use `#fafafa` for secondary surfaces and `#e5e5e5` for fine dividers. Compact controls have an 8 px radius and a 36 px minimum height.
- Selects share a keyboard-accessible menu with a visible focus state and a check beside the current option. Put a select's menu inside the native dialog when the field is in a drawer.
- Hawala keeps direction, search and date above the results. Secondary filters expand in place. Routes sit beside the journal on wide screens and move into a select on narrow screens. Totals stay grouped by currency.
- Use red and green with labels and arrows for sent and received amounts. Keep the soft glass effect on balance surfaces. The Hawala editor uses a scrollable drawer with persistent review and save actions.
