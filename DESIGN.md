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
  Components (8): Landing pages, AppScreen, Comparison, Download, Video guide, Role selector, Example account, Feature disclosure
  Map: apps/web/src/assets/marketing/
  Full: .impeccable/design-full.md (read a section when you need its detail)

## Landing pages

Home, Personal, Inventory and Hawala share a layout (`components/Landing.tsx`) and a way to show an example (`components/Demo.tsx`). Each has its own reader and its own words. [Landing pages](docs/web-landing-pages.md) has the addresses, the ad links and the rules for the text.

- **First screen:** what the reader gains, one sentence, one black button and a quiet second link. The ink street stands behind the example. Where it reaches the headline, a white glow keeps the words clear of it.
- **Example:** it starts by itself while it is on screen and stops for good when someone touches it. Every amount can be typed over. The first scene also stands finished in the page as it arrives, and stays that way for people who asked for less motion. The example never changes height while it plays.
- **Kaata sheets:** two pages of a kaata sit at the sides of the paper they are written from, on the app's graph paper. Green is what comes to you, rose is what you owe, and the cash book stays gray. On a phone both move below the paper, side by side.
- **Below it:** three gains with a small picture each, three steps, the questions people ask and the same button again.
- **Pricing:** Free on white and Gold on its dark card stand side by side in front of the street, and below each other on a phone. The headline has the price, and both cards start on the first screen of a small phone. The comparison starts with what only Gold has. Only the Gold column has a tint, and the two names stay in view below the header.
- **Links:** one quiet list for a thumb, in three groups. Every row is at least 80 px high and has its mark in a gray tile. Only Google Play keeps its own colors. The name on a profile stands below it on a phone and at the end of the row on a wide screen.
- **Asking:** a black WhatsApp button follows the reader in the corner. It steps aside on the first screen, in the closing section and in the footer, which have links of their own (`AskAnytime`). It also leaves the comparison and the price buttons free. On a phone it is the round mark alone.
- These pages stay light, also for someone who uses the workspace in the dark.

## Web workspace

The workspace follows dub.co's layout and finish in Kaata's neutral colors. Use Inter for English and Vazirmatn for Dari and Pashto. Align amounts with tabular numerals. Isolate currency codes, names, phone numbers and slip numbers such as `#1042` from the RTL text around them. A field for a number shows English digits and starts at the left in every language, on the web and the phone, also when the keyboard writes ۱۲۳ (Matee, 2026-12-27). Names and notes keep the digits people type.

- **Navigation:** a narrow rail holds the open book, the products (Ledger, Inventory, Hawala), Help and the account. The wider column beside it lists the open product's pages, then the bookkeeping that every product shares. No link in that column leaves the product, so a shared page has an address in each one (`workspacePath`). The size of the screen alone decides how they show: always open above 1024 px, with no button to collapse them, and a drawer up to there. Mark the current page with Dub's blue text and pale blue fill. The open product keeps a neutral highlight when its current page has a separate link.
- **Settings:** never a tab in the rail. The settings of the open kaata and those of the account are two places, and each takes over the second column with its own pages and an arrow back (`settingsArea`). They open from the Kaata switcher and from the account menu. A small screen names the place in its bar and lists the pages above the content. Each setting is a card: what it is, one sentence, the field, and a gray footer with a hint and the button.
- **Security:** one card for each part of signing in, with what is true now in words and the buttons in its footer. A green badge with a tick says **Connected** or **On**. Each change opens a small form (`FormDialog.tsx`), and **Confirm it's you** comes on top of it only when the server asks. Codes are typed in one wide field from left to right (`CodeField`), which opens the number keyboard and takes the code a phone offers.
- **Kaata switcher:** every row has three dots with **Edit** and **Delete**, or **Restore** for a deleted kaata, for whoever may do it. Edit opens that kaata's settings.
- **Page:** a white card on a gray desk (`--desk`) with the title and one main action at the top. The card scrolls inside itself. Up to 1024 px it fills the screen and the document scrolls. Its bar is then the light gray of the menu (`--workspace-bar`), with a small menu button at one end and the Kaata switcher at the other. Help is only in the rail, so on a phone it is inside the menu. Controls that small keep a 44 px touch area. Below 640 px the main action floats at the bottom, within reach of the thumb.
- **Dark look:** a choice in the account menu and the preferences. Every color is a token in `apps/web/src/globals.css` with a light and a dark value, and a test refuses a color written anywhere else. The grays turn over: `--neutral-0` is always the page and `--neutral-900` its strongest text. A shadow is lost on a dark page, so what floats above it is one step lighter. What a customer receives, such as a bill or a slip, keeps its own colors in a `.light` box, and paper is always printed light.
- **Controls:** primary actions use `--neutral-900` and a short label. Use `--neutral-50` for secondary surfaces and `--neutral-200` for fine dividers. Buttons have an 8 px radius and are at least 36 px high. Put hover looks inside `@media (hover: hover)`, because a tap leaves `:hover` behind.
- **Back:** Back closes what is on top before it leaves the page: a menu, a dialog, a selection, then the open customer. `back-stack.ts` gives each open layer a level in the browser's history, and every `<dialog>` gets one by itself, as does every menu on a touch screen. Unsaved work takes two presses, with a message in between. Links in menus and in the drawer use `PageLink`. Never put a customer in the address.
- **Deleting:** ask once, with `ConfirmDelete.tsx`, and say until when it can be restored, or that it can't. Its red is `--danger-*`, never the rose of money: a word and a bin on a plain button, and filled only in the question. **Delete kaata** is the last card of its settings, with a rose edge. A deleted kaata starts every page with the date and **Restore**.
- **Selecting:** a phone keeps the page's buttons and **Select** in one bar at the bottom (`ActionDock.tsx`). Selecting slides them out as the selection slides in, and the bar grows for the totals and actions. Wide screens start from the toolbar or a row's picture, and the bar comes up from below. Holding a row also starts a selection, as in the phone app.
- **Lists:** rows share one bordered card with a count in its footer. Above it come the segments, search, one Filter menu and a menu for less common actions (`ListToolbar.tsx`). `MenuSheet` shows a menu as a popover, or as a bottom sheet below 640 px. The focus starts at its first choice and goes back to its button. A row with much to say is running text on a phone: the amount floats at the end and the rest uses the whole width. Show a direction as a small arrow beside its word, or as plus and minus. Never give it a column of its own.
- **A tally:** private and shared ones have the same row (`TallyRow.tsx`), with the phone's words, reasons and buttons. A click or the chevron opens it where it stands. Its last line has the reason at the start, then Edit and Delete at the end (`RecordActions.tsx`). From 46rem the list is a table. Below 34rem a row looks as on the phone, with two halves of 44 px. A wide closed row keeps the pencil and the bin as a shortcut. A deleted tally keeps its place and its height, struck through, with Undo. In a form that is open, the question takes the form's place (`QuestionStep.tsx`).
- **WhatsApp:** these buttons are black with WhatsApp's own mark in white (`WhatsAppGlyph`). They open the app straight away through `openWhatsApp`, never through a web address, which can spoil the emoji on the way.
- **Help:** a person answers, on WhatsApp. The headset is at the end of the rail and in a small screen's bar, never over an amount. Its card says who answers and offers the first line for four subjects (`SupportMenu.tsx`). Pages where someone can get stuck before the workspace opens have a quiet link below their card (`ContactHelp`).
- **Dialogs:** adding and editing happen in a native `<dialog>` centered over the blurred page. Below 640 px it's a bottom sheet that drags down to close. Once something is typed, a drag or a tap outside no longer closes it. `useDialogGestures` does this for every `.workspace-dialog`. Render a select's menu inside the dialog that holds the field.
- **Typing on a phone:** text fields are at least 16 px, because iPhones zoom into anything smaller. One rule in `workspace.css` sets this for every field except the two large amounts, which are bigger still. Rows of chips may scroll sideways; pages and dialogs never do.
- **Currencies:** the ledger names every currency in one strip, with its net, and shows one of them in full below. The strip moves on by itself while nobody touches the page, and stops for good once a currency is chosen. **All currencies** unrolls a sheet with both sides of each. Motion always respects the reduced-motion setting.
- **Gold and silver:** a goldsmith's stamp, a yellow tile with cut corners and **Au** or a light oval with **Ag** (`MetalMark.tsx` on the phone and the web, `internal/metal` on the server). It keeps its colors in every state, is never mirrored, and is never smaller than 16 px. Its words say the unit and the metal, "mg gold", and never the code. Kaata Gold keeps its three bars.
- **A person's profile:** the only page that takes after vamotalent.com (Matee, 2026-12-26): a soft mint and lilac light with a grid of dots behind the name, above one white sheet with fine dividers. The colors are `--profile-*`, and the public page `/u/{id}` has the same light. Every other page keeps dub.co's plain surfaces. The green squares of the activity calendar (`--activity-*`) are never used for money.
- **Dates:** use `DateField.tsx`, never the browser's own date field. A date can be typed as 1405/10/06, or picked from a month in Shamsi or Gregorian. The line below names the same day in the other calendar.
- **Rates:** exchange rates are off until a kaata switches them on. A new sale starts with the midpoint of the available buy and sell rates. The cashier can type another rate or tap a buy or sell chip (`RateSuggestion.tsx`). The combined balance starts with ≈ and names its source and date. A price that moved stays gray, because it is neither good nor bad.
- **Hawala:** the editor asks for the direction, amount, route and people in that order, with a preview beside it. Nothing is recorded before the review step. A side settled in the ledger shows the note its account will get, ready to type in. The rule behind the hawala number opens from a small icon on that field's label line, over the unfinished form. Routes sit beside the journal on wide screens and become a row of chips on narrow ones. Totals stay grouped by currency.
- **Daybook:** income, spending and profit for one currency. The profit card opens every figure behind it (`ProfitCard.tsx`). When a sale can't be counted, the card says so instead of showing a figure that looks complete.
- **Cash book:** one day and one currency at a time. Cash in and cash out sit on the graph paper with the expected cash beside them. Sales and profit get a card of their own. Entries outside the total wait behind a single amber line. `OtherCurrencies` names the currencies that aren't on screen, so a day never looks empty by mistake.
- **Point of sale:** products are tiles and the cart stays beside them. Below 760 px the cart becomes a button that opens it as a dialog, or as a sheet on a phone. A chosen tile gets a black outline and its quantity. Ask for an exchange rate once, as the price of the dearer currency. `RateField.tsx` does this for the cart and for every other form with products.
- **Money:** green comes toward the shopkeeper and rose goes away, always with a label or an arrow. Use the `--collect-*` and `--pay-*` steps in `apps/web/src/globals.css`. Both scales share the same lightness, so they read as a pair. Keep the graph paper (`.money-paper`) for a page's main figures: green, rose, a lighter shade for their difference, and gray for figures without a side. A few squares light up when the currency changes (`PaperWave.tsx`), and digits turn like a counter (`RollingNumber.tsx`). An amount never breaks in the middle: `CardAmount` makes a long one smaller to fit its card. Check new layouts with billions, which are normal in Iranian rial. **I received** and **I gave** are pale buttons with a solid round arrow. Stock movements and payment methods stay neutral.

## The bill a customer opens

The link in a WhatsApp message opens one bill, `kaata.af/v3/<token>`. The backend draws it, and the website has a copy that also shows a bill before it is sent from the web app. Both use one stylesheet (see "The bill's look" in `CLAUDE.md`). A bill is always light, also inside the dark web app, and uses Vazirmatn in every language.

- **Order:** who the bill is from and its date, the statement, then the tallies with the newest first.
- **Several currencies:** the web app's currency strip stands above the statement. It names every currency with what is left in it, and takes a second line before it would hide one. The bill shows one currency at a time: its statement and its tallies. A tap, an arrow key or a sideways swipe turns to another. It also moves on by itself, so nobody takes one currency for the whole debt: once through all of them, and then it rests on the last tile, **همه**. Scrolling holds it still, and a tap or a key on the bill ends it for good. Paper gets every currency in full.
- **All currencies together:** the last tile shows every balance on its own line and one list of all tallies, each with its currency. Money of two kinds is never added up there. Below the balances someone can choose one currency for all of them. Only then does the page ask for rates, and it shows an estimate: after an **≈**, in gray beside the bill's own amounts and never instead of them. What it all comes to stands on a card that says in words that it is an estimate, so a picture of it can't pass for the bill. Below it are the currencies that have no rate and aren't counted, then each rate with its source and time. Paper never has an estimate.
- **One side of the list:** a list with both sides has the words **طلب**, **هر دو** and **گرفتم** above it, standing as the totals do. The words are tabs: a tap shows that side, and a swipe over the list goes to the next word, round from the last to the first, as the currency strip does. Unlike the app's home screen, the same swipe again never just cancels. Tapping a total also leaves only its side, and tapping it again brings both back. The other total fades and the count follows. Paper always gets both sides.
- **Statement:** what is left sits on the lighter graph paper of its side. A bar shows how much of what the shop gave has come back. Below it are both sides, each with its count: rose for what the shop gave, which Dari calls **طلب**, and green for what it received. A settled bill in one currency is a confirmation with a green tick. In a bill of several currencies a settled one is a gray statement of zero.
- **Amounts:** an amount never breaks in the middle. A long one gets smaller, and two long totals take a line each. Check with billions at 320 px.
- **Tallies:** one bordered card. An arrow chip says the side, up for gave and down for received, and the date stands at the far end. A long note keeps one line with **more** and opens on a tap. Settled history stays folded behind one button.
- **Save as PDF** is the browser's print. Paper gets solid rules, whole notes and the settled history.
- **Waiting and failing:** gray rows stand in for the tallies. A bill that didn't load offers **Try again**. A link that opens nothing says so and leads to kaata.af.
- **Motion:** the parts rise in once, in 380 ms. As in the web app, digits turn, light runs across the graph paper, and the bar and the white tile slide when the currency changes (`bill-motion.js`). Reduced motion shows everything at once.

## Is it saved? (phone)

Home and the Backups page give the same answer with the same mark and words (`SafetyMark.tsx`, `home-safety-words.ts`).

- **Marks:** green tick for saved, amber clock or exclamation mark for what needs someone, gray cloud for what is on its way or waits for internet, gray ring for a place that is off. Each has its own shape. Red is never used here.
- **Home:** one line of a fixed height below the balance. Only its words and its mark have color.
- **Backups:** one tinted sheet answers for all kaatas, and the one that is worst off decides. It says when the last backup arrived and has one button when something needs doing. Below it every place has its state and its time. A tap unfolds what can be done there. A signed-out phone never shows a tick beside a drive, because nothing new is copied to it.

## Edit and delete (phone)

The same bar stands at the bottom of everything that was opened: a tally, a bill, a note, a product, a form. `components/RecordActions.tsx` draws it, and no screen draws its own.

- Two equal halves, 8 apart, at least 44 high, white with a hairline. Edit at the start, Delete at the end, mirrored in Dari and Pashto. One button alone keeps its side and is half as wide as the bar, or wider if its word needs it.
- Only a word that makes something disappear is red, and it always has the bin. Undo, Take back and Remove from list are black. Filled red exists once: in the question.
- Long words wrap, and both halves grow together. Above a text size of 1.6 the buttons stand under each other.
- While it works, the sign becomes a spinner. The word and the width stay.
- A row that was just deleted stays in its place, struck through, with Undo at the start and the word Deleted at the end. When Undo is over the button goes and the height stays.
- What is no longer on the screen says so in a message that carries Undo as long as the data allows it.
- Nothing says deleted or updated while it only waits for internet. The row says that it was not sent yet, and the button takes it back.
- A change or deletion the shared account refused is told on the tally itself, closed and opened, until its small cross is tapped or a newer one goes out.
- A question names the thing in its title, says what the balance is afterwards, and ends with whether it can be undone. Its quiet button is always Keep it.
- In a sheet that is already open the next step takes the place of the content, with a line that leads back. No second window opens.

Don't:

- Don't add a swipe or a long press as the only way to anything.
- Don't load anything when a row opens. The bar is complete on the first frame.
- Don't put a second reason, a tip or a help text under a button. Two short sentences above the bar are the limit.
