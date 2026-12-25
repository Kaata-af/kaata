---
name: Kaata Home and Download
description: The bazaar and ledger on Kaata’s public marketing pages.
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

## Overview

**The bazaar**

These guidelines cover Home (`/`), Personal, Inventory, Hawala and Download. Keep the styles inside `.marketing` and leave the workspace, sign-in and other pages independent.

A black ink drawing of the bazaar frames the example, or the phone on Download. The open sky gives the headline room. The street draws the eye to the counter.

- Daylight white behind the words and street.
- One example on each landing page. Home shows it on a phone.
- Official store badges on Download.

## Colors

Use black for actions and gray for supporting text. The red and green in the ledger show the direction of money alongside arrows and labels. The Kaata Gold plan alone uses the app’s warm black surface (`#1e1d1b`) and gold accents (`#ffdb89`).

## Typography

Use the display style for the English Home headline. Download has a slightly smaller heading. Inter carries body copy. In Dari and Pashto, use Vazirmatn throughout and let the script set its own spacing.

## Layout

Keep the skyline anchored to the bottom of the hero as translations wrap. On Download, center the phone between the stalls at about 27% of desktop width. Below 768px, crop the two sides of the street there independently to retain the shopkeeper and cyclist.

Feature sections use two equal columns within 72rem. Stack them below 768px and switch from section to compact spacing. Collapse navigation below 1024px.

## Elevation & Depth

Use fine dividers between sections. Reserve soft shadows for the phone, QR code and open mobile menu. Respect reduced motion and make the header opaque when the reader prefers reduced transparency.

## Shapes

Round the ends of actions and role selectors. Keep the device corners proportional to its width. Give the QR code a white margin on every side.

## Components

- **Landing pages** pair one filled button with a quieter link: the video guide on Home, a WhatsApp chat on the others. The example plays by itself until someone takes it over. The role selector on Inventory changes the explanation. The balance selector on Home changes the displayed account list.
- **AppScreen** frames native Android captures from `apps/web/src/assets/marketing/` with an iPhone-style status bar. Match the home, collect, pay or person view to the page language. Keep the clock on the left in all languages.
- **Comparison** starts collapsed. Keep Kaata visible alongside all four alternatives on desktop. On narrow screens let readers select one app at a time.
- **Download** shows both official store badges. On larger desktop screens, center the QR code over the street. On phones, show the app preview.

## Do's and Don'ts

### Do

- **Do** keep the status bar and amounts readable inside the phone frame.
- **Do** give keyboard focus a dark 2px outline with 4px clearance.

### Don't

- **Don't** mirror a screenshot to switch languages.
- **Don't** tint the street, navigation or selected controls red or green.
