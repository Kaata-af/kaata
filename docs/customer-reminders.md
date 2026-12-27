# Customer reminders

## Shared due dates

After someone saves the first regular tally with a joined customer, the
customer screen can offer **Choose date**. The offer is optional and appears
at most once per customer, with a 24-hour pause between offers for the same
account on that device or browser. An opening balance, a second currency,
a review or a sync on another phone does not trigger it. On mobile a slow
first save has 30 seconds to sync while the screen is open.

Use **Reminders → Both of us** on mobile or **Set reminder** in shared
tallies on the web to schedule a single reminder for a currency. Saving the
tally itself never schedules anything. The chosen time is an instant shared
by both parties and displayed in each user's local time. Authorized writers
can change the time. Either side with tally permissions can remove it, including
the receiving side of a one-way account. A stale edit requires a fresh read.

The server stores one schedule per currency leg, anchored to an outstanding
tally. At the due time the tally must be recorded or accepted and the balance
must still be owed in the same direction. A pending repayment that covers
the balance suppresses delivery. A payoff followed by a new debt does not
carry the old reminder forward. Disputed or cancelled tallies, closed links,
settled periods and revoked scheduling permissions also suppress delivery.
Each leg can send at most one reminder per 24 hours.

The worker writes a **shared_due** inbox notice for each side and queues
eligible phone alerts. Each recipient's reminder preferences and quiet hours
apply. The notice opens the shared tally and contains no amount or note.
Schedule management needs an internet connection and backend migration
`109_tab_due_reminders.sql`. Deploy the updated service before the clients.

## Personal customer reminders

A reminder is a private task to contact a customer. It never sends a WhatsApp
message or changes a tally. Any member who can read the customer may set their
own reminder; it does not require permission to edit the shared kaata.

### Interface

The customer menu opens **Reminders**, where the user chooses one date, a daily
time, any selected weekdays, or a monthly date and time. Monthly intervals are
one, two, three, six or twelve months. The notification inbox has a quiet shortcut to
the reminder overview, with a count of due tasks. Customer-specific controls stay
on their own screen rather than adding a permanent toolbar to the ledger.

A due reminder remains outstanding until the user explicitly taps **Mark done**.
Opening its notification, viewing the customer, or opening WhatsApp does not
complete it. Completion disables a one-off reminder or advances the next daily
weekly, selected-weekday or monthly occurrence. Missed recurring occurrences become one outstanding task,
not a list of duplicated tasks. Native recurring notices can recur while that
task remains outstanding.

Monthly schedules explicitly use the **Gregorian calendar**, regardless of the
ledger's chosen display calendar. The selected month fixes the repeating phase:
every two months anchored in November means November, January, March, May, July
and September each year. It is a repeating day/month pattern, not a deferred
first-start date; the editor shows the actual next occurrence. The chosen clock
time follows the phone's civil timezone and daylight-saving changes.

Monthly days are **1–28**. Days 29–31 and “last day of the month” are not offered
because native repeating triggers behave differently on short months. The editor
states the calendar and range, and blocks saving an out-of-range date. This keeps
the due task and Android/iOS notices on the same predictable date without relying
on the app to refill a queue. One-off dates retain the ledger's chosen display
calendar and accept any valid future day. In Shamsi or Qamari they are picked on
a month grid of that calendar (`components/CalendarDayPicker.tsx`, the tally
date filter's helpers and look), because the phone's date picker only offers
Gregorian months; Gregorian keeps the native picker. Repeating on Shamsi or
Qamari months, every other week and days 29–31 would need one-shot triggers the
app refills (and the iOS 64-notice budget); that is an open product decision.

### Privacy and delivery

Mobile migration 036 stores reminders separately from signed ledger events. They
belong to the current account and this physical phone. Signed-out reminders have
a local owner scope. There is no cloud or mesh sharing, and signing in does not
silently transfer signed-out reminders to an account.

The physical-device key is kept in SecureStore, outside Android backups and with
iOS `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Copying SQLite to another phone cannot
activate the original phone's tasks. A local database recovery on the same phone
keeps the key. Sign-out, account changes, removed customers and revoked kaata
access remove the corresponding tasks from the visible list and cancel their
native notices. Tasks are retained privately in local storage until deleted or
the app's local data is reset. A sign-out stays in effect across relaunches:
every launch primes the account id from `app_meta.account_id`, which a sign-out
keeps, so sign-out and an expired session also set `app_meta.session_ended`,
and every sign-in clears it (`getSessionAccountIdSync`). Without it, a relaunch
brought a signed-out account's reminders back.

Save asks for notification permission explicitly. If permission is unavailable
or denied, the reminder still appears in-app; launch and resume never prompt.
There is a limit of 40 active reminders per owner and phone, and 56 native
notification requests. A one-off, daily, weekly or every-month reminder uses one
request; selected weekdays use one per selected day. An interval of two, three,
six or twelve months uses six, four, two or one repeating yearly requests,
respectively. These are persistent native recurrences; reopening Kaata is not
required to refill future dates. Saves and edits reject a plan that exceeds the
request budget, with a visible message, rather than leaving some active reminders
without notices. Editing replaces its own slots; re-enabling an old reminder
rechecks both limits. Undo after a deletion is the same: the reminder comes back
with the day it had, unless one of the limits is full by then. Eight iOS
pending-request slots remain available for other features. On Android, the month plans use Expo's monthly/yearly triggers; on iOS
they use repeating ISO-calendar triggers so a non-Gregorian system calendar
cannot reinterpret the chosen month/day. Scheduled and delivered
notifications name the customer to notify (Matee, 2026-10-12: several due
reminders looked identical; shared-account alerts already show names), and
carry only opaque reminder IDs in their data, with no amount or account
credential. A language switch or a rename rewrites pending alerts; a notice
already in the tray is left as it is. Reminders alert while Kaata is open too,
the bell in the bottom bar counts due reminders, and the reminder screens show a notice with
an Open settings action while notifications are off. A tap resolves the ID
against current private storage and rechecks access before navigation.

All recurring times follow the device's local clock and timezone. An already
due task remains due after a timezone change. Native scheduling follows platform
delivery rules; Android delivery does not request exact-alarm permission. Expo Go
retains the in-app task list but does not schedule these native notices.

### Checks and remaining device QA

The four reminder selftest suites cover civil-time recurrence in Kabul and New
York, the actual SQLite migration and access queries, account/device boundaries,
month phase/year boundaries, multiple weekdays, schedule-slot budgets,
completion and edit races, permission handling, native schedule/tray cleanup,
opaque notification navigation, actual screens and picker lifecycle. They use
synthetic data and controlled native boundaries.

Signed Android/iOS testing is still required for notification permission,
background delivery, timezone changes, native date/time pickers, notification
taps and English/Dari layouts. Signed binaries are available in TestFlight 34 and
Play internal 54; those deliveries do not complete the physical-device checks.

The schedule JSON adds new kinds without altering migration 036 or rewriting
existing reminders. Existing once/daily/weekly JSON remains valid. As personal
phone state, reminders are not projected through backend or shared-ledger events.
Downgrading to an older app cannot read the new monthly/selected-weekday kinds;
use the updated app on a phone where those schedules were created.
