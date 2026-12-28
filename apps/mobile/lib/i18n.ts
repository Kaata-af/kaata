import { getLocales } from "expo-localization";
import { getAppMeta } from "./db";

// Flat translation tables for English, Dari and Pashto. Locale preferences are
// loaded before the first app frame, while static lookups remain available on
// recovery screens even if the preference database cannot open.
//
// Layout direction is controlled by lib/direction.ts; bundled Vazirmatn fonts
// support all three languages. Outgoing messages can use a separate language
// through tIn(), without changing the active UI language.

// Source-of-truth English strings. All other locales must use the same keys.
const en = {
  "backups.title": "Backups",
  "backups.menuHint": "Kaata Cloud and your personal copies",
  "backups.cloud": "Kaata Cloud",
  "backups.cloudHint":
    "Your signed-in Kaatas sync automatically. Each date below shows the last confirmed sync from this phone.",
  "backups.cloudSignedOut":
    "In Ninja mode, your data stays on this phone unless you turn on a personal backup below. Sign in to use Kaata Cloud.",
  "backups.lastUpload": "Last confirmed sync: {when}",
  "backups.neverUploaded": "No confirmed sync from this phone yet",
  "backups.kaataName": "“{name}”",
  "backups.unsent.in": "In {names}",
  "backups.unsent.onlyIn": "In {names}. Your other Kaatas are safe.",
  "backups.unsent.more": "{name} and {count} more",
  "backups.noKaatas": "No Kaatas to back up yet.",
  "backups.syncNow": "Sync now",
  "backups.cloudUpToDate": "Synced to Kaata Cloud",
  "backups.why.sending": "On the way to Kaata Cloud",
  "backups.why.queued": "The entries are saved on this phone. Kaata keeps trying while it is open.",
  "backups.why.later":
    "Kaata Cloud hasn't taken them yet. The entries are saved on this phone and Kaata tries again by itself.",
  "backups.why.unreachable":
    "Kaata Cloud can't be reached just now. The entries are saved on this phone and Kaata tries again by itself.",
  "backups.why.clock":
    "The clock of this phone is or was ahead. Check the date and time in the phone settings. The entries are saved on this phone.",
  "backups.why.account":
    "These entries were made with another account. Only that account can send them.",
  "backups.why.refused":
    "Kaata Cloud didn't accept some entries. Open this Kaata: they are marked there.",
  "backups.why.declined": "Kaata Cloud didn't accept a change. It is only on this phone.",
  "backups.why.files":
    "The amounts are in Kaata Cloud. A photo, voice note or file is not sent yet.",
  "backups.until": "Everything until {when} is in Kaata Cloud.",
  "backups.sync.sent": "Everything was sent.",
  "backups.sync.offline": "There is no internet. Kaata sends the entries when you're online.",
  "backups.sync.unreachable": "Kaata Cloud didn't answer. Try again a little later.",
  "backups.sync.unchecked": "Nothing is left to send. Kaata couldn't check every Kaata just now.",
  "backups.syncFailed": "Kaata tried just now. Some entries are still not sent.",
  "backups.restoreCloud": "Restore from Kaata Cloud",
  "backups.offline": "Connect to the internet to sync or restore from Kaata Cloud.",
  "backups.readFailed": "Could not read backup status. Try again.",
  "backups.personal": "Personal backups",
  "backups.setup.title": "Set up automatic backup",
  "backups.setup.body":
    "Keep a copy in your own cloud storage so you can restore your records on another phone.",
  "backups.personalHint":
    "Connect Google Drive, iCloud Drive, or both to back up your records automatically.",
  "backups.personalHintAndroid": "Connect Google Drive to back up your records automatically.",
  "backups.personalRestoreHint": "Choose where to restore your personal backup from.",
  "backups.googleDrive": "Google Drive",
  "backups.icloudDrive": "iCloud Drive",
  "backups.automaticOn": "Automatic backup on",
  "backups.automaticPaused": "Automatic backup paused",
  "backups.automaticOff": "Automatic backup off",
  "backups.state.saved": "Saved",
  "backups.state.off": "Off",
  "backups.state.cut": "Not connected",
  "backups.places": "Where your accounts are saved",
  "backups.about": "About backups",
  "backups.manage": "Manage",
  "backups.lastBackup": "Last backup: {when}",
  "backups.backupQueued": "Waiting for iCloud to upload the backup from {when}",
  "backups.noBackupYet": "Waiting for the first backup",
  "backups.autoBackupEmpty": "Automatic backups will start once there's data to back up.",
  "backups.backingUp": "Backing up…",
  "backups.connect": "Connect {destination}",
  "backups.reconnect": "Reconnect {destination}",
  "backups.reconnectHint": "Reconnect to resume automatic backups.",
  "backups.backUpNow": "Back up now",
  "backups.backupSaved": "Backup saved",
  "backups.uploadQueued": "Waiting for upload",
  "backups.ownedScope":
    "Personal backups include the Kaatas you own. Joined Kaatas sync through Kaata Cloud while you have access. Photos, PDFs and voice notes sync separately. Unsent attachments stay on this phone.",
  "backups.coverage": "Kaatas in this backup: {included} included, {skipped} skipped",
  "backups.skippedPending": "Skipped Kaatas had unsynced changes when this backup was made.",
  "backups.noOwnedVaults": "There are no Kaatas you own on this phone to back up.",
  "backups.turnOff": "Turn off automatic backup",
  "backups.restoreLatest": "Restore latest backup",
  "backups.restoreLatestTitle": "Restore from {destination}?",
  "backups.restoreLatestBody":
    "Kaata will look for your latest personal backup in {destination} and restart after restoring it. This requires an empty installation.",
  "backups.saveFile": "Save backup to phone",
  "backups.saveFileHint": "Works without internet. Keep the file private.",
  "backups.savedFile": "Backup saved as {name}",
  "backups.restoreFile": "Restore from a file",
  "backups.restoreFileHint": "Choose a Kaata ZIP backup",
  "backups.readableBackup": "Backups are readable ZIP files. Keep the backup folder private.",
  "backups.providerOffline":
    "Connect to the internet to back up or restore from personal cloud storage.",
  "backups.providerUnavailable": "This backup destination is unavailable.",
  "backups.icloudUnavailable":
    "Sign in to iCloud and turn on iCloud Drive in your iPhone settings.",
  "backups.providerError":
    "Could not complete the backup action. Check your connection and try again.",
  "backups.noRemoteBackup": "No backup was found in {destination} for this Kaata account or mode.",
  "backups.statusUnknown": "Backup status unavailable",
  "backups.restorePersonal": "Restore a personal backup",
  "backups.restoreRestriction":
    "Personal restore requires an empty installation. Signed-in copies need the same Kaata account and an internet connection. Ninja copies can be restored offline in Ninja mode.",
  "backups.restoring": "Backup ready to restore. Restarting Kaata…",
  "backups.restored": "Backup restored",
  "backups.onDevice": "On this phone",
  "backups.localSaved": "Recovery copy: {when}",
  "backups.localNone": "No recovery copy on this phone yet",
  "backups.localHint":
    "Kaata keeps a recovery copy on this phone. It does not protect against losing or resetting the phone.",
  "backups.error.ownership":
    "This phone contains data that cannot be included in a personal backup for this account.",
  "backups.error.ownershipUnavailable":
    "Kaata Cloud couldn’t verify ownership. Try again in a moment.",
  "backups.error.differentAccount":
    "Use the same Kaata account as this backup. A Ninja backup must be restored in Ninja mode.",
  "backups.error.notEmpty":
    "This installation already has data. Personal backups can only be restored into an empty installation.",
  "backups.error.invalid": "This file is not a valid Kaata backup, or it is damaged.",
  "backups.error.empty": "There is no data to back up yet.",
  "backups.error.unsupported":
    "Personal backups are not available in this version of the app. Update Kaata and try again.",
  "backups.error.saveUnavailable":
    "Saving a backup to your phone is available in the installed Kaata app.",
  "backups.error.tooLarge": "This backup is too large to save or restore on this phone.",
  "backups.error.sessionChanged": "Your account changed. Open Backups again before continuing.",
  "backups.error.busy": "Another backup operation is running. Try again in a moment.",
  "backups.error.generic":
    "Could not complete the backup action. Check your file location and try again.",
  "tab.recordingMode.unknown":
    "Refresh this account’s tally settings before making changes. Existing records remain visible.",
  "notificationSettings.syncPending":
    "Some shared-alert changes are waiting to sync. Connect to the internet to apply them.",
  "tab.link.clientUpdate": "Update Kaata to use notification-only tallies.",
  "notificationSettings.title": "Notification settings",
  "notificationSettings.contact.title": "Contact notifications",
  "notificationSettings.description":
    "Default notification settings for all your Kaatas on this phone. You can customize alerts for individual contacts from their pages.",
  "notificationSettings.contact.hint":
    "Applies to this contact in this Kaata, across all currencies.",
  "notificationSettings.useDefaults": "Use app settings",
  "notificationSettings.useDefaults.hint": "Turn off to customize alerts for this contact.",
  "notificationSettings.enabled": "Allow notifications",
  "notificationSettings.enabled.hint":
    "Pauses alerts, not your notification inbox or reminder tasks.",
  "notificationSettings.masterOff":
    "App notifications are paused. Enable them in app notification settings first.",
  "notificationSettings.types": "Notify me about",
  "notificationSettings.tallies": "New tallies",
  "notificationSettings.reviews": "Accept / reject decisions",
  "notificationSettings.cancellations": "Tally removals",
  "notificationSettings.connections": "Linked-account updates",
  "notificationSettings.reminders": "Personal and shared reminders",
  "notificationSettings.delivery": "Alert style",
  "notificationSettings.sound": "Sound",
  "notificationSettings.vibration": "Vibration",
  "notificationSettings.foreground": "Banners while using Kaata",
  "notificationSettings.foreground.hint":
    "Shared updates stay in the inbox even when banners are off.",
  "notificationSettings.reviewActions": "Accept / reject buttons",
  "notificationSettings.reviewActions.hint":
    "Only on approval-required tallies with full previews, so you can see the amount first.",
  "notificationSettings.privacy": "Privacy",
  "notificationSettings.previews": "Notification previews",
  "notificationSettings.preview.full": "Names and amounts",
  "notificationSettings.preview.name": "Names only",
  "notificationSettings.preview.private": "Hide all details",
  "notificationSettings.preview.hint":
    "Controls what appears on your lock screen. Full details stay inside Kaata.",
  "notificationSettings.quietHours": "Quiet hours",
  "notificationSettings.quietHours.hint":
    "Silences alerts during these local hours. Updates still appear in your inbox.",
  "notificationSettings.quiet.start": "From",
  "notificationSettings.quiet.end": "Until",
  "notificationSettings.quiet.allowReminders": "Keep personal reminders on",
  "notificationSettings.quiet.allowReminders.hint":
    "Your personal reminders can still alert you. Shared reminders stay silent.",
  "notificationSettings.quiet.bypass": "Allow during quiet hours",
  "notificationSettings.quiet.invalid": "Start and end times must be different.",
  "notificationSettings.permission": "Phone permission",
  "notificationSettings.permission.granted": "Notifications are allowed on this phone.",
  "notificationSettings.permission.denied": "Notifications are blocked in your phone settings.",
  "notificationSettings.permission.notAsked": "Allow notifications to receive alerts.",
  "notificationSettings.permission.unavailable": "Remote alerts need the installed Kaata app.",
  "notificationSettings.permission.request": "Allow notifications",
  "notificationSettings.permission.settings": "Open phone settings",
  "notificationSettings.saveFailed": "Couldn’t save notification settings. Please try again.",
  "notificationSettings.scopeChanged":
    "This account or Kaata changed. Reopen notification settings.",
  "notificationSettings.reset": "Restore recommended settings",
  "notificationSettings.reset.title": "Restore recommended settings?",
  "notificationSettings.reset.body": "This changes only your alerts on this phone.",
  "notificationSettings.channel.soundVibration": "Sound and vibration",
  "notificationSettings.channel.sound": "Sound only",
  "notificationSettings.channel.vibration": "Vibration only",
  "notificationSettings.channel.silent": "Silent",
  "notificationSettings.alert.private": "You have a new update in Kaata.",
  "notificationSettings.alert.tally": "{name} added a tally.",
  "notificationSettings.alert.review": "{name} reviewed a tally.",
  "notificationSettings.alert.cancellation": "{name} cancelled a tally.",
  "notificationSettings.alert.connection": "A linked account was updated.",
  "tab.notify.detail.recorded": "{name} recorded a tally ({amount}).",
  "tab.recordingMode.label": "Tally recording",
  "tab.recordingMode.notify": "Both can write",
  "tab.recordingMode.notifyHint":
    "Both people can add tallies. They are recorded immediately without approval from the other person.",
  "tab.recordingMode.review": "Require approval",
  "tab.recordingMode.reviewHint":
    "Both people can add tallies. Each tally stays pending until the other person accepts or rejects it.",
  "tab.recordingMode.oneWay": "Notify",
  "tab.recordingMode.oneWayFixed": "Notify",
  "tab.recordingMode.oneWayHint":
    "You add tallies immediately. The other person can only view the account and receive notifications; no approval is needed.",
  "tab.recordingMode.oneWayReadOnly":
    "Only the person who created this link can add tallies. You can view the account and receive notifications.",
  "tab.recordingMode.fixed": "This link uses {mode}. To change it, unlink and create a new link.",
  "tab.status.recorded": "Recorded without approval",
  "export.record.recordedBalance": "Recorded without approval",
  "export.record.recorded": "Recorded without approval",
  "tab.balance.recorded": "Recorded: {amount}",
  "tab.link.serverUpdate": "This feature needs a server update. Please try again later.",
  "tab.group.currencies": "Shared currencies: {currencies}",
  "tab.group.pendingMode":
    "An invitation was started using “{mode}”. Finish with that mode. To use another mode, stop sharing and link again.",
  "tab.group.readyBody":
    "One invitation shares this account in every listed currency. Each currency keeps its own balance.",
  "tab.group.confirm.notifyBody":
    "Share all currencies with {name} in one account. Each currency keeps its own balance. Both of you can record changes without approving each tally.",
  "tab.group.confirm.reviewBody":
    "Share all currencies with {name} in one account. Each currency keeps its own balance. Both of you can add tallies, and the other person reviews each one.",
  "tab.group.confirm.oneWayBody":
    "Share all currencies with {name} in one account. Each currency keeps its own balance. Only you add tallies; the other person views the account and receives notifications.",
  "tab.group.balances": "Balances by currency",
  "tab.group.joinToSee":
    "Join this shared account to see the balances and tallies for each currency.",
  "tab.group.unlinkBody":
    "Stop sharing every currency in this account. Existing tallies and balances stay in both people's history.",
  "tab.group.conflict":
    "This customer already has separate shared accounts. Manage those accounts before creating one shared account for all currencies.",
  "tab.group.currencyHistory":
    "To include this currency's earlier tallies, stop sharing this account and link it again.",
  "tab.group.pending":
    "The shared invitation is still pending. Retry it before changing this contact’s tallies.",
  "tab.group.syncFirst": "Sync this Kaata before linking so all existing tallies are included.",
  "tab.link.confirm.notifyBody":
    "{name} will see this account and receive updates. Tallies are recorded without per-tally approval. The current balance becomes one opening tally when they join.",
  "tab.link.confirm.oneWayBody":
    "Only you can add tallies. {name} can view this account and receive updates without approving each tally. The current balance becomes one opening tally when they join.",
  "tab.invite.notifyMessage":
    "{name} shares Kaata updates with you. Join once to see recorded tallies and receive notifications. You do not need to approve each tally:\n{url}",
  "tab.invite.oneWayMessage":
    "{name} shares a Kaata account with you. Only they can add tallies. Join once to view the account and receive notifications, without approving each tally:\n{url}",
  "selection.start": "Select",
  "selection.contacts": "Select customers",
  "selection.tallies": "Select tallies",
  "selection.count": "{count} selected",
  "selection.all": "Select all",
  "selection.clear": "Deselect all",
  "selection.allResults": "Select all results",
  "selection.clearResults": "Deselect results",
  "selection.close": "Done",
  "selection.hint": "Double tap to select or deselect this item.",
  "selection.removeContactsTitle": "Remove {count} customers from your list?",
  "selection.removeContactsDescription":
    "Their tallies stay, and you can bring them back.",
  "selection.contactsRemoved": "{count} customers are off your list",
  "selection.deleteTalliesTitle": "Delete {count} tallies?",
  "selection.deleteTalliesDescription":
    "The balance changes. You can’t get them back afterwards.",
  "selection.talliesDeleted": "{count} tallies deleted",
  "selection.partialFailure": "{count} items could not be updated. Try again.",
  "selection.remove": "Remove from list",
  "selection.delete": "Delete",
  "selection.empty": "Tap items to select them",
  "selection.summary.transactions": "{count} transactions",
  "selection.summary.transaction": "{count} transaction",
  "selection.summary.transactionsLabel": "Transactions",
  "selection.summary.debt": "Total debt",
  "selection.summary.credit": "Total credit",
  "selection.summary.remaining": "Remaining balance",
  "selection.summary.collect": "Remaining to collect",
  "selection.summary.pay": "Remaining to pay",
  "selection.summary.unavailable": "Some selected account data isn't available on this phone.",
  "inbox.title": "Notifications",
  "inbox.bell": "Notifications, {count} unread",
  "inbox.unread": "Unread",
  "inbox.markAll": "Mark all read",
  "inbox.seeAll": "See all notifications",
  "inbox.empty": "You're all caught up. Shared-account updates will appear here.",
  "inbox.unavailable": "Connect to load your notifications.",
  "inbox.signIn": "Sign in to see your shared-account notifications.",
  "inbox.failed": "Couldn't refresh notifications.",
  "inbox.retry": "Tap to retry.",
  "inbox.openFailed": "Couldn't open this account. Check your connection and access.",
  "tab.notify.detail.new": "{name} added a tally ({amount}). Accept or reject it.",
  "tab.notify.detail.accepted": "Your tally ({amount}) was accepted by {name}.",
  "tab.notify.detail.rejected":
    "Your tally ({amount}) was rejected by {name}. Excluded from the balance.",
  "tab.notify.detail.voided": "{name} deleted a tally ({amount}).",
  // Onboarding
  "onboarding.subtitle": "A personal ledger between you and the people you trust.",
  "onboarding.name.label": "Your name",
  "onboarding.name.placeholder": "Sultan",
  "onboarding.lastName.label": "Last name",
  "onboarding.lastName.placeholder": "Ahmadi",
  "onboarding.phone.label": "Phone number",
  "onboarding.phone.required": "Phone number is required",
  "onboarding.phone.hint": "Helps your team find you when linking devices.",
  "onboarding.continue": "Continue",
  "onboarding.nameRequired": "Name required",
  // Fallback display name for a self identity reconstructed during cloud restore
  // when neither the Google name nor the restored owner name is available (rare).
  "recovery.selfPlaceholderName": "You",

  // Onboarding step 1 — language picker. Only shown when device locale
  // isn't already Persian/Dari.
  "onboardingLanguage.title": "Choose your language",
  "onboardingLanguage.subtitle":
    "Choose the language you prefer. You can change it later in Account.",

  // Sign-in follows language/calendar; profile and kaata creation come next.
  "onboardingMode.title": "Get started with Kaata",
  "onboardingMode.subtitle": "Choose how to save and access your accounts.",
  // The two offers are explained ONCE each, above their buttons — the backup
  // sentence used to be duplicated on the Google and Apple cards.
  "onboardingMode.account.label": "With an account",
  "onboardingMode.account.body":
    "Your accounts are also kept in Kaata Cloud. If this phone is lost or breaks, sign in on another one and they come back. People can find your account; you can turn this off in Account settings.",
  "onboardingMode.google.title": "Sign in with Google",
  "onboardingMode.apple.title": "Sign in with Apple",
  "onboardingMode.offline.label": "Ninja mode",
  "onboardingMode.offline.body":
    "No account needed. Your records stay on this phone by default, and you stay out of people search.",
  "onboardingMode.offline.title": "Continue in ninja mode",
  "onboardingMode.offline.warning":
    "If you lose this phone, you'll need a backup to recover your records. You can choose a personal backup after setting up your kaata.",
  // Sign-in failures now name the leg that broke and carry a short code
  // (e.g. "server 503", "timeout") the user can read out for support.
  "onboardingMode.signInFailed": "Sign-in didn't work. Try again.",
  "onboardingMode.signInFailed.network":
    "Sign-in couldn't reach Kaata. Check your internet and try again.",
  "onboardingMode.signInFailed.playServices":
    "This phone needs a newer Google Play Services to sign in. Update it in the Play Store, or continue without an account.",
  "onboardingMode.expoGoHint":
    "Sign-in works on the real app; for now you can continue in ninja mode.",
  "onboardingMode.back": "Back",
  // Kaata's own accounts: email + password (docs/kaata-accounts.md §7,
  // components/EmailAuthFlow.tsx). Play's review instructions quote
  // "Continue with email" word for word: change both together.
  "onboardingMode.email.title": "Continue with email",
  "auth.email.signIn.title": "Sign in with email",
  "auth.email.signIn.subtitle": "Use the email or username and the password of your Kaata account.",
  "auth.email.identifier": "Email or username",
  "auth.email.password": "Password",
  "auth.email.signIn.submit": "Sign in",
  "auth.email.forgot": "Forgot password?",
  "auth.email.toSignUp": "Create an account",
  "auth.email.toSignIn": "Already have an account? Sign in",
  "auth.email.signUp.title": "Create a Kaata account",
  "auth.email.signUp.subtitle": "We'll email you a 6-digit code to confirm the address.",
  "auth.email.email": "Email",
  "auth.email.newPassword": "Kaata password",
  "auth.email.newPassword.helper": "Use this password only for Kaata.",
  "auth.email.sendCode": "Send code",
  "auth.email.gmail": "Continue with Google: no password needed",
  "auth.email.providerHint": "Joined with Google or Apple? Use that button.",
  "auth.email.recovery.providerHint": "If you joined with one of these, use it to sign in.",
  "auth.email.code.title": "Check your email",
  "auth.email.code.sent":
    "We sent a 6-digit code to {email}. If this address already has a Kaata account, the email says how to sign in instead.",
  "auth.email.code.label": "6-digit code",
  "auth.email.code.spam": "Nothing after a minute? Check your Spam folder.",
  "auth.email.code.resend": "Send a new code",
  "auth.email.code.resendIn": "Send a new code in {time}",
  "auth.email.code.resent": "A new code is on its way.",
  "auth.email.code.changeEmail": "Change email",
  "auth.email.code.passwordAgain": "Type the Kaata password you chose again.",
  "auth.email.code.submit": "Create account",
  "auth.email.forgot.title": "Reset your password",
  "auth.email.forgot.subtitle":
    "Enter the email you sign in with. If it has a Kaata password, we'll send a code to reset it.",
  "auth.email.backToSignIn": "Back to sign in",
  "auth.email.reset.title": "Choose a new password",
  "auth.email.reset.sent":
    "If {email} has a Kaata password, we sent it a 6-digit code. Enter the code and a new password.",
  "auth.email.reset.newPassword": "New password",
  "auth.email.reset.submit": "Save and sign in",
  "auth.email.required": "Enter your email address.",
  "auth.email.identifierRequired": "Enter your email or username.",
  "auth.email.passwordRequired": "Enter your password.",
  "auth.email.codeRequired": "Enter the 6-digit code from the email.",
  "auth.password.show": "Show password",
  "auth.password.hide": "Hide password",
  // Every refusal of docs/kaata-accounts.md §6, as lib/account-rules.ts words it.
  "auth.error.email.format": "Enter a valid email address, like name@example.com.",
  "auth.error.email.relay":
    "Apple's hidden relay address can't be used here. Enter your own email address.",
  "auth.error.email.disposable":
    "Temporary email addresses can't be used. Enter an address you'll keep.",
  "auth.error.email.required": "Enter an email address to sign in with.",
  "auth.error.email.inUse": "Another Kaata account uses this email. Enter a different address.",
  "auth.error.password.too_short": "Use at least 8 characters.",
  "auth.error.password.too_long": "Use 128 characters or fewer.",
  "auth.error.password.whitespace": "Remove the space at the start or end of the password.",
  "auth.error.password.digits": "Add a word or use at least 12 digits.",
  "auth.error.password.common": "That password is too common. Try several unrelated words.",
  "auth.error.password.personal": "Leave out your email, username and phone number.",
  "auth.error.password.pattern": "Avoid repeated characters or sequences like 123456.",
  "auth.error.password.weak": "Choose a stronger password.",
  "auth.error.code.invalid":
    "That code isn't right or has expired. Use the newest email, or send a new code.",
  "auth.error.accountExists": "There's already a Kaata account for this email. Sign in instead.",
  "auth.error.invalidCredentials": "That email, username or password isn't right.",
  "auth.error.wrongPassword": "Your current password isn't right.",
  "auth.error.noPassword": "This account doesn't have a Kaata password yet.",
  "auth.error.passwordExists": "This account already has a Kaata password.",
  "auth.error.username.format":
    "Use 3 to 30 lowercase letters, numbers, _ or ., starting with a letter.",
  "auth.error.username.reserved": "That username isn't available. Choose another.",
  "auth.error.username.taken": "That username is taken. Choose another.",
  "auth.error.name.invalid": "Your name must be 2 to 60 characters.",
  "auth.error.name.provider": "Your name comes from Google or Apple.",
  "auth.error.tooManyAttempts": "Too many tries. Wait a few minutes, then try again.",
  "auth.error.tooManyAttempts.wait": "Too many tries. Try again in {time}.",
  "auth.error.tooManyEmails": "Too many requests for this email. Wait a while, then try again.",
  "auth.error.tooManyEmails.wait": "Too many requests for this email. Try again in {time}.",
  "auth.error.rateLimited": "Too many tries. Wait a few minutes, then try again.",
  "auth.error.rateLimited.wait": "Too many tries. Try again in {time}.",
  "auth.error.emailUnavailable":
    "Email codes can't be sent right now. Use Google or Apple, or try again later.",
  "auth.error.busy": "Kaata is busy. Try again in a moment.",
  "auth.error.accountDisabled": "This account has been disabled.",
  "auth.error.accountDeletionExpired":
    "The 30-day recovery period has ended. This account is being permanently deleted.",
  "auth.error.sessionExpired": "You've been signed out. Sign in again, then try once more.",
  "auth.error.emailFixed": "Your password must use your account's email address.",
  "auth.error.providerSessionRequired": "Sign in with Google or Apple to remove the password.",
  "auth.error.tokenExpired": "Sign-in took too long. Please sign in again.",
  "auth.error.secureConnection":
    "Your phone couldn't make a secure connection to Kaata. Check its date and time. If this continues, contact support. Your saved records are still on this phone.",
  "auth.error.networkConnection":
    "Couldn't connect to Kaata. Try switching between Wi-Fi and mobile data, then try again. Your saved records are still on this phone.",
  "auth.error.privateDns":
    "Your phone couldn't find Kaata while using Private DNS. Check your Private DNS settings or try another network. Your saved records are still on this phone.",
  "auth.error.vpnConnection":
    "Your phone couldn't find Kaata while a VPN was connected. Check your VPN connection or try another network. Your saved records are still on this phone.",
  "auth.error.networkAccess":
    "This network couldn't reach Kaata. If Wi-Fi needs a sign-in, complete it first, or try mobile data. Your saved records are still on this phone.",
  "auth.error.googleNetwork":
    "Google couldn't connect for sign-in. Try another network, or choose Continue with email.",
  "auth.error.appleUnavailable":
    "Apple sign-in is unavailable right now. Please choose another sign-in option.",
  "auth.wait.seconds": "{n} seconds",
  "auth.wait.minute": "1 minute",
  "auth.wait.minutes": "{n} minutes",
  "auth.wait.hour": "1 hour",
  "auth.wait.hours": "{n} hours",

  // Onboarding profile (last step before the tour)
  // Was "Almost done" — mistimed once the kaata step landed after this
  // screen, and it described progress instead of saying what the screen IS.
  "onboardingProfile.title": "Your profile",
  "onboardingProfile.subtitle": "Help the people you share accounts with recognize you.",
  "onboardingProfile.signedInHint": "Signed in as {email}",
  "onboardingProfile.continue": "Continue",
  "onboardingProfile.nameRequired": "Please enter your name",
  "onboardingProfile.shopRequired": "Please name your Kaata",
  "onboardingProfile.joinExisting": "I'll join an existing kaata instead",

  "onboardingKaata.title": "How will you use Kaata?",
  "onboardingKaata.subtitle": "We’ll set up your bottom tabs. You can change them in Profile.",
  "kaataUse.setting": "Bottom tabs",
  "kaataUse.description": "Choose a layout for all your kaatas. Your records stay the same.",
  "kaataUse.personal": "Personal use",
  "kaataUse.personal.hint": "Keep track of balances and daily expenses.",
  "kaataUse.hawala": "Hawala",
  "kaataUse.hawala.hint": "Record hawalas and share slips.",
  "kaataUse.inventory": "Inventory",
  "kaataUse.inventory.hint": "Manage stock and sales with Kaata Gold.",
  "onboardingKaata.name.label": "Business or store name",
  "onboardingKaata.name.placeholder": "Ahmad Grocery Store",
  "onboardingKaata.name.exchange": "Ahmad Exchange",
  "onboardingKaata.name.required": "Enter your business or store name",
  "onboardingKaata.submit": "Create my kaata",

  // Quiet confirmation after the first kaata is created, with one next step.
  "onboardingSuccess.title": "Your kaata is ready",
  "onboardingSuccess.body":
    "Add a person, then record what you give or receive. Kaata keeps the balance for you.",
  "onboardingSuccess.ledgerLabel": "Your kaata",
  "onboardingSuccess.cta": "Open my kaata",
  "welcomeBanner.title": "Welcome to Kaata",
  "welcomeBanner.addCustomer": "To get started, tap “Search or add”, then “New customer”.",
  "welcomeBanner.openCustomer": "Tap a customer to see their account.",
  "welcomeBanner.emptyReadOnly": "This Kaata has no customers yet.",

  // Permanent guide screen (app/guide.tsx), linked from the settings sheet.
  "guide.title": "How to use Kaata",
  "guide.watch": "Watch on YouTube",
  "guide.videoError": "Couldn’t open the video. Copy this link and paste it into your browser.",
  "guide.gettingStarted": "Getting started",
  "guide.navigation.title": "Tabs and notifications",
  "guide.navigation.body":
    "Use the bottom bar to switch between Home, Daybook, Inventory and Dashboard. Some tabs depend on your access. Tap Profile at the bottom right for settings. Tap the bell at the top of Home for notifications.",
  "guide.add.title": "Add a customer",
  "guide.add.body":
    "On Home, tap “Search or add” at the bottom right. Choose a phone contact or tap “New customer” to enter a name. Tap the add button to open the account. You can add a phone number later.",
  "guide.entry.title": "Record what you gave or received",
  "guide.entry.body":
    "Tap a customer on Home. Choose “I gave” for money or goods you give them, or “I received” when they pay you. Enter the amount, check the currency and tap “Save”. On Home, “To collect” shows what customers owe you. “To pay” shows what you owe them.",
  "guide.search.title": "Find and filter customers",
  "guide.search.body":
    "On Home, tap “Search or add”. If you have read-only access, tap “Search”. Enter a name or phone number. Tap the sliders beside the search field to sort or filter the list. Your choices also apply on Home. “All Kaatas” lets you search your books for free. Each Kaata keeps its own customer balances.",
  "guide.switch.title": "Switch or add a Kaata",
  "guide.switch.body":
    "Each Kaata is a separate ledger with its own customers and balances. Tap the Kaata name at the top of Home. Choose another Kaata or tap “Add a Kaata” to start a new one.",
  "guide.business": "Bills, cash, inventory and reports",
  "guide.bill.title": "Create a bill",
  "guide.bill.body":
    "In Daybook, open “Bill book” and tap “New bill” at the bottom right. Enter items, prices and the amount paid. With Gold, “Add from inventory” deducts stock when you save. For a partial payment, use “Select account” to choose a private customer account. Tap “Save bill” to post the unpaid balance. You can then print or share the bill.",
  "guide.cash.title": "Count cash at the end of the day",
  "guide.cash.body":
    "In Daybook, open “Cash book” and choose the day and currency. Tap “Set opening cash” to enter the starting amount. Use “Cash in” and “Cash out” during the day. Cash payments on bills already count. Tap “Count cash” and enter what’s in the drawer to see any difference. If Daybook is missing, ask the owner for access.",
  "guide.inventory.title": "Explore inventory and add products",
  "guide.inventory.body":
    "Explore “Sample inventory” for free. Tap the stock value to see what’s on hand at cost. With Kaata Gold and edit access, tap “Add product” and enter a name, unit and opening stock. You can scan a barcode for the product code. With Daybook access, open a product to buy or sell it. Choose “New bill” for a customer sale or partial payment.",
  "guide.dashboard.title": "Read the dashboard",
  "guide.dashboard.body":
    "Open Dashboard and choose a currency and time period to compare sales and costs. Customer balances show what’s owed today. Reports for a single Kaata are free. With Kaata Gold, select “All Kaatas” to see combined totals.",

  // Onboarding restore (inserted between auth and profile when the
  // backend has existing ledger state for the signed-in account).
  "onboardingRestore.title": "Welcome back",
  "onboardingRestore.checking": "Finding your kaatas",
  "onboardingRestore.checkingHint": "Checking your account for saved data.",
  // M5 multi-vault recovery: the count of non-archived vaults the account
  // belongs to. {count} is always >= 1 on this screen.
  "onboardingRestore.subtitleVaults": "Kaatas saved to your account: {count}",
  "onboardingRestore.restore.title": "Restore from cloud",
  "onboardingRestore.restore.bodyVaults":
    "Bring your people, transactions, and kaatas back to this phone.",
  "onboardingRestore.fresh.title": "Start fresh",
  "onboardingRestore.fresh.body":
    "Create a new kaata instead. Your saved kaatas stay in the cloud.",
  "onboardingRestore.fresh.confirmTitle": "Start with a clean ledger?",
  "onboardingRestore.fresh.confirmBody":
    "Your backed-up kaatas stay safe in the cloud, but they won't be restored to this phone now. You can sign in again later to restore them.",
  "onboardingRestore.restoring": "Restoring your kaata…",
  "onboardingRestore.tryAgain": "Try again",
  "onboardingRestore.startFresh": "Start fresh",
  "onboardingRestore.resumeTitle": "Your kaata is on its way",
  "onboardingRestore.resumeBody": "It goes on by itself when there's internet.",
  "onboardingRestore.errorTitle": "Couldn't restore",
  "onboardingRestore.errorSessionExpired": "Your sign-in expired. Sign in again to restore.",
  "onboardingRestore.signInAgain": "Sign in again",
  "onboardingRestore.errorTimeout": "Network was too slow. Try again on a better connection.",
  "onboardingRestore.errorGeneric": "Something went wrong. Try again.",

  // First-time guided tour was deprecated — keys removed. See
  // docs/tour-redesign.md for the postmortem + the recommended
  // approach for a future attempt.

  // Profile menu — only keys referenced by ProfileSettingsSheet remain.
  // The signedInAs/notSignedIn/account/accountHint keys belonged to the
  // killed /account screen (Phase 7 D-ACCOUNT-PAGE-ROLE) and were dropped.
  // The preferences row was folded into /vault/settings (Manage this Kaata).

  // "Different account on this phone?" (docs/kaata-accounts.md §7): the server
  // asks for every provider, Google, Apple and email alike, so the words name
  // none. {oldEmail} and {newEmail} arrive LTR-isolated.
  "account.differentAccount.title": "Different account on this phone",
  "account.differentAccount.body":
    "This phone is linked to {oldEmail}. You're signing in to {newEmail}. What do you want to do?",
  "account.differentAccount.keep": "Switch, keep my data",
  "account.differentAccount.wipe": "Switch, start fresh",
  "account.differentAccount.cancel": "Cancel",

  // Preferences screen — section-by-section copy. Phase 7 D-PREFERENCES-PAGE
  // expanded the surface to include placeholders for Appearance + Notifications
  // (both disabled pending Phase 8+ work).
  "preferences.title": "Preferences",
  "preferences.currency.section": "Currency",
  "preferences.currency.defaultHint": "Used for new Kaatas. Each Kaata can override.",
  "preferences.region.section": "Region",
  "preferences.country.label": "Default country",
  "preferences.country.hint":
    "The country picker on new contacts starts here. Doesn't change any existing phone numbers.",
  "preferences.country.changed": "Default country updated.",
  "preferences.appearance.section": "Appearance",
  "preferences.appearance.theme": "Theme",
  "preferences.appearance.themeHint": "Light, dark, or follow the system.",
  "preferences.notifications.section": "Notifications",
  "preferences.notifications.reminders": "Reminders",
  "preferences.notifications.remindersHint": "Get pinged about unpaid balances.",
  "preferences.comingSoon": "Coming soon",
  "preferences.diagnostics.section": "Diagnostics",
  "preferences.diagnostics.row": "App health",
  "preferences.diagnostics.rowHint": "Memory + crash info. Screenshot if asked.",

  // (Phase 5 mesh "Shop Mode" copy lives under the menu.sync.shopMode.*
  // namespace — the hamburger menu is the only surface. The earlier
  // settings.shopMode.* block was a pre-redesign draft and has been removed.)

  // Home
  "home.findAdd": "Search or add",
  "home.findAdd.accessibility": "Search or add customers",
  "home.newCustomer": "New customer",
  "home.tab.collect": "To collect",
  "home.tab.pay": "To pay",
  "home.total.label.collect": "To collect",
  "home.total.net": "Net balance",
  "home.total.net.collect": "They owe you",
  "home.total.net.pay": "You owe them",
  "home.total.label.pay": "To pay",
  "home.total.nextCurrency": "Next currency",
  "home.total.allCurrencies": "All currencies",
  "home.total.previousCurrency": "Previous currency",
  "home.total.pending":
    "Shared accounts are still downloading. Totals will appear when they're ready.",
  "home.empty.title": "No customers yet",
  "home.empty.subtitle": "Add a customer to start keeping tallies.",
  "home.empty.collect.title": "Nothing to collect yet",
  "home.empty.collect.subtitle":
    "Tap the button at the bottom right to add a tally for someone you keep accounts with — one per customer.",
  "home.empty.pay.title": "You owe no one yet",
  "home.empty.pay.subtitle":
    "When you take goods or borrow money, log it from that person's page and they'll appear here.",
  "home.from.someone": "from {count} person",
  "home.from.many": "from {count} people",

  // Person detail
  "common.more": "more",
  "person.action.iGave": "I gave",
  "person.action.iReceived": "I received",
  "person.balance.theyOwe": "THEY OWE YOU",
  "person.balance.youOwe": "YOU OWE THEM",
  "person.balance.settled": "SETTLED",
  // Zero balance the shopkeeper never ruled off (or a chapter that stopped
  // adding up after a sync) — the chip slot stays labeled instead of blank.
  "person.balance.notSettled": "NOT SETTLED",
  "person.empty.title": "No tallies yet",
  "person.empty.subtitle":
    "You can find this customer in Search. Add the first tally with “I gave” or “I received” to see them on Home.",
  // Settle-up ("rule off the account", 2026-07-27). The ruled-line row only
  // appears at balance zero with an open chapter; history collapses behind
  // one quiet row. Nothing is ever deleted.
  "person.settle.row": "Settle this account",
  "person.settle.confirm.title": "Settle up?",
  "person.settle.confirm.body":
    "Draws a line under this account with {name}. The tallies stay in your book as settled history, and the next tally starts a fresh page.",
  "person.settle.confirm.cta": "Draw the line",
  "person.settle.done": "Account settled. Fresh page.",
  "person.settle.visibility.title": "Account settled",
  "person.settle.visibility.description": "Keep this account in the settled list? If you hide it, you can still find it in search.",
  "person.settle.visibility.keep": "Keep in settled list",
  "person.settle.visibility.hide": "Hide from settled list",
  "person.settle.visibility.show": "Show in settled list",
  "person.settle.visibility.failed": "Couldn't update the settled list. Try again.",
  "person.settle.failed": "Couldn't settle. Try again.",
  "person.settle.notZero": "Balance must be zero to settle.",
  "person.hawalaUnsent":
    "A hawala with this customer isn't sent yet. Open Hawala to send or remove it.",
  "home.safety.safe": "Your accounts are safe",
  "home.safety.saving": "Saving…",
  "home.safety.offline": "Saved on this phone",
  "home.safety.slow": "Some entries not sent yet",
  "home.safety.signedOut": "You're signed out",
  "home.safety.phone": "Only on this phone",
  "home.safety.copyLater": "New entries copied later",
  "home.safety.copyStopped": "New entries not copied",
  "home.safety.unknown": "Couldn't check just now",
  "home.safety.inCloud": "In Kaata Cloud",
  "home.safety.inCloudAndCopy": "In Kaata Cloud, copy in {drives}",
  "home.safety.inDrives": "In {drives}",
  "home.safety.both": "{first} and {second}",
  "home.safety.thenDrives": "{where}, later in {drives}",
  "home.safety.laterInDrives": "Later in {drives}",
  "home.safety.rest": "The rest is in {drives}, {when}",
  "home.safety.whenOnline": "Goes to Kaata Cloud when you're online",
  "home.safety.notInCloud": "Only on this phone",
  "home.safety.driveCut": "{drive} disconnected",
  "home.safety.driveOld": "{drive} isn't updating",
  "home.safety.newStay": "New entries stay here",
  "home.safety.noCopy": "No copy elsewhere yet",
  "home.safety.again": "Kaata tries again",
  "home.safety.connect": "Connect",
  "home.safety.look": "See why",
  "home.safety.signIn": "Sign in",
  "home.safety.backUp": "Back up",
  "home.safety.opens": "Opens Backups",
  "home.lostHawalas.title": "Hawalas that weren't accepted",
  "home.lostHawalas.body":
    "You no longer have access to this kaata's Daybook. These hawalas don't count in any balance. Give the owner their details before you remove them.",
  "person.history.show": "{count} settled account(s) · view all",
  "person.history.hide": "Show current account only",
  "home.pinCustomer": "Pin to top",
  "home.unpinCustomer": "Unpin",
  "home.customerPinned": "Pinned",
  "home.customerUnpinned": "Unpinned",
  "home.customerActions": "Customer options",
  "home.settled.show": "See settled accounts",
  "home.settled.hide": "Hide settled accounts",
  "home.settled.count": "Settled accounts: {count}",
  "home.settled.searchHidden": "Search by name or phone to find hidden accounts.",
  "person.history.seeSettled": "See settled tallies",
  "person.history.hideSettled": "Hide settled tallies",
  "person.history.settledCount": "Settled tallies: {count}",
  // Dated ruled-off line between chapters in the full-history view. {date}
  // is Solar Hijri with Afghan month names for fa, Gregorian for en.
  "person.history.settledOn": "Settled · {date}",
  // Closed-period guard: mutations refused inside ruled-off chapters. Fix
  // an old entry the accountant's way — a correcting entry on the open page.
  "entry.settledLocked":
    "This account was settled. To correct it, record a new tally.",
  "entry.hawalaLocked": "This came from a hawala. Open the hawala to change it.",
  "person.freshChapter.title": "All settled",
  "person.freshChapter.subtitle": "A fresh page. Your history together is kept below.",
  "person.ping.button": "WhatsApp message",
  "person.ping.hint": "Review and edit the balance message for {name}.",
  "person.ping.preparing": "Preparing your reminder…",
  "person.ping.opening": "Opening WhatsApp…",
  "person.search.placeholder": "Search notes or amounts",
  "person.search.clear": "Clear search",
  "person.date.title": "Filter by date",
  "person.date.all": "All dates",
  "person.date.today": "Today",
  "person.date.last7": "Last 7 days",
  "person.date.last30": "Last 30 days",
  "person.date.month": "This month",
  "person.date.custom": "Custom range",
  "person.date.pickStart": "Choose a start date",
  "person.date.pickEnd": "Choose an end date, or tap the same day again for one day",
  "person.date.rangeReady": "Tap a date to start a new range",
  "person.date.chooseRange": "Choose two dates for the range",
  "person.date.startTime": "Start time",
  "person.date.endTime": "End time",
  "person.date.invalidTimes": "Choose valid times with the end at or after the start.",
  "person.date.timeUnavailable": "Couldn't open the time picker. Try again.",
  "person.date.apply": "Apply range",
  "person.date.clear": "Clear date filter",
  "person.date.active": "Date filter: {range}",
  "person.date.previousMonth": "Previous month",
  "person.date.nextMonth": "Next month",
  "person.date.type": "Type a date",
  "person.date.typeAll": "Write all 8 numbers, like {example}.",
  "person.date.typeInvalid": "There is no such date. Write it like {example}.",
  "person.date.typeOutside": "This date can't be chosen here.",
  "person.date.typeFinish": "Finish the date first, or tap a day.",
  "person.date.weekday.0": "Su",
  "person.date.weekday.1": "Mo",
  "person.date.weekday.2": "Tu",
  "person.date.weekday.3": "We",
  "person.date.weekday.4": "Th",
  "person.date.weekday.5": "Fr",
  "person.date.weekday.6": "Sa",
  "customers.listOptions": "Sort & filter",
  "customers.search": "Search customers",
  "search.openHint": "Opens search and filters with matching results.",
  "search.filters": "Filters",
  "search.showResults": "Show results",
  "search.clearQuery": "Clear search",
  "search.signInAgain": "Sign in again to search all your Kaatas",
  "search.clearAll": "Clear all filters",
  "customers.search.clear": "Clear customer search",
  "customers.search.title": "Search results",
  "customers.search.result": "1 matching customer",
  "customers.search.results": "{count} matching customers",
  "customers.filteredCount.one": "{count} customer",
  "customers.filteredCount.other": "{count} customers",
  "customers.noResults": "No matching customers",
  "customers.noTallies": "No tallies yet",
  "customers.balanceFilter": "Balances",
  "customers.balanceFilter.all": "All customers",
  "customers.balanceFilter.collect": "To collect only",
  "customers.balanceFilter.pay": "To pay only",
  "customers.balanceFilter.help":
    "Matches any selected currency. A customer with different currency balances can appear in both filters.",
  "customers.balanceFilter.clear": "Clear balance filter",
  "customers.currencyFilter": "Currency",
  "customers.currencyFilter.all": "All currencies",
  "customers.currencyFilter.clear": "Clear currency filter",
  "customers.sort.selectCurrencyHelp": "Select just one currency above to sort by amount.",
  "customers.sort": "Sort customers",
  "customers.sort.multiCurrencyHelp":
    "Amount sorting is available when balances use a single currency.",
  "customers.sort.outstanding_name": "Balances first · A–Z",
  "customers.sort.recent": "Recent activity",
  "customers.sort.name_asc": "Name · A–Z",
  "customers.sort.name_desc": "Name · Z–A",
  "customers.sort.amount_desc": "Amount · largest first",
  "customers.sort.amount_asc": "Amount · smallest first",
  "customers.sort.date_asc": "Last tally · oldest first",
  "customers.filtered": "{direction}: {shown} of {total} customers · {amount} of the total above",
  "groups.filter": "Groups",
  "groups.filterHelp": "Choose groups to show customers in any of them.",
  "groups.all": "All customers",
  "groups.ungrouped": "Ungrouped",
  "groups.none": "No group",
  "groups.manage": "Manage groups",
  "groups.help":
    "Create your own groups for this kaata. Each customer can belong to several groups. Groups organize the list; they do not change access or balances.",
  "groups.personAction": "Customer groups",
  "groups.personHelp": "Choose one or more groups for this customer in this kaata.",
  "groups.members.help":
    "Tick customers to put them in this group, untick to take them out. Changes are saved with Done or when you go back.",
  "groups.members.viewHelp": "Customers in this group.",
  "groups.members.search": "Search customers",
  "groups.members.none": "No customers in this group yet.",
  "groups.members.missing": "This group is no longer available.",
  "groups.members.open": "Opens the group with its customers, Edit and Delete",
  "groups.memberCountOne": "{count} customer",
  "groups.memberCount": "{count} customers",
  "groups.empty": "No groups yet.",
  "groups.name": "Group name",
  "groups.namePlaceholder": "e.g. Family or West neighborhood",
  "groups.nameInvalid": "Use a group name of 1–40 characters.",
  "groups.nameDuplicate": "A group with this name already exists.",
  "groups.add": "Add group",
  "customers.noGroupResults": "No customers from the selected groups on this side.",
  "groups.view": "Group: {name}",
  "groups.viewMany": "Groups: {name}",
  "groups.clearFilter": "Shows all customers again",
  "reminders.channel": "Customer reminders",
  "credit.title": "Credit limits",
  "creditAlerts.title": "Combined credit alerts",
  "creditAlerts.help":
    "All conditions in a rule must be reached. Any rule can trigger an alert. Currencies are never converted.",
  "creditAlerts.baseline":
    "Existing balances set the starting point. Alerts notify you when a limit is newly reached, then reset after it clears.",
  "creditAlerts.defaultHelp": "These rules apply to each customer separately.",
  "creditAlerts.usesDefault": "Using Kaata default rules",
  "creditAlerts.custom": "Custom rules for this customer",
  "creditAlerts.rule": "Rule {n}",
  "creditAlerts.allConditions": "Notify when all these conditions are reached",
  "creditAlerts.collect": "They owe you",
  "creditAlerts.pay": "You owe them",
  "creditAlerts.and": "AND",
  "creditAlerts.or": "OR",
  "creditAlerts.atLeast": "At least",
  "creditAlerts.currency": "Currency",
  "creditAlerts.amount": "Amount",
  "creditAlerts.addCondition": "Add currency condition",
  "creditAlerts.addRule": "Add another rule",
  "creditAlerts.removeRule": "Remove rule",
  "creditAlerts.removeCondition": "Remove condition",
  "creditAlerts.current": "Current: {amount} {currency}",
  "creditAlerts.reached": "Reached",
  "creditAlerts.notReached": "Not reached",
  "creditAlerts.unknown": "Balance unavailable",
  "creditAlerts.off": "Combined alerts are off. Add a rule to start.",
  "creditAlerts.save": "Save combined alerts",
  "creditAlerts.saved": "Combined alerts saved",
  "creditAlerts.reset": "Use Kaata defaults",
  "creditAlerts.resetDone": "Kaata defaults restored",
  "creditAlerts.invalid":
    "Enter a positive amount for every condition. Use each currency only once per rule.",
  "creditAlerts.linkHelp": "Combine thresholds in different currencies.",
  "notificationSettings.creditAlerts": "Credit limit alerts",
  "creditAlerts.notify.channel": "Credit limit alerts",
  "creditAlerts.notify.collect": "A customer's amount owed to you reached a credit limit.",
  "creditAlerts.notify.pay": "Your amount owed to a customer reached a credit limit.",
  "creditAlerts.notify.collectNamed": "{name}'s amount owed to you reached a credit limit.",
  "creditAlerts.notify.payNamed": "Your amount owed to {name} reached a credit limit.",
  "creditAlerts.notify.limitCollect":
    "A customer's amount owed to you reached the {currency} credit limit.",
  "creditAlerts.notify.limitPay":
    "Your amount owed to a customer reached the {currency} credit limit.",
  "creditAlerts.notify.limitCollectNamed":
    "{name}'s amount owed to you reached the {currency} credit limit.",
  "creditAlerts.notify.limitPayNamed":
    "Your amount owed to {name} reached the {currency} credit limit.",
  "credit.notifyOwners": "Notify owner and admins when a limit is reached",
  "credit.notifyHelp":
    "Covers both limits in every currency. Alerts reset after the balance drops below the limit.",
  "credit.saveNotifications": "Save notification setting",
  "credit.notifySaved": "Credit-limit notifications saved",
  "credit.notifySaveFailed":
    "Could not save the notification setting. Check your connection and try again.",
  "credit.notifyPartial":
    "The credit limit was saved, but its notification setting was not. Try saving the notification setting again.",
  "credit.notifyPartialUnavailable":
    "The credit limit was saved. Its notification setting needs a server update and has not been changed.",
  "credit.notifyUnavailable":
    "Credit-limit notifications need a server update. Your notification setting has not been changed.",
  "credit.defaultTitle": "Default credit limit",
  "credit.defaultHelp":
    "Applies to every customer without their own limit, including customers added later. A customer's own limit always wins.",
  "credit.usesDefault":
    "This customer has no limit of their own, so the kaata's default limit applies. Saving here gives them their own.",
  "credit.defaultRow": "Default credit limit",
  "credit.defaultRowHint": "For customers without their own limit",
  "credit.maxCollect": "Maximum they owe us",
  "credit.currency": "Credit-limit currency",
  "credit.currencyHelp":
    "Each currency has its own limits. Amounts are never combined or converted.",
  "credit.balanceHelp":
    "Limits apply to the outstanding balance. Repayments that reduce a debt do not trigger a warning.",
  "credit.saveCurrency": "Save {currency} limits",
  "credit.unsavedCurrencies": "Currencies with unsaved changes: {count}",
  "credit.outstanding": "Outstanding: {amount}",
  "credit.discardTitle": "Leave without saving?",
  "credit.discardHelp":
    "Your unsaved credit-limit changes will be lost. Saved limits will stay in place.",
  "credit.discard": "Discard changes",
  "credit.maxPay": "Maximum we owe them",
  "credit.unlimited": "No limit",
  "credit.warnMode": "Warn only",
  "credit.hardMode": "Restrict clerks",
  "credit.editorsMode": "Restrict editors and clerks",
  "credit.modeHelp":
    "Choose a warning or a restriction. Individual member permissions can change who must obey a hard limit.",
  "credit.hardHelp":
    "Staff covered by a hard limit need an online check for tallies that change their exposure. Tallies that reduce an existing debt remain allowed. Owners and admins can exceed limits; member exceptions apply only to hard limits.",
  "credit.forCustomer": "For {name}",
  "credit.zeroHelp":
    "Leave a field blank for no limit. 0 means no credit at all in that direction.",
  "credit.loadFailed": "Could not load the limits. Go back and open them again.",
  "credit.limitLeft": "Limit {limit} · {left} left",
  "credit.limitOver": "Limit {limit} · {over} over",
  "credit.clerksNeedSignIn":
    "Ask every restricted staff member to sign in and sync before enabling restrictions.",
  "credit.warning": "This tally exceeds the credit limit",
  "credit.blocked": "Credit limit exceeded. This tally was not recorded.",
  "transfer.refused": "Transfer declined. Neither balance changed.",
  "credit.pending": "Waiting for server confirmation",
  "credit.pendingChange":
    "This change is waiting for server confirmation. The recorded tally is unchanged.",
  "credit.refusedChange":
    "This change was refused because it exceeds a credit limit. The recorded tally is unchanged.",
  "credit.intentEdit": "Edit tally",
  "credit.intentDelete": "Delete tally",
  "credit.pendingHold":
    "Waiting for the server to check the limit. Hand nothing over until it's confirmed.",
  "credit.signInToSend": "Not sent: sign in so the server can check it",
  "credit.refusalOne": "The limit stopped a tally by {name}: {what}, {when}",
  "credit.refusalMany":
    "The limit stopped {count} tallies in the last 30 days. Latest by {name}: {what}, {when}",
  "credit.refusalSomeone": "a staff member",
  "tab.savedSignIn": "Saved on this phone. Sign in to send it to {name}.",
  "credit.refused": "Credit limit exceeded — not recorded",
  "credit.intentsTitle": "Waiting / not recorded",
  "credit.onlineSave":
    "Once you're signed in, every save of a limit needs a connection, so all phones get the same rule.",
  "credit.saveFailed": "Could not save the limits. Check your connection and try again.",
  "credit.limitInvalid": "Enter zero or a positive amount with up to two decimals",
  "credit.recorded": "Recorded",
  "credit.statusOver": "Over credit limit",
  "credit.statusReached": "Credit limit reached",
  "credit.statusNear": "Near credit limit",
  "credit.save": "Save limits",
  "credit.saved": "Credit limits saved",
  "reminders.title": "Reminders",
  "sharedDue.personal": "Just me",
  "sharedDue.both": "Both of us",
  "sharedDue.offer": "Pick a day to settle up",
  "sharedDue.offerDescription": "Kaata gives you both a nudge if the balance is still open.",
  "sharedDue.chooseDate": "Choose date",
  "sharedDue.hint":
    "If the tally is confirmed and the balance is still open, you’ll both get a reminder in Kaata. Phone alerts follow each person’s notification settings.",
  "sharedDue.notificationsTitle": "A shared reminder is set",
  "sharedDue.notificationsOff": "Turn on Kaata notifications to get this reminder on your phone.",
  "sharedDue.notificationsPending":
    "Phone alerts aren’t ready yet. You can still find the reminder in Kaata.",
  "sharedDue.otherNotificationsOff":
    "The other person may only see the reminder in Kaata until they turn on phone alerts.",
  "sharedDue.save": "Remind both of us",
  "sharedDue.removed": "Shared reminder deleted.",
  "sharedDue.unavailable": "There’s no shared balance you can set a reminder for right now.",
  "sharedDue.changed": "The balance or reminder changed. Check the latest details before saving.",
  "sharedDue.loadFailed": "Couldn’t load the shared reminder. Check your connection and try again.",
  "sharedDue.saveFailed": "Couldn’t confirm the change. Reload to check the shared reminder.",
  "reminders.personal": "Only for you on this phone. Nothing is sent to the customer.",
  "reminders.add": "Add reminder",
  "reminders.once": "Once",
  "reminders.daily": "Every day",
  "reminders.weekly": "Every week",
  "reminders.monthly": "Monthly",
  "reminders.chooseWeekdays": "Choose any days you want.",
  "reminders.chooseOneDay": "Choose at least one day.",
  "reminders.repeatEvery": "Repeat every",
  "reminders.oneMonth": "1 month",
  "reminders.monthCount": "{months} months",
  "reminders.monthlyDate": "Repeating day and month (Gregorian)",
  "reminders.monthlyCalendar":
    "Monthly reminders follow the Gregorian calendar. Choose day 1–28 so every month has that date.",
  "reminders.monthDayRange": "Choose a day from 1 to 28.",
  "reminders.onMonthlyDay": "Day {day} of every Gregorian month at {time}",
  "reminders.onMonthInterval": "Every {months} Gregorian months, day {day}, at {time}",
  "reminders.scheduleLimit":
    "This phone has no notification slots left for this schedule. Choose fewer weekdays or a longer interval, or remove another reminder.",
  "reminders.date": "Date",
  "reminders.time": "Time",
  "reminders.weekday": "Day of week",
  "reminders.everyDay": "Every day at {time}",
  "reminders.everyWeekday": "Every {weekday} at {time}",
  "reminders.next": "Next: {date}",
  "reminders.due": "Due",
  "reminders.dueShortcut": "Reminders due: {count}",
  "reminders.all": "All",
  "reminders.empty": "No reminders here yet.",
  "reminders.noDue": "No reminders are due.",
  "reminders.markDone": "Mark done",
  "reminders.saved": "Reminder saved.",
  "reminders.future": "Choose a future date and time.",
  "reminders.unavailable": "This customer is no longer available.",
  "reminders.permissionDenied": "Saved. Notifications are off; this reminder will appear in Kaata.",
  "reminders.notificationsOff":
    "Notifications are off for Kaata, so reminders only show inside the app. Turn them on in Settings to be alerted on time.",
  "reminders.permissionUnavailable": "Saved. This build supports reminders inside Kaata.",
  "reminders.nativeFailed":
    "Saved. Phone notifications could not be scheduled; the reminder remains in Kaata.",
  "reminders.limit": "This phone can have up to 40 active reminders.",
  "reminders.loadFailed":
    "Reminders couldn't be read on this phone. Try again; if it keeps failing, restart Kaata.",
  "reminders.notifyBody": "A customer reminder is due. Open Kaata to view it.",
  "reminders.notifyBodyNamed": "Time to notify {name} about their tally. Open Kaata to send it.",
  "person.filters.title": "Sort and filter tallies",
  "person.filters.all": "All tallies",
  "person.filters.received": "I received only",
  "person.filters.gave": "I gave only",
  "person.filters.sort": "Sort tallies",
  "person.filters.newest": "Newest first",
  "person.filters.oldest": "Oldest first",
  "person.flows.gave": "I gave ({count})",
  "person.flows.received": "I received ({count})",
  "person.flows.hint":
    "Recorded gives and receives across available history. Opening balances are not counted as new handovers.",
  "person.flows.carryover": "Includes {amount} carried forward",
  "person.flows.carryoverHint":
    "The amount includes a balance carried forward. The count is for recorded tallies.",
  "onboardingCalendar.title": "Choose your calendar",
  "onboardingCalendar.subtitle": "Use the dates you know. You can change this later in Account.",
  "person.search.result": "{count} matching tally",
  "person.search.results": "{count} matching tallies",
  "person.search.balanceHint": "Balance includes all tallies",
  "person.search.empty.title": "No matching tallies",
  "person.search.empty.subtitle": "Try another note or amount, or clear the filters.",
  "person.delete.title": "Delete this tally?",
  "person.delete.description":
    "It no longer counts in the balance. You can’t get it back afterwards.",
  "person.delete.confirm": "Delete",
  "person.sheet.edit": "Edit",
  "person.sheet.delete": "Delete",
  "person.row.noEntries": "no tallies yet",
  "person.row.settled": "settled",

  // Person edit / add
  "personEdit.title": "Edit customer",
  "personEdit.name.label": "Name",
  "personEdit.firstName.label": "First name",
  "personEdit.lastName.label": "Last name",
  "personEdit.phone.label": "WhatsApp number",
  "customerNote.label": "Customer note",
  "customerNote.add": "Add a customer note",
  "customerNote.placeholder": "Anything your team should know about this customer",
  "customerNote.visibility":
    "Visible to people with access to this Kaata. Not included in bills or messages.",
  "customerNote.expand": "Read full note",
  "customerNote.collapse": "Collapse note",
  "customerNote.authorUnavailable": "Author unavailable",
  "customerNote.firstRecordedBy": "First recorded by {name}",
  "customerNote.updatedBy": "Last updated by {name}",
  "customerNote.history": "History",
  "customerNote.historyTitle": "Note history",
  "customerNote.cleared": "Note cleared",
  "customerNote.saved": "Note saved",
  "customerNote.current": "Current",
  "customerNote.by": "By {name}",
  "customerNote.olderChanges": "Older changes",
  "customerNote.historyFailed": "Could not load older changes. Try again.",
  "customerNote.changed":
    "Someone changed this customer's note. Close and reopen this page to read the latest note before editing.",
  "tallyNotes.title": "Tally note",
  "tallyNotes.add": "Add note",
  "tallyNotes.save": "Save tally note",
  "tallyNotes.blankAmountHint": "Leave the amount blank to save a tally note.",
  "tallyNotes.hint": "Leave a message for the people who record tallies in this Kaata.",
  "tallyNotes.placeholder": "What should the team record?",
  "tallyNotes.invalidText": "Enter a note with up to {count} characters.",
  "tallyNotes.numberLabel": "Number (optional)",
  "tallyNotes.invalidNumber": "Enter a valid number with up to 6 decimal places.",
  "tallyNotes.loadFailed": "Couldn't load tally notes.",
  "tallyNotes.delete": "Delete note",
  "tallyNotes.deleteTitle": "Delete this tally note?",
  "tallyNotes.deleteBody":
    "This removes the note from the customer's tally history for everyone in this Kaata.",
  "tallyNotes.deleted": "Note deleted",
  "tallyNotes.emptyLedger": "Tap Add note below to leave a message for the team.",
  "personEdit.currency.label": "Default tally currency",
  "personEdit.currency.inherit": "Automatic (otherwise {currency})",
  "personEdit.currency.inherited": "Automatic",
  "personEdit.currency.hint":
    "Automatic uses this person's only recorded currency if enabled, otherwise the Kaata default. Existing tallies keep their currency.",
  "personEdit.currency.unavailable":
    "{currency} is no longer enabled. New tallies use the Kaata default.",
  "personEdit.save": "Save changes",
  "personAdd.title": "Add or find person",
  "personAdd.new": "Add person",
  "personFind.title": "Find person",
  "personFind.placeholder": "Search by name or number",
  "personFind.empty.subtitle": "People added to this Kaata will appear here.",
  "personAdd.firstName.placeholder": "Ahmad",
  "personAdd.lastName.placeholder": "Karimi",
  "personAdd.add": "Add {name}",
  "personAdd.phone.hint": "Needed to send pings on WhatsApp.",
  "personAdd.phone.invalid":
    "Enter a phone number for the selected country, or include + and its country code.",
  "personAdd.phone.conflict": "Phone already used by {name}",
  "personAdd.phone.isSelf": "That's your own number — you can't add yourself.",
  "personAdd.save.storageFull": "Your phone's storage is full. Free up some space and try again.",
  "personAdd.save.storageBusy": "Kaata is busy saving changes. Wait a moment and try again.",
  "personAdd.save.failed":
    "Couldn't finish saving this person. Reopen Kaata and try again. If it keeps happening, share an App health report.",
  "personAdd.section.matches": "Matches",
  "personAdd.section.existing": "Already in this kaata",
  "personAdd.section.recent": "Recent",
  "personAdd.section.fromPhone": "From your phone",
  "personAdd.section.allContacts": "All contacts",
  "personAdd.noMatch": 'No one matches "{query}".',
  "personAdd.empty.title": "No one here yet",
  "personAdd.empty.subtitle": "Type a name above to add your first person.",
  "personAdd.rightAmount.new": "new",
  "personAdd.rightAmount.settled": "settled",
  "personAdd.personNotFound": "Person not found.",
  "personAdd.phone.placeholderGeneric": "Phone number",
  // Inline affordance shown in place of the device-contacts list when the
  // contacts permission isn't granted (so the list isn't silently empty).
  "personAdd.contacts.allow": "Allow contacts access to add from your phone book",
  "personAdd.contacts.openSettings": "Enable contacts access in Settings",
  "personAdd.contacts.manage": "Choose more contacts in Settings",
  "personAdd.contacts.failed":
    "Couldn't open Settings. You can allow contacts access from your phone's Settings app.",
  // Overflow row under the truncated Matches list — invites the user to
  // refine the search instead of scrolling an unbounded result set.
  "personAdd.moreResults": "+{count} more — keep typing to narrow",
  "personAdd.moreContacts": "Type a name or number to find more contacts.",

  // Tally calculator
  "calculator.open": "Open calculator",
  "calculator.title": "Calculator",
  "calculator.close": "Close calculator",
  "calculator.nextNote": "Go to note",
  "calculator.useAmount": "Use amount",
  "calculator.expression": "Calculation",
  "calculator.result": "Result",
  "calculator.history": "History",
  "calculator.historyTitle": "Calculations for this tally",
  "calculator.historyEmpty": "Your calculations will appear here.",
  "calculator.clearHistory": "Clear history",
  "calculator.backToCalculator": "Back to calculator",
  "calculator.recallCalculation": "Reuse calculation: {expression}",
  "calculator.clear": "Clear all",
  "calculator.delete": "Delete last digit",
  "calculator.add": "Add",
  "calculator.subtract": "Subtract",
  "calculator.multiply": "Multiply",
  "calculator.divide": "Divide",
  "calculator.percent": "Percent",
  "calculator.equals": "Calculate result",
  "calculator.sign": "Change sign",
  "calculator.parentheses": "Parentheses",
  "calculator.doubleZero": "Double zero",
  "calculator.decimal": "Decimal point",
  "calculator.memory": "Memory",
  "calculator.memoryClear": "Clear memory",
  "calculator.memoryRecall": "Recall memory",
  "calculator.memoryAdd": "Add result to memory",
  "calculator.memorySubtract": "Subtract result from memory",
  "calculator.invalid": "Check the calculation.",
  "calculator.divisionByZero": "Cannot divide by zero.",
  "calculator.tooComplex": "This calculation is too long. Remove a few terms.",
  "calculator.tooLarge": "This amount is too large for a tally.",
  "calculator.positiveAmount": "Use an amount greater than zero.",
  "calculator.incomplete": "Finish the calculation to use the amount.",
  "calculator.rounded": "Rounded to 2 decimal places",
  "calculator.memoryEmpty": "Memory is empty",
  "calculator.helper": "Calculate here, then use the amount in your tally.",

  // Entry
  "entry.amount.label": "Amount (AFN)",
  "entry.note.label": "Note",
  "entry.date.label": "Date and time",
  "entry.time.label": "Time",
  "entry.more.show": "Show more",
  "entry.more.hide": "Show less",
  "entry.currency.label": "Currency",
  "entry.currency.fixed":
    "Currency stays with this tally. Add a new tally to use another currency.",
  "entry.currency.disabled":
    "This currency is no longer enabled for this Kaata. Choose an enabled currency.",
  "currency.view": "Viewing",
  "entry.note.placeholder": "Flour and tea",
  "entry.save": "Save",
  "entry.saveChanges": "Save changes",
  "entry.context.to": "to",
  "entry.context.from": "from",
  "entry.edit.title": "Edit · {verb}",
  "entry.edit.hint":
    'Direction can\'t be changed. To turn this into "{otherVerb}", delete this tally and add a new one.',
  "entry.notFound": "This tally is not here any more.",
  "entry.showDetails": "Show tally details",
  "entry.left.theyOwe": "They owe {amount}",
  "entry.left.youOwe": "You owe {amount}",
  "entry.left.settled": "Settled",
  "entry.hideDetails": "Hide tally details",
  "entry.options": "Tally options",
  // Attribution on a shared kaata's tally row. The collapsed row shows only a
  // tinted initial; these words appear when the row is opened, and as the
  // chip's screen-reader label. `entry.editedBy` is lower-case on purpose —
  // it only ever follows "Added by X · ".
  "entry.addedBy": "Added by {name}",
  "entry.editedBy": "edited by {name}",
  "entry.editedByOnly": "Edited by {name}",
  "entry.by.you": "you",
  "entry.by.self": "{name} (you)",
  // When the member's name hasn't reached this device yet. Better than a
  // truncated account id, which reads as a bug rather than as a person.
  "entry.by.someone": "another member",
  "entry.invalidAmount": "Enter a positive amount with up to 2 decimal places",
  // D-DEFENSIVE-ARCHIVED-GUARD — surfaced when the active vault has been
  // archived by the user (locally) or via mesh between the screen load
  // and a create-flow tap.
  "entry.noActiveVault": "No active Kaata. Create one to continue.",
  "entry.vaultArchived": "This Kaata is deleted. Restore it or pick another.",
  "home.fab.blockedArchived": "This Kaata is deleted. Restore it or pick another.",
  "entry.saved": "Tally saved",
  "entry.updated": "Tally changed",
  "entry.edit.changed":
    "This tally changed while you were editing. Reopen it to see the latest details.",
  "entry.currency.editHint": "The amount stays as entered. Adjust it if needed.",
  "entry.currency.needsSync":
    "Connect to refresh this tally, then try changing its currency again.",
  "entry.deleted": "Tally deleted",
  "entry.deleteFailed": "Couldn't delete. Try again.",
  "entry.saveFailed": "Couldn't save. Try again.",
  // Surfaced when a local write is refused by the projection's role-gate
  // — usually because a co-owner demoted this device to viewer/editor and
  // the demotion gossiped in via mesh/sync between screen-load and save.
  "entry.roleDenied": "You can only look here. Ask the owner for access.",
  // Shown when a save can't be signed (EventSigningUnavailableError, from a
  // DeviceKeyUnavailableError in lib/mesh/device-key.ts): the SecureStore
  // read threw (locked keychain, Keystore hiccup), the store refused a write,
  // or a repair was needed while another transaction was open. A plain retry
  // usually succeeds — the save path repairs the key in place — so lead
  // with that; reopening is the fallback. Actionable, unlike saveFailed.
  "entry.signingUnavailable":
    "Couldn't prepare a secure save. Try again — if it keeps failing, reopen Kaata.",

  // Projection-conflicts surface (Phase 8 D-PROJECTION-CONFLICTS-SURFACE).
  // Toasted by ProjectionConflictsListener at the root of the app.
  "projectionConflicts.toast.roleGate": "Your role changed — that change couldn't be saved.",
  "projectionConflicts.toast.serverRejected":
    "The server didn't accept your last change. Please refresh.",

  // Settings — "settings.saved" is still used by person/edit's auto-save
  // toast. Other settings.* keys (title/name.label/shop.*/save) belonged
  // to the killed v0 Settings screen and were dropped (Phase 7).
  "settings.saved": "Saved",
  "settings.language.label": "Language",
  "settings.appLock.label": "App lock",
  "settings.appLock.checking": "Checking fingerprint and Face ID support…",
  "settings.appLock.hintOff": "Turn on to lock Kaata with fingerprint or Face ID.",
  "settings.appLock.hintOn": "Unlock when opening Kaata or returning from the background.",
  "settings.appLock.fallbackHint": "Your phone passcode is also available as a backup.",
  "settings.appLock.legacyHint":
    "Unlocks with your fingerprint. If fingerprints stop working, add one in your phone’s security settings using your phone PIN.",
  "settings.appLock.androidPrivacyHint": "Screenshots are available while Kaata is unlocked.",
  "settings.appLock.capability.unknown": "Checking fingerprint and Face ID support…",
  "settings.appLock.capability.no_hardware": "This phone has no supported biometric sensor.",
  "settings.appLock.capability.not_enrolled":
    "Set up a fingerprint or Face ID in your phone settings first.",
  "settings.appLock.capability.weak":
    "Set up a fingerprint or secure face unlock in your phone settings first.",
  "settings.appLock.capability.unavailable": "Biometrics are unavailable right now. Try again.",
  "settings.appLock.openSettings": "Open phone settings",
  "settings.appLock.openSettingsFailed":
    "Couldn’t open phone settings. Open Settings on your phone to set up biometrics.",
  "settings.appLock.error.storage": "Kaata couldn’t access the app lock setting.",
  "settings.appLock.error.unavailable": "Authentication is unavailable right now. Try again.",
  "settings.appLock.error.not_enrolled":
    "Set up a fingerprint or Face ID in your phone settings first.",
  "settings.appLock.error.weak":
    "A fingerprint or secure face unlock is required to enable app lock.",
  "settings.appLock.error.authentication": "Couldn’t verify your identity. Try again.",
  "settings.appLock.error.lockout":
    "Biometrics are temporarily locked. Try again with your phone passcode.",
  "settings.appLock.error.legacyLockout":
    "Fingerprints are temporarily locked. Check your phone’s security settings, then try again.",
  "appLock.auth.enable": "Verify your identity to turn on Kaata app lock",
  "appLock.auth.disable": "Verify your identity to turn off Kaata app lock",
  "appLock.auth.unlock": "Unlock Kaata",
  "appLock.auth.passcode": "Use phone passcode",
  "appLock.title": "Kaata is locked",
  "appLock.protected": "Locked on this phone",
  "appLock.reassurance": "Your Kaata stays hidden until you unlock.",
  "appLock.subtitle": "Use your fingerprint, Face ID, or phone passcode to continue.",
  "appLock.biometricOnlySubtitle": "Use your fingerprint to continue.",
  "appLock.legacyRecovery":
    "If fingerprints stop working, add one in your phone’s security settings using your phone PIN.",
  "appLock.openSecuritySettings": "Open security settings",
  "appLock.unlock": "Unlock",
  "appLock.unlocking": "Unlocking…",
  "appLock.checkFailed": "Unlock your phone, then try again.",
  "appLock.retry": "Try again",
  "appLock.privacyTitle": "Kaata",
  "settings.language.option.system": "System default",
  "settings.language.option.en": "English",
  "settings.language.option.fa": "دری",
  "settings.language.option.ps": "پښتو",
  "settings.language.changed": "Language updated.",

  // Calendar system. Independent of language: the app supports Dari with
  // Gregorian dates and English with Solar Hijri dates, because the calendar
  // is a bookkeeping convention and the language is a reading preference.
  // "Automatic" resolves to Solar Hijri when the app language is Dari — the
  // behaviour that shipped before this setting existed, so it is the default
  // and nobody's dates move on upgrade.
  "settings.calendar.label": "Calendar",
  "settings.calendar.option.auto": "Automatic",
  "settings.calendar.option.gregorian": "Gregorian",
  "settings.calendar.option.jalali": "Solar Hijri",
  "settings.calendar.option.qamari": "Lunar Hijri (Qamari)",
  "settings.calendar.hint.qamari":
    "Calculated calendar. If your moon sighting differs, adjust it in Account.",
  "settings.qamariOffset.label": "Adjust Qamari date",
  "settings.qamariOffset.hint": "For when the date is a day off from your moon sighting",
  "settings.qamariOffset.none": "No change",
  "settings.qamariOffset.later1": "1 day later",
  "settings.qamariOffset.later2": "2 days later",
  "settings.qamariOffset.earlier1": "1 day earlier",
  "settings.qamariOffset.earlier2": "2 days earlier",
  "settings.qamariOffset.changed": "Qamari dates adjusted",
  // Subtitles carry a live example, which is the only thing that actually
  // tells a shopkeeper what they are picking.
  "settings.calendar.hint.auto": "Follows your language",
  "settings.calendar.changed": "Calendar updated.",
  "settings.entryActionLabels.title": "Tally button labels",
  "settings.entryActionLabels.description":
    "The first button ↓ means the customer gave you money. The second ↑ means you gave them money.",
  "settings.entryActionLabels.default": "Default",
  "settings.entryActionLabels.preview": "Preview",
  "settings.entryActionLabels.saveFailed": "Couldn’t save these labels. Try again.",
  "settings.messageLang.label": "Message language",
  "settings.messageLang.hint": "For bills, reminders and invitations.",
  "settings.messageLang.option.auto": "App language",
  "settings.messageLang.option.ask": "Ask every time",
  "settings.messageLang.changed": "Message language updated.",
  "vaultSettings.billCustomers.label": "Language by customer",
  "vaultSettings.billCustomers.hint":
    "Choose a different language for a customer’s bills and WhatsApp reminders.",
  "vaultSettings.billCustomers.default": "Kaata default",
  "vaultSettings.billCustomers.saved": "Customer bill language updated.",
  "vaultSettings.billCustomers.changed":
    "This customer or their language changed. Check the updated list.",
  "vaultSettings.billCustomers.failed": "Couldn’t load customer languages.",
  "settings.currency.label": "Default currency",
  "settings.currency.hint":
    "This relabels how amounts are shown. It does not convert existing tallies.",
  "settings.currency.changed": "Currency updated.",
  "home.title": "Kaata.",
  "books.title": "Daybook",
  "home.exit.hint": "Press back again to exit.",
  "entry.amount.labelTemplate": "Amount ({code})",

  // Country picker
  "country.title": "Choose country",
  "currency.title": "Choose currency",
  "currency.others": "Other currencies",
  "currency.search": "Search by name, code or symbol",
  "currency.noMatch": "No matching currency.",
  "currency.precisionHint": "Kaata currently supports up to 2 decimal places for this currency.",
  "country.search": "Search by name or code",
  "country.noMatch": "No match.",

  // Contacts picker
  "contacts.title": "Pick from contacts",
  "contacts.search": "Search by name",
  "contacts.permission.title": "Contacts access needed",
  "contacts.permission.body":
    "Open your phone settings and allow Kaata to access contacts to use this shortcut.",
  "contacts.permission.button": "Open settings",
  "contacts.empty.none": "No contacts on this phone.",
  "contacts.empty.noMatch": 'No contact matches "{query}".',
  "contacts.noPhone": "no phone",
  "contacts.loadFailed": "Couldn't read your contacts. Try again.",

  // WhatsApp share — full message body sent to the customer.
  "share.greeting": "Salaam {name}.",
  "share.theyOwe.header": "Your kaata at {accountWith}:",
  "share.theyOwe.amount": "🔴 You owe: −{amount} {currency}",
  "share.balanceClosing": "Let me know if you have any questions.",
  "share.youOwe.header": "Our kaata:",
  "share.youOwe.amount": "🟢 I owe you: +{amount} {currency}",
  "share.settled.line": "🤝 Our kaata is fully settled.",
  "share.settled.cta": "Thank you.",
  "share.footer": "— Sent via https://kaata.af",
  "share.fullLedger": "See the full ledger here:",
  "share.currencySettled": "🤝 {currency}: settled.",
  "share.billSettled": "🤝 Settled.",
  "share.billUnavailable": "The full bill could not be attached. These are the balances only.",
  "share.askLang.title": "Send in which language?",
  "share.edit.title": "Edit WhatsApp message",
  "share.edit.message": "Message",
  "share.edit.reset": "Reset message",
  "share.edit.open": "Open WhatsApp",
  "share.edit.withBill":
    "Kaata adds a permanent bill link when available. Anyone with the link can see the entries and notes.",
  "share.edit.withoutBill": "Kaata adds its website address. No bill is attached.",
  "share.edit.changed": "The account changed. Reopen the message to review the latest details.",
  "share.media.label": "Include photos and voice notes",
  "share.media.files": "Include photos and voice notes ({count})",
  "share.media.loading": "Checking for attachments…",
  "share.media.signIn": "Sign in to include files, or turn off attachments to send without them.",
  "share.media.permanent":
    "Anyone with the link can read the entries and notes, view photos and play voice notes. Files stay on this bill even if you delete them later.",
  "share.media.pending":
    "Some files are still on this phone. Sync and retry, or turn off attachments to send the bill without files.",
  "share.media.failed":
    "Couldn't check the files. Retry, or turn off attachments to send the bill without files.",
  "share.media.sendFailed": "Couldn't share the bill with files. Retry or send without files.",
  "share.media.audience":
    "Anyone with the bill link can access photos and voice notes you include. PDFs stay in the tally.",

  // Brand
  "brand.wordmark": "kaata.",

  // Relative time formatting (used in row subtitles & entry timestamps).
  // {n} is the number; in Persian the unit follows the number, then "پیش"
  // (= "ago") closes the phrase.
  "format.justNow": "just now",
  "format.minutesAgo": "{n}m ago",
  "format.hoursAgo": "{n}h ago",
  "format.yesterday": "yesterday",
  "format.daysAgo": "{n}d ago",
  "format.weeksAgo": "{n}w ago",
  "format.am": "AM",
  "format.pm": "PM",

  // Common
  // Update prompt + banner — the force-update recovery path must be
  // readable by Persian-locale users, who are exactly who gets stuck here.
  "updatePrompt.title": "Update required",
  "updatePrompt.body":
    "Your version of Kaata is too old to continue. Install the latest update to keep using the app.",
  "updatePrompt.install": "Install v{version}",
  "updatePrompt.installGeneric": "Install update",
  "updatePrompt.openFailed": "Couldn't open the download link. Visit kaata.af/download instead.",
  "updateBanner.title": "Update available · v{version}",
  "updateBanner.cta": "Update",
  "updateBanner.learnMore": "Learn more",
  "updateBanner.dismiss": "Dismiss",
  "sponsorBanner.sponsored": "Advertisement",
  "sponsorBanner.watch": "Watch video",
  "sponsorBanner.visit": "Visit website",
  "sponsorBanner.chat": "Chat on WhatsApp",
  "sponsorBanner.gold": "Compare Free and Kaata Gold",
  "sponsorBanner.mute": "Mute video",
  "sponsorBanner.unmute": "Turn on sound",
  "sponsorBanner.videoFailed": "Couldn’t play this video.",
  "sponsorBanner.openFailed": "Couldn’t open the sponsor’s link.",
  "sponsorBanner.promote": "Have a business to promote?",
  "sponsorBanner.formHint": "Open the promotion proposal form.",
  "promotion.title": "Promote your business",
  "promotion.intro":
    "Tell us what you’d like to promote and what you’d offer to pay. We’ll review your proposal and contact you.",
  "promotion.proposal": "What would you like to promote?",
  "promotion.proposalHint":
    "Describe your business, product or service and the promotion you have in mind.",
  "promotion.budget": "Your price offer",
  "promotion.budgetHint": "Write the amount, currency and any terms in your own words.",
  "promotion.duration": "Duration",
  "promotion.durationHint": "For example, two weeks",
  "promotion.contactNotice":
    "We’ll include your saved profile details so we can review your proposal and contact you.",
  "promotion.submit": "Send proposal",
  "promotion.retry": "Retry submission",
  "promotion.pending":
    "Your proposal is saved on this phone. Retry to check whether it was received.",
  "promotion.saved": "Draft saved on this phone.",
  "promotion.received": "Proposal received",
  "promotion.receipt": "Proposal #{id}",
  "promotion.receivedBody":
    "Your proposal is saved with Kaata. We’ll review it and contact you using your saved profile details.",
  "promotion.another": "Send another proposal",
  "promotion.required": "Please complete this field.",
  "promotion.tooLong": "Please shorten this text.",
  "promotion.profileFailed": "Couldn’t read your saved profile. Please try again.",
  "promotion.checkFields": "Please check the highlighted fields.",
  "promotion.saveFailed":
    "Couldn’t save your draft on this phone. Please try again before leaving.",
  "promotion.loadFailed": "Couldn’t load your saved proposal. Please try again.",
  "promotion.sendFailed":
    "Couldn’t confirm receipt. Your proposal is saved on this phone. Retry when you’re connected.",
  "promotion.rejected":
    "Your proposal couldn’t be accepted. Please check the details and try again.",
  "promotion.receiptSaveFailed":
    "Your proposal was received, but its confirmation couldn’t be saved on this phone.",
  "backupNag.title": "Back up your shop",
  "backupNag.body": "Sign in so your staff's records survive a lost phone.",
  "backupNag.cta": "Sign in to back up",
  "backupNag.dismiss": "Dismiss",

  // Foreground-service (Nearby sync) notification — sits in the shade all
  // day while Shop Mode is on; must be readable in the user's language.
  "fgs.channelName": "Nearby sync",
  "fgs.channelDescription": "Shown while Kaata keeps your ledger in sync with nearby phones.",
  "fgs.title": "Nearby sync is on",
  "fgs.waiting": "Tap to open Kaata",
  "fgs.connectedOne": "Connected to 1 phone nearby",
  "fgs.connectedMany": "Connected to {count} phones nearby",

  "home.loadFailed": "Couldn't load your Kaata data. Your tallies are safe — try again.",
  "home.refreshSignedOut": "Sign in again to sync this Kaata.",
  "home.refreshPending": "Some updates are still pending. Kaata will keep trying.",
  "home.missingBooksTitle": "Download missing Kaata?",
  "home.missingBooksDescription":
    "Your account has {count} more Kaata available to download. The records on this phone will stay in place.",
  "home.downloadBooks": "Download",
  "home.noKaata.title": "No kaatas yet",
  "home.noKaata.subtitle": "Set up your shop's kaata to start your ledger.",
  "home.noKaata.create": "Create a kaata",
  "home.noKaata.join": "Join an existing kaata",
  "home.noKaata.archived": "View deleted kaatas ({count})",

  "common.cancel": "Cancel",
  "common.ok": "OK",
  "menu.dev.bluetoothTest": "Bluetooth test (dev)",
  "common.back": "Back",
  "common.refreshFailed": "Couldn't refresh — check your connection.",
  "share.whatsappUnavailable": "Couldn't open WhatsApp. Is it installed on this phone?",
  "common.retry": "Retry",
  "common.done": "Done",
  "common.close": "Close",
  "common.hideKeyboard": "Hide keyboard",
  "common.loading": "Loading…",
  "common.tryAgain": "Try again",
  "common.removed": "{name} is off your list",
  "common.undo": "Undo",
  "common.remove": "Remove",
  "common.remove.title": "Remove {name} from your list?",
  "common.remove.named": "Remove {name} from the list",
  "common.remove.description":
    "The tallies stay, and you can bring this customer back.",
  // Shared by the invite/[token] + pair/[token] deep-link screens (their
  // sign-in gates and error states use identical copy).
  "common.notNow": "Not now",
  "person.ping.nudge": "Let {name} know on WhatsApp?",
  "person.ping.nudgeSend": "Review",
  "common.backToKaata": "Back to Kaata",
  "common.signInToContinue": "Sign in to continue",

  // Profile sheet (Phase 7) — every label/section header in the unified
  // settings surface. Section headers are stored in normal case; the
  // SectionHeader atom applies textTransform: "uppercase" at render time.
  // Storing them upper-cased in source ("ALL KAATAS") looked correct in
  // EN but produced shouting parity issues against Persian where the
  // script has no case — the styled transform is a no-op for fa, so we
  // keep the source consistent across locales and let the render layer
  // handle visual case.
  "menu.title.profile": "Profile and settings",
  // a11y label for the top-left vault-switcher Pressable in the home
  // header. Distinct from menu.allKaatas (the section header label) so
  // a screen reader doesn't announce "ALL KAATAS" — that's chrome
  // styling, not the affordance description.
  "menu.title.vaultSwitcher": "Switch Kaata",
  // Phase 7: only menu.thisKaata.settings is referenced (the "Manage
  // this kaata" entry in ProfileSettingsSheet + VaultPickerSheet). The
  // rest of the menu.thisKaata.* keys belonged to the deleted hamburger
  // sheet; removed to keep the translation surface honest.
  "menu.thisKaata.settings": "Manage this Kaata",
  "menu.currentKaata": "Current Kaata",
  "menu.account.settings": "Account settings",
  "menu.account.settings.hint": "Security, language and privacy",
  "menu.help": "Help",
  "menu.guide.hint": "Watch the video or read step-by-step instructions",
  "menu.allKaatas": "All Kaatas",
  "menu.allKaatas.empty": "No Kaatas yet.",
  "menu.allKaatas.empty.withArchived": "No active Kaatas.",
  "menu.allKaatas.add": "Add a Kaata",
  "menu.allKaatas.scan": "Scan a pairing code",
  "menu.allKaatas.scan.hint": "Join an existing Kaata from another phone",
  "menu.allKaatas.switched": "Switched Kaata",
  "menu.allKaatas.switchFailed": "Could not switch Kaata",
  // D-VAULTPICKER-CLEANUP / D-ARCHIVED-SCREEN — compact footer-link
  // label rendered in both VaultPickerSheet and ProfileSettingsSheet
  // when the user has at least one deleted Kaata. Routes to
  // /vault/archived: in code, deleting a Kaata is archiving it.
  "menu.allKaatas.archived.view": "Deleted ({count})",
  "menu.allKaatas.options": "Options for {name}",
  // The switcher asks in the row itself, so it has one line for what happens.
  "menu.allKaatas.deleteHint": "It goes away for everyone. You can restore it for 30 days.",
  "menu.allKaatas.deleteOwnerOnly": "Only the owner can delete it",
  "menu.allKaatas.restoreOwnerOnly": "Only the owner can restore it",
  // D-ARCHIVED-SCREEN — dedicated page of deleted Kaatas. The web says the
  // same in deletion-copy.ts.
  "vaultArchived.title": "Deleted Kaatas",
  "vaultArchived.empty": "No deleted Kaatas.",
  // UX-fix #3: friendlier empty-state subtitle + a CTA so the user
  // isn't stranded with only the back chevron after restoring the
  // last archived row.
  "vaultArchived.emptySubtitle": "A deleted Kaata stays here for 30 days.",
  "vaultArchived.emptyCta": "Back to Kaatas",
  "vaultArchived.restoreButton": "Restore",
  "vaultArchived.restoredToast": "Restored {name}",
  "vaultArchived.restoreFailed": "Could not restore Kaata",
  "vaultArchived.daysLeft": "{n} days left to restore",
  "vaultArchived.lastDay": "Last day to restore",
  "vaultArchived.onlyHere": "Kept on this phone",
  "members.singular": "{count} member",
  "members.plural": "{count} members",
  // Phase 7 D-TOP-LEFT-SWITCHER — vault picker triggered by tapping the
  // shop name in the home header. The "manage" row replaces the former
  // hamburger "This Kaata > Settings" entry and routes to vault/settings.
  "vaultPicker.manage": "Manage current Kaata",
  "menu.sync": "Sync",
  "menu.sync.never": "Not synced yet",
  "menu.sync.justNow": "just now",
  "menu.sync.minAgo": "{n} min ago",
  "menu.sync.hrAgo": "{n} hr ago",
  "menu.sync.dayAgo": "{n} d ago",
  "menu.sync.status.busy": "Backing up…",
  "menu.sync.status.never": "Not backed up yet — will back up when online.",
  "menu.sync.status.ok": "Backed up • {when}",
  "menu.sync.cloud": "Cloud backup",
  "menu.sync.cloud.hint":
    "Backs up this Kaata and syncs it to your other phones over the internet.",
  "menu.sync.cloud.hintOff": "Off — this Kaata only syncs to phones that are nearby.",
  "menu.sync.cloud.onToast": "Cloud backup on.",
  "menu.sync.cloud.offToast": "Cloud backup off.",
  "menu.sync.cloud.failed": "Couldn't change cloud backup.",
  "menu.sync.done": "Synced ({pulled} in, {pushed} out)",
  "menu.sync.failed": "Sync failed",
  "menu.sync.offline": "You appear to be offline.",
  // Compact relative-time label used as the trailing string on the SYNC
  // section header (right side, muted). Differs from menu.sync.lastSynced
  // (the inline full row); here the term must be terse — section headers
  // are 11px and the trailing label can't wrap.
  "menu.sync.header.never": "—",

  // In-app "Restore from cloud" confirm screen (NOT onboarding/restore).
  // The onboarding flow has its own copy because the user there has no
  // local data to lose. In-app the user MAY have local-only edits, so
  // the wording emphasises replacement.
  "restore.confirm.title": "Restore from cloud?",
  "restore.confirm.body":
    "This will replace everything on this phone with your cloud copy. Any changes made here that aren't already synced will be lost.",
  "restore.confirm.cta": "Replace local data",
  "restore.confirm.cancel": "Cancel",
  "restore.toast.noBackup": "No cloud backup found for this account.",
  "restore.toast.success": "Restored from cloud.",
  // M5 multi-vault recovery — {count} ledgers brought back.
  "restore.toast.successVaults": "Restored {count} ledger(s) from cloud.",
  "restore.toast.partialVaults": "Still restoring {count} Kaata(s). We’ll retry automatically.",
  "restore.toast.sessionExpired": "Signed out. Sign in again to restore.",
  "restore.toast.timeout": "Restore timed out. Check your connection.",
  "restore.toast.generic": "Restore failed.",
  // Progress-bar status lines shown while recoverAllVaults runs (the shared
  // RestoreProgress component on the in-app, onboarding, and sign-in surfaces).
  "restoreProgress.preparing": "Preparing…",
  "restoreProgress.finding": "Finding your kaatas…",
  // Multi-vault accounts: which kaata of how many is restoring right now.
  "restoreProgress.vault": "Restoring kaata {current} of {total}…",
  // Single-vault accounts read better without the "1 of 1".
  "restoreProgress.vaultOne": "Restoring your kaata…",
  "restoreProgress.finishing": "Finishing up…",
  // Phase 6: BLE is now the PRIMARY transport. Toggle copy must match — a
  // shopkeeper reading "over WiFi" on a cellular-only phone is exactly the
  // user we built BLE for, and the old copy would make them never turn it
  // on. Keep "Nearby sync" as the noun-form key elsewhere (notification
  // channel, toasts) for stability; the visible label is the long form.
  "menu.sync.shopMode": "Sync with phones nearby",
  "menu.sync.shopMode.hint":
    "Keeps syncing over Bluetooth or Wi-Fi — even when Kaata is closed. No internet needed.",
  "menu.sync.shopMode.hintWithPeers": "{count} phones nearby",
  "menu.sync.shopMode.hintOnePeer": "1 phone nearby",
  "menu.sync.shopMode.hintLooking": "Looking for nearby phones…",
  "menu.sync.shopMode.failed": "Could not toggle Nearby sync.",
  "menu.sync.shopMode.fgsFailed":
    "Couldn't start Nearby sync — please allow notifications and try again.",
  "menu.sync.shopMode.startedToast": "Nearby sync on.",
  // #43 P2 — background-sync sub-toggle. Nested under Nearby sync (it requires
  // it). Lets a swipe-killed / closed app keep syncing to nearby phones.
  "menu.sync.bgSync": "Sync in the background",
  "menu.sync.bgSync.hint": "Keeps syncing even when Kaata is closed. Uses a little more battery.",
  "menu.sync.bgSync.hintOff": "Only syncs while Kaata is open.",
  "menu.sync.bgSync.onToast": "Background sync on.",
  "menu.sync.bgSync.offToast": "Background sync off.",
  "menu.sync.bgSync.failed": "Could not toggle background sync.",
  // Phase 6 — BLE permission rationale shown BEFORE the OS dialogs. Stock
  // Android's "find/connect/relative position of nearby devices?" copy
  // panics non-technical users; this dialog frames it in shopkeeper terms.
  "menu.ble.permRationale.title": "Allow Bluetooth to find nearby phones",
  "menu.ble.permRationale.body":
    "Kaata uses Bluetooth to find your other phone and your staff's phones in the shop. No internet needed. We never share your location.",
  "menu.ble.permRationale.continue": "Continue",
  "menu.ble.permRationale.cancel": "Not now",
  "menu.ble.permDenied.title": "Bluetooth permission needed",
  "menu.ble.permDenied.body":
    "Nearby sync needs Bluetooth permission to find your other phones. Open settings to grant it?",
  "menu.ble.permDenied.openSettings": "Open settings",
  "menu.ble.permDenied.cancel": "Not now",
  "menu.ble.unsupported": "This phone can't broadcast Bluetooth — Nearby sync won't work here.",
  "menu.ble.adapterOff": "Bluetooth is off. Turn it on to sync nearby.",
  // Phase 9 D-FALLBACK-UX — runtime failure toasts surfaced via
  // setMeshFailureBridge. Capability-framing copy ("can still find Kaata
  // phones"), never uses the word "error".
  "menu.ble.peripheralUnsupported":
    "Your phone can't broadcast to others, but it can still find nearby Kaata phones. Ask the other phone to start Nearby sync.",
  "menu.ble.peerHandshakeFailed":
    "Couldn't connect to a nearby phone. They may be from a different Kaata or their session expired.",
  "menu.ble.peerDecryptFailed": "Lost connection to a nearby phone. Retrying.",
  // M2c membership-chain handshake: a v1 peer tried to sync with an
  // anchored vault — they must update before they can participate.
  "menu.ble.peerOutdated": "A nearby kaata needs an update before it can sync.",
  // Battery-optimization prompt (Phase 5.1, reworded for BLE-primary).
  "menu.battery.title": "One last step: allow background",
  "menu.battery.description":
    "Nearby sync needs Android to keep Kaata's Bluetooth scan running while your phone is locked or in your pocket. Next: Settings → Battery → Unrestricted.",
  "menu.battery.confirm": "Open settings",
  "menu.battery.skip": "Skip — turn off Nearby sync",
  // OEM autostart / protected-apps (MIUI/EMUI/ColorOS…). The battery whitelist
  // alone doesn't stop these phones from killing background apps.
  "menu.oemAutostart.title": "Allow Kaata to auto-start",
  "menu.oemAutostart.description":
    "Your phone's brand can still stop Kaata in the background even with battery access. On the next screen, find Kaata and turn ON auto-start (or \"don't restrict / allow background\").",
  "menu.oemAutostart.confirm": "Open auto-start settings",
  // Phase 6 — wifi-upgrade prompt. Surfaced when initial sync is estimated
  // to take >2min over BLE. Body is BLE-aware ("on the same wifi" is the
  // actual requirement); "Cancel sync" was dropped because it was the
  // wrong-default destructive action sandwiched between two non-destructive
  // ones — users who want to abort just toggle the master switch off.
  "wifiUpgrade.title": "Sync ~{count} entries — about {min} min over Bluetooth",
  "wifiUpgrade.body": "Connect both phones to the same wifi to finish in seconds.",
  "wifiUpgrade.tryWifi": "Try wifi",
  "wifiUpgrade.stayBle": "Stay on Bluetooth",
  // Retained for back-compat with older bridges; not surfaced in the
  // canonical Phase 6 prompt.
  "wifiUpgrade.cancel": "Stop syncing",
  "wifiUpgrade.toast.switched": "Switched to wifi for faster sync",
  "wifiUpgrade.toast.fallback": "Couldn't connect over wifi, using Bluetooth",
  "wifiUpgrade.toast.autoDismissed": "Continuing over Bluetooth",
  "wifiUpgrade.toast.searching": "Looking for the other phone on wifi…",
  "menu.account": "Account",
  "menu.account.signIn": "Sign in with Google",
  "menu.account.signIn.choose": "Sign in",
  "menu.account.signIn.apple": "Sign in with Apple",
  "menu.account.signIn.email": "Sign in with email",
  "menu.account.signIn.toast": "Signed in",
  "menu.account.signIn.partialToast":
    "Signed in, but {count} kaata(s) couldn't be restored. Sign in again to retry.",
  "menu.account.signIn.failed": "Couldn't sign in — try again",
  "auth.error.recoveryUnavailable":
    "You're signed in, but your kaatas couldn't be restored. Check your connection and try again.",
  "menu.account.signIn.signingIn": "Signing in…",
  "menu.account.signIn.restoring": "Restoring your kaatas…",
  "menu.account.signOut": "Sign out",
  "menu.account.signOut.pending": "Signing out…",
  "menu.account.signOut.toast": "Signed out",
  "menu.account.signOut.failed": "Couldn't sign out — try again",
  // Profile editing and account settings.
  "account.profile.edit": "Edit profile",
  "account.title": "Account",
  "account.profile.section": "Your details",
  "account.preferences.section": "Preferences",
  "account.kaatas.section": "Kaatas",
  "account.archived.row": "Deleted kaatas",
  "account.save": "Save changes",
  // Account → Sign-in (docs/kaata-accounts.md §7): how this account signs in.
  "account.devices.current": "This device",
  "account.devices.web": "Web browser",
  "account.devices.unknown": "Unknown device",
  "account.devices.seen": "Last active {time}",
  "account.devices.failed": "Couldn't load your devices.",
  "account.signin.password.change": "Change password",
  "account.signin.password.remove": "Remove password",
  "account.signin.password.removeHint": "Sign in with Google or Apple only",
  "account.signin.username": "Username",
  "account.signin.username.hint": "Helps people find your account",
  "account.signin.network": "Couldn't reach Kaata. Check your connection and try again.",
  "account.signin.error": "That didn't work. Try again.",
  "accountPassword.title.set": "Set a password",
  "accountPassword.title.change": "Change password",
  "accountPassword.set.body":
    "Confirm your email and choose a Kaata password to add a backup way to sign in.",
  "accountPassword.set.relayNote":
    "You used Hide My Email with Apple. Enter an email address you can access.",
  "accountPassword.set.codeSent":
    "We sent a 6-digit code to {email}. Enter it with your new password.",
  "accountPassword.set.submit": "Set a password",
  "accountPassword.set.done": "Email sign-in added for {email}.",
  "accountPassword.change.current": "Current password",
  "accountPassword.change.body": "Your other phones and browsers are signed out.",
  "accountPassword.change.submit": "Change password",
  "accountPassword.change.done": "Password changed. Other devices were signed out.",
  "accountPassword.loadFailed": "Couldn't load your account. Check your connection and try again.",
  "accountPassword.set.fixedEmail": "We'll send a 6-digit code to {email}.",
  "accountPassword.remove.title": "Remove your password?",
  "accountPassword.remove.body":
    "From now on you sign in with Google or Apple only. Phones and browsers that signed in with the password are signed out.",
  "accountPassword.remove.cta": "Remove password",
  "accountPassword.remove.done": "Password removed",
  "accountUsername.title": "Username",
  "accountUsername.body":
    "People can find you by your username while Let people find me is on. With a password, you can also use your username to sign in.",
  "accountUsername.rules":
    "3 to 30 characters: lowercase letters, numbers, _ and ., starting with a letter.",
  "accountUsername.save": "Save username",
  "accountUsername.remove": "Remove username",
  "accountUsername.saved": "Username saved",
  "accountUsername.removed": "Username removed",
  // Account settings → Security, and the code after signing in. The web says the
  // same in security-copy.ts, second-step-copy.ts and sessions-copy.ts.
  "security.title": "Security",
  "security.hint": "Sign-in methods, password and devices",
  "security.methods": "Sign-in methods",
  "security.methodsHelp": "Connect Google and Apple, and each of them opens this same account.",
  "security.connect": "Connect",
  "security.connected": "Connected",
  "security.notConnected": "Not connected",
  "security.disconnect": "Disconnect",
  "security.inUseHere": "You signed in with it here. To disconnect it, sign in another way first.",
  "security.isConnected": "{provider} is connected",
  "security.isDisconnected": "{provider} is disconnected",
  "security.askDisconnect": "Disconnect {provider}?",
  "security.askDisconnectBody":
    "You can’t sign in with this {provider} account any more. Phones and browsers that signed in with it are signed out.",
  "security.askDisconnectSameEmail":
    "Phones and browsers that signed in with it are signed out. But {email} is also the address of another way to sign in here, so whoever uses this {provider} account can still get in. To keep someone out, change the password of that {provider} account.",
  "security.identityInUse":
    "This {provider} account already opens another Kaata account. Sign in with it to see what’s in there. If you want both to be one account, write to us on WhatsApp.",
  "security.providerConnected": "Another {provider} account is connected. Disconnect it first.",
  "security.notConfirmed": "{provider} didn’t confirm it. Try again.",
  "security.googleFailed": "Google couldn’t be opened. Check your connection and try again.",
  "security.playServices":
    "Google can’t open on this phone. Update Google Play Services in the Play Store, then try again.",
  "security.passwordHelp": "You can sign in with {email} and your password.",
  "security.passwordHelpUsername":
    "You can sign in with {email} or your username, and your password.",
  "security.noPassword":
    "Set a password to sign in with your email or username too, for example on a phone without Google.",
  "security.setPassword": "Set a password",
  "security.removeHow": "To remove the password, sign in with Google or Apple first.",
  "security.forgotPassword":
    "If you forgot it, sign out and choose “Forgot password?”. We’ll send a code to {email}, so first make sure you can open that mailbox.",
  "security.twoStep": "Two-step verification",
  "security.on": "On",
  "security.twoStepOff":
    "Signing in then also takes a code from an app on your phone. Someone who knows your password still can’t get in.",
  "security.twoStepOn": "Signing in also takes a code from your authenticator app.",
  "security.oldPhones":
    "A phone with Kaata 3.1.1 or older can’t sign in while two-step verification is on. Update Kaata there first.",
  "security.newPhone":
    "New phone? Turn this off and on again to add Kaata to the authenticator app there.",
  "security.codesLeft": "{n} recovery codes left",
  "security.oneCodeLeft": "1 recovery code left",
  "security.noCodesLeft":
    "No recovery codes left. Make new ones before you sign out, in case you lose your phone.",
  "security.turnOn": "Turn on",
  "security.turnOff": "Turn off",
  "security.turnedOn": "Two-step verification is on",
  "security.turnedOff": "Two-step verification is off",
  "security.newCodes": "New recovery codes",
  "security.askNewCodes": "Make new recovery codes?",
  "security.askNewCodesBody": "Your old codes stop working.",
  "security.makeCodes": "Make new codes",
  "security.unsureCodes":
    "We couldn’t tell whether that worked. Your old codes may no longer work, so make new ones before you leave this page.",
  "security.askTurnOff": "Turn off two-step verification?",
  "security.askTurnOffBody":
    "Signing in no longer asks for a code, and your recovery codes stop working.",
  "security.installApp": "Install an authenticator app, for example Google Authenticator.",
  "security.openApp": "Add Kaata to it.",
  "security.openAppLink": "Open the authenticator app",
  "security.noAuthenticatorApp": "No authenticator app opened. Type the key in your app instead.",
  "security.typeKey": "Or type this key in the app:",
  "security.keyInApp":
    "If Kaata is in your authenticator app, enter the code it shows. Otherwise, start again.",
  "security.startSetupAgain": "Start again",
  "security.firstCode": "Enter the six-digit code that the app shows.",
  "security.setupOver": "This took too long. Start again.",
  "security.saveCodes": "Save your recovery codes",
  "security.saveCodesBody":
    "If you lose this phone, each of these codes signs you in once. Write them on paper, or keep them somewhere other than this phone. We can’t show them again.",
  "security.codesHeld": "Save your codes first, then tap “I’ve saved them”.",
  "security.codesFile": "Kaata recovery codes",
  "security.codesFileHelp":
    "Sign in to Kaata, then choose “Use a recovery code”. Each code works once.",
  "security.done": "I’ve saved them",
  "security.copy": "Copy",
  "security.copied": "Copied",
  "security.confirm": "Confirm it’s you",
  "security.confirmPassword": "Enter your password to make this change.",
  "security.confirmEmail": "We’ll send a six-digit code to {email}.",
  "security.confirmAuthenticator": "Two-step verification is on, so this change needs a code.",
  "security.confirmNow": "Confirm",
  "security.codeSent": "Enter the code we sent to {email}.",
  "security.usePassword": "Use my password instead",
  "security.useEmail": "Email me a code instead",
  "security.signInAgain":
    "Sign out, sign in again, and make this change within the first 10 minutes.",
  "security.outdated":
    "This page was out of date and has been updated. Try again if you still need to.",
  "security.unsure": "We couldn’t tell whether that worked. Check your connection and try again.",
  "security.unsureEnable":
    "Two-step verification may already be on. Tap Turn on again before leaving so you can save your recovery codes.",
  "security.unsurePassword":
    "We couldn’t tell whether your password was saved. Press the button again without changing anything.",
  "security.unsureMail": "The code may be on its way. Check your email or ask for another code.",
  "security.unavailable": "This isn’t available right now. Try again in a little while.",
  "security.secondStep": "Enter your code",
  "security.secondStepBody": "Two-step verification is on for this account.",
  "security.appCode": "Code from your authenticator app",
  "security.appCodeHelp": "Open the app and type the six digits it shows for Kaata.",
  "security.recoveryCode": "Recovery code",
  "security.recoveryCodeHelp": "Type one of the codes you saved. Each works once.",
  "security.useRecovery": "Use a recovery code",
  "security.useApp": "Use the authenticator app",
  "security.wrongCode":
    "That code isn’t right, or it was already used. Try the next one. If the app’s codes never work, set the date and time on your phone to automatic.",
  "security.startAgain": "This sign-in is no longer valid. Sign in again.",
  "security.signedOutElsewhere":
    "This phone was signed out of your account. Sign in again to sync.",
  "security.sessions.title": "Active sessions",
  "security.sessions.help":
    "Browsers and phones signed in to your account. Sign out any you don’t know.",
  "security.sessions.activeNow": "Active now",
  "security.sessions.app": "Kaata app",
  "security.sessions.signOut": "Sign out",
  "security.sessions.others": "Sign out everywhere else",
  "security.sessions.ask": "Sign out “{name}”?",
  "security.sessions.askBrowser": "It needs to sign in again to open your kaatas.",
  "security.sessions.askPhone":
    "Records already on that phone stay there. It stops syncing until someone signs in again.",
  "security.sessions.askOthers": "Sign out everywhere else?",
  "security.sessions.askOthersBody":
    "Every other browser and phone is signed out. Phones keep the records already on them, but stop syncing until you sign in again.",
  "security.sessions.signedOut": "“{name}” is signed out.",
  "security.sessions.othersSignedOut": "Every other device is signed out.",
  "security.sessions.in": "{browser} on {system}",
  "security.sessions.browserIn": "Browser on {system}",
  "security.sessions.browsers": "Other browsers ({n})",
  "security.sessions.browsersHelp":
    "Older sign-ins that can’t be told apart. Each ends by itself 30 days after its last use.",
  "security.sessions.android": "Android phone",
  "security.sessions.ios": "iPhone or iPad",
  "provider.google": "Google",
  "provider.apple": "Apple",
  "provider.email": "Email",
  "accountId.label": "Account ID",
  "accountId.help":
    "This number is yours and never changes. Give it to us when you ask for help. While “Let people find me” is on, people can also find you by it.",
  // Phase 7 UX critique #6 — sign-out is destructive (kills server sync
  // until next sign-in), so it gets a ConfirmDialog gate per the
  // documented contract in design-tokens.ts. The body interpolates the
  // current email when known so the user knows which account they're
  // exiting; falls back to a generic phrasing when only the local
  // session exists.
  "menu.account.signOut.confirm.title": "Sign out?",
  "menu.account.signOut.confirm.body":
    "You'll be signed out of {email}. Your local Kaatas stay on this phone, but cloud sync and restore won't work until you sign in again.",
  "menu.account.signOut.confirm.bodyGeneric":
    "Your local Kaatas stay on this phone, but cloud sync and restore won't work until you sign in again.",
  "menu.account.signOut.confirm.cta": "Sign out",
  "menu.account.switch": "Switch account",
  "menu.account.localOnlyHint": "Sign in to enable backup + sync across phones.",
  // ABOUT section
  "menu.about": "About",
  "account.appHealth.section": "App health",
  "account.appHealth.details": "Detailed diagnostics",
  "account.appHealth.detailsHint": "Memory & crash info",
  "account.privacy.section": "Privacy & data",
  "account.discovery.label": "Let people find me",
  "account.discovery.hint":
    "On by default. People can find you by name, username, account ID or full phone number. Your phone and email stay hidden. While this is on, your profile shows your daily activity levels. Turn it off to hide from people outside your friends list. Friends can still find you by name or username.",
  "account.discovery.failed":
    "Couldn't save your search visibility. Check your connection and try again.",
  "peopleSearch.title": "People on Kaata",
  "peopleSearch.onKaata": "On Kaata",
  "peopleSearch.placeholder": "Name, @username or phone",
  "peopleSearch.loading": "Searching Kaata…",
  "peopleSearch.failed": "Couldn't search Kaata. Try again.",
  "peopleSearch.empty": "No people found on Kaata",
  "peopleSearch.more": "Keep typing to narrow your search",
  "peopleSearch.add": "Add",
  "peopleSearch.signIn": "Sign in to find people on Kaata",
  "peopleSearch.local": "In your kaata",
  "peopleSearch.existing": "In your kaata",
  "peopleSearch.friend": "Friend",
  "peopleSearch.connectTitle": "Open an account with {name}",
  "peopleSearch.connectHint":
    "They will receive an account invitation in Kaata. The account is shared only after they accept.",
  "peopleSearch.send": "Send invitation",
  "peopleSearch.sent": "Invitation sent in Kaata",
  "peopleSearch.sendFailed": "Could not send the invitation. Try again.",
  "peopleSearch.requestCooldown":
    "This person recently declined your invitation. Try again in a few minutes.",
  "peopleSearch.requestPending":
    "An invitation from this Kaata is already pending. Wait for their reply or cancel the earlier invitation.",
  "peopleSearch.requestEnded":
    "This invitation has ended. Cancel it in the contact’s sharing options, then send a new one.",
  "peopleSearch.unavailable": "This person is no longer available for new invitations.",
  "peopleSearch.archived": "This contact is archived. Restore it before connecting.",
  "peopleSearch.requestBody": "{name} invited you to share a tally.",
  "peopleSearch.review": "Review",
  "peopleSearch.decline": "Decline",
  "peopleSearch.requestsFailed": "Could not load invitations. Tap to retry.",
  "peopleSearch.requestsTitle": "Shared tally requests",
  "friends.title": "Friends",
  "friends.hint": "People you've both agreed to add on Kaata.",
  "friends.empty": "No friends yet",
  "friends.loading": "Loading friends…",
  "friends.searchEmpty": "No friends match your search.",
  "friends.offline": "Connect to load your friends.",
  "friends.emptyHint":
    "Find someone using your usual search, open their profile, and send a friend request.",
  "friends.failed": "Couldn't load your friends. Try again.",
  "friends.more": "Load more",
  "friends.requestsTitle": "Friend requests",
  "friends.requestBody": "{name} sent you a friend request.",
  "friends.requestsFailed": "Couldn't load friend requests. Tap to try again.",
  "peopleProfile.title": "Profile",
  "profileActivity.title": "Activity",
  "profileActivity.days": "{days} active days in the last year",
  "profileActivity.day": "1 active day in the last year",
  "profileActivity.mon": "Mon",
  "profileActivity.wed": "Wed",
  "profileActivity.fri": "Fri",
  "profileActivity.less": "Less",
  "profileActivity.more": "More",
  "profileActivity.previousDay": "Previous day",
  "profileActivity.nextDay": "Next day",
  "profileActivity.level.0": "No activity",
  "profileActivity.level.1": "Low activity",
  "profileActivity.level.2": "Moderate activity",
  "profileActivity.level.3": "High activity",
  "profileActivity.level.4": "Very high activity",
  "profileActivity.loadFailed": "Couldn't load your activity.",
  "peopleProfile.connection": "Connection",
  "peopleProfile.gold": "Kaata Gold",
  "peopleQr.title": "Connect by QR",
  "peopleQr.myCode": "My code",
  "peopleQr.scanCode": "Scan code",
  "peopleQr.showHint": "Have the other person scan this code to open your Kaata profile.",
  "peopleQr.scanHint": "Point your camera at their Kaata profile QR code.",
  "peopleQr.hidden": "Turn on Let people find me in Account settings to show your QR code.",
  "peopleQr.cameraHint": "Allow camera access to scan a Kaata profile QR code.",
  "peopleQr.cameraFailed": "Couldn't start the camera. Try again.",
  "peopleQr.invalid": "This isn’t a Kaata profile QR code.",
  "peopleQr.own": "This is your own QR code.",
  "peopleQr.scanAgain": "Scan again",
  "peopleQr.loadFailed": "Couldn't load your QR code. Try again.",
  "peopleQr.codeLabel": "Your Kaata profile QR code",
  "peopleQr.share": "Share QR code",
  "peopleQr.shareFailed": "Couldn't share your QR code. Try again.",
  "peopleProfile.loading": "Loading profile…",
  "peopleProfile.unavailable": "This profile is unavailable.",
  "peopleProfile.failed": "Couldn't load this profile. Try again.",
  "peopleProfile.retry": "Try again",
  "peopleProfile.offline": "You're offline. Connect to view this profile and manage requests.",
  "peopleProfile.signIn": "Sign in to view Kaata profiles.",
  "peopleProfile.signInAction": "Sign in",
  "peopleProfile.addFriend": "Add friend",
  "peopleProfile.incoming": "{name} wants to be your friend.",
  "peopleProfile.accept": "Accept friend request",
  "peopleProfile.decline": "Decline",
  "peopleProfile.outgoing": "Friend request sent",
  "peopleProfile.cancel": "Cancel request",
  "peopleProfile.friends": "Friends",
  "peopleProfile.friendHint":
    "Friendship helps you find each other. Shared tallies and Kaata access need separate invitations.",
  "peopleProfile.actionFailed":
    "We couldn't confirm that change. Refresh the profile to check its status.",
  "peopleProfile.refresh": "Refresh profile",
  "peopleProfile.remove": "Remove friend",
  "peopleProfile.removeTitle": "Remove friend?",
  "peopleProfile.removeBody":
    "Remove {name} from your friends? Shared tallies and Kaata memberships will stay as they are.",
  "peopleProfile.own": "This is your profile",
  "peopleProfile.ownAccount": "Account settings",
  "peopleProfile.view": "View profile",
  "peopleProfile.actions": "In your Kaata",
  "peopleProfile.addPrivateCustomer": "Add private customer",
  "peopleProfile.addPrivateHint": "Keep this customer and their tallies in {kaata}.",
  "peopleProfile.addPrivateFailed": "Couldn't add this customer. Tap to try again.",
  "peopleProfile.shareTally": "Invite to share tallies",
  "peopleProfile.shareTallyHint": "Send them an invitation to join the tally in {kaata}.",
  "peopleProfile.openTally": "Open customer",
  "peopleProfile.openTallyHint": "See your tallies and balance with them in {kaata}.",
  "peopleProfile.tallyPending": "Account invitation sent",
  "peopleProfile.tallyPendingHint": "Waiting for them to accept your account invitation.",
  "peopleProfile.managePendingHint":
    "Waiting for them to join. Open the account to manage the invitation.",
  "peopleProfile.tallyDeclinedHint":
    "They declined the invitation. You can still view your records.",
  "peopleProfile.tallySyncHint": "Sync this Kaata to view the account on this device.",
  "peopleProfile.inviteMember": "Invite as a member",
  "peopleProfile.inviteMemberHint": "Give them access to {kaata} with a role you choose.",
  "peopleProfile.memberPending": "Kaata invitation pending",
  "peopleProfile.memberPendingHint": "Waiting for them to accept the {role} role in {kaata}.",
  "peopleProfile.memberActiveHint": "{role} in {kaata}. You can also share a tally separately.",
  "peopleProfile.memberManageHint":
    "The {role} invitation for {kaata} is pending. Tap to review or update it.",
  "peopleProfile.noKaata": "Choose a Kaata to open an account or invite a member.",
  "peopleProfile.actionUnavailable": "Your role in this Kaata does not allow this action.",
  "peopleProfile.actionsFailed": "Couldn't load sharing options. Try again.",
  "peopleProfile.currentKaata": "Current Kaata: {kaata}",
  "peopleProfile.backToProfile": "Back to profile",
  "peopleProfile.cooldown": "Please wait a few minutes before sending another friend request.",
  "peopleProfile.requestLimit": "There are too many pending friend requests. Try again later.",
  "peopleProfile.friendRequired": "Become friends first to send new requests to this profile.",
  "peopleSearch.saveAs": "Save contact as",
  "peopleSearch.newContact": "New contact",
  "peopleSearch.existingContact": "Use an existing contact",
  "peopleSearch.chooseContact": "Choose a contact",
  "peopleSearch.contactHint":
    "Choose an existing contact to keep their tallies together, or add a new one.",
  "account.privacy.label": "Privacy policy",
  "account.deleteAccount.label": "Delete account",
  "account.deleteAccount.hint": "30 days to recover by signing back in",
  "account.deleteAccount.confirm.title": "Delete your account?",
  "account.deleteAccount.confirm.body":
    "We will back up your saved tallies, sign you out and clear this phone. Your account and cloud data will be kept for 30 days, then permanently deleted. Sign back in within 30 days to cancel and restore saved cloud data you still have access to. Private reminders and Not sent drafts are only on this phone and will be lost, so note down any you need. Export statements of shared accounts you can no longer reach from the customer's page first. Previously purged data cannot return. Other participants keep shared tally history. Deletion does not settle a balance.",
  "account.deleteAccount.confirm.cta": "Delete account",
  "account.deleteAccount.preparing": "Saving a recovery copy…",
  "account.deleteAccount.backupFailed":
    "Deletion did not finish. Keep this phone's data, check your connection and finish syncing before trying again.",
  "account.deleteAccount.graceUnavailable":
    "Recovery protection is not available yet. Your account and this phone's data have been kept. Try again later.",
  "account.deleteAccount.recovered": "Deletion cancelled. Your cloud kaatas can be restored.",
  "account.deleteAccount.lateEdits":
    "New changes are safely kept on this phone. Sign in again with the same account to cancel deletion and back them up.",
  "account.deleteAccount.restoring": "Deletion cancelled. Restoring your kaatas…",
  "account.deleteAccount.failed":
    "Couldn't delete your account. Check your connection and try again.",
  "account.deleteAccount.authRequired":
    "Sign in again before deleting your account. Your local ledger has not been removed.",
  // Retired installation (HTTP 410, InstallRetiredError in lib/auth.ts): an
  // account this phone was signed in to has been deleted, so the server refuses
  // this install for sign-in and check-in. Shown by both sign-in error paths
  // and as a notice on Account; only the destructive confirmation erases.
  // Don't overstate it: the ledger keeps working offline and store updates
  // still arrive. Only signing in and backing up need the reset.
  "account.retired.title": "This phone's account was deleted",
  "account.retired.body":
    "The account this phone last signed in to was deleted. Your kaatas still work on this phone. If it was deleted less than 30 days ago, sign in with the same account to cancel the deletion and get everything back. Otherwise, to sign in or back up again, export anything you need first, then reset this phone, which erases everything Kaata keeps on it.",
  // While the account is inside its 30-day grace window (the server says so).
  "account.retired.pendingTitle": "Account deletion pending",
  "account.retired.pendingBody":
    "This phone's account will be deleted for good on {date}. Sign in with the same account before then to cancel the deletion and get everything back. Your kaatas still work on this phone meanwhile.",
  "account.retired.signInCancel": "Sign in to cancel deletion",
  "account.retired.reset": "Reset this phone",
  "account.retired.confirm.title": "Reset this phone?",
  "account.retired.confirm.body":
    "This erases everything Kaata keeps on this phone, including every kaata, person and tally. Export anything you need first. This cannot be undone.",
  "account.retired.confirm.cta": "Erase and reset",
  "account.retired.failed": "Couldn't reset this phone. Try again.",

  // Vault create (Phase 5.2 — Add a Kaata)
  // Outside onboarding, a Kaata can be for personal, household, or business use.
  "vaultNew.title": "Name your Kaata",
  // UX-fix #1: forced post-archive-last entry-point title. The back
  // chevron is hidden in this mode (no parent to pop to); the title
  // shifts to a directive framing so the screen reads as "you must
  // complete this".
  "vaultNew.titleForced": "Name your Kaata to continue",
  "vaultNew.name.label": "Kaata name",
  "vaultNew.name.placeholder": "Your full name or name of your store/business",
  "vaultNew.name.placeholderNamed": "{name} or name of your store/business",
  "vaultNew.name.required": "Name is required",
  "vaultNew.currency.label": "Default currency",
  "vaultNew.currency.hint": "Choose one or more currencies. Star the default for new tallies.",
  "vaultNew.localOnlyHint":
    "You are not signed in. This Kaata will live only on this phone until you sign in.",
  "vaultNew.submit": "Create Kaata",
  "vaultNew.created": "Created {name}",
  "vaultNew.failed": "Failed to create kaata",

  // Vault pair (owner side) — Phase 5 server-anchor + Phase 7 local-CA
  "vaultPair.title": "Pair a phone to this Kaata",
  // Briar-style two-way scan — owner side (scan the joiner's code back).
  "vaultPair.twoWay.step1": "1. Let the other phone scan this code.",
  "vaultPair.twoWay.step2": "2. Then scan their code to finish.",
  "vaultPair.twoWay.scanTheirCode": "Scan their code",
  "vaultPair.twoWay.splitHint": "Show your code and scan theirs — at the same time.",
  "vaultPair.twoWay.yourCode": "Your code",
  "vaultPair.twoWay.theirCode": "Their code",
  "vaultPair.twoWay.scanning.hint": "Point at the other phone's code",
  "vaultPair.twoWay.scanAgain": "Scan again",
  "vaultPair.twoWay.wrongCode":
    "That's not the other phone's pairing code. Ask them to show their code, then scan it.",
  "vaultPair.twoWay.bound.headline": "{name} can join now",
  "vaultPair.twoWay.bound.body":
    "Their phone is syncing. You can close this once the other phone shows it joined.",
  "vaultPair.twoWay.bound.headlineNoName": "Their phone can join now",
  "vaultPair.twoWay.bound.startOver": "Wrong phone? Start over",
  // Owner must STAY on this screen until the joiner connects — leaving tears
  // down the RFCOMM listener the joiner is dialing. Wait, don't show "Done".
  "vaultPair.twoWay.bound.connecting": "Keep this screen open — {name}'s phone is connecting…",
  "vaultPair.twoWay.bound.connectingNoName": "Keep this screen open — their phone is connecting…",
  "vaultPair.twoWay.paired.headline": "Paired with {name}",
  "vaultPair.twoWay.paired.headlineNoName": "Paired",
  "vaultPair.twoWay.paired.body":
    "You're connected. Changes sync over Bluetooth when the phones are nearby.",
  "vaultPair.twoWay.camera.headline": "Allow camera",
  "vaultPair.twoWay.camera.body": "Kaata needs the camera to scan the other phone's code.",
  "vaultPair.twoWay.camera.allow": "Allow camera",
  "vaultPair.headline": "Pair another phone to",
  "vaultPair.instructions.local":
    "On the OTHER phone (the one you want to add):\n" +
    "1. Open Kaata.\n" +
    "2. Tap the profile icon (top-right) → Add a Kaata → Scan a pairing code.\n" +
    "3. Point its camera at the code below.",
  "vaultPair.instructions.server":
    "On the OTHER phone (the one you want to add):\n" +
    "1. Sign in to the same Kaata account.\n" +
    "2. Tap the profile icon (top-right) → Add a Kaata → Scan a pairing code.\n" +
    "3. Point its camera at the code below.",
  "vaultPair.codeExpired": "Code expired",
  "vaultPair.generating": "Generating…",
  "vaultPair.issueFailed": "Couldn't create the pairing code. Check your connection and try again.",
  "vaultPair.toast.paired": "A phone joined — synced over Bluetooth",
  "vaultPair.expiresIn": "Expires in {time}",
  "vaultPair.generateNew": "Generate a new code",
  "vaultPair.sendLink": "Send link instead",
  "vaultPair.sendLink.opening": "Opening…",
  "vaultPair.shareLinkMessage": "Pair my other phone with Kaata: {url}",
  "vaultPair.shareLinkReady": "Link ready to share",
  "vaultPair.shareLinkFailed": "Couldn't share link",
  "vaultPair.noActiveKaata": "No active kaata",
  "vaultPair.vaultNotFound": "Kaata not found",
  "vaultPair.signInFirst": "Sign in first to pair a phone",
  "vaultPair.loadFailed": "Failed to load pairing",
  "vaultPair.fineprint.local":
    "The other phone does NOT need to be signed in — pairing is direct between the two phones over Bluetooth.",
  "vaultPair.fineprint.server":
    'The other phone must be signed in to the same Kaata account as this one. To invite someone else (a different account), use "Invite member" instead.',
  // D-PAIR-WITH-ROLE — role picker on pair.tsx
  "vaultPair.role.title": "Choose this phone's role on",
  "vaultPair.role.subtitle":
    "Pick what the other phone is allowed to do once paired. You can change this later.",
  "vaultPair.role.owner": "Owner",
  "vaultPair.role.owner.body":
    "Full control. Can add or remove members, change roles, edit and delete anything.",
  "vaultPair.role.editor": "Editor",
  "vaultPair.role.editor.body":
    "Day-to-day staff. Can add and edit tallies, but cannot manage members.",
  "vaultPair.role.viewer": "Viewer",
  "vaultPair.role.viewer.body": "Can view balances and tallies and leave tally notes.",
  "vaultPair.role.continue": "Show pairing code",
  "vaultPair.role.committed": "This code grants the role: {role}",

  // Vault pair (scanner side)
  "vaultPairScan.title": "Scan pairing code",
  // Briar-style two-way scan — joiner side (show your code back to the owner).
  "vaultPairScan.showIdentity.headline": "Show this to the shopkeeper",
  "vaultPairScan.showIdentity.body":
    "They scan this code to add you. Tap Continue after they've scanned it.",
  "vaultPairScan.showIdentity.continue": "Continue",
  "vaultPairScan.permission.headline": "Camera access needed",
  "vaultPairScan.permission.body":
    "Kaata needs the camera to scan the pairing code shown on the other phone. We do not record or upload any photos.",
  "vaultPairScan.permission.allow": "Allow camera",
  "vaultPairScan.scanning.hint": "Point the camera at the QR code shown on the OTHER phone",
  "vaultPairScan.confirm.prefix": "Join",
  "vaultPairScan.confirm.body.local":
    "This phone will become a second device on the kaata. Both phones will sync over Bluetooth when close to each other — no internet needed.",
  "vaultPairScan.confirm.body.server":
    "This phone will become a second device on the kaata. Your entries will sync over the internet, and also peer-to-peer when both phones are near each other.",
  "vaultPairScan.confirm.join": "Join kaata",
  "vaultPairScan.confirm.rescan": "Re-scan",
  "vaultPairScan.joining": "Joining {name}…",
  "vaultPairScan.joined.headline": "Paired with",
  "vaultPairScan.joined.body.local":
    "Both phones will sync over Bluetooth when close to each other. Nearby sync is on.",
  "vaultPairScan.joined.body.syncing":
    "You're in. The first sync didn't finish — it'll catch up automatically in the background while the phones are near each other.",
  "vaultPairScan.joined.body.server":
    "Both phones will sync over the internet, and over Bluetooth when nearby. Nearby sync is on.",
  "vaultPairScan.toast.pairedNearby": "Paired — now syncing nearby",
  "vaultPairScan.toast.joinedSyncing": "Joined — syncing in the background",
  // Briar-faithful: after the joiner scans, KEEP showing its code so the owner
  // can scan it back. Not "joined" until the mutual handshake actually lands.
  "vaultPairScan.connecting.headline": "Now let them scan your code",
  "vaultPairScan.connecting.body":
    "Show this to {name}. Pairing finishes the moment they scan it on their phone.",
  "vaultPairScan.connecting.status": "Connecting…",
  "vaultPairScan.awaiting.headline": "Waiting for the other phone",
  "vaultPairScan.awaiting.body":
    "Ask {name} to scan this code on their phone — their screen has a camera too. Pairing finishes the moment they do.",
  // One-way scan: couldn't reach the host after scanning its code.
  "vaultPairScan.awaiting.hostHeadline": "Couldn't reach the other phone",
  "vaultPairScan.awaiting.hostBody":
    "Make sure the other phone is still showing its code, Bluetooth is on, and the phones are close. Then try again.",
  "vaultPairScan.error.headline": "Couldn't pair",
  "vaultPairScan.error.signInRequired": "Sign in to the same account as the other phone first.",
  "vaultPairScan.error.accountMismatch":
    "This code was issued for a different account. Ask the owner to send you an email invitation instead.",
  "vaultPairScan.error.generic": "Pairing failed",
  "vaultPairScan.error.expired":
    "This pairing code has expired. Ask the owner to generate a new one.",
  "vaultPairScan.error.unsupported":
    "This code is from a newer version of Kaata. Update the app and try again.",
  "vaultPairScan.error.malformed":
    "Couldn't read this code. Make sure you scanned a Kaata pairing code.",
  "vaultPairScan.error.scannedJoinCode":
    "That's the other phone's join code. On the phone that HAS the kaata, open it → Members → Add member, then scan that code.",
  // Joiner split-screen: tells the scanner which phone's code to point at.
  "vaultPairScan.split.hint": "Scan the code on the phone that has the kaata.",
  "vaultPairScan.split.yourCode": "Your code (so they can add you)",
  "vaultPairScan.split.theirCode": "The kaata's code",
  // D-PAIR-WITH-ROLE — confirmation screen role surfacing
  "vaultPairScan.confirm.asRole": "as {role}",
  "vaultPairScan.confirm.roleMissing": "Role not specified in this code — joining as Editor.",

  // Pair deep link (app/pair/[token].tsx) — the "Send link instead" flow.
  // Mirrors the vaultPairScan.* scanner copy but speaks about a LINK, not
  // a code, because the user got here by tapping a shared URL. Keys that
  // matched the scanner copy verbatim are reused from vaultPairScan.*
  // (signInRequired, generic, joining, headline, toast.pairedNearby,
  // confirm.join).
  "pairLink.title": "Pair phones",
  "pairLink.unsupported.title": "Scan the code in person",
  "pairLink.unsupported.body":
    "Pairing by link is no longer supported. Ask the owner to show you the pairing QR code and scan it from this phone while you're near each other.",
  "pairLink.signin.body": "Sign in to the SAME account as the other phone to complete pairing.",
  "pairLink.confirm.title": "Join {name}?",
  "pairLink.confirm.body":
    "This phone will become a second device on the kaata. Your entries will sync over the internet, and also peer-to-peer when both phones are on the same wifi.",
  // {id} is the first 8 chars of the issuer's account_id — a fingerprint
  // hint so the user can spot wrong-account links before tapping Join.
  "pairLink.confirm.fromAccount": "From account {id}…",
  "pairLink.joined.title": "Paired with\n{name}",
  "pairLink.joined.body": "Both phones will now sync when on the same wifi. Shop Mode is on.",
  "pairLink.error.missingData": "This pairing link is missing data. Ask the owner to resend it.",
  "pairLink.error.expired": "This pairing link has expired. Ask the owner to generate a new one.",
  "pairLink.error.malformed":
    "This pairing link is malformed. Make sure you opened it from the original message.",
  "pairLink.error.accountMismatch":
    "This link was issued for a different account. Ask the owner to send you an email invitation instead.",

  // Vault settings — Phase 7 UX critique #8 (translated).
  "vaultSettings.title": "Kaata settings",
  "vaultSettings.role.owner": "Owner",
  "vaultSettings.role.manager": "Admin",
  "vaultSettings.role.editor": "Editor",
  "vaultSettings.role.clerk": "Clerk",
  "vaultSettings.role.viewer": "Viewer",
  "vaultSettings.section.details": "Details",
  "vaultSettings.section.members": "Members",
  "vaultSettings.section.activity": "Activity",
  "vaultSettings.section.danger": "Danger zone",
  "vaultSettings.section.membership": "Membership",
  "vaultSettings.name.label": "Kaata name",
  "vaultSettings.name.required": "Name is required",
  // Own key rather than reusing entry.save/personEdit.save — shared keys
  // across unrelated screens is how a later reword on one surface silently
  // rewrites another (the personAdd.title lesson).
  "vaultSettings.name.save": "Save",
  "vaultSettings.currency.label": "Default currency",
  "vaultSettings.currency.hint":
    "Selected automatically for new tallies. Each saved tally keeps its own currency.",
  "vaultSettings.currencies.label": "Currencies for this Kaata",
  "vaultSettings.currencies.search": "Search currencies",
  "vaultSettings.currencies.limit":
    "You can enable up to 64 currencies. Turn one off to add another.",
  "vaultSettings.currencies.hint":
    "Choose currencies for new tallies. Tap a star to set the default. Existing tallies keep their currency.",
  "vaultSettings.currencies.default": "Default currency",
  "vaultSettings.section.bills": "Bills",
  "vaultSettings.billMessage.label": "Default message",
  "vaultSettings.billMessage.hint": "Edit the WhatsApp reminder for this Kaata.",
  "vaultSettings.billMessage.help":
    "Choose a language to edit. Balances are added automatically if you leave them out.",
  "vaultSettings.billMessage.name": "Customer name",
  "vaultSettings.billMessage.kaata": "Kaata name",
  "vaultSettings.billMessage.balances": "Balances",
  "vaultSettings.billMessage.preview": "Example message",
  "vaultSettings.billMessage.saved": "Default WhatsApp message updated",
  "vaultSettings.billMessage.changed":
    "Someone changed this message. Reopen the editor to see the latest version.",
  "vaultSettings.billMessage.invalid": "Enter a message of up to {max} characters.",
  "vaultSettings.billLinks.label": "Send bill links",
  "vaultSettings.billLinks.hint":
    "Anyone with the link can open the bill, notes and included files. Turning this off stops new links.",
  "vaultSettings.billLinks.saved": "Bill links updated",
  "vaultSettings.billLinks.enabled": "Bill links enabled",
  "vaultSettings.billLinks.disabled": "Bill links disabled",
  "vaultSettings.billLinks.saveFailed": "Couldn't save this setting. Try again.",
  "vaultSettings.currencies.defaultSummary": "Default: {currency}",
  "vaultSettings.currencies.selectedCount": "{count} selected",
  "vaultSettings.currencies.setDefault": "Set {currency} as default",
  "vaultSettings.currencies.changed":
    "Currency settings changed. Close and reopen this list to review the latest choices.",
  "vaultSettings.viewOnly": "View only — owner permission required.",
  "vaultSettings.toast.noActive": "No active Kaata",
  "vaultSettings.toast.notFound": "Kaata not found",
  "vaultSettings.toast.loadFailed": "Failed to load Kaata",
  "vaultSettings.toast.saved": "Kaata renamed",
  "vaultSettings.toast.saveFailed": "Couldn't save name. Try again.",
  "vaultSettings.toast.currencyUpdated": "Currency updated",
  "vaultSettings.toast.currencyFailed": "Failed to update currency",
  "vaultSettings.toast.archived": "Kaata deleted",
  "vaultSettings.toast.archiveFailed": "Couldn't delete. Try again.",
  "vaultSettings.archive.success": "Kaata deleted. You can restore it for 30 days.",
  // UX-fix: include the OLD vault name so the user reads the toast as a
  // direct consequence ("Deleted X. … Switched to Y.") instead of an
  // incidental notification ("Switched to Y."). Both names are
  // interpolated.
  "vaultSettings.archive.successSwitched":
    "Deleted {old}. You can restore it for 30 days. Switched to {name}.",
  "vaultSettings.archive.successNeedNew": "Kaata deleted. Create a new Kaata to continue.",
  // UX-fix #1 (Phase 7 finalize): when the just-archived vault was the
  // last active one BUT archived vaults exist, the user is routed to
  // /vault/archived first — restoring is a faster recovery than
  // re-creating, and the user just intentionally archived this vault.
  "vaultSettings.archive.successNeedRestore": "Kaata deleted. You can restore it here for 30 days.",
  "vaultSettings.toast.left": "Left Kaata",
  "vaultSettings.toast.leaveFailed": "Failed to leave",
  "vaultSettings.row.members": "Members",
  "vaultSettings.row.members.hint.one": "1 person",
  "vaultSettings.row.members.hint.many": "{count} people",
  "vaultSettings.row.invite": "Invite member",
  "vaultSettings.row.invite.hint": "Email-anchored invitation",
  "vaultSettings.row.addPhone": "Add a phone",
  "vaultSettings.row.addPhone.hint": "Pair another phone you own",
  "vaultSettings.row.audit": "View audit log",
  "vaultSettings.row.audit.hint.owner": "All Kaata activity",
  "vaultSettings.row.audit.hint.editor": "Your actions",
  "vaultSettings.row.audit.viewerEmpty": "Audit log is not available for viewers.",
  "vaultSettings.row.transfer": "Transfer ownership",
  "vaultSettings.row.leave": "Leave Kaata",
  "vaultSettings.row.archive": "Delete Kaata",
  "vaultSettings.row.unarchive": "Restore Kaata",
  "vaultSettings.toast.unarchived": "Kaata restored",
  "vaultSettings.toast.unarchiveFailed": "Couldn't restore. Try again.",
  "vaultSettings.confirm.archive.title": "Delete this Kaata?",
  "vaultSettings.confirm.archive.titleNamed": "Delete “{name}”?",
  "vaultSettings.confirm.archive.body":
    "It disappears for everyone who has access. You can restore it for 30 days. After that, its customers and entries are deleted for good.",
  "vaultSettings.confirm.archive.cta": "Delete",
  "vaultSettings.confirm.leave.title": "Leave this Kaata?",
  "vaultSettings.confirm.leave.body.owner":
    "You're an owner. If you're the only one, you'll be asked to transfer ownership or delete this Kaata.",
  "vaultSettings.confirm.leave.body.member":
    "You will lose access to this Kaata's ledger. The owner can re-invite you later.",
  "vaultSettings.confirm.leave.cta": "Leave",
  "vaultSettings.leave.lastOwner.title": "You're the only owner",
  "vaultSettings.leave.lastOwner.body":
    "If you leave, this Kaata will have no admin. You won't be able to invite people, change settings, or delete it later. Delete it instead, or pass ownership to a member first.",
  "vaultSettings.leave.lastOwner.archive": "Delete instead",
  "vaultSettings.leave.lastOwner.transfer": "Transfer ownership",
  "vaultSettings.leave.lastOwner.cancel": "Cancel",
  "vaultSettings.confirm.transfer.title": "Transfer ownership?",
  "vaultSettings.confirm.transfer.body":
    "Pick another member to become the new owner. You'll be demoted to editor unless you also choose to leave.",
  "vaultSettings.confirm.transfer.cta": "Choose member",

  "ownershipTransfer.title": "Transfer ownership",
  "ownershipTransfer.intro":
    "Invite someone to take over this Kaata. You stay the owner until they accept, then keep access as an Editor. Update all phones that use this Kaata before transferring.",
  "ownershipTransfer.ownerOnly": "Only the owner can transfer this Kaata.",
  "ownershipTransfer.signedOut": "Sign in to create an ownership invitation.",
  "ownershipTransfer.offline": "Connect to the internet to manage this ownership invitation.",
  "ownershipTransfer.unavailable":
    "This Kaata must be active, fully synced and owned by your signed-in account before you can transfer it.",
  "ownershipTransfer.loadFailed":
    "Couldn't check ownership invitations. Try again before creating a link.",
  "ownershipTransfer.refresh": "Check status",
  "ownershipTransfer.recipient": "New owner",
  "ownershipTransfer.emailHint":
    "They must sign in with this email to accept. Forwarding the link to someone else won't give them ownership.",
  "ownershipTransfer.create": "Create ownership link",
  "ownershipTransfer.confirmTitle": "Invite a new owner?",
  "ownershipTransfer.confirmBody":
    "{email} will be able to accept ownership of this entire Kaata, including its members and shared ledgers. Until they accept, you remain the owner. After they accept, you'll stay as an Editor and only the new owner can transfer ownership back to you.",
  "ownershipTransfer.created": "Ownership invitation created",
  "ownershipTransfer.pending": "Waiting for acceptance",
  "ownershipTransfer.expires": "Expires {when}",
  "ownershipTransfer.pendingHint":
    "You are still the owner. The recipient becomes the owner only after signing in and accepting this invitation.",
  "ownershipTransfer.linkNotStored":
    "For privacy, the link is only available on the screen where it was created. To get a new link, cancel this invitation and create another.",
  "ownershipTransfer.shareEmail": "Send by email",
  "ownershipTransfer.shareMessage":
    "I'm inviting you to become the owner of {name} in Kaata. Sign in with your invited email and review the transfer here: {url}",
  "ownershipTransfer.emailSubject": "Ownership invitation for {name}",
  "ownershipTransfer.shareUnavailable":
    "Couldn't open the messaging app. You can copy the link instead.",
  "ownershipTransfer.cancel": "Cancel invitation",
  "ownershipTransfer.cancelTitle": "Cancel ownership invitation?",
  "ownershipTransfer.cancelBody":
    "The link will stop working. You will remain the owner and can invite someone else.",
  "ownershipTransfer.cancelled": "Ownership invitation cancelled",
  "ownershipTransfer.alreadyPending":
    "An ownership invitation is already pending. Check its status or cancel it before creating another.",
  "ownershipTransfer.selfTransfer": "Choose another person. You already own this Kaata.",
  "ownershipTransfer.failed":
    "Couldn't update the ownership invitation. Check your connection and try again.",
  "ownershipTransfer.existingMember": "Choose an existing member",
  "ownershipTransfer.existingMemberHint": "Transfer directly to someone already in this Kaata",

  // Vault members — Phase 7 UX critique #8 (translated).
  "members.title": "Members",
  "members.section.members": "Members ({count})",
  "members.section.pending": "Pending invites ({count})",
  "members.empty": "No members yet.",
  "members.finishingSetup": "Finishing setup",
  "members.finishingSetupHint": "The invitation was accepted. Membership is still syncing.",
  "members.rejoin.section": "Ready to rejoin",
  "members.rejoin.hint":
    "These former members accepted a new invitation. Restore access to let them rejoin.",
  "members.rejoin.restore": "Restore access",
  "members.rejoin.restoring": "Restoring access…",
  "members.rejoin.confirmTitle": "Restore this member’s access?",
  "members.rejoin.confirmBody":
    "{name} accepted your new invitation as {role}. Restore their access to this Kaata?",
  "members.rejoin.saved": "Access restored for {name}",
  "members.rejoin.failed":
    "Couldn't confirm access was restored. The member list will refresh before you can try again.",
  "members.rejoin.loadFailed":
    "Couldn't check who is ready to rejoin. Check your connection and try again.",
  "members.rejoin.retry": "Check returning members",
  "members.nameUnavailable": "Name unavailable",
  "members.youSuffix": " (You)",
  "members.transferBanner": "Tap a member to transfer ownership to them.",
  // D-OFFLINE-ADD-MEMBER + D-UI-UNIFICATION — primary/secondary add-member rows
  "members.row.addMember": "Add member",
  "members.row.addMember.hint": "Show QR for in-person setup — works offline",
  "members.row.sendInvite": "Send invite link",
  "members.row.sendInvite.hint": "Email a join link — requires internet",
  "members.expiresIn.soon": "soon",
  "members.expiresIn.hours": "in {hours}h",
  "members.expiresIn.days": "in {days}d",
  "members.expiresLabel": "Expires {when}",
  "members.toast.noActive": "No active Kaata",
  "members.toast.loadFailed": "Failed to load members",
  "members.toast.roleUpdated": "Role updated",
  "members.toast.cannotChangeSelf": "You can't change your own role.",
  "members.toast.roleFailed": "Failed to change role",
  "members.toast.removed": "Member removed",
  "members.toast.removeFailed": "Failed to remove member",
  // UX critique #2: name the recipient in the success toast — it's both
  // a confirmation-of-correctness signal and feels far less terse than
  // the plain "Ownership transferred" the older copy used.
  "members.toast.transferred": "Ownership transferred to {name}",
  "members.toast.transferFailed": "Failed to transfer",
  "members.toast.transferSyncRequired":
    "This phone needs to finish syncing before transferring ownership. Connect to the internet, let this Kaata sync, then try again.",
  // UX critique #6: specific error toasts for the three diagnosable
  // failure modes the router can surface. Each one names the situation
  // so the user understands what to do next.
  "members.toast.transferNotMember":
    "{name} is no longer a member of this Kaata. The list has been refreshed.",
  "members.toast.transferPartialRecovered":
    "Transfer didn't complete. Nothing changed — please try again.",
  "members.toast.transferPartialUnrecovered":
    "Transfer partially landed: there are two owners. Open the menu on one of them to fix this.",
  "members.sheet.title": "Manage {name}",
  "members.sheet.makeEditor": "Make editor",
  "members.sheet.makeViewer": "Make viewer",
  // Roles v2 Phase B — granting UI.
  "members.sheet.makeManager": "Make admin",
  "members.rolesHelp":
    "Admins manage staff and credit limits. Only owners appoint admins, transfer ownership or delete this Kaata.",
  "members.credit.action": "Credit limit permissions",
  "members.credit.title": "Credit permissions · {name}",
  "members.credit.inherit": "Inherit role",
  "members.credit.inheritHint": "Use the customer's restriction for this member's role.",
  "members.credit.enforce": "Must obey hard limits",
  "members.credit.enforceHint":
    "Apply every hard limit, even when this member's role is exempt. Warn-only limits stay warnings.",
  "members.credit.bypass": "May exceed limits",
  "members.credit.bypassHint": "Let this member exceed hard limits. Credit warnings still appear.",
  "members.credit.onlineRequired": "Sign in and connect to change member permissions.",
  "members.credit.loadFailed":
    "Could not load current permissions. Check your connection and try again.",
  "members.credit.saveFailed":
    "Could not save the permission. Check your connection and try again.",
  "members.credit.memberNeedsSignIn":
    "Ask this member to sign in and sync, then change their credit permission.",
  "members.credit.saved": "Credit permission saved",
  "members.credit.working": "Checking credit permissions…",
  "members.appleHiddenEmail": "Apple account · email hidden",
  "members.sheet.makeClerk": "Make clerk",
  "members.sheet.transfer": "Transfer ownership",
  "members.sheet.remove": "Remove from vault",
  "members.confirm.remove.title": "Remove this member?",
  "members.confirm.remove.body":
    "They will lose access to this vault immediately. Their past contributions stay in the ledger and audit log.",
  "members.confirm.remove.cta": "Remove",
  // UX critique #1: confirm dialog spells out the irreversible
  // consequences ("only they can transfer back", "they control members
  // and settings") and the CTA is a named action ("Make {name} owner")
  // rather than a generic verb. Title also names the recipient so the
  // user can catch the wrong-pick mistake before tapping confirm.
  "members.confirm.transfer.title": "Make {name} the owner?",
  "members.confirm.transfer.body":
    "You'll be demoted to editor. Only {name} will be able to add or remove members, change settings, or transfer ownership back to you. They'll see this the next time their phone syncs.",
  "members.confirm.transfer.fallback": "this member",
  "members.confirm.transfer.cta": "Make {name} owner",
  // Fallback CTA used only when the dialog is mid-dismiss and the target
  // ref was just cleared. UI never normally renders this string.
  "members.confirm.transfer.cta.fallback": "Make owner",

  // Vault invite — Phase 7 UX critique #8 (translated).
  "invite.title": "Invite member",
  "invite.link.title": "Invite with a link",
  "invite.link.intro":
    "Create a link to share this Kaata. Send it to one person — they open it, sign in, and join.",
  "invite.link.create": "Create link",
  "invite.link.createAnother": "Create another link",
  "invite.link.viewerDisclosure":
    "Viewers can see the ledger, including all balances and phone numbers, and leave tally notes.",
  "invite.link.editorDisclosure":
    "Editors can add, edit and delete tallies in this Kaata. In shared accounts they can also accept or reject the other side's tallies (final) and unlink the account.",
  "invite.link.managerDisclosure":
    "Admins can manage the ledger, staff and credit limits. Only the owner can appoint admins, transfer ownership or delete this Kaata.",
  "invite.link.clerkDisclosure":
    "Clerks can add new tallies but can never change or delete history.",
  "invite.link.ready": "Link ready",
  "invite.link.readySub": "Anyone with this link can join as {role}. Expires {when}.",
  "invite.shareWhatsapp": "Share on WhatsApp",
  "invite.tooMany": "Too many open invitations. Take some back in Members, or wait until they end.",
  "invite.people.intro": "Find someone on Kaata and invite them to become a member of this Kaata.",
  "invite.people.searchLabel": "Find a person",
  "invite.people.action": "Invite",
  "invite.people.change": "Choose someone else",
  "invite.people.changeShort": "Change",
  "invite.people.send": "Send invitation",
  "invite.people.confirmTitle": "Invite to this Kaata?",
  "invite.people.confirmBody":
    "Invite {name} as {role}? They can access this Kaata after accepting your invitation.",
  "invite.people.sent": "Invitation sent",
  "invite.people.sentHint":
    "{name} has been invited as {role}. They can join after accepting. Expires {when}.",
  "invite.people.sendAnother": "Invite someone else",
  "invite.people.alreadyMember": "This person is already a member of this Kaata.",
  "invite.people.unavailable": "This person is no longer available to invite. Search again.",
  "invite.people.failed": "Couldn't send the invitation. Check your connection and try again.",
  "invite.people.readmission":
    "This person was previously removed. Ask the Kaata owner to arrange their return.",
  "invite.people.readmissionSent": "After they accept, open Members and choose Give access back.",
  "invite.people.roleConflict": "This person already has a pending invitation with another role.",
  "invite.people.requestsTitle": "Kaata member invitations",
  "invite.people.requestBody": "{name} invited you to join {kaata} as {role}.",
  "invite.people.requestsFailed": "Couldn't load member invitations. Tap to try again.",
  "invite.section.invitee": "Invitee",
  "invite.section.role": "Role",
  "invite.section.shareLink": "Share link",
  "invite.email.label": "Email",
  "invite.email.placeholder": "name@example.com",
  "invite.email.required": "Email is required",
  "invite.email.invalid": "Enter a valid email",
  "invite.email.alreadyInvited": "This email is already invited",
  "invite.email.alreadyMember": "This email is already a member",
  "invite.gmailDotHint":
    "The invitee must accept with an account that uses this same email. Gmail addresses are matched without dots.",
  "invite.role.manager": "Admin",
  "invite.role.manager.hint": "Manage the ledger, members and credit limits",
  "invite.role.editor": "Editor",
  "invite.role.editor.hint": "Add, edit, and delete tallies",
  "invite.role.viewer": "Viewer",
  "invite.role.viewer.hint": "View the ledger and leave tally notes",
  "invite.role.clerk": "Clerk",
  "invite.role.clerk.hint": "Add tallies only. Cannot edit or delete",
  "invite.submit": "Create invitation",
  "invite.created": "Invitation created",
  "invite.failed": "Failed to create invitation",
  "invite.ownerOnly": "Only the Kaata owner or a manager can invite members.",
  "invite.adminOwnerOnly": "Only the Kaata owner can invite an admin.",
  "invite.adminChoosePerson": "Choose a Kaata user above to invite them as an admin.",
  "invite.result.sent": "Invitation sent",
  "invite.result.sub": "{email} · expires {when}",
  "invite.copy": "Copy link",
  "invite.copy.done": "Link copied",
  "invite.copy.fallback": "Link ready to share",
  "invite.copy.unavailable": "Copy unavailable",
  "invite.link.notOnServer": "This Kaata must finish syncing before you can share it.",
  "invite.share": "Share via…",
  "invite.shareMessage": "Join my Kaata: {url}",
  "invite.again": "Invite someone else",
  "invite.expiresIn.soon": "soon",
  "invite.expiresIn.lessThanDay": "in less than a day",
  "invite.expiresIn.hours": "in {hours} hours",
  "invite.expiresIn.days": "in {days} days",
  "invite.toast.noActive": "No active Kaata",
  // Blocker banners. Shown ONLY when something stops a link being created —
  // each names the blocker and nothing else. (They used to end with "use Add
  // member", the in-person QR flow that is parked with the offline mesh.)
  "invite.offline.banner": "You're offline. Creating an invite link needs internet.",
  "invite.signInRequired": "Sign in to create an invite link.",

  // Invite acceptance deep link (app/invite/[token].tsx) — the screen the
  // INVITEE lands on after tapping an emailed/shared invite URL. Role
  // labels reuse vaultPair.role.*; expiry phrasing reuses
  // invite.expiresIn.* + members.expiresLabel.
  "inviteAccept.title": "Vault invitation",
  "ownershipAccept.title": "Ownership invitation",
  "ownershipAccept.heading": "Become the owner of {name}",
  "ownershipAccept.body":
    "{inviter} is offering you ownership of this Kaata. You will manage its members and settings, and can delete it. They will stay as an Editor. Sign in with the email they invited.",
  "ownershipAccept.accept": "Accept ownership",
  "ownershipAccept.done": "Ownership invitation accepted for {name}",
  "ownershipAccept.unavailable":
    "This ownership invitation is expired, cancelled or unavailable for your account. Sign in with the email the owner invited, or ask them for a new link.",
  "inviteAccept.invalidLink": "Invalid invitation link",
  "inviteAccept.signin.body":
    "Sign in with the account that received this invitation to accept it.",
  "inviteAccept.signin.cta": "Sign in",
  "inviteAccept.confirm.title": "Join {name}?",
  // Single sentence with BOTH placeholders — never split for the bold
  // {role}; the screen splits the template on "{role}" at render time so
  // Persian word order survives. {inviter} falls back to
  // inviteAccept.confirm.someone when the server sent no name/email.
  "inviteAccept.confirm.body": "{inviter} invited you to join as {role}.",
  "inviteAccept.confirm.someone": "Someone",
  "inviteAccept.confirm.accept": "Accept and join",
  "inviteAccept.confirm.decline": "Decline",
  "inviteAccept.joining": "Joining vault…",
  "inviteAccept.joinedToast": "Joined {name}",
  "inviteAccept.pending.title": "Finishing your connection",
  "inviteAccept.readmission.accept": "Accept return invitation",
  "inviteAccept.readmission.body":
    "{inviter} has invited you back as {role}. After you accept, the owner will approve this phone before your access is restored.",
  "inviteAccept.readmission.waitingTitle": "Waiting for the owner",
  "inviteAccept.readmission.waitingBody":
    "Your return request is saved. The owner needs to approve this phone in Members. We will check again automatically; you can leave this screen while you wait.",
  "inviteAccept.pending.body":
    "Your invitation was accepted. Keep Kaata online to finish setup. We’ll retry automatically.",
  "inviteAccept.blocked.title": "Setup needs help",
  "inviteAccept.blocked.body": "Setup could not finish. Ask the kaata owner for help.",
  "inviteAccept.error.title": "Something went wrong",
  "inviteAccept.error.notVisible":
    "This invitation isn't available on this account. Sign in with the account that received it, or ask the inviter for a new one.",
  "inviteAccept.error.expired":
    "This invitation has expired or is no longer available. Ask the inviter for a new one.",
  "inviteAccept.error.loadFailed": "Failed to load invitation",
  "inviteAccept.error.rateLimited": "Too many attempts. Please try again later.",
  "inviteAccept.error.acceptFailed": "Failed to accept invitation",

  // Vault audit log — Phase 7 UX critique #8 (translated).
  "auditLog.title": "Activity",
  "auditLog.noViewerAccess": "No audit access for viewers.",
  "auditLog.toast.noActive": "No active Kaata",
  "auditLog.toast.loadFailed": "Failed to load audit log",
  "auditLog.notAvailable.title": "Activity not available",
  "auditLog.notAvailable.body": "This Kaata has no server-side activity log.",
  "auditLog.empty.title": "No activity yet",
  "auditLog.empty.body": "Activity in this Kaata — tallies, people, settings — will appear here.",
  "auditLog.endOfHistory": "End of history",
  "auditLog.system": "System",
  "auditLog.kind.inviteIssued": "Invitation sent",
  "auditLog.kind.inviteAccepted": "Invitation accepted",
  "auditLog.kind.roleChanged": "Role changed",
  "auditLog.kind.memberRevoked": "Member removed",
  "auditLog.kind.memberLeft": "Member left",
  "auditLog.kind.vaultArchived": "Kaata deleted",
  "auditLog.kind.vaultUnarchived": "Kaata restored",
  "auditLog.kind.transferInitiated": "Ownership transfer started",
  "auditLog.kind.transferCompleted": "Ownership transferred",
  // Local-CA event_type → human strings. Previously hardcoded English in
  // audit-log.tsx — now routed through t() so Dari locale renders correctly.
  "auditLog.kind.local.addedMember": "Added member",
  "auditLog.kind.local.addedMemberAs": "Added member as {role}",
  "auditLog.kind.local.roleChangedTo": "Role changed to {role}",
  "auditLog.kind.local.currencyChanged": "Currency changed",
  "auditLog.kind.local.currencyChangedTo": "Currency changed to {value}",
  "auditLog.kind.local.personDefaultCurrencySet": "Contact default currency: {code}",
  "auditLog.kind.local.personDefaultCurrencyReset": "Contact now uses automatic currency selection",
  "auditLog.kind.local.renamed": "Kaata renamed",
  "auditLog.kind.local.renamedTo": "Renamed to {value}",
  "auditLog.kind.local.settingChanged": "Setting changed",
  "auditLog.kind.local.settingChangedKey": "Setting changed: {key}",
  "auditLog.kind.local.shopProfileUpdated": "Shop profile updated",
  "auditLog.kind.local.entryAdded": "Tally added",
  "auditLog.kind.local.entryEdited": "Tally edited",
  "auditLog.kind.local.entryDeleted": "Tally deleted",
  "auditLog.kind.local.personAdded": "Person added",
  "auditLog.kind.local.personRenamed": "Person renamed",
  "auditLog.kind.local.personNoteUpdated": "Customer note updated",
  "auditLog.kind.local.personArchived": "Person archived",
  "auditLog.kind.local.personUnarchived": "Person unarchived",
  "auditLog.target": "target: {id}",
  "auditLog.relative.justNow": "just now",
  "auditLog.relative.minutesAgo": "{n}m ago",
  "auditLog.relative.hoursAgo": "{n}h ago",
  "auditLog.relative.daysAgo": "{n}d ago",
  "auditLog.relative.monthsAgo": "{n}mo ago",

  // Export — the rows/sheets that trigger it, plus the strings rendered INTO
  // the CSV/PDF documents themselves (via tIn with an explicit locale).
  "vaultSettings.section.export": "Export",
  "vaultSettings.row.export": "Export kaata",
  "vaultSettings.row.export.hint": "PDF · CSV",
  "vaultSettings.export.sheetTitle": "Export kaata",
  "vaultSettings.toast.exportFailed": "Export failed. Try again.",
  "personEdit.export": "Export statement",
  "personEdit.exportFailed": "Export failed. Try again.",
  // Export sheet: four flat rows (format × destination). Kept flat rather
  // than a format sheet chaining into a destination sheet — stacking two
  // Modals is the Android blank-sheet trap, and it would add a tap to the
  // common (share) path.
  "export.action.sharePdf": "Share as PDF",
  "export.action.shareCsv": "Share as CSV",
  "export.action.savePdf": "Save PDF to phone",
  "export.action.saveCsv": "Save CSV to phone",
  "export.saved": "Saved {name}",
  // Android lands the file in the public Downloads folder without asking, so
  // the confirmation has to say WHERE; on iOS the user just chose the place.
  "export.savedDownloads": "Saved to Downloads as {name}",
  "export.doc.statementTitle": "Statement",
  "export.doc.summaryTitle": "Kaata report",
  "export.doc.generated": "Generated {date}",
  "export.doc.peopleCount": "{n} people",
  "export.doc.entriesCount": "{n} entries",
  "export.doc.totalCollect": "Total to collect",
  "export.doc.totalPay": "Total to pay",
  "export.doc.net": "Net",
  "export.doc.balance": "Balance",
  "export.doc.empty": "No entries yet.",
  // PDF document furniture. Section titles read as headings, not labels, so
  // they carry no colon.
  "export.doc.customer": "Customer",
  "export.doc.preparedBy": "Prepared by",
  "export.doc.summarySection": "Account summary",
  "export.doc.transactionsSection": "Transactions",
  "export.doc.peopleSection": "People",
  "export.doc.totalGave": "Total gave",
  "export.doc.totalReceived": "Total received",
  // The full-width rule-off row in a PDF. Deliberately NOT the UI chip
  // (person.history.settledOn, "Settled · {date}"): in Dari that middle dot
  // lands against the leading digit of the date and reads as a Persian zero,
  // turning "۱۳ سنبله" into "۱۳۰ سنبله". A document spells the word out.
  "export.doc.settledOn": "Settled on {date}",
  // Its shared counterpart, a clearance marker on a mutual tab: same rule,
  // never the UI chip (tab.settle.history). lib/export/note.ts builds both
  // sentences; the PDF isolates the name and the date. An empty name is normal
  // (Apple can withhold it) and takes the second sentence.
  "export.doc.clearedBy": "Cleared by {name} on {date}",
  "export.doc.clearedUnnamed": "Cleared on {date} (name not recorded)",
  "export.col.date": "Date",
  "export.col.dateShamsi": "Date (Shamsi)",
  "export.col.dateQamari": "Date (Qamari)",
  "export.col.person": "Name",
  "export.col.phone": "Phone",
  "export.col.note": "Note",
  "export.col.gave": "Gave",
  "export.col.received": "Received",
  "export.col.balance": "Balance",
  "export.col.entries": "Entries",
  "export.col.num": "#",
  "export.col.amount": "Amount",
  "export.col.type": "Type",
  "export.col.status": "Status",
  "export.col.lastActivity": "Last activity",
  "export.col.id": "Entry ID",
  "export.record.title": "Shared record with recorded acknowledgements",
  "export.record.explanation":
    "The balance counts accepted tallies, tallies recorded without approval, and private entries separately identified here. Recorded without approval does not mean the other person agreed. Pending net changes exclude amounts already carried into a proposed opening. Pending amounts are not acknowledged debt. Rejected and cancelled tallies contribute zero. Missing reviewer details were not recorded. Names are account labels, not verified legal identities.",
  "export.record.acknowledgedBalance": "Acknowledged net balance",
  "export.record.pendingBalance": "Pending net balance",
  "export.record.privateBalance": "Private net balance",
  "export.record.contribution": "Balance contribution",
  "export.record.status": "Record status",
  "export.record.pending": "Pending",
  "export.record.accepted": "Accepted",
  "export.record.rejected": "Rejected",
  "export.record.cancelled": "Cancelled",
  "export.record.private": "Private tally",
  "export.record.sync": "Sync state",
  "export.record.awaitingSync": "Awaiting sync",
  "export.record.acceptanceAwaitingSync": "Acceptance awaiting sync",
  "export.record.rejectionAwaitingSync": "Rejection awaiting sync",
  "export.record.cancellationAwaitingSync": "Cancellation awaiting sync",
  "export.record.saved": "Recorded on server",
  "export.record.tabId": "Shared account ID",
  "export.record.author": "Added by",
  "export.record.authorId": "Author account reference",
  "export.record.authorRole": "Author role at the time",
  "export.record.recordedAt": "Recorded at (UTC)",
  "export.record.reviewer": "Reviewed by",
  "export.record.reviewerId": "Reviewer account reference",
  "export.record.reviewerParty": "Reviewer side",
  "export.record.reviewerRole": "Reviewer role at the time",
  "export.record.reviewedAt": "Reviewed at (UTC)",
  "export.record.reviewVersion": "Review action version",
  "export.record.reason": "Rejection reason",
  "export.record.cancelledBy": "Cancelled by",
  "export.record.cancelledById": "Cancelling account reference",
  "export.record.cancelledAt": "Cancelled at (UTC)",
  "export.record.cancellationId": "Cancellation record ID",
  "export.record.seq": "Record sequence",
  "export.record.rev": "Record revision",
  "export.record.unknown": "Not recorded",
  "export.record.closedDeleted":
    "Closed because an account was deleted. The shared record is read-only.",
  "export.record.archiveTitle": "Earlier shared period",
  "export.preLinkHistory.title": "Private history before linking",
  "export.preLinkHistory.note":
    "Historical records only. Their balance is already carried by the opening tally and is excluded from the current total.",
  "export.record.beforeLink": "Before linking — excluded from current balance",
  "export.record.archiveExplanation":
    "Historical evidence only. This period is excluded from the current balance; its carried-over amount is represented by a later opening tally. The period balance below belongs to this earlier account.",
  "export.record.scope": "Balance scope",
  "export.record.current": "Current statement",
  "export.record.archived": "Earlier shared period — excluded from current balance",
  "export.record.currency": "Currency",
  "export.record.periodBalance": "Earlier period balance",
  // CSV: a shared-shape row's amount as recorded, signed like Balance
  // contribution. Gave/Received carry only what counts (lib/export/csv.ts).
  "export.record.recordedAmount": "Recorded amount",
  // PDF evidence values; the CSV keeps the machine values. Roles otherwise
  // reuse vaultSettings.role.*; "account" is the server's word for the party's
  // own account acting directly rather than as a kaata member.
  "export.record.role.account": "Account holder",
  // The reviewer's party relative to whoever exported the statement: the
  // wire's a/b letters mean nothing on paper.
  "export.record.side.this": "This side",
  "export.record.side.other": "Other side",

  // Removed people — the surface that makes the remove dialog's "entries
  // are kept" promise real. Section/row in vault settings (rendered only
  // when count >= 1) + the restore screen.
  "vaultSettings.section.people": "People",
  "vaultSettings.row.removedPeople": "Removed from the list",
  "peopleRemoved.title": "Removed from the list",
  "peopleRemoved.empty": "Nobody was removed from the list.",
  "peopleRemoved.emptySubtitle":
    "Customers you remove stay here with their tallies. You can bring them back.",
  "peopleRemoved.emptyCta": "Back",
  "peopleRemoved.removedAt": "Removed {relative}",
  "peopleRemoved.entryCount": "{n} tallies",
  "peopleRemoved.entryCount.one": "1 tally",
  "peopleRemoved.restoreButton": "Bring back",
  "peopleRemoved.restoredToast": "{name} is back in your list",
  "peopleRemoved.restoreFailed": "That didn’t work. Try again.",
  "peopleRemoved.relative.justNow": "just now",
  "peopleRemoved.relative.minutesAgo": "{n}m ago",
  "peopleRemoved.relative.hoursAgo": "{n}h ago",
  "peopleRemoved.relative.daysAgo": "{n}d ago",
  "peopleRemoved.relative.monthsAgo": "{n}mo ago",
  // --- App health / diagnostics (app/diagnostics.tsx) ---
  // This screen was 100% hardcoded English until 1.0.8 — the one screen a Dari
  // shopkeeper is sent to WHEN SOMETHING IS ALREADY BROKEN, i.e. the moment
  // they can least cope with a language switch. The report BODY stays English
  // on purpose: it is diagnostic data we read, not prose they read.
  "diagnostics.title": "App health",
  "diagnostics.hint":
    "Something not working? Send a report to support through WhatsApp or SMS, or copy it to share yourself.",
  "diagnostics.copyReport": "Copy report",
  "diagnostics.copying": "Copying…",
  "diagnostics.copied": "Copied ✓",
  "diagnostics.sendToSupport": "Send to support",
  "diagnostics.sendSms": "Send by SMS",
  "diagnostics.smsHint": "Opens a short report in your SMS app. Carrier charges may apply.",
  "diagnostics.toast.smsUnavailable":
    "SMS isn't available on this device. You can copy the short report below.",
  "diagnostics.toast.smsFailed": "Couldn't open SMS. Try again or copy the report.",
  // The first line of the WhatsApp message, above the report. It exists so
  // the chat opens with something a PERSON would send rather than a wall of
  // diagnostics — and so the share-sheet fallback (user picks the recipient)
  // still reads as a message rather than a paste.
  "diagnostics.support.intro":
    "Hi Kaata — something isn’t working in the app. Here is my app health report.",
  "diagnostics.toast.copied": "Report copied — send it to support",
  "diagnostics.toast.copyFailed": "Couldn’t auto-copy — copy the text below",
  "diagnostics.toast.sendFailed": "Couldn’t open WhatsApp — copy the report and send it to us",
  "diagnostics.fallbackHint": "Long-press the text below → Select all → Copy, then send it to us.",
  "diagnostics.section.version": "VERSION",
  "diagnostics.staleBuild":
    "⚠ bundled JS {js} ≠ native {native} — running a stale build; reinstall the latest APK.",
  "diagnostics.section.exits": "WHY THE APP DIED (most recent first)",
  "diagnostics.noExits": "No exit records (Android < 11, or fresh install with no prior death).",
  "diagnostics.section.now": "RIGHT NOW",
  "diagnostics.refresh": "Refresh",

  // Mutual tab (Kaata 2.0, docs/mutual-tab-design.md §4.4). The user-facing
  // noun is "shared account" — a shopkeeper thinks "Ahmad's account", never
  // "a tab" (D3). "Link" is the verb for creating one and the noun for the
  // invite URL; both senses are deliberate, because the URL IS the other
  // party's access (D11). Status words are calm on purpose: a tally counts
  // the moment it lands (D6), so nothing here nags for an acknowledgement.
  "tab.link.title": "Share tallies",
  "tab.link.groupScope":
    "One invitation shares this customer’s account across currencies. Each currency keeps its own balance.",
  "tab.link.action": "Create shared account",
  "tab.link.confirm.title": "Share this account?",
  "tab.link.confirm.body":
    "{name} will see every tally on this account and can add, accept or reject tallies. Rejected tallies stay visible but do not count toward the balance. The current balance is carried over as one visible opening tally.",
  "tab.link.confirm.ok": "Link",
  "tab.link.whatsapp": "Link and open WhatsApp",
  "tab.link.ready": "Invitation ready",
  "tab.link.readyBody": "Send this invitation to {name} so they can join from their Kaata app.",
  "tab.link.inviteUnavailable":
    "This account is already linked. Only the side that created it can share its invitation.",
  "tab.link.failed": "Couldn't link. Check your connection and try again.",
  "tab.link.sent": "Link sent",
  // Note on the D7 opening entry; the other party reads it in THEIR list.
  "tab.opening.note": "Balance before linking",
  "tab.share.whatsapp": "Send link on WhatsApp",
  "tab.share.copy": "Copy link",
  "tab.copied": "Link copied",
  "tab.share.again": "Send link again",
  "tab.regenerate": "New link (old one stops working)",
  "tab.regenerate.title": "Make a new link?",
  "tab.regenerate.body":
    "The link you sent before stops working for everyone who has it. Send the new one to {name}.",
  "tab.regenerate.ok": "New link",
  "tab.unlink": "Unlink",
  "tab.unlink.title": "Unlink {name}?",
  // Unlinking stops new sharing after the server acknowledges it. Existing
  // evidence and the right to resolve pending tallies remain.
  "tab.unlink.body":
    "After syncing, neither side can add new shared tallies or send alerts through this account. Accepted records and the confirmed balance stay saved. Pending tallies can still be reviewed or cancelled under the same rules. New tallies in your own book are private.",
  "tab.unlink.pending": "Unlinking is waiting to sync. Connect to stop sharing on both phones.",
  "tab.history.pending":
    "Review and sync the pending tallies from the previous shared period before linking again.",
  "tab.history.changed":
    "The shared history changed. Refresh it and check the opening balance before linking again.",
  "tab.history.openingRequired":
    "This contact still has a confirmed shared balance. Linking again needs an opening balance the other party can review.",
  "tab.balance.confirmed": "Confirmed shared balance: {amount} {currency}",
  "tab.balance.pending": "{count} pending · net change {amount} {currency}",
  "tab.unlinked": "Unlinked",
  "tab.chip.linked": "Linked · {name}",
  "tab.chip.waiting": "Waiting to join",
  "tab.chip.declined": "Invite declined",
  "tab.chip.expired": "Invite expired",
  "tab.invite.declinedHint": "You can cancel this invitation and keep the customer in your Kaata.",
  "tab.invite.private": "Keep private",
  "tab.invite.privateHint":
    "Keeping this customer private cancels the invitation and keeps your tallies.",
  "tab.invite.manage": "Manage invitation",
  "tab.invite.unfinished": "Sharing setup unfinished",
  "tab.invite.alreadyJoined": "They’ve already joined. The shared account is still open.",
  "tab.invite.changed": "This invitation changed. Check its status and try again.",
  "tab.invite.syncFirst": "Sync your new tallies before cancelling this invitation.",
  "tab.invite.failed": "Couldn’t confirm cancellation. Check your connection and try again.",
  "tab.invite.cancel": "Cancel invitation",
  "tab.invite.cancelBody":
    "The invite link will stop working. Your customer and existing tallies stay in your Kaata. New tallies will be private.",
  "tab.invite.cancelled": "Invitation cancelled. New tallies are private.",
  // Fold row over the pre-link local rows (D8: visible, excluded from the balance).
  "tab.beforeLinking": "Before linking · {count}",
  "tab.notSent": "Not sent · {count}",
  "tab.notSent.body":
    "These tallies could not be added to the shared account. They are kept on this phone for you to review and are not included in the balance.",
  // Row pills (≤ 20 px, monochrome). Accepted rows show nothing.
  "tab.status.new": "New",
  "auth.redirect.title": "Sign in to continue",
  "auth.redirect.subtitle":
    "Use your Kaata account. Your existing kaatas will be restored automatically.",
  "tab.status.accepted": "Accepted",
  "tab.feedback.accepted": "Tally ({amount}) accepted.",
  "tab.feedback.rejected": "Tally ({amount}) rejected. Excluded from the balance.",
  "tab.feedback.manyAccepted": "{count} tallies accepted.",
  "tab.feedback.manyRejected": "{count} tallies rejected. Excluded from the balance.",
  "tab.feedback.mixed": "{accepted} accepted, {rejected} rejected. Rejected tallies don't count.",
  "tab.status.pending": "Pending",
  "tab.status.disputed": "Rejected",
  "tab.status.voided": "Deleted",
  "tab.status.sending": "Sending…",
  // Opened-row words. A tab counterparty is not a kaata member, so these
  // replace entry.addedBy rather than feeding the attribution chip.
  "tab.addedBy": "Added by {name}",
  "tab.addedByYou": "Added by you",
  "tab.disputedReason": "Rejected: {reason}",
  "tab.void": "Void",
  "tab.cancel": "Delete tally",
  "tab.void.title": "Delete this tally?",
  "tab.void.body":
    "It stays visible, struck through, and no longer counts. Add a new tally if the amount was wrong.",
  "tab.voided": "Tally deleted",
  "tab.removal.request": "Ask to delete",
  "tab.removal.requestCount": "Ask to delete ({count})",
  "tab.removal.requested": "Deletion asked for",
  "tab.removal.awaitingApproval": "Deletion asked for. You decide.",
  "tab.removal.approve": "Yes, delete",
  "tab.removal.decline": "Keep it",
  "tab.removal.requestTitle": "Ask to delete?",
  "tab.removal.requestBody":
    "Ask the other person to delete the selected tallies ({count}). They count until the answer is yes.",
  "tab.removal.approveTitle": "Delete it for both of you?",
  "tab.removal.approveBody":
    "It goes from both accounts and the balance changes.",
  "tab.removal.declineTitle": "Keep this tally?",
  "tab.removal.declineBody": "It stays in the shared account.",
  "tab.removal.sent": "Request sent",
  "tab.removal.approved": "Deleted for both of you",
  "tab.removal.declined": "The tally stays",
  "tab.removal.failed": "That didn’t work. Try again.",
  "tab.removal.partial":
    "{count} of {total} requests were sent. Look at the other tallies and try again.",
  "tab.accept": "Accept",
  "tab.accepted": "Accepted",
  "tab.rejectedHint": "Not included in the balance.",
  "tab.reviewFinal": "This tally has already been reviewed. Send a new tally to try again.",
  "tab.reject": "Reject",
  "tab.dispute": "Add a reason…",
  "tab.dispute.title": "Rejection · {amount}",
  "tab.dispute.reasonLabel": "What is wrong?",
  "tab.dispute.reasonPlaceholder": "e.g. I paid 300, not 500",
  "tab.dispute.reasonRequired": "Write a reason so {name} understands.",
  "tab.dispute.reasonTooLong": "Keep it under 300 characters.",
  "tab.dispute.send": "Reject tally",
  "tab.dispute.notFound": "This tally is no longer on the shared account.",
  "tab.disputed": "Rejected — removed from the balance",
  "tab.closed": "This shared account was closed.",
  "tab.closedNote":
    "Sharing stopped on {date}. Confirmed records stay saved and pending tallies can still be reviewed. New tallies here are private.",
  "tab.settle.confirm":
    "The reviewed balance with {name} is zero. Move these tallies into shared history for both of you and start a fresh page? The records stay saved, and you can keep using this shared account.",
  "tab.settle.pending":
    "Resolve pending tallies and removal requests before settling this account.",
  "tab.settle.changed": "The shared history changed. Review it, then try clearing again.",
  "tab.settle.failed":
    "Could not clear this shared account. Connect to the internet and try again.",
  "tab.settle.history": "Cleared by {name} · {date}",
  "tab.reviewedBy": "Reviewed by {name}",
  "tab.cancelledBy": "Cancelled by {name}",
  "tab.needsConnection": "Go online to add to a shared account.",
  "tab.editLocked":
    "The other side has accepted this tally. Open it and ask to correct or delete it.",
  "tab.currencyLocked": "Unlink shared accounts before changing the currency.",
  // D17 settlement double-log warning, toasted after the save lands.
  "tab.duplicateHint": "Already recorded by {name} — check it isn't counted twice.",
  // Fallback for {name} when the other party has not joined (no label yet).
  // A NOUN PHRASE, not a pronoun: every template that takes it reads "Added
  // by {name}" / "so {name} understands", and "they" turns both ungrammatical.
  "tab.them": "the other side",
  "tab.row.pending": "{count} to review",
  "tab.row.awaiting": "{count} awaiting confirmation",
  "tab.row.notDownloaded": "Shared account not downloaded yet",
  "tab.notDownloaded":
    "This shared account hasn't downloaded to this phone yet. Its balance appears once it does; check your connection if this stays.",
  // Outgoing WhatsApp invite. The URL sits on its own line, exactly like
  // share.fullLedger's link: nothing (not even an invisible bidi mark) may
  // touch it, or some clients stop recognising it as a link.
  "tab.invite.message":
    "{name} shares a Kaata account with you. Open the link to see the balance and add or confirm tallies:\n{url}",

  // Joining someone else's shared account (app/t/[token].tsx, D10/D11). The
  // visitor here may never have signed in and may not even have a kaata yet,
  // so the copy explains the invitation before it asks for anything. Currency
  // codes are Latin tokens inside Dari prose and are bidi-isolated at the call
  // site, never here.
  "tab.join.title": "Shared account",
  "tab.join.from": "{name} shares an account with you",
  "tab.join.balanceLabel": "Balance",
  "tab.join.entries": "{count} tallies",
  "tab.join.join": "Join",
  "tab.join.pickKaata": "Which kaata is this for?",
  "tab.join.pickContact": "Who is {name} in your kaata?",
  "tab.join.newContact": "New contact",
  // D9: the tab's currency is fixed at creation and a kaata cannot change its
  // currency while it holds an OPEN tab. When no kaata matches, the screen
  // offers to switch one (lib/tabs/join-plan.ts planCurrency) or to create a
  // new kaata preset to the tab's currency — never a dead end.
  "tab.join.noCurrencyKaata": "You need a kaata in {currency} for this account.",
  "tab.join.createKaata": "Create a {currency} kaata",
  "tab.join.done": "Linked with {name}",
  "tab.join.closed": "This shared account was closed.",
  "tab.join.openingChanged":
    "The tallies behind this invitation have changed. Ask the sender to cancel this link and send a new one. Your existing tallies are unchanged.",
  // Collapses unknown / regenerated / revoked — the server answers all three
  // with the same 404 by design (uniform 404).
  "tab.join.notFound": "This link is not valid any more.",
  "tab.join.currencyMismatch": "Your kaata is in {kaata}; this account is in {tab}.",
  "tab.join.sameKaata": "You can't share an account with your own kaata.",
  "tab.join.sameAccount":
    "You are already on the other side of this shared account (it is your kaata, or you are a member of it). Join with a different account.",
  "tab.join.alreadyLinked": "This contact already has a shared account.",
  // TabCurrencyMismatchError.serverStale: the kaata already matches locally,
  // only the server's copy of its currency is behind (event not pushed yet).
  "tab.join.currencyNotSynced":
    "Your kaata's currency change hasn't reached the server yet. Check your connection and try again.",
  // Currency plan (both codes are bidi-isolated by the caller).
  "tab.join.currencyIntro": "Your kaata is in {kaata}. This shared account is in {tab}.",
  "tab.join.switchCurrency": "Use {name} in {currency}",
  "tab.join.switchEmptyHint": "No tallies yet, so nothing changes.",
  "tab.join.switchRelabelHint": "Existing amounts will be shown in {currency}, not converted.",
  "tab.join.lockedByTab": "Locked to {currency} by a shared account",
  "tab.join.lockedByRole": "Only an owner or admin can change this kaata's currency",
  "tab.join.createSeparate": "Create a separate {currency} kaata",
  // Heading over the secondary switch rows. It names the VERB: a row under
  // "choose another kaata" read as a picker, and one tap relabelled every
  // tally of a full book. Rows with tallies confirm first (switchConfirmTitle).
  "tab.join.orPick": "Or switch a kaata to {currency}",
  "tab.join.switchConfirmTitle": "Switch {name} to {currency}?",
  // Hint under the currency row of vault/new + onboarding/kaata when a pending
  // invitation preset it.
  "tab.join.currencyPreset":
    "This shared account uses {currency}. The kaata is created in that currency.",
  // Contact suggestion (suggestJoinContact): who the invitation's number is.
  "tab.join.suggestTitle": "Matches the number this invitation came from",
  "tab.join.suggestFromPhone": "From your phone contacts",
  "tab.join.suggestFromInvite": "From the invitation",
  // suggestWillCreate only when the person is NOT in the phone book yet AND
  // contacts access is granted (createPerson's phone-book write is silent
  // otherwise); suggestWillAdd everywhere else a person is created.
  "tab.join.suggestWillCreate": "Added to your kaata and phone contacts",
  "tab.join.suggestWillAdd": "Added to your kaata",
  "tab.join.linkTo": "Will be linked to",
  "tab.join.chooseElse": "Choose someone else",
  // The object is the CONTACT the account links to, never an identity: "Join
  // as Matee" read as joining under the other party's name.
  "tab.join.joinAs": "Link with {name}",
  "tab.join.searchContacts": "Search contacts",
  "tab.join.inKaata": "In your kaata",
  "tab.join.switched": "{name} now uses {currency}",

  // Local notifications (lib/tabs/notify.ts, D14). The channel strings are read
  // by the OS settings list, so they name the feature the way the app does.
  "tab.notify.channel": "Shared accounts",
  "tab.notify.channelDescription": "Shared tally updates and due reminders.",
  "tab.notify.fallbackTitle": "Shared account",
  "tab.notify.newEntries": "{count} new tallies to review",
  "tab.notify.reviewed": "Your tallies were reviewed",
  "tab.notify.settled": "Your shared account was settled.",
  "tab.notify.sharedDue": "It’s time to check your shared tally.",
  "tab.notify.unlinked": "Your shared account was unlinked.",
  "tab.notify.accepted": "Your tally was accepted.",
  "tab.notify.rejected": "Your tally was rejected and no longer counts toward the balance.",
  "tab.notify.voided": "A tally on your shared account was deleted.",
  "tab.notify.actionFailed": "Couldn’t send your response. Open Kaata to review this tally.",
} as const;

type Key = keyof typeof en;

// Afghan Dari translations. Curated for the Kabul / Mazar / Herat shopkeeper
// market — uses Afghan vernacular vocabulary (دکان not مغازه, تلفون not تلفن,
// مخاطب for contact, etc.) rather than Iranian Persian. Western digits (1-9)
// throughout, matching modern Afghan commerce.
//
// Missing keys fall back to English; half-translated UI doesn't break. Add a
// new key here as soon as you add it to the en table.
const fa: Partial<Record<Key, string>> = {
  "backups.title": "نسخه‌های پشتیبان",
  "backups.menuHint": "فضای ابری کاتا و کاپی‌های شخصی شما",
  "backups.cloud": "فضای ابری کاتا",
  "backups.cloudHint":
    "کاتاهای حساب شما خودکار همگام می‌شوند. هر تاریخ زیر، آخرین همگام‌سازی تأییدشده از این گوشی را نشان می‌دهد.",
  "backups.cloudSignedOut":
    "در حالت نینجا، اطلاعات در همین گوشی می‌ماند، مگر این‌که پشتیبان‌گیری شخصی را در پایین روشن کنید. برای استفاده از فضای ابری کاتا وارد حساب شوید.",
  "backups.lastUpload": "آخرین همگام‌سازی تأییدشده: {when}",
  "backups.neverUploaded": "هنوز همگام‌سازی از این گوشی تأیید نشده است",
  "backups.kaataName": "«{name}»",
  "backups.unsent.in": "در {names}",
  "backups.unsent.onlyIn": "در {names}. کاتاهای دیگر محفوظ است.",
  "backups.unsent.more": "{name} و {count} کاتای دیگر",
  "backups.noKaatas": "هنوز کاتایی برای پشتیبان‌گیری نیست.",
  "backups.syncNow": "همگام‌سازی اکنون",
  "backups.cloudUpToDate": "با فضای ابری کاتا همگام شد",
  "backups.why.sending": "به فضای ابری کاتا فرستاده می‌شود",
  "backups.why.queued":
    "ثبت‌ها روی همین تلفون محفوظ است. تا وقتی کاتا باز باشد، خودش دوباره می‌فرستد.",
  "backups.why.later":
    "فضای ابری کاتا هنوز آن‌ها را نگرفته. ثبت‌ها روی همین تلفون محفوظ است و کاتا خودش دوباره می‌فرستد.",
  "backups.why.unreachable":
    "فعلاً به فضای ابری کاتا وصل نمی‌شود. ثبت‌ها روی همین تلفون محفوظ است و کاتا خودش دوباره می‌فرستد.",
  "backups.why.clock":
    "ساعت این تلفون پیش است یا پیش بوده. تاریخ و ساعت را در تنظیمات تلفون بررسی کنید. ثبت‌ها روی همین تلفون محفوظ است.",
  "backups.why.account":
    "این ثبت‌ها با حساب دیگری نوشته شده. فقط همان حساب آن‌ها را فرستاده می‌تواند.",
  "backups.why.refused":
    "فضای ابری کاتا بعضی ثبت‌ها را قبول نکرد. همین کاتا را باز کنید، آن‌جا نشانی شده است.",
  "backups.why.declined": "فضای ابری کاتا یک تغییر را قبول نکرد. آن تغییر فقط روی همین تلفون است.",
  "backups.why.files":
    "مبلغ‌ها در فضای ابری کاتا است. یک عکس، پیام صوتی یا فایل هنوز فرستاده نشده.",
  "backups.until": "تا {when} همه‌چیز در فضای ابری کاتا است.",
  "backups.sync.sent": "همه‌چیز فرستاده شد.",
  "backups.sync.offline": "انترنت وصل نیست. وقتی وصل شد، کاتا ثبت‌ها را می‌فرستد.",
  "backups.sync.unreachable": "فضای ابری کاتا جواب نداد. کمی بعد دوباره کوشش کنید.",
  "backups.sync.unchecked":
    "چیزی برای فرستادن نمانده. ولی کاتا فعلاً نتوانست همهٔ کاتاها را بررسی کند.",
  "backups.syncFailed": "کاتا همین حالا کوشش کرد. بعضی ثبت‌ها هنوز فرستاده نشده.",
  "backups.restoreCloud": "بازیابی از فضای ابری کاتا",
  "backups.offline": "برای همگام‌سازی یا بازیابی از فضای ابری کاتا به انترنت وصل شوید.",
  "backups.readFailed": "وضعیت نسخه‌های پشتیبان خوانده نشد. دوباره تلاش کنید.",
  "backups.personal": "نسخه‌های پشتیبان شخصی",
  "backups.setup.title": "پشتیبان‌گیری خودکار را تنظیم کنید",
  "backups.setup.body":
    "یک نسخه در فضای ابری خود نگه دارید تا بتوانید حساب‌های‌تان را در تلفون دیگری بازیابی کنید.",
  "backups.personalHint":
    "برای پشتیبان‌گیری خودکار از سوابق‌تان، Google Drive، iCloud Drive یا هر دو را وصل کنید.",
  "backups.personalHintAndroid": "برای پشتیبان‌گیری خودکار از سوابق‌تان، Google Drive را وصل کنید.",
  "backups.personalRestoreHint": "محل بازیابی نسخۀ پشتیبان شخصی‌تان را انتخاب کنید.",
  "backups.googleDrive": "Google Drive",
  "backups.icloudDrive": "iCloud Drive",
  "backups.automaticOn": "پشتیبان‌گیری خودکار روشن است",
  "backups.automaticPaused": "پشتیبان‌گیری خودکار موقتاً متوقف است",
  "backups.automaticOff": "پشتیبان‌گیری خودکار خاموش است",
  "backups.state.saved": "محفوظ است",
  "backups.state.off": "خاموش",
  "backups.state.cut": "قطع شده",
  "backups.places": "حساب‌ها کجا محفوظ است",
  "backups.about": "دربارۀ نسخه‌های پشتیبان",
  "backups.manage": "مدیریت",
  "backups.lastBackup": "آخرین پشتیبان‌گیری: {when}",
  "backups.backupQueued": "در انتظار ارسال نسخۀ پشتیبان {when} به iCloud",
  "backups.noBackupYet": "در انتظار نخستین پشتیبان‌گیری",
  "backups.autoBackupEmpty": "پشتیبان‌گیری خودکار پس از ثبت اطلاعات آغاز می‌شود.",
  "backups.backingUp": "در حال پشتیبان‌گیری…",
  "backups.connect": "اتصال به {destination}",
  "backups.reconnect": "اتصال دوباره به {destination}",
  "backups.reconnectHint": "برای ادامۀ پشتیبان‌گیری خودکار، دوباره وصل شوید.",
  "backups.backUpNow": "همین حالا پشتیبان بگیرید",
  "backups.backupSaved": "نسخۀ پشتیبان ذخیره شد",
  "backups.uploadQueued": "در انتظار بارگذاری",
  "backups.ownedScope":
    "نسخۀ پشتیبان شخصی شامل کاتاهایی است که مالک آن‌ها هستید. کاتاهایی که به آن‌ها پیوسته‌اید، تا زمانی که دسترسی دارید با فضای ابری کاتا همگام می‌شوند. عکس‌ها، فایل‌های PDF و یادداشت‌های صوتی جداگانه همگام می‌شوند. ضمیمه‌های ارسال‌نشده در همین تلفون می‌مانند.",
  "backups.coverage": "کاتاها در این نسخه: {included} شامل شد، {skipped} کنار گذاشته شد",
  "backups.skippedPending":
    "هنگام ساخت این نسخه، تغییرات کاتاهای کنار گذاشته‌شده هنوز همگام نشده بود.",
  "backups.noOwnedVaults": "در این گوشی کاتایی که مالک آن باشید برای پشتیبان‌گیری وجود ندارد.",
  "backups.turnOff": "خاموش کردن پشتیبان‌گیری خودکار",
  "backups.restoreLatest": "بازیابی آخرین نسخۀ پشتیبان",
  "backups.restoreLatestTitle": "از {destination} بازیابی شود؟",
  "backups.restoreLatestBody":
    "کاتا آخرین نسخۀ پشتیبان شخصی را در {destination} پیدا می‌کند و پس از بازیابی دوباره باز می‌شود. برای بازیابی، نصب برنامه باید خالی باشد.",
  "backups.saveFile": "ذخیرۀ نسخۀ پشتیبان در گوشی",
  "backups.saveFileHint": "بدون انترنت هم می‌شود. فایل را خصوصی نگه دارید.",
  "backups.savedFile": "نسخۀ پشتیبان با نام {name} ذخیره شد.",
  "backups.restoreFile": "بازیابی از فایل",
  "backups.restoreFileHint": "یک نسخۀ پشتیبان ZIP کاتا را انتخاب کنید",
  "backups.readableBackup":
    "نسخه‌های پشتیبان فایل‌های ZIP قابل خواندن هستند. پوشۀ پشتیبان را خصوصی نگه دارید.",
  "backups.providerOffline": "برای پشتیبان‌گیری یا بازیابی از فضای ابری شخصی، به انترنت وصل شوید.",
  "backups.providerUnavailable": "این محل پشتیبان‌گیری در دسترس نیست.",
  "backups.icloudUnavailable": "در تنظیمات آیفون وارد iCloud شوید و iCloud Drive را روشن کنید.",
  "backups.providerError":
    "کار پشتیبان‌گیری تکمیل نشد. اتصال‌تان را بررسی کنید و دوباره تلاش کنید.",
  "backups.noRemoteBackup": "برای این حساب یا حالت کاتا، نسخۀ پشتیبانی در {destination} پیدا نشد.",
  "backups.statusUnknown": "وضعیت نسخۀ پشتیبان در دسترس نیست",
  "backups.restorePersonal": "بازیابی نسخۀ پشتیبان شخصی",
  "backups.restoreRestriction":
    "بازیابی شخصی به نصب خالی نیاز دارد. نسخۀ حساب‌دار به همان حساب کاتا و انترنت نیاز دارد. نسخۀ نینجا را می‌توان بدون انترنت در حالت نینجا بازیابی کرد.",
  "backups.restoring": "نسخۀ پشتیبان آمادۀ بازیابی است. کاتا دوباره باز می‌شود…",
  "backups.restored": "نسخۀ پشتیبان بازیابی شد",
  "backups.onDevice": "در این گوشی",
  "backups.localSaved": "کاپی بازیابی: {when}",
  "backups.localNone": "هنوز کاپی بازیابی در این گوشی نیست",
  "backups.localHint":
    "کاتا یک کاپی بازیابی در همین گوشی نگه می‌دارد. این کاپی در برابر گم‌شدن یا بازنشانی گوشی محافظت نمی‌کند.",
  "backups.error.ownership":
    "این گوشی اطلاعاتی دارد که نمی‌توان در نسخۀ پشتیبان شخصی این حساب گنجاند.",
  "backups.error.ownershipUnavailable":
    "فضای ابری کاتا نتوانست مالکیت را تأیید کند. کمی بعد دوباره امتحان کنید.",
  "backups.error.differentAccount":
    "از همان حساب کاتا که این نسخه به آن تعلق دارد استفاده کنید. نسخۀ نینجا باید در حالت نینجا بازیابی شود.",
  "backups.error.notEmpty":
    "این نصب از قبل اطلاعات دارد. نسخۀ پشتیبان شخصی فقط در نصب خالی بازیابی می‌شود.",
  "backups.error.invalid": "این فایل نسخۀ پشتیبان معتبر کاتا نیست، یا آسیب دیده است.",
  "backups.error.empty": "هنوز اطلاعاتی برای پشتیبان‌گیری نیست.",
  "backups.error.unsupported":
    "نسخۀ پشتیبان شخصی در این نسخۀ برنامه در دسترس نیست. کاتا را به‌روز کرده دوباره تلاش کنید.",
  "backups.error.saveUnavailable":
    "ذخیرۀ نسخۀ پشتیبان در گوشی در برنامۀ نصب‌شدۀ کاتا در دسترس است.",
  "backups.error.tooLarge": "این نسخه برای ذخیره یا بازیابی در این گوشی بیش از حد بزرگ است.",
  "backups.error.sessionChanged":
    "حساب شما تغییر کرد. پیش از ادامه، صفحۀ نسخه‌های پشتیبان را دوباره باز کنید.",
  "backups.error.busy": "یک کار پشتیبان‌گیری دیگر در جریان است. کمی بعد دوباره تلاش کنید.",
  "backups.error.generic":
    "عملیات پشتیبان‌گیری تکمیل نشد. محل فایل را بررسی کرده دوباره تلاش کنید.",
  "tab.recordingMode.unknown":
    "پیش از تغییرات، تنظیمات ثبت این حساب را تازه کنید. ثبت‌های موجود همچنان دیده می‌شوند.",
  "notificationSettings.syncPending":
    "بعضی تغییرات هشدارهای حساب وصل‌شده در انتظار همگام‌سازی است. برای تطبیق آن به انترنت وصل شوید.",
  "tab.link.clientUpdate": "برای استفاده از ثبت‌های بدون نیاز به تأیید، کاتا را به‌روز کنید.",
  "notificationSettings.title": "تنظیمات اعلان‌ها",
  "notificationSettings.contact.title": "اطلاعیه‌های مخاطب",
  "notificationSettings.description":
    "تنظیمات پیش‌فرض اطلاعیه‌ها برای تمام کاتاهای شما در این تلفون. اطلاعیه‌های هر مخاطب را می‌توانید از صفحهٔ خودش تنظیم کنید.",
  "notificationSettings.contact.hint": "برای این مخاطب در این کاتا، در تمام اسعار تطبیق می‌شود.",
  "notificationSettings.useDefaults": "استفاده از تنظیمات برنامه",
  "notificationSettings.useDefaults.hint": "برای تنظیم جداگانۀ اطلاعیه‌های این مخاطب خاموش کنید.",
  "notificationSettings.enabled": "اجازه‌دادن اطلاعیه‌ها",
  "notificationSettings.enabled.hint":
    "فقط هشدارها متوقف می‌شوند؛ سابقۀ اطلاعیه‌ها و یادآورها باقی می‌مانند.",
  "notificationSettings.masterOff":
    "اطلاعیه‌های برنامه متوقف است. نخست آن را در تنظیمات اطلاعیه‌های برنامه فعال کنید.",
  "notificationSettings.types": "دریافت اطلاعیه برای",
  "notificationSettings.tallies": "ثبت‌های جدید",
  "notificationSettings.reviews": "تصمیم‌های تأیید یا رد",
  "notificationSettings.cancellations": "حذف ثبت‌ها",
  "notificationSettings.connections": "تغییرات حساب‌های وصل‌شده",
  "notificationSettings.reminders": "یادآوری‌های شخصی و مشترک",
  "notificationSettings.delivery": "نوع هشدار",
  "notificationSettings.sound": "صدا",
  "notificationSettings.vibration": "لرزش",
  "notificationSettings.foreground": "نمایش هشدار هنگام استفاده از کاتا",
  "notificationSettings.foreground.hint":
    "حتی با خاموش‌بودن هشدارها، تغییرات حساب در سابقۀ اطلاعیه‌ها می‌مانند.",
  "notificationSettings.reviewActions": "دکمه‌های تأیید و رد",
  "notificationSettings.reviewActions.hint":
    "فقط برای ثبت‌های نیازمند تأیید و با نمایش کامل جزئیات، تا مبلغ را پیش از تصمیم ببینید.",
  "notificationSettings.privacy": "حریم خصوصی",
  "notificationSettings.previews": "نمایش جزئیات اطلاعیه",
  "notificationSettings.preview.full": "نام‌ها و مبلغ‌ها",
  "notificationSettings.preview.name": "فقط نام‌ها",
  "notificationSettings.preview.private": "پنهان‌کردن تمام جزئیات",
  "notificationSettings.preview.hint":
    "مشخص می‌کند چه چیزی روی صفحۀ قفل دیده شود. جزئیات کامل در کاتا باقی می‌ماند.",
  "notificationSettings.quietHours": "ساعت‌های خاموشی",
  "notificationSettings.quietHours.hint":
    "در این ساعت‌های محلی هشدار نمی‌آید؛ تغییرات در سابقۀ اطلاعیه‌ها دیده می‌شوند.",
  "notificationSettings.quiet.start": "از",
  "notificationSettings.quiet.end": "تا",
  "notificationSettings.quiet.allowReminders": "یادآوری‌های شخصی فعال بمانند",
  "notificationSettings.quiet.allowReminders.hint":
    "یادآوری‌های شخصی هنوز هشدار می‌دهند. یادآوری‌های مشترک بی‌صدا می‌مانند.",
  "notificationSettings.quiet.bypass": "اجازه در ساعت‌های خاموشی",
  "notificationSettings.quiet.invalid": "ساعت آغاز و پایان باید متفاوت باشد.",
  "notificationSettings.permission": "اجازۀ تلفون",
  "notificationSettings.permission.granted": "اطلاعیه‌ها در این تلفون مجاز است.",
  "notificationSettings.permission.denied": "اطلاعیه‌ها در تنظیمات تلفون مسدود است.",
  "notificationSettings.permission.notAsked": "برای دریافت هشدار، به اطلاعیه‌ها اجازه بدهید.",
  "notificationSettings.permission.unavailable":
    "هشدارهای حساب وصل‌شده به نسخۀ نصب‌شدۀ کاتا نیاز دارد.",
  "notificationSettings.permission.request": "اجازه‌دادن اطلاعیه‌ها",
  "notificationSettings.permission.settings": "بازکردن تنظیمات تلفون",
  "notificationSettings.saveFailed": "تنظیمات اطلاعیه‌ها ذخیره نشد. دوباره کوشش کنید.",
  "notificationSettings.scopeChanged":
    "حساب یا کاتا تغییر کرده است. تنظیمات اطلاعیه‌ها را دوباره باز کنید.",
  "notificationSettings.reset": "بازگرداندن تنظیمات پیشنهادی",
  "notificationSettings.reset.title": "تنظیمات پیشنهادی بازگردانده شود؟",
  "notificationSettings.reset.body": "فقط هشدارهای شما در این تلفون تغییر می‌کند.",
  "notificationSettings.channel.soundVibration": "صدا و لرزش",
  "notificationSettings.channel.sound": "فقط صدا",
  "notificationSettings.channel.vibration": "فقط لرزش",
  "notificationSettings.channel.silent": "بی‌صدا",
  "notificationSettings.alert.private": "در کاتا یک تغییر جدید دارید.",
  "notificationSettings.alert.tally": "{name} یک ثبت اضافه کرد.",
  "notificationSettings.alert.review": "{name} دربارۀ یک ثبت تصمیم گرفت.",
  "notificationSettings.alert.cancellation": "{name} یک ثبت را لغو کرد.",
  "notificationSettings.alert.connection": "یک حساب وصل‌شده تغییر کرد.",
  "tab.notify.detail.recorded": "{name} یک مبلغ ({amount}) ثبت کرد.",
  "tab.recordingMode.label": "شیوۀ ثبت حساب",
  "tab.recordingMode.notify": "هر دو می‌توانند ثبت کنند",
  "tab.recordingMode.notifyHint":
    "هر دو طرف می‌توانند ثبت اضافه کنند. ثبت‌ها فوری و بدون نیاز به تأیید طرف مقابل در حساب می‌آیند.",
  "tab.recordingMode.review": "نیاز به تأیید",
  "tab.recordingMode.reviewHint":
    "هر دو طرف می‌توانند ثبت اضافه کنند. هر ثبت تا تأیید یا رد طرف مقابل در انتظار می‌ماند.",
  "tab.recordingMode.oneWay": "اطلاع‌رسانی",
  "tab.recordingMode.oneWayFixed": "اطلاع‌رسانی",
  "tab.recordingMode.oneWayHint":
    "شما ثبت‌ها را فوری درج می‌کنید. طرف مقابل فقط حساب را می‌بیند و اطلاعیه می‌گیرد؛ نیازی به تأیید هر ثبت نیست.",
  "tab.recordingMode.oneWayReadOnly":
    "فقط سازندۀ این اتصال می‌تواند ثبت اضافه کند. شما می‌توانید حساب را ببینید و اطلاعیه بگیرید.",
  "tab.recordingMode.fixed":
    "این اتصال از «{mode}» استفاده می‌کند. برای تغییر آن، اتصال را قطع کرده و دوباره وصل شوید.",
  "tab.status.recorded": "ثبت‌شده، بدون نیاز به تأیید",
  "export.record.recordedBalance": "ثبت‌شده، بدون نیاز به تأیید",
  "export.record.recorded": "ثبت‌شده، بدون نیاز به تأیید",
  "tab.balance.recorded": "ثبت‌شده: {amount}",
  "tab.link.serverUpdate": "این قابلیت به به‌روزرسانی سرور نیاز دارد. بعداً دوباره کوشش کنید.",
  "tab.group.currencies": "اسعار مشترک: {currencies}",
  "tab.group.pendingMode":
    "دعوت‌نامه با روش «{mode}» آغاز شده است. آن را با همین روش تکمیل کنید. برای روش دیگر، اشتراک را متوقف کرده و دوباره پیوند دهید.",
  "tab.group.readyBody":
    "یک دعوت‌نامه این حساب را با تمام اسعار نشان‌داده‌شده شریک می‌سازد. ماندۀ هر نوع اسعار جدا می‌ماند.",
  "tab.group.confirm.notifyBody":
    "تمام اسعار را در یک حساب با {name} شریک سازید. ماندۀ هر نوع اسعار جدا می‌ماند. هر دوی شما می‌توانید بدون تأیید جداگانۀ هر ثبت، تغییرات را درج کنید.",
  "tab.group.confirm.reviewBody":
    "تمام اسعار را در یک حساب با {name} شریک سازید. ماندۀ هر نوع اسعار جدا می‌ماند. هر دوی شما می‌توانید ثبت اضافه کنید و شخص مقابل هر ثبت را بررسی می‌کند.",
  "tab.group.confirm.oneWayBody":
    "تمام اسعار را در یک حساب با {name} شریک سازید. ماندۀ هر نوع اسعار جدا می‌ماند. فقط شما ثبت اضافه می‌کنید؛ شخص مقابل حساب را می‌بیند و اطلاعیه می‌گیرد.",
  "tab.group.balances": "مانده‌ها به تفکیک اسعار",
  "tab.group.joinToSee": "به این حساب مشترک بپیوندید تا مانده‌ها و ثبت‌های هر نوع اسعار را ببینید.",
  "tab.group.unlinkBody":
    "اشتراک تمام اسعار این حساب متوقف شود. ثبت‌ها و مانده‌های موجود در تاریخچۀ هر دو نفر باقی می‌ماند.",
  "tab.group.conflict":
    "این مشتری از قبل حساب‌های مشترک جداگانه دارد. پیش از ساختن یک حساب مشترک برای تمام اسعار، آن حساب‌ها را مدیریت کنید.",
  "tab.group.currencyHistory":
    "برای شامل ساختن ثبت‌های قبلی این اسعار، اشتراک حساب را متوقف کرده و دوباره پیوند دهید.",
  "tab.group.pending":
    "دعوت مشترک هنوز در انتظار تکمیل است. پیش از تغییر ثبت‌های این طرف، آن را دوباره امتحان کنید.",
  "tab.group.syncFirst":
    "پیش از پیوند دادن، این کاتا را همگام کنید تا تمام ثبت‌های موجود شامل شوند.",
  "tab.link.confirm.notifyBody":
    "{name} این حساب و تغییرات آن را می‌بیند. ثبت‌ها به تأیید جداگانه نیاز ندارند. با پیوستن او، ماندۀ فعلی به‌عنوان یک ثبت آغازین درج می‌شود.",
  "tab.link.confirm.oneWayBody":
    "فقط شما می‌توانید ثبت اضافه کنید. {name} حساب و تغییرات آن را می‌بیند و نیازی به تأیید هر ثبت ندارد. با پیوستن او، ماندۀ فعلی به‌عنوان یک ثبت آغازین درج می‌شود.",
  "tab.invite.notifyMessage":
    "{name} تغییرات کاتا را با شما شریک می‌سازد. یک بار بپیوندید تا ثبت‌ها را ببینید و اطلاعیه بگیرید. نیاز نیست هر ثبت را تأیید کنید:\n{url}",
  "tab.invite.oneWayMessage":
    "{name} یک حساب کاتا را با شما شریک می‌سازد. فقط او می‌تواند ثبت اضافه کند. یک بار بپیوندید تا حساب را ببینید و بدون نیاز به تأیید هر ثبت، اطلاعیه بگیرید:\n{url}",
  "selection.start": "انتخاب",
  "selection.contacts": "انتخاب مشتری‌ها",
  "selection.tallies": "انتخاب ثبت‌ها",
  "selection.count": "{count} انتخاب شده",
  "selection.all": "انتخاب همه",
  "selection.clear": "لغو انتخاب همه",
  "selection.allResults": "انتخاب همه نتایج",
  "selection.clearResults": "لغو انتخاب نتایج",
  "selection.close": "تمام",
  "selection.hint": "برای انتخاب یا لغو انتخاب این مورد، دو بار ضربه بزنید.",
  "selection.removeContactsTitle": "{count} مشتری از فهرست شما حذف شود؟",
  "selection.removeContactsDescription":
    "ثبت‌ها می‌ماند و می‌توانید آن‌ها را دوباره بیاورید.",
  "selection.contactsRemoved": "{count} مشتری از فهرست حذف شد",
  "selection.deleteTalliesTitle": "{count} ثبت حذف شود؟",
  "selection.deleteTalliesDescription":
    "بیلانس تغییر می‌کند. بعد از حذف، دیگر آن‌ها را پیدا کرده نمی‌توانید.",
  "selection.talliesDeleted": "{count} ثبت حذف شد",
  "selection.partialFailure": "{count} مورد به‌روز نشد. دوباره کوشش کنید.",
  "selection.remove": "حذف از فهرست",
  "selection.delete": "حذف",
  "selection.empty": "برای انتخاب موارد، روی آن‌ها ضربه بزنید",
  "selection.summary.transactions": "{count} معامله",
  "selection.summary.transaction": "{count} معامله",
  "selection.summary.transactionsLabel": "معاملات",
  "selection.summary.debt": "مجموع طلب",
  "selection.summary.credit": "مجموع قرض",
  "selection.summary.remaining": "باقی‌مانده حساب",
  "selection.summary.collect": "طلب باقی‌مانده",
  "selection.summary.pay": "قرض باقی‌مانده",
  "selection.summary.unavailable": "اطلاعات بعضی حساب‌های انتخاب‌شده در این تلفون موجود نیست.",
  "inbox.title": "اعلان‌ها",
  "inbox.bell": "اعلان‌ها، {count} ناخوانده",
  "inbox.unread": "ناخوانده",
  "inbox.markAll": "همه خوانده شد",
  "inbox.seeAll": "دیدن همهٔ اعلان‌ها",
  "inbox.empty": "اعلان تازه‌ای ندارید. تغییرات حساب مشترک اینجا می‌آید.",
  "inbox.unavailable": "برای دیدن اعلان‌ها به انترنت وصل شوید.",
  "inbox.signIn": "برای دیدن اعلان‌های حساب مشترک وارد شوید.",
  "inbox.failed": "اعلان‌ها به‌روز نشد.",
  "inbox.retry": "برای تلاش دوباره بزنید.",
  "inbox.openFailed": "حساب باز نشد. اتصال و دسترسی خود را بررسی کنید.",
  "tab.notify.detail.new": "{name} یک ثبت {amount} افزود. قبول یا رد کنید.",
  "tab.notify.detail.accepted": "ثبت {amount} شما توسط {name} قبول شد.",
  "tab.notify.detail.rejected": "ثبت {amount} شما توسط {name} رد شد؛ در مانده حساب نمی‌شود.",
  "tab.notify.detail.voided": "ثبت {amount} توسط {name} لغو شد.",
  // Onboarding
  "onboarding.subtitle": "یک دفتر شخصی میان شما و کسانی که اعتماد دارید.",
  "onboarding.name.label": "نام شما",
  "onboarding.name.placeholder": "سلطان",
  "onboarding.lastName.label": "تخلص",
  "onboarding.lastName.placeholder": "احمدی",
  "onboarding.phone.label": "شماره تلفون",
  "onboarding.phone.required": "شماره تلفون لازم است",
  "onboarding.phone.hint": "کمک می‌کند همکاران‌تان هنگام وصل کردن تلفون‌ها شما را پیدا کنند.",
  "onboarding.continue": "ادامه",
  "onboarding.nameRequired": "نام لازم است",
  "recovery.selfPlaceholderName": "شما",

  // Onboarding step 1 — language picker
  "onboardingLanguage.title": "زبان خود را انتخاب کنید",
  "onboardingLanguage.subtitle":
    "زبانی را که راحت‌تر هستید انتخاب کنید. بعداً در بخش حساب قابل تغییر است.",

  // Onboarding mode picker
  "onboardingMode.title": "با کاتا شروع کنید",
  "onboardingMode.subtitle": "روش نگهداری حساب‌های‌تان را انتخاب کنید.",
  "onboardingMode.account.label": "با حساب",
  "onboardingMode.account.body":
    "حساب‌های‌تان در فضای ابری کاتا هم نگهداری می‌شود. اگر این تلفون گم یا خراب شود، روی تلفون دیگر وارد شوید و همه برمی‌گردد. دیگران می‌توانند حساب شما را پیدا کنند؛ می‌توانید این گزینه را در تنظیمات حساب خاموش کنید.",
  "onboardingMode.google.title": "ورود با گوگل",
  "onboardingMode.apple.title": "ورود با اپل",
  "onboardingMode.offline.label": "حالت نینجا",
  "onboardingMode.offline.body":
    "نیازی به حساب نیست. اطلاعات‌تان به‌طور پیش‌فرض روی همین تلفون می‌ماند و در جستجوی افراد ظاهر نمی‌شوید.",
  "onboardingMode.offline.title": "ادامه در حالت نینجا",
  "onboardingMode.offline.warning":
    "اگر این تلفون را گم کنید، برای بازیابی اطلاعات‌تان به نسخۀ پشتیبان نیاز دارید. پس از ساخت کاتای‌تان می‌توانید پشتیبان‌گیری شخصی را فعال کنید.",
  "onboardingMode.signInFailed": "ورود نشد. دوباره امتحان کنید.",
  "onboardingMode.signInFailed.network":
    "ورود به کاتا نرسید. انترنت را بررسی کنید و دوباره امتحان کنید.",
  "onboardingMode.signInFailed.playServices":
    "این تلفون به نسخهٔ جدیدتر Google Play Services ضرورت دارد. آن را از Play Store به‌روز کنید یا بدون حساب ادامه دهید.",
  "onboardingMode.expoGoHint":
    "ورود در نسخه واقعی برنامه کار می‌کند؛ فعلاً می‌توانید در حالت نینجا ادامه دهید.",
  "onboardingMode.back": "برگشت",
  // Kaata accounts: email + password. Matee: please proofread.
  "onboardingMode.email.title": "ادامه با ایمیل",
  "auth.email.signIn.title": "ورود با ایمیل",
  "auth.email.signIn.subtitle": "ایمیل یا نام کاربری و رمز حساب کاتای خود را بنویسید.",
  "auth.email.identifier": "ایمیل یا نام کاربری",
  "auth.email.password": "رمز",
  "auth.email.signIn.submit": "ورود",
  "auth.email.forgot": "رمز را فراموش کرده‌اید؟",
  "auth.email.toSignUp": "ساختن حساب",
  "auth.email.toSignIn": "حساب دارید؟ وارد شوید",
  "auth.email.signUp.title": "ساختن حساب کاتا",
  "auth.email.signUp.subtitle": "یک کود 6 رقمی به ایمیل شما می‌فرستیم تا آدرس تأیید شود.",
  "auth.email.email": "ایمیل",
  "auth.email.newPassword": "رمز کاتا",
  "auth.email.newPassword.helper": "این رمز را فقط برای کاتا استفاده کنید.",
  "auth.email.sendCode": "فرستادن کود",
  "auth.email.gmail": "ادامه با گوگل: به رمز نیاز نیست",
  "auth.email.providerHint": "با گوگل یا اپل حساب ساخته‌اید؟ از همان دکمه استفاده کنید.",
  "auth.email.recovery.providerHint":
    "اگر با یکی از این روش‌ها حساب ساختید، با همان روش وارد شوید.",
  "auth.email.code.title": "ایمیل خود را ببینید",
  "auth.email.code.sent":
    "یک کود 6 رقمی به {email} فرستادیم. اگر این آدرس از قبل حساب کاتا داشته باشد، در ایمیل نوشته شده که چطور وارد شوید.",
  "auth.email.code.label": "کود 6 رقمی",
  "auth.email.code.spam": "پس از یک دقیقه نرسید؟ پوشهٔ Spam (هرزنامه) را ببینید.",
  "auth.email.code.resend": "فرستادن کود نو",
  "auth.email.code.resendIn": "فرستادن کود نو پس از {time}",
  "auth.email.code.resent": "کود نو در راه است.",
  "auth.email.code.changeEmail": "تغییر ایمیل",
  "auth.email.code.passwordAgain": "رمز کاتا را که انتخاب کردید، دوباره بنویسید.",
  "auth.email.code.submit": "ساختن حساب",
  "auth.email.forgot.title": "بازیابی رمز",
  "auth.email.forgot.subtitle":
    "ایمیلی را بنویسید که با آن وارد می‌شوید. اگر رمز کاتا داشته باشد، یک کود برای گذاشتن رمز نو می‌فرستیم.",
  "auth.email.backToSignIn": "برگشت به ورود",
  "auth.email.reset.title": "رمز نو بگذارید",
  "auth.email.reset.sent":
    "اگر {email} رمز کاتا داشته باشد، یک کود 6 رقمی به آن فرستادیم. کود و یک رمز نو را بنویسید.",
  "auth.email.reset.newPassword": "رمز نو",
  "auth.email.reset.submit": "ذخیره و ورود",
  "auth.email.required": "ایمیل خود را بنویسید.",
  "auth.email.identifierRequired": "ایمیل یا نام کاربری خود را بنویسید.",
  "auth.email.passwordRequired": "رمز خود را بنویسید.",
  "auth.email.codeRequired": "کود 6 رقمی ایمیل را بنویسید.",
  "auth.password.show": "نشان دادن رمز",
  "auth.password.hide": "پنهان کردن رمز",
  "auth.error.email.format": "یک آدرس ایمیل درست بنویسید، مانند \u2066name@example.com\u2069.",
  "auth.error.email.relay": "آدرس پنهان اپل این‌جا کار نمی‌کند. آدرس ایمیل خود را بنویسید.",
  "auth.error.email.disposable":
    "آدرس‌های ایمیل موقت پذیرفته نمی‌شوند. آدرسی را بنویسید که نگه می‌دارید.",
  "auth.error.email.required": "یک آدرس ایمیل برای ورود بنویسید.",
  "auth.error.email.inUse": "یک حساب دیگر کاتا این ایمیل را دارد. آدرس دیگری بنویسید.",
  "auth.error.password.too_short": "دست‌کم 8 حرف، عدد یا نشانه بنویسید.",
  "auth.error.password.too_long": "رمز نباید بیشتر از 128 حرف، عدد یا نشانه داشته باشد.",
  "auth.error.password.whitespace": "فاصلهٔ اول یا آخر رمز را بردارید.",
  "auth.error.password.digits": "یک کلمه اضافه کنید یا دست‌کم 12 رقم بنویسید.",
  "auth.error.password.common": "این رمز بسیار رایج است. چند کلمهٔ بی‌ربط به هم را امتحان کنید.",
  "auth.error.password.personal": "ایمیل، نام کاربری یا شمارهٔ تلفون خود را در رمز نگذارید.",
  "auth.error.password.pattern": "از تکرار یک حرف یا ترتیب‌های ساده مانند 123456 خودداری کنید.",
  "auth.error.password.weak": "رمز قوی‌تری بگذارید.",
  "auth.error.code.invalid":
    "این کود درست نیست یا وقتش گذشته است. از تازه‌ترین ایمیل استفاده کنید یا کود نو بفرستید.",
  "auth.error.accountExists": "برای این ایمیل از قبل حساب کاتا هست. به جایش وارد شوید.",
  "auth.error.invalidCredentials": "ایمیل، نام کاربری یا رمز درست نیست.",
  "auth.error.wrongPassword": "رمز فعلی شما درست نیست.",
  "auth.error.noPassword": "این حساب هنوز رمز کاتا ندارد.",
  "auth.error.passwordExists": "این حساب از قبل رمز کاتا دارد.",
  "auth.error.username.format":
    "3 تا 30 حرف، عدد یا نشانه؛ فقط حرف‌های کوچک انگلیسی، عدد، _ و .؛ با یک حرف شروع شود.",
  "auth.error.username.reserved": "این نام کاربری در دسترس نیست. نام دیگری انتخاب کنید.",
  "auth.error.username.taken": "این نام کاربری گرفته شده است. نام دیگری انتخاب کنید.",
  "auth.error.name.invalid": "نام شما باید 2 تا 60 حرف، عدد یا نشانه داشته باشد.",
  "auth.error.name.provider": "نام شما از گوگل یا اپل می‌آید.",
  "auth.error.tooManyAttempts": "تلاش‌ها زیاد شد. چند دقیقه صبر کنید و دوباره امتحان کنید.",
  "auth.error.tooManyAttempts.wait": "تلاش‌ها زیاد شد. پس از {time} دوباره امتحان کنید.",
  "auth.error.tooManyEmails":
    "درخواست‌ها برای این ایمیل زیاد شد. کمی صبر کنید و دوباره امتحان کنید.",
  "auth.error.tooManyEmails.wait":
    "درخواست‌ها برای این ایمیل زیاد شد. پس از {time} دوباره امتحان کنید.",
  "auth.error.rateLimited": "تلاش‌ها زیاد شد. چند دقیقه صبر کنید و دوباره امتحان کنید.",
  "auth.error.rateLimited.wait": "تلاش‌ها زیاد شد. پس از {time} دوباره امتحان کنید.",
  "auth.error.emailUnavailable":
    "فعلاً کود ایمیل فرستاده نمی‌شود. با گوگل یا اپل وارد شوید یا بعداً دوباره امتحان کنید.",
  "auth.error.busy": "کاتا مصروف است. کمی بعد دوباره امتحان کنید.",
  "auth.error.accountDisabled": "این حساب غیرفعال شده است.",
  "auth.error.accountDeletionExpired":
    "مهلت ۳۰ روزهٔ بازگردانی پایان یافته است. این حساب برای همیشه حذف می‌شود.",
  "auth.error.sessionExpired": "از حساب بیرون شده‌اید. دوباره وارد شوید و باز امتحان کنید.",
  // Final-review strings (2026-10-10). Matee: please proofread.
  "auth.error.emailFixed": "برای گذاشتن رمز، از آدرس ایمیل همین حساب استفاده کنید.",
  "auth.error.providerSessionRequired": "برای حذف رمز، با گوگل یا اپل وارد شوید.",
  "auth.error.tokenExpired": "ورود زیاد طول کشید. لطفاً دوباره وارد شوید.",
  "auth.error.secureConnection":
    "تلفون شما نتوانست اتصال امن با کاتا برقرار کند. تاریخ و ساعت تلفون را بررسی کنید. اگر مشکل ادامه داشت، با پشتیبانی تماس بگیرید. حساب‌های ذخیره‌شده هنوز روی همین تلفون هستند.",
  "auth.error.networkConnection":
    "اتصال به کاتا برقرار نشد. بین وای‌فای و انترنت سیم‌کارت جابه‌جا شوید و دوباره امتحان کنید. حساب‌های ذخیره‌شده هنوز روی همین تلفون هستند.",
  "auth.error.privateDns":
    "تلفون شما هنگام استفاده از DNS خصوصی نتوانست کاتا را پیدا کند. تنظیمات DNS خصوصی را بررسی کنید یا شبکۀ دیگری را امتحان کنید. حساب‌های ذخیره‌شده هنوز روی همین تلفون هستند.",
  "auth.error.vpnConnection":
    "تلفون شما هنگام وصل بودن VPN نتوانست کاتا را پیدا کند. اتصال VPN را بررسی کنید یا شبکۀ دیگری را امتحان کنید. حساب‌های ذخیره‌شده هنوز روی همین تلفون هستند.",
  "auth.error.networkAccess":
    "این شبکه نتوانست به کاتا وصل شود. اگر وای‌فای نیاز به ورود دارد، نخست وارد شوید یا انترنت سیم‌کارت را امتحان کنید. حساب‌های ذخیره‌شده هنوز روی همین تلفون هستند.",
  "auth.error.googleNetwork":
    "گوگل نتوانست برای ورود وصل شود. شبکۀ دیگری را امتحان کنید یا «ادامه با ایمیل» را انتخاب کنید.",
  "auth.error.appleUnavailable":
    "ورود با اپل فعلاً در دسترس نیست. لطفاً روش دیگری برای ورود انتخاب کنید.",
  "auth.wait.seconds": "{n} ثانیه",
  "auth.wait.minute": "1 دقیقه",
  "auth.wait.minutes": "{n} دقیقه",
  "auth.wait.hour": "1 ساعت",
  "auth.wait.hours": "{n} ساعت",

  // Onboarding profile
  "onboardingProfile.title": "مشخصات شما",
  "onboardingProfile.subtitle": "تا کسانی که با آن‌ها حساب مشترک دارید، شما را بشناسند.",
  "onboardingProfile.signedInHint": "وارد شده به نام {email}",
  "onboardingProfile.continue": "ادامه",
  "onboardingProfile.nameRequired": "لطفاً نام خود را وارد کنید",
  "onboardingProfile.shopRequired": "لطفاً برای کاتای خود نام بگذارید",
  "onboardingProfile.joinExisting": "به جای آن به کاتای موجود می‌پیوندم",

  "onboardingKaata.title": "کاتا را برای چه استفاده می‌کنید؟",
  "onboardingKaata.subtitle":
    "گزینه‌های نوار پایین را برایتان تنظیم می‌کنیم. بعداً در پروفایل تغییر داده می‌توانید.",
  "kaataUse.setting": "نوار پایین",
  "kaataUse.description": "برای همهٔ کاتاهای خود یک چیدمان انتخاب کنید. حساب‌هایتان تغییر نمی‌کند.",
  "kaataUse.personal": "استفادهٔ شخصی",
  "kaataUse.personal.hint": "حساب‌ها و مصارف روزانه را پیگیری کنید.",
  "kaataUse.hawala": "حواله",
  "kaataUse.hawala.hint": "حواله ثبت کنید و رسید بفرستید.",
  "kaataUse.inventory": "موجودی",
  "kaataUse.inventory.hint": "موجودی و فروش را با کاتا گولد مدیریت کنید.",
  "onboardingKaata.name.label": "نام کسب‌وکار یا دکان",
  "onboardingKaata.name.placeholder": "خوراکه فروشی احمد",
  "onboardingKaata.name.exchange": "صرافی احمد",
  "onboardingKaata.name.required": "نام کسب‌وکار یا دکان خود را وارد کنید",
  "onboardingKaata.submit": "ساختن کاتا",

  // Onboarding completion (success screen)
  "onboardingSuccess.title": "کاتای شما آماده است",
  "onboardingSuccess.body":
    "یک نفر را اضافه کنید و داد و گرفت‌تان را ثبت کنید. کاتا بیلانس را برای‌تان حساب می‌کند.",
  "onboardingSuccess.ledgerLabel": "کاتای شما",
  "onboardingSuccess.cta": "باز کردن کاتای من",
  "welcomeBanner.title": "به کاتا خوش آمدید",
  "welcomeBanner.addCustomer":
    "برای افزودن نخستین مشتری، روی «جستجو یا افزودن» و سپس «مشتری جدید» بزنید.",
  "welcomeBanner.openCustomer": "برای دیدن حساب مشتری، روی نام او بزنید.",
  "welcomeBanner.emptyReadOnly": "این کاتا هنوز مشتری ندارد.",

  // Permanent guide screen
  "guide.title": "طرز استفاده از کاتا",
  "guide.watch": "تماشا در یوتیوب",
  "guide.videoError": "ویدیو باز نشد. این لینک را کاپی کنید و در مرورگر خود باز کنید.",
  "guide.gettingStarted": "شروع کار",
  "guide.navigation.title": "بخش‌های کاتا و اعلان‌ها",
  "guide.navigation.body":
    "از نوار پایین صفحه بین «خانه»، «روزنامچه»، «موجودی» و «داشبورد» جابه‌جا شوید. نمایش بعضی بخش‌ها به دسترسی شما بستگی دارد. برای تنظیمات روی «پروفایل» در نوار پایین و برای دیدن اعلان‌ها روی زنگ بالای صفحهٔ خانه بزنید.",
  "guide.add.title": "افزودن مشتری",
  "guide.add.body":
    "در پایین صفحهٔ خانه، سمت راست، روی «جستجو یا افزودن» بزنید. یک نفر را از مخاطبین تلفون انتخاب کنید یا «مشتری جدید» را بزنید، نامش را بنویسید و دکمهٔ افزودن را بزنید تا حسابش باز شود. شماره تلفون را بعداً هم می‌توانید اضافه کنید.",
  "guide.entry.title": "ثبت پول یا جنس",
  "guide.entry.body":
    "در صفحهٔ خانه حساب مشتری را باز کنید. وقتی پول یا جنس می‌دهید «دادم» و وقتی مشتری به شما پول می‌دهد «گرفتم» را بزنید. مبلغ را بنویسید، واحد پول را بررسی کنید و «ذخیره» را بزنید. در خانه، «قابل وصول» طلب شما و «قابل پرداخت» بدهی شما را نشان می‌دهد.",
  "guide.search.title": "جستجو و فیلتر مشتریان",
  "guide.search.body":
    "در صفحهٔ خانه روی «جستجو یا افزودن» بزنید. اگر فقط اجازهٔ دیدن دارید، «جستجو» را بزنید. نام یا شماره تلفون را بنویسید. برای ترتیب یا فیلتر کردن فهرست، روی نشان تنظیمات کنار خانهٔ جستجو بزنید. این انتخاب در صفحهٔ خانه هم اعمال می‌شود. برای جستجوی رایگان در کاتاهایی که به آن‌ها دسترسی دارید، «همهٔ کاتاها» را انتخاب کنید. بیلانس هر مشتری در هر کاتا جداگانه است.",
  "guide.switch.title": "تبدیل یا افزودن کاتا",
  "guide.switch.body":
    "هر کاتا یک دفتر جداگانه با مشتریان و بیلانس‌های خودش است. در بالای صفحهٔ خانه روی نام کاتا بزنید. کاتای دیگری را انتخاب کنید یا برای ساختن دفتر جدید «افزودن کاتا» را بزنید.",
  "guide.business": "بل‌ها، پول نقد، موجودی و گزارش‌ها",
  "guide.bill.title": "ساختن بل",
  "guide.bill.body":
    "در «روزنامچه»، «دفتر بل‌ها» را باز کنید و روی «بل جدید» در پایین سمت راست بزنید. جنس‌ها، مقدار و قیمت را اضافه کنید و مبلغ پرداخت‌شده را بنویسید. با کاتا گولد، جنس‌هایی که از موجودی انتخاب می‌کنید هنگام ذخیره از موجودی کم می‌شوند. اگر مشتری بخشی از پول را می‌پردازد، با «انتخاب حساب» یک حساب شخصی و غیرمشترک را انتخاب کنید. با زدن «ذخیره بل»، کاتا باقی پول را در همان حساب ثبت می‌کند. می‌توانید بل را چاپ کنید یا به شکل PDF بفرستید.",
  "guide.cash.title": "شمارش نقد در پایان روز",
  "guide.cash.body":
    "در «روزنامچه»، «دفتر نقدی» را باز کنید و روز و واحد پول را انتخاب کنید. با «ثبت نقد اول روز» مبلغ آغاز روز را بنویسید. در جریان روز از «ورود نقد» و «خروج نقد» استفاده کنید. پول نقد بل‌ها خودکار حساب می‌شود. «شمارش نقد» را بزنید و پول صندوق را وارد کنید تا تفاوت را ببینید. اگر «روزنامچه» را نمی‌بینید، از مالک بخواهید به شما دسترسی بدهد.",
  "guide.inventory.title": "دیدن موجودی و افزودن جنس",
  "guide.inventory.body":
    "«نمونهٔ موجودی» را رایگان ببینید. روی ارزش موجودی بزنید تا ارزش اجناس را به قیمت خرید ببینید. با کاتا گولد و اجازهٔ ویرایش، «افزودن جنس» را بزنید و نام، واحد و موجودی اولیه را وارد کنید. برای کُد جنس می‌توانید بارکُد را اسکن کنید. اگر به «روزنامچه» دسترسی دارید، جنس را برای ثبت خرید یا فروش باز کنید. برای فروش به مشتری یا پرداخت قسمی، بل جدید بسازید.",
  "guide.dashboard.title": "دیدن گزارش‌های داشبورد",
  "guide.dashboard.body":
    "«داشبورد» را باز کنید و برای مقایسهٔ فروش و مصارف، واحد پول و دورهٔ زمانی را انتخاب کنید. بیلانس مشتریان حساب امروز را نشان می‌دهد. گزارش «این کاتا» رایگان است. با کاتا گولد «همهٔ کاتاها» را انتخاب کنید تا مجموع را ببینید.",

  // Onboarding restore
  "onboardingRestore.title": "خوش برگشتید",
  "onboardingRestore.checking": "در حال پیدا کردن کاتاهای شما",
  "onboardingRestore.checkingHint": "حساب‌تان برای پیدا کردن اطلاعات ذخیره‌شده بررسی می‌شود.",
  "onboardingRestore.subtitleVaults": "کاتاهای ذخیره‌شده در حساب شما: {count}",
  "onboardingRestore.restore.title": "برگرداندن از کلاد",
  "onboardingRestore.restore.bodyVaults": "افراد، ثبت‌ها و کاتاهای‌تان را روی این تلفون برگردانید.",
  "onboardingRestore.fresh.title": "شروع تازه",
  "onboardingRestore.fresh.body": "یک کاتای نو بسازید. کاتاهای ذخیره‌شدهٔ شما در کلاد می‌مانند.",
  "onboardingRestore.fresh.confirmTitle": "با یک دفتر تمیز شروع می‌کنید؟",
  "onboardingRestore.fresh.confirmBody":
    "کاتاهای پشتیبان‌گرفته‌شدهٔ شما در ابر امن می‌مانند، اما اکنون روی این تلفن بازگردانی نمی‌شوند. می‌توانید بعداً دوباره وارد شوید تا آن‌ها را بازگردانی کنید.",
  "onboardingRestore.restoring": "در حال بازیابی کاتای شما…",
  "onboardingRestore.tryAgain": "دوباره تلاش کنید",
  "onboardingRestore.startFresh": "شروع تازه",
  "onboardingRestore.resumeTitle": "کاتای شما هنوز در راه است",
  "onboardingRestore.resumeBody": "با وصل شدن انترنت، خودش ادامه می‌یابد.",
  "onboardingRestore.errorTitle": "بازیابی ممکن نشد",
  "onboardingRestore.errorSessionExpired": "نشست شما منقضی شد. برای بازیابی دوباره وارد شوید.",
  "onboardingRestore.signInAgain": "دوباره وارد شوید",
  "onboardingRestore.errorTimeout": "شبکه خیلی کند بود. با اتصال بهتر دوباره تلاش کنید.",
  "onboardingRestore.errorGeneric": "مشکلی پیش آمد. دوباره تلاش کنید.",

  // Tour deprecated — keys removed alongside English. See
  // docs/tour-redesign.md for the postmortem.

  // Profile menu — only the live keys remain (Phase 7 D-ACCOUNT-PAGE-ROLE
  // killed the /account screen and its dependent strings; the preferences row
  // was folded into /vault/settings).

  // "Different account on this phone?" for every provider (see the en table).
  "account.differentAccount.title": "حساب دیگری در این تلفون",
  "account.differentAccount.body":
    "این تلفون به {oldEmail} وصل است. شما با {newEmail} وارد می‌شوید. می‌خواهید چه کار کنید؟",
  "account.differentAccount.keep": "تعویض، نگه داشتن داده‌ها",
  "account.differentAccount.wipe": "تعویض، شروع از نو",
  "account.differentAccount.cancel": "لغو",

  // Preferences screen — section copy
  "preferences.title": "تنظیمات",
  "preferences.currency.section": "ارز",
  "preferences.currency.defaultHint":
    "برای کاتاهای جدید استفاده می‌شود. هر کاتا می‌تواند جداگانه تغییر کند.",
  "preferences.region.section": "منطقه",
  "preferences.country.label": "کشور پیش‌فرض",
  "preferences.country.hint":
    "انتخاب‌گر کشور در افزودن مخاطب جدید از اینجا شروع می‌شود. شماره‌های موجود تغییر نمی‌کند.",
  "preferences.country.changed": "کشور پیش‌فرض به‌روز شد.",
  "preferences.appearance.section": "ظاهر",
  "preferences.appearance.theme": "تم",
  "preferences.appearance.themeHint": "روشن، تاریک یا مطابق سیستم.",
  "preferences.notifications.section": "اعلان‌ها",
  "preferences.notifications.reminders": "یادآوری‌ها",
  "preferences.notifications.remindersHint": "برای حساب‌های تصفیه‌نشده اطلاع بگیرید.",
  "preferences.comingSoon": "به‌زودی",
  "preferences.diagnostics.section": "عیب‌یابی",
  "preferences.diagnostics.row": "وضعیت برنامه",
  "preferences.diagnostics.rowHint": "اطلاعات حافظه و خرابی. در صورت درخواست اسکرین‌شات بگیرید.",

  // Home
  "home.findAdd": "جستجو یا افزودن",
  "home.findAdd.accessibility": "جستجو یا افزودن مشتری‌ها",
  "home.newCustomer": "مشتری جدید",
  "home.tab.collect": "وصول",
  "home.tab.pay": "پرداخت",
  "home.total.label.collect": "قابل وصول",
  "home.total.net": "بیلانس خالص",
  "home.total.net.collect": "از شما قرضدارند",
  "home.total.net.pay": "از آن‌ها قرضدارید",
  "home.total.label.pay": "قابل پرداخت",
  "home.total.nextCurrency": "واحد پول بعدی",
  "home.total.allCurrencies": "تمام واحدهای پول",
  "home.total.previousCurrency": "واحد پول قبلی",
  "home.total.pending":
    "حساب‌های مشترک هنوز در حال دانلود است. مجموع‌ها پس از آماده‌شدن نمایش داده می‌شود.",
  "home.empty.title": "هنوز مشتری‌ای نیست",
  "home.empty.subtitle": "برای شروع ثبت حساب، یک مشتری اضافه کنید.",
  "home.empty.collect.title": "هنوز چیزی برای وصول نیست",
  "home.empty.collect.subtitle":
    "با دکمهٔ پایین سمت راست برای کسی که با او حساب دارید یک حساب بسازید — برای هر مشتری یکی.",
  "home.empty.pay.title": "هنوز از کسی قرضدار نیستید",
  "home.empty.pay.subtitle":
    "وقتی جنس می‌گیرید یا پول قرض می‌کنید، از صفحه آن شخص ثبت کنید — همین‌جا ظاهر می‌شود.",
  "home.from.someone": "از یک نفر",
  "home.from.many": "از {count} نفر",

  // Person detail
  "common.more": "بیشتر",
  "person.action.iGave": "دادم",
  "person.action.iReceived": "گرفتم",
  "person.balance.theyOwe": "از شما قرضدار",
  "person.balance.youOwe": "از او قرضدار",
  "person.balance.settled": "تصفیه شده",
  "person.balance.notSettled": "تصفیه نشده",
  "person.empty.title": "هنوز ثبتی نیست",
  "person.empty.subtitle":
    "این مشتری را در جستجو پیدا می‌کنید. با اولین ثبت «دادم» یا «گرفتم» در صفحهٔ اصلی هم دیده می‌شود.",
  "person.settle.row": "تصفیهٔ این حساب",
  "person.settle.confirm.title": "حساب تصفیه شود؟",
  "person.settle.confirm.body":
    "زیر این حساب با {name} خط کشیده می‌شود. ثبت‌ها به عنوان سابقهٔ تصفیه‌شده در کتاب شما می‌مانند و ثبت بعدی صفحهٔ تازه‌ای را شروع می‌کند.",
  "person.settle.confirm.cta": "خط بکش",
  "person.settle.done": "حساب تصفیه شد. صفحهٔ تازه.",
  "person.settle.visibility.title": "حساب تصفیه شد",
  "person.settle.visibility.description": "این حساب در فهرست حساب‌های تصفیه‌شده بماند؟ اگر آن را پنهان کنید، هنوز می‌توانید آن را با جستجو پیدا کنید.",
  "person.settle.visibility.keep": "در فهرست تصفیه‌شده‌ها بماند",
  "person.settle.visibility.hide": "از فهرست تصفیه‌شده‌ها پنهان شود",
  "person.settle.visibility.show": "در فهرست تصفیه‌شده‌ها نشان بده",
  "person.settle.visibility.failed": "فهرست حساب‌های تصفیه‌شده به‌روز نشد. دوباره تلاش کنید.",
  "person.settle.failed": "تصفیه نشد. دوباره تلاش کنید.",
  "person.settle.notZero": "برای تصفیه، باقی‌مانده باید صفر باشد.",
  "person.hawalaUnsent":
    "یک حوالهٔ این مشتری هنوز فرستاده نشده است. برای فرستادن یا حذف آن، صفحهٔ حواله را باز کنید.",
  "home.safety.safe": "حساب‌ها محفوظ است",
  "home.safety.saving": "در حال ذخیره…",
  "home.safety.offline": "روی همین تلفون ذخیره شد",
  "home.safety.slow": "بعضی ثبت‌ها هنوز نرسیده",
  "home.safety.signedOut": "از حساب خارج شده‌اید",
  "home.safety.phone": "فقط روی همین تلفون",
  "home.safety.copyLater": "ثبت‌های نو بعداً کاپی می‌شود",
  "home.safety.copyStopped": "ثبت‌های نو کاپی نمی‌شود",
  "home.safety.unknown": "معلوم نشد محفوظ است یا نه",
  "home.safety.inCloud": "در فضای ابری کاتا",
  "home.safety.inCloudAndCopy": "در فضای ابری کاتا، کاپی در {drives}",
  "home.safety.inDrives": "در {drives}",
  "home.safety.both": "{first} و {second}",
  "home.safety.thenDrives": "{where}، بعداً در {drives}",
  "home.safety.laterInDrives": "بعداً در {drives}",
  "home.safety.rest": "بقیه در {drives}، {when}",
  "home.safety.whenOnline": "وقتی انترنت وصل شد، به فضای ابری کاتا می‌رود",
  "home.safety.notInCloud": "روی تلفون است، نه در فضای ابری کاتا",
  "home.safety.driveCut": "{drive} قطع شده",
  "home.safety.driveOld": "{drive} کاپی نو ندارد",
  "home.safety.newStay": "ثبت‌های نو فقط روی تلفون",
  "home.safety.noCopy": "هنوز کاپی ندارد",
  "home.safety.again": "کاتا دوباره بررسی می‌کند",
  "home.safety.connect": "وصل کنید",
  "home.safety.look": "ببینید",
  "home.safety.signIn": "وارد شوید",
  "home.safety.backUp": "محفوظ کنید",
  "home.safety.opens": "نسخه‌های پشتیبان را باز می‌کند",
  "home.lostHawalas.title": "حواله‌هایی که قبول نشدند",
  "home.lostHawalas.body":
    "شما دیگر به روزنامچهٔ این کاتا دسترسی ندارید. این حواله‌ها در هیچ حسابی شامل نیستند. پیش از حذف، جزئیات آن‌ها را به مالک کاتا بدهید.",
  "person.history.show": "{count} حساب تصفیه‌شده · دیدن همه",
  "person.history.hide": "فقط حساب جاری",
  "home.pinCustomer": "سنجاق کردن در بالای فهرست",
  "home.unpinCustomer": "برداشتن سنجاق",
  "home.customerPinned": "سنجاق شد",
  "home.customerUnpinned": "سنجاق برداشته شد",
  "home.customerActions": "گزینه‌های مشتری",
  "home.settled.show": "دیدن حساب‌های تصفیه‌شده",
  "home.settled.hide": "پنهان کردن حساب‌های تصفیه‌شده",
  "home.settled.count": "حساب‌های تصفیه‌شده: {count}",
  "home.settled.searchHidden": "حساب‌های پنهان را با نام یا شمارۀ تلفون جستجو کنید.",
  "person.history.seeSettled": "دیدن ثبت‌های تصفیه‌شده",
  "person.history.hideSettled": "پنهان کردن ثبت‌های تصفیه‌شده",
  "person.history.settledCount": "ثبت‌های تصفیه‌شده: {count}",
  "person.history.settledOn": "تصفیه شد · {date}",
  "entry.settledLocked":
    "این حساب تصفیه شده است. برای اصلاح، یک ثبت جدید بنویسید.",
  "entry.hawalaLocked": "این از یک حواله آمده است. برای تغییر، حواله را باز کنید.",
  "person.freshChapter.title": "همه تصفیه شد",
  "person.freshChapter.subtitle": "صفحهٔ تازه. سابقهٔ شما با هم در پایین نگه داشته شده است.",
  "person.ping.button": "پیام واتساپ",
  "person.ping.hint": "پیام بیلانس برای {name} را مرور و ویرایش کنید.",
  "person.ping.preparing": "در حال آماده‌کردن یادآوری…",
  "person.ping.opening": "در حال بازکردن واتساپ…",
  "person.search.placeholder": "جستجو: یادداشت یا مقدار",
  "person.search.clear": "پاک‌کردن جستجو",
  "person.date.title": "فیلتر بر اساس تاریخ",
  "person.date.all": "همه تاریخ‌ها",
  "person.date.today": "امروز",
  "person.date.last7": "۷ روز گذشته",
  "person.date.last30": "۳۰ روز گذشته",
  "person.date.month": "این ماه",
  "person.date.custom": "بازه دلخواه",
  "person.date.pickStart": "تاریخ آغاز را انتخاب کنید",
  "person.date.pickEnd": "تاریخ پایان را انتخاب کنید، یا برای یک روز همان روز را دوباره لمس کنید",
  "person.date.rangeReady": "برای بازه تازه، یک تاریخ را لمس کنید",
  "person.date.chooseRange": "دو تاریخ برای بازه انتخاب کنید",
  "person.date.startTime": "ساعت آغاز",
  "person.date.endTime": "ساعت پایان",
  "person.date.invalidTimes": "ساعت‌های معتبر انتخاب کنید؛ پایان نباید پیش از آغاز باشد.",
  "person.date.timeUnavailable": "انتخاب ساعت باز نشد. دوباره کوشش کنید.",
  "person.date.apply": "اعمال بازه",
  "person.date.clear": "پاک‌کردن فیلتر تاریخ",
  "person.date.active": "فیلتر تاریخ: {range}",
  "person.date.previousMonth": "ماه گذشته",
  "person.date.nextMonth": "ماه آینده",
  "person.date.type": "تاریخ را بنویسید",
  "person.date.typeAll": "هر ۸ عدد را بنویسید، مثلاً {example}",
  "person.date.typeInvalid": "چنین تاریخی نیست. این‌طور بنویسید: {example}",
  "person.date.typeOutside": "این تاریخ را اینجا نمی‌توان انتخاب کرد.",
  "person.date.typeFinish": "اول تاریخ را کامل بنویسید یا یک روز را انتخاب کنید.",
  "person.date.weekday.0": "ی",
  "person.date.weekday.1": "د",
  "person.date.weekday.2": "س",
  "person.date.weekday.3": "چ",
  "person.date.weekday.4": "پ",
  "person.date.weekday.5": "ج",
  "person.date.weekday.6": "ش",
  "customers.listOptions": "ترتیب و گروه",
  "customers.search": "جستجوی مشتری‌ها",
  "search.openHint": "جستجو، فیلترها و نتیجه‌های مطابق را باز می‌کند.",
  "search.filters": "فیلترها",
  "search.showResults": "نمایش نتیجه‌ها",
  "search.clearQuery": "پاک‌کردن جستجو",
  "search.signInAgain": "برای جستجو در همهٔ کاتاهای‌تان دوباره وارد حساب شوید",
  "search.clearAll": "پاک‌کردن همهٔ فیلترها",
  "customers.search.clear": "پاک‌کردن جستجوی مشتری‌ها",
  "customers.search.title": "نتیجه‌های جستجو",
  "customers.search.result": "۱ مشتری مطابق جستجو",
  "customers.search.results": "{count} مشتری مطابق جستجو",
  "customers.filteredCount.one": "{count} مشتری",
  "customers.filteredCount.other": "{count} مشتری",
  "customers.noResults": "مشتری مطابق جستجو پیدا نشد",
  "customers.noTallies": "هنوز ثبتی نیست",
  "customers.balanceFilter": "بیلانس‌ها",
  "customers.balanceFilter.all": "همهٔ مشتری‌ها",
  "customers.balanceFilter.collect": "فقط قابل وصول",
  "customers.balanceFilter.pay": "فقط قابل پرداخت",
  "customers.balanceFilter.help":
    "بیلانس ارزهای انتخاب‌شده در نظر گرفته می‌شود؛ یک مشتری می‌تواند در هر دو فیلتر ظاهر شود.",
  "customers.balanceFilter.clear": "پاک‌کردن فیلتر بیلانس",
  "customers.currencyFilter": "ارز",
  "customers.currencyFilter.all": "همهٔ ارزها",
  "customers.currencyFilter.clear": "پاک‌کردن فیلتر ارز",
  "customers.sort.selectCurrencyHelp":
    "برای ترتیب بر اساس مبلغ، فقط یک ارز را از بالا انتخاب کنید.",
  "customers.sort": "ترتیب مشتری‌ها",
  "customers.sort.multiCurrencyHelp": "ترتیب بر اساس مبلغ فقط برای بیلانس‌های یک ارز در دسترس است.",
  "customers.sort.outstanding_name": "مانده‌دارها اول · الف تا ی",
  "customers.sort.recent": "فعالیت تازه",
  "customers.sort.name_asc": "نام · الف تا ی",
  "customers.sort.name_desc": "نام · ی تا الف",
  "customers.sort.amount_desc": "مبلغ · بزرگ‌تر اول",
  "customers.sort.amount_asc": "مبلغ · کوچک‌تر اول",
  "customers.sort.date_asc": "آخرین ثبت · قدیمی‌تر اول",
  "customers.filtered": "{direction}: {shown} از {total} مشتری · {amount} از جمع بالا",
  "groups.filter": "گروه‌ها",
  "groups.filterHelp": "مشتری‌های هر یک از گروه‌های انتخاب‌شده نمایش داده می‌شوند.",
  "groups.all": "همهٔ مشتری‌ها",
  "groups.ungrouped": "بی‌گروه",
  "groups.none": "بدون گروه",
  "groups.manage": "تنظیم گروه‌ها",
  "groups.help":
    "برای این کاتا گروه دلخواه بسازید. هر مشتری می‌تواند در چند گروه باشد. گروه‌ها فهرست را منظم می‌کنند؛ دسترسی یا بیلانس را تغییر نمی‌دهند.",
  "groups.personAction": "گروه‌های مشتری",
  "groups.personHelp": "در این کاتا برای این مشتری یک یا چند گروه انتخاب کنید.",
  "groups.members.help":
    "مشتری‌ها را برای افزودن به این گروه نشانی کنید و برای بیرون کردن، نشانی را بردارید. تغییرات با «تمام» یا هنگام برگشتن ذخیره می‌شوند.",
  "groups.members.viewHelp": "مشتری‌های این گروه.",
  "groups.members.search": "جستجوی مشتری",
  "groups.members.none": "هنوز مشتری‌ای در این گروه نیست.",
  "groups.members.missing": "این گروه دیگر در دسترس نیست.",
  "groups.members.open": "گروه را با مشتری‌ها، ویرایش و حذف باز می‌کند",
  "groups.memberCountOne": "{count} مشتری",
  "groups.memberCount": "{count} مشتری",
  "groups.empty": "هنوز گروهی نیست.",
  "groups.name": "نام گروه",
  "groups.namePlaceholder": "مثلاً خانواده یا محلهٔ غرب",
  "groups.nameInvalid": "نام گروه باید ۱ تا ۴۰ حرف باشد.",
  "groups.nameDuplicate": "گروهی با این نام از قبل وجود دارد.",
  "groups.add": "افزودن گروه",
  "customers.noGroupResults": "در این بخش مشتری‌ای از گروه‌های انتخاب‌شده نیست.",
  "groups.view": "گروه: {name}",
  "groups.viewMany": "گروه‌ها: {name}",
  "groups.clearFilter": "دوباره همه مشتری‌ها را نشان می‌دهد",
  "reminders.channel": "یادآوری مشتری‌ها",
  "credit.title": "حد قرض",
  "creditAlerts.title": "هشدارهای ترکیبی قرض",
  "creditAlerts.help":
    "همهٔ شرط‌های یک قاعده باید پوره شوند. پوره‌شدن هر قاعده می‌تواند هشدار بدهد. اسعار به یکدیگر تبدیل نمی‌شوند.",
  "creditAlerts.baseline":
    "موجودی فعلی نقطهٔ آغاز است. وقتی حد تازه پوره شود، خبر می‌گیرید؛ پس از پایین‌آمدن موجودی، هشدار دوباره آماده می‌شود.",
  "creditAlerts.defaultHelp": "این قاعده‌ها برای هر مشتری جداگانه تطبیق می‌شوند.",
  "creditAlerts.usesDefault": "از قاعده‌های پیش‌فرض کاتا استفاده می‌شود",
  "creditAlerts.custom": "قاعده‌های مخصوص این مشتری",
  "creditAlerts.rule": "قاعدهٔ {n}",
  "creditAlerts.allConditions": "وقتی همهٔ این شرط‌ها پوره شد، خبر بده",
  "creditAlerts.collect": "از شما قرضدارند",
  "creditAlerts.pay": "از آن‌ها قرضدارید",
  "creditAlerts.and": "و",
  "creditAlerts.or": "یا",
  "creditAlerts.atLeast": "حداقل",
  "creditAlerts.currency": "واحد پول",
  "creditAlerts.amount": "مقدار",
  "creditAlerts.addCondition": "افزودن شرط اسعار",
  "creditAlerts.addRule": "افزودن قاعدهٔ دیگر",
  "creditAlerts.removeRule": "حذف قاعده",
  "creditAlerts.removeCondition": "حذف شرط",
  "creditAlerts.current": "فعلی: {amount} {currency}",
  "creditAlerts.reached": "پوره شده",
  "creditAlerts.notReached": "پوره نشده",
  "creditAlerts.unknown": "موجودی در دسترس نیست",
  "creditAlerts.off": "هشدارهای ترکیبی خاموش است. برای شروع یک قاعده اضافه کنید.",
  "creditAlerts.save": "ذخیرهٔ هشدارهای ترکیبی",
  "creditAlerts.saved": "هشدارهای ترکیبی ذخیره شد",
  "creditAlerts.reset": "استفاده از پیش‌فرض کاتا",
  "creditAlerts.resetDone": "پیش‌فرض کاتا برگردانده شد",
  "creditAlerts.invalid":
    "برای هر شرط یک مقدار مثبت بنویسید. در هر قاعده از هر واحد پول فقط یک‌بار استفاده کنید.",
  "creditAlerts.linkHelp": "حدهای اسعار مختلف را با هم ترکیب کنید.",
  "notificationSettings.creditAlerts": "هشدارهای حد قرض",
  "creditAlerts.notify.channel": "هشدارهای حد قرض",
  "creditAlerts.notify.collect": "قرض یک مشتری به شما به حد قرض رسید.",
  "creditAlerts.notify.pay": "قرض شما به یک مشتری به حد قرض رسید.",
  "creditAlerts.notify.collectNamed": "قرض {name} به شما به حد قرض رسید.",
  "creditAlerts.notify.payNamed": "قرض شما به {name} به حد قرض رسید.",
  "creditAlerts.notify.limitCollect": "قرض یک مشتری به شما به حد قرض {currency} رسید.",
  "creditAlerts.notify.limitPay": "قرض شما به یک مشتری به حد قرض {currency} رسید.",
  "creditAlerts.notify.limitCollectNamed": "قرض {name} به شما به حد قرض {currency} رسید.",
  "creditAlerts.notify.limitPayNamed": "قرض شما به {name} به حد قرض {currency} رسید.",
  "credit.notifyOwners": "وقتی به حد قرض رسید، مالک و مدیران را خبر کنید",
  "credit.notifyHelp":
    "هر دو حد را در تمام ارزها شامل می‌شود. پس از پایین آمدن بیلانس از حد، هشدار دوباره آماده می‌شود.",
  "credit.saveNotifications": "ذخیرهٔ تنظیم اطلاع‌رسانی",
  "credit.notifySaved": "اطلاع‌رسانی حد قرض ذخیره شد",
  "credit.notifySaveFailed": "تنظیم اطلاع‌رسانی ذخیره نشد. اتصال را بررسی کنید و دوباره کوشش کنید.",
  "credit.notifyPartial":
    "حد قرض ذخیره شد، اما تنظیم اطلاع‌رسانی آن ذخیره نشد. تنظیم اطلاع‌رسانی را دوباره ذخیره کنید.",
  "credit.notifyPartialUnavailable":
    "حد قرض ذخیره شد. تنظیم اطلاع‌رسانی آن به به‌روزرسانی سرور نیاز دارد و تغییر نکرده است.",
  "credit.notifyUnavailable":
    "اطلاع‌رسانی حد قرض به به‌روزرسانی سرور نیاز دارد. تنظیم اطلاع‌رسانی شما تغییر نکرده است.",
  "credit.defaultTitle": "حد قرض پیش‌فرض",
  "credit.defaultHelp":
    "برای هر مشتری که حد قرض جداگانه ندارد اعمال می‌شود، از جمله مشتریانی که بعداً اضافه می‌شوند. حد قرض خودِ مشتری همیشه مقدم است.",
  "credit.usesDefault":
    "این مشتری حد قرض جداگانه ندارد، پس حد قرض پیش‌فرض کاتا بر او اعمال می‌شود. با ذخیره کردن در اینجا، حد جداگانه برایش تعیین می‌شود.",
  "credit.defaultRow": "حد قرض پیش‌فرض",
  "credit.defaultRowHint": "برای مشتریانی که حد جداگانه ندارند",
  "credit.maxCollect": "بیشترین قرض آن‌ها به ما",
  "credit.currency": "واحد پول حد قرض",
  "credit.currencyHelp": "هر واحد پول حد قرض جداگانه دارد. مبلغ‌ها با هم جمع یا تبدیل نمی‌شوند.",
  "credit.balanceHelp":
    "حد قرض بر اساس ماندهٔ حساب است. پرداختی که قرض را کم کند، هشدار ایجاد نمی‌کند.",
  "credit.saveCurrency": "ذخیرهٔ حد قرض {currency}",
  "credit.unsavedCurrencies": "واحدهای پول با تغییرات ذخیره‌نشده: {count}",
  "credit.outstanding": "ماندهٔ قرض: {amount}",
  "credit.discardTitle": "بدون ذخیره خارج می‌شوید؟",
  "credit.discardHelp": "تغییرات ذخیره‌نشدهٔ حد قرض از بین می‌روند. حدهای ذخیره‌شده باقی می‌مانند.",
  "credit.discard": "نادیده گرفتن تغییرات",
  "credit.maxPay": "بیشترین قرض ما به آن‌ها",
  "credit.unlimited": "بدون حد",
  "credit.warnMode": "فقط هشدار بده",
  "credit.hardMode": "محدودکردن ثبت‌کننده‌ها",
  "credit.editorsMode": "محدودکردن ویرایشگرها و ثبت‌کننده‌ها",
  "credit.modeHelp":
    "هشدار یا محدودیت را انتخاب کنید. اجازهٔ جداگانهٔ هر عضو می‌تواند تعیین کند چه کسی باید حد قرض را رعایت کند.",
  "credit.hardHelp":
    "کارمندانی که محدودیت دارند، برای ثبت‌هایی که ماندهٔ قرض را تغییر می‌دهد به بررسی آنلاین نیاز دارند. ثبت‌هایی که قرض موجود را کم می‌کند مجاز می‌ماند. مالک و مدیر می‌توانند از حد بگذرند؛ اجازه‌های جداگانهٔ اعضا فقط بر حدهای محدود اعمال می‌شود.",
  "credit.forCustomer": "برای {name}",
  "credit.zeroHelp": "برای بدون حد، خانه را خالی بگذارید. ۰ یعنی در آن طرف هیچ قرضی نه.",
  "credit.loadFailed": "حد قرض بارگیری نشد. برگردید و دوباره باز کنید.",
  "credit.limitLeft": "حد {limit} · {left} باقی",
  "credit.limitOver": "حد {limit} · {over} بیشتر",
  "credit.clerksNeedSignIn":
    "پیش از فعال‌کردن محدودیت، از هر کارمندی که محدودیت دارد بخواهید وارد حساب شود و همگام کند.",
  "credit.warning": "این ثبت از حد قرض بیشتر می‌شود",
  "credit.blocked": "حد قرض گذشته است. این ثبت حساب نشد.",
  "transfer.refused": "انتقال رد شد. بیلانس هیچ‌یک از دو حساب تغییر نکرد.",
  "credit.pending": "منتظر تأیید سرور",
  "credit.pendingChange": "این تغییر منتظر تأیید سرور است. ثبت قبلی بدون تغییر باقی مانده است.",
  "credit.refusedChange":
    "این تغییر به دلیل گذشتن از حد قرض رد شد. ثبت قبلی بدون تغییر باقی مانده است.",
  "credit.intentEdit": "ویرایش ثبت",
  "credit.intentDelete": "حذف ثبت",
  "credit.pendingHold": "منتظر بررسی حد قرض از طرف سرور. تا تأیید نشده، چیزی تحویل ندهید.",
  "credit.signInToSend": "ارسال نشده: وارد حساب شوید تا سرور آن را بررسی کند",
  "credit.refusalOne": "حد قرض جلوی ثبت {name} را گرفت: {what}، {when}",
  "credit.refusalMany":
    "حد قرض در ۳۰ روز گذشته جلوی {count} ثبت را گرفت. آخرین از {name}: {what}، {when}",
  "credit.refusalSomeone": "یک کارمند",
  "tab.savedSignIn": "در این تلفون ذخیره شد. برای فرستادن به {name} وارد حساب شوید.",
  "credit.refused": "بیشتر از حد قرض — حساب نشده",
  "credit.intentsTitle": "منتظر / حساب نشده",
  "credit.onlineSave":
    "وقتی وارد حساب هستید، هر ذخیرهٔ حد قرض به انترنت نیاز دارد تا همه تلفون‌ها یک قاعده داشته باشند.",
  "credit.saveFailed": "حد قرض ذخیره نشد. اتصال را بررسی کنید و دوباره کوشش کنید.",
  "credit.limitInvalid": "صفر یا مبلغ مثبت با حداکثر دو رقم اعشار وارد کنید",
  "credit.recorded": "حساب شد",
  "credit.statusOver": "بیشتر از حد قرض",
  "credit.statusReached": "به حد قرض رسیده",
  "credit.statusNear": "نزدیک حد قرض",
  "credit.save": "ذخیرهٔ حد قرض",
  "credit.saved": "حد قرض ذخیره شد",
  "reminders.title": "یادآوری‌ها",
  "sharedDue.personal": "فقط من",
  "sharedDue.both": "هر دوی ما",
  "sharedDue.offer": "روزی برای تصفیهٔ حساب انتخاب کنید",
  "sharedDue.offerDescription": "اگر حساب باقی باشد، کاتا به هر دوی‌تان یادآوری می‌کند.",
  "sharedDue.chooseDate": "انتخاب تاریخ",
  "sharedDue.hint":
    "اگر معامله تأیید شده باشد و حساب باقی باشد، هر دوی‌تان در کاتا یادآوری می‌گیرید. اعلان تلفون به تنظیمات هر شخص بستگی دارد.",
  "sharedDue.notificationsTitle": "یادآوری مشترک تنظیم شده است",
  "sharedDue.notificationsOff": "برای دریافت یادآوری در تلفون، اعلان‌های کاتا را فعال کنید.",
  "sharedDue.notificationsPending":
    "اعلان‌های تلفون هنوز آماده نیستند. یادآوری در کاتا قابل دیدن است.",
  "sharedDue.otherNotificationsOff":
    "تا وقتی طرف مقابل اعلان‌های تلفون را فعال کند، ممکن است یادآوری را فقط در کاتا ببیند.",
  "sharedDue.save": "به هر دوی ما یادآوری کن",
  "sharedDue.removed": "یادآوری مشترک حذف شد.",
  "sharedDue.unavailable": "فعلاً حساب مشترکی برای تنظیم یادآوری در دسترس نیست.",
  "sharedDue.changed": "مانده یا یادآوری تغییر کرده است. پیش از ذخیره، جزئیات تازه را ببینید.",
  "sharedDue.loadFailed": "یادآوری مشترک باز نشد. اتصال انترنت را بررسی کنید و دوباره تلاش کنید.",
  "sharedDue.saveFailed": "تغییر تأیید نشد. برای بررسی یادآوری مشترک، دوباره بارگیری کنید.",
  "reminders.personal": "فقط برای شما در این تلفن است. چیزی به مشتری فرستاده نمی‌شود.",
  "reminders.add": "افزودن یادآوری",
  "reminders.once": "یک‌بار",
  "reminders.daily": "هر روز",
  "reminders.weekly": "هر هفته",
  "reminders.monthly": "ماهانه",
  "reminders.chooseWeekdays": "هر روزی را که می‌خواهید انتخاب کنید.",
  "reminders.chooseOneDay": "حداقل یک روز را انتخاب کنید.",
  "reminders.repeatEvery": "تکرار پس از هر",
  "reminders.oneMonth": "۱ ماه",
  "reminders.monthCount": "{months} ماه",
  "reminders.monthlyDate": "روز و ماه تکرار (میلادی)",
  "reminders.monthlyCalendar":
    "یادآوری‌های ماهانه با تقویم میلادی تکرار می‌شوند. روز ۱ تا ۲۸ را انتخاب کنید تا در هر ماه موجود باشد.",
  "reminders.monthDayRange": "یک روز از ۱ تا ۲۸ را انتخاب کنید.",
  "reminders.onMonthlyDay": "روز {day} هر ماه میلادی، ساعت {time}",
  "reminders.onMonthInterval": "هر {months} ماه میلادی، روز {day}، ساعت {time}",
  "reminders.scheduleLimit":
    "جای اعلان برای این برنامه در این تلفن نمانده است. روزهای کمتر یا فاصلهٔ طولانی‌تر انتخاب کنید، یا یک یادآوری دیگر را حذف کنید.",
  "reminders.date": "تاریخ",
  "reminders.time": "وقت",
  "reminders.weekday": "روز هفته",
  "reminders.everyDay": "هر روز ساعت {time}",
  "reminders.everyWeekday": "هر {weekday} ساعت {time}",
  "reminders.next": "نوبت بعد: {date}",
  "reminders.due": "وقتش رسیده",
  "reminders.dueShortcut": "یادآوری‌های رسیده: {count}",
  "reminders.all": "همه",
  "reminders.empty": "هنوز یادآوری ندارید.",
  "reminders.noDue": "اکنون وقت هیچ یادآوری نرسیده است.",
  "reminders.markDone": "انجام شد",
  "reminders.saved": "یادآوری ذخیره شد.",
  "reminders.future": "تاریخ و وقت آینده را انتخاب کنید.",
  "reminders.unavailable": "این مشتری دیگر در دسترس نیست.",
  "reminders.permissionDenied":
    "ذخیره شد. اعلان‌ها خاموش‌اند؛ این یادآوری در کاتا نشان داده می‌شود.",
  "reminders.notificationsOff":
    "اعلان‌های کاتا خاموش‌اند، پس یادآوری‌ها فقط داخل برنامه دیده می‌شوند. برای اینکه به‌وقت باخبر شوید، آن‌ها را در تنظیمات روشن کنید.",
  "reminders.permissionUnavailable": "ذخیره شد. در این نسخه، یادآوری در کاتا نشان داده می‌شود.",
  "reminders.nativeFailed": "ذخیره شد. اعلان تلفن تنظیم نشد؛ یادآوری در کاتا باقی می‌ماند.",
  "reminders.limit": "در این تلفن تا ۴۰ یادآوری فعال می‌توانید داشته باشید.",
  "reminders.loadFailed":
    "یادآوری‌ها در این تلفن خوانده نشدند. دوباره امتحان کنید؛ اگر باز نشد، کاتا را دوباره باز کنید.",
  "reminders.notifyBody": "وقت یادآوری یک مشتری رسیده است. برای دیدن آن کاتا را باز کنید.",
  "reminders.notifyBodyNamed":
    "وقت آن است که {name} را از حسابش باخبر کنید. برای فرستادن، کاتا را باز کنید.",
  "person.filters.title": "ترتیب و فیلتر ثبت‌ها",
  "person.filters.all": "همهٔ ثبت‌ها",
  "person.filters.received": "فقط گرفتم",
  "person.filters.gave": "فقط دادم",
  "person.filters.sort": "ترتیب ثبت‌ها",
  "person.filters.newest": "تازه‌ترین در اول",
  "person.filters.oldest": "قدیمی‌ترین در اول",
  "person.flows.gave": "دادم ({count})",
  "person.flows.received": "گرفتم ({count})",
  "person.flows.hint":
    "ثبت‌های داد و گرفت در تاریخچهٔ موجود. بیلانس آغازین به‌عنوان داد و گرفت جدید حساب نمی‌شود.",
  "person.flows.carryover": "شامل {amount} از باقی‌ماندهٔ قبلی است",
  "person.flows.carryoverHint":
    "مبلغ شامل باقی‌ماندهٔ قبلی است. تعداد فقط ثبت‌های داد و گرفت را نشان می‌دهد.",
  "onboardingCalendar.title": "تقویم خود را انتخاب کنید",
  "onboardingCalendar.subtitle":
    "تاریخ‌ها را به شیوه‌ای که می‌شناسید ببینید. بعداً می‌توانید آن را در حساب تغییر دهید.",
  "person.search.result": "{count} ثبت پیدا شد",
  "person.search.results": "{count} ثبت پیدا شد",
  "person.search.balanceHint": "بیلانس شامل همه ثبت‌ها است",
  "person.search.empty.title": "ثبتی پیدا نشد",
  "person.search.empty.subtitle": "یادداشت یا مقدار دیگری را جستجو کنید یا فیلترها را پاک کنید.",
  "person.delete.title": "این ثبت حذف شود؟",
  "person.delete.description":
    "دیگر در بیلانس حساب نمی‌شود. بعد از حذف، دیگر آن را پیدا کرده نمی‌توانید.",
  "person.delete.confirm": "حذف",
  "person.sheet.edit": "ویرایش",
  "person.sheet.delete": "حذف",
  "person.row.noEntries": "هنوز ثبتی نیست",
  "person.row.settled": "تصفیه",

  // Person edit / add
  "personEdit.title": "ویرایش مشتری",
  "personEdit.name.label": "نام",
  "personEdit.firstName.label": "نام",
  "personEdit.lastName.label": "تخلص",
  "personEdit.phone.label": "شماره واتساپ",
  "customerNote.label": "یادداشت مشتری",
  "customerNote.add": "افزودن یادداشت مشتری",
  "customerNote.placeholder": "چیزی که همکاران‌تان باید دربارهٔ این مشتری بدانند",
  "customerNote.visibility":
    "برای کسانی که به این کاتا دسترسی دارند دیده می‌شود. در بل یا پیام‌ها فرستاده نمی‌شود.",
  "customerNote.expand": "خواندن یادداشت کامل",
  "customerNote.collapse": "بستن یادداشت",
  "customerNote.authorUnavailable": "نویسنده معلوم نیست",
  "customerNote.firstRecordedBy": "نخستین ثبت توسط {name}",
  "customerNote.updatedBy": "آخرین تغییر توسط {name}",
  "customerNote.history": "تاریخچه",
  "customerNote.historyTitle": "تاریخچهٔ یادداشت",
  "customerNote.cleared": "یادداشت پاک شد",
  "customerNote.saved": "یادداشت ثبت شد",
  "customerNote.current": "فعلی",
  "customerNote.by": "توسط {name}",
  "customerNote.olderChanges": "تغییرات قبلی",
  "customerNote.historyFailed": "تغییرات قبلی باز نشد. دوباره تلاش کنید.",
  "customerNote.changed":
    "کسی یادداشت این مشتری را تغییر داده است. این صفحه را ببندید و دوباره باز کنید تا پیش از ویرایش، یادداشت تازه را بخوانید.",
  "tallyNotes.title": "یادداشت ثبت",
  "tallyNotes.add": "افزودن یادداشت",
  "tallyNotes.save": "ذخیره یادداشت ثبت",
  "tallyNotes.blankAmountHint": "برای ذخیرهٔ یادداشت ثبت، مبلغ را خالی بگذارید.",
  "tallyNotes.hint": "برای کسانی که در این کاتا ثبت می‌کنند، پیام بگذارید.",
  "tallyNotes.placeholder": "همکاران‌تان چه چیزی را ثبت کنند؟",
  "tallyNotes.invalidText": "یادداشتی با حداکثر {count} نویسه وارد کنید.",
  "tallyNotes.numberLabel": "عدد (اختیاری)",
  "tallyNotes.invalidNumber": "عدد معتبری با حداکثر ۶ رقم اعشار وارد کنید.",
  "tallyNotes.loadFailed": "یادداشت‌های ثبت باز نشد.",
  "tallyNotes.delete": "حذف یادداشت",
  "tallyNotes.deleteTitle": "این یادداشت حذف شود؟",
  "tallyNotes.deleteBody": "یادداشت از تاریخچه ثبت‌های این مشتری برای همه اعضای کاتا حذف می‌شود.",
  "tallyNotes.deleted": "یادداشت حذف شد",
  "tallyNotes.emptyLedger": "برای گذاشتن پیام به همکاران‌تان، روی «افزودن یادداشت» در پایین بزنید.",
  "personEdit.currency.label": "ارز پیش‌فرض ثبت‌ها",
  "personEdit.currency.inherit": "خودکار (در غیر آن {currency})",
  "personEdit.currency.inherited": "خودکار",
  "personEdit.currency.hint":
    "خودکار، تنها ارز ثبت‌شدهٔ این شخص را در صورت فعال بودن انتخاب می‌کند؛ در غیر آن پیش‌فرض کاتا. ارز ثبت‌های قبلی تغییر نمی‌کند.",
  "personEdit.currency.unavailable":
    "{currency} دیگر فعال نیست. ثبت‌های تازه با ارز پیش‌فرض کاتا انجام می‌شود.",
  "personEdit.save": "ذخیره تغییرات",
  "personAdd.title": "افزودن یا یافتن شخص",
  "personAdd.new": "افزودن شخص",
  "personFind.title": "یافتن شخص",
  "personFind.placeholder": "جستجو با نام یا شماره",
  "personFind.empty.subtitle": "اشخاصی که به این کاتا افزوده شوند، اینجا نمایش داده می‌شوند.",
  "personAdd.firstName.placeholder": "احمد",
  "personAdd.lastName.placeholder": "کریمی",
  "personAdd.add": "افزودن {name}",
  "personAdd.phone.hint": "برای ارسال یادآوری در واتساپ لازم است.",
  "personAdd.phone.invalid":
    "شمارهٔ تلفون کشور انتخاب‌شده را وارد کنید، یا شماره را با + و کد کشور بنویسید.",
  "personAdd.phone.conflict": "این شماره قبلاً برای {name} ثبت شده",
  "personAdd.phone.isSelf": "این شماره خود شماست — نمی‌توانید خودتان را اضافه کنید.",
  "personAdd.save.storageFull": "حافظهٔ گوشی شما پر است. کمی فضا خالی کنید و دوباره امتحان کنید.",
  "personAdd.save.storageBusy":
    "کاتا در حال ذخیرهٔ تغییرات است. کمی صبر کنید و دوباره امتحان کنید.",
  "personAdd.save.failed":
    "ذخیرهٔ این شخص کامل نشد. کاتا را دوباره باز کنید و امتحان کنید. اگر مشکل ادامه داشت، گزارش وضعیت برنامه را بفرستید.",
  "personAdd.section.matches": "نتایج",
  "personAdd.section.existing": "از قبل در این کاتا",
  "personAdd.section.recent": "اخیر",
  "personAdd.section.fromPhone": "از مخاطبین تلفن",
  "personAdd.section.allContacts": "همه مخاطبین",
  "personAdd.noMatch": "هیچ‌کس با «{query}» مطابقت نمی‌کند.",
  "personAdd.empty.title": "هنوز کسی نیست",
  "personAdd.empty.subtitle": "نام را در بالا تایپ کنید تا اولین شخص را اضافه کنید.",
  "personAdd.rightAmount.new": "جدید",
  "personAdd.rightAmount.settled": "تصفیه",
  "personAdd.personNotFound": "این شخص پیدا نشد.",
  "personAdd.phone.placeholderGeneric": "شماره تلفون",
  // Inline affordance when contacts permission isn't granted.
  "personAdd.contacts.allow": "برای افزودن از دفترچه تلفن، اجازهٔ دسترسی به مخاطبین را بدهید",
  "personAdd.contacts.openSettings": "دسترسی به مخاطبین را در تنظیمات فعال کنید",
  "personAdd.contacts.manage": "مخاطبین بیشتری را در تنظیمات انتخاب کنید",
  "personAdd.contacts.failed":
    "تنظیمات باز نشد. می‌توانید دسترسی به مخاطبین را از تنظیمات تلفن فعال کنید.",
  // Overflow row under the truncated Matches list.
  "personAdd.moreResults": "{count}+ نتیجهٔ دیگر — برای محدود کردن، بیشتر تایپ کنید",
  "personAdd.moreContacts": "برای یافتن مخاطبین بیشتر، نام یا شماره را تایپ کنید.",

  // Tally calculator
  "calculator.open": "باز کردن ماشین حساب",
  "calculator.title": "ماشین حساب",
  "calculator.close": "بستن ماشین حساب",
  "calculator.nextNote": "رفتن به یادداشت",
  "calculator.useAmount": "استفاده از مبلغ",
  "calculator.expression": "محاسبه",
  "calculator.result": "نتیجه",
  "calculator.history": "محاسبات قبلی",
  "calculator.historyTitle": "محاسبات این ثبت",
  "calculator.historyEmpty": "محاسبات شما اینجا نمایش داده می‌شوند.",
  "calculator.clearHistory": "پاک کردن محاسبات قبلی",
  "calculator.backToCalculator": "برگشت به ماشین حساب",
  "calculator.recallCalculation": "استفادهٔ دوباره از محاسبه: {expression}",
  "calculator.clear": "پاک کردن همه",
  "calculator.delete": "پاک کردن آخرین رقم",
  "calculator.add": "جمع",
  "calculator.subtract": "تفریق",
  "calculator.multiply": "ضرب",
  "calculator.divide": "تقسیم",
  "calculator.percent": "فیصد",
  "calculator.equals": "محاسبهٔ نتیجه",
  "calculator.sign": "تغییر علامت",
  "calculator.parentheses": "قوس‌ها",
  "calculator.doubleZero": "دو صفر",
  "calculator.decimal": "نقطهٔ اعشاری",
  "calculator.memory": "حافظه",
  "calculator.memoryClear": "پاک کردن حافظه",
  "calculator.memoryRecall": "آوردن مقدار حافظه",
  "calculator.memoryAdd": "افزودن نتیجه به حافظه",
  "calculator.memorySubtract": "کم کردن نتیجه از حافظه",
  "calculator.invalid": "محاسبه را بررسی کنید.",
  "calculator.divisionByZero": "تقسیم بر صفر ممکن نیست.",
  "calculator.tooComplex": "این محاسبه خیلی طولانی است. چند بخش آن را کم کنید.",
  "calculator.tooLarge": "این مبلغ برای یک ثبت بیش از حد بزرگ است.",
  "calculator.positiveAmount": "مبلغ باید بیشتر از صفر باشد.",
  "calculator.incomplete": "برای استفاده از مبلغ، محاسبه را کامل کنید.",
  "calculator.rounded": "به ۲ رقم اعشار گرد شده",
  "calculator.memoryEmpty": "حافظه خالی است",
  "calculator.helper": "اینجا محاسبه کنید، بعد از مبلغ در ثبت خود استفاده کنید.",

  // Entry
  "entry.amount.label": "مقدار (AFN)",
  "entry.note.label": "یادداشت",
  "entry.date.label": "تاریخ و زمان",
  "entry.time.label": "زمان",
  "entry.more.show": "نمایش بیشتر",
  "entry.more.hide": "نمایش کمتر",
  "entry.currency.label": "ارز",
  "entry.currency.fixed": "ارز این ثبت ثابت می‌ماند. برای ارز دیگر، ثبت تازه اضافه کنید.",
  "entry.currency.disabled": "این ارز دیگر برای این کاتا فعال نیست. یک ارز فعال را انتخاب کنید.",
  "currency.view": "نمایش ارز",
  "entry.note.placeholder": "آرد و چای",
  "entry.save": "ذخیره",
  "entry.saveChanges": "ذخیره تغییرات",
  "entry.context.to": "به",
  "entry.context.from": "از",
  "entry.edit.title": "ویرایش · {verb}",
  "entry.edit.hint":
    'جهت قابل تغییر نیست. برای تبدیل به "{otherVerb}" این ثبت را حذف کنید و یکی نو اضافه کنید.',
  "entry.notFound": "این ثبت دیگر اینجا نیست.",
  "entry.showDetails": "نمایش جزئیات ثبت",
  "entry.left.theyOwe": "باقی طلب {amount}",
  "entry.left.youOwe": "باقی قرض {amount}",
  "entry.left.settled": "تصفیه",
  "entry.hideDetails": "پنهان کردن جزئیات ثبت",
  "entry.options": "گزینه‌های ثبت",
  "entry.addedBy": "ثبت‌شده توسط {name}",
  "entry.editedBy": "ویرایش توسط {name}",
  "entry.editedByOnly": "ویرایش‌شده توسط {name}",
  "entry.by.you": "شما",
  "entry.by.self": "{name} (شما)",
  "entry.by.someone": "یکی از اعضا",
  "entry.invalidAmount": "یک مقدار مثبت با حداکثر ۲ رقم اعشار وارد کنید",
  "entry.noActiveVault": "کاتای فعال وجود ندارد. برای ادامه یک کاتا بسازید.",
  "entry.vaultArchived": "این کاتا حذف شده است. آن را بازیابی کنید یا کاتای دیگری انتخاب کنید.",
  "home.fab.blockedArchived":
    "این کاتا حذف شده است. آن را بازیابی کنید یا کاتای دیگری انتخاب کنید.",
  "entry.saved": "ثبت شد",
  "entry.updated": "به‌روزرسانی شد",
  "entry.edit.changed":
    "این حساب هنگام ویرایش تغییر کرده است. برای دیدن اطلاعات تازه، آن را دوباره باز کنید.",
  "entry.currency.editHint": "مبلغ همان عدد واردشده می‌ماند. اگر لازم است آن را تغییر دهید.",
  "entry.currency.needsSync":
    "برای تازه‌سازی این حساب به انترنت وصل شوید، سپس دوباره ارز آن را تغییر دهید.",
  "entry.deleted": "ثبت حذف شد",
  "entry.deleteFailed": "حذف نشد. دوباره امتحان کنید.",
  "entry.saveFailed": "ذخیره نشد. دوباره امتحان کنید.",
  "entry.roleDenied": "شما اینجا فقط دیده می‌توانید. از مالک اجازه بخواهید.",
  "entry.signingUnavailable":
    "ذخیره امن آماده نشد. دوباره امتحان کنید — اگر ادامه داشت، کاتا را دوباره باز کنید.",
  "projectionConflicts.toast.roleGate": "نقش شما تغییر کرد — آن تغییر ذخیره نشد.",
  "projectionConflicts.toast.serverRejected":
    "سرور آخرین تغییر شما را نپذیرفت. لطفاً تازه‌سازی کنید.",

  // Update prompt + banner
  "updatePrompt.title": "به‌روزرسانی لازم است",
  "updatePrompt.body":
    "نسخهٔ کاتای شما برای ادامه خیلی قدیمی است. برای استفاده از برنامه، آخرین به‌روزرسانی را نصب کنید.",
  "updatePrompt.install": "نصب نسخه {version}",
  "updatePrompt.installGeneric": "نصب به‌روزرسانی",
  "updatePrompt.openFailed": "لینک دانلود باز نشد. به kaata.af/download مراجعه کنید.",
  "updateBanner.title": "به‌روزرسانی موجود است · نسخه {version}",
  "updateBanner.cta": "به‌روزرسانی",
  "updateBanner.learnMore": "بیشتر بدانید",
  "updateBanner.dismiss": "بستن",
  "sponsorBanner.sponsored": "تبلیغات",
  "sponsorBanner.watch": "تماشای ویدیو",
  "sponsorBanner.visit": "بازدید از وب‌سایت",
  "sponsorBanner.chat": "گفتگو در واتساپ",
  "sponsorBanner.gold": "مقایسهٔ کاتای رایگان و کاتا گولد",
  "sponsorBanner.mute": "قطع صدای ویدیو",
  "sponsorBanner.unmute": "روشن کردن صدا",
  "sponsorBanner.videoFailed": "ویدیو پخش نشد.",
  "sponsorBanner.openFailed": "لینک تبلیغ باز نشد.",
  "sponsorBanner.promote": "تجارتی برای تبلیغ دارید؟",
  "sponsorBanner.formHint": "فورم پیشنهاد تبلیغ را باز کنید.",
  "promotion.title": "تجارت خود را تبلیغ کنید",
  "promotion.intro":
    "بگویید چه چیزی را می‌خواهید تبلیغ کنید و چه مبلغی پیشنهاد می‌کنید. پیشنهادتان را بررسی می‌کنیم و با شما تماس می‌گیریم.",
  "promotion.proposal": "چه چیزی را می‌خواهید تبلیغ کنید؟",
  "promotion.proposalHint": "دربارهٔ تجارت، جنس یا خدمت خود و تبلیغی که در نظر دارید بنویسید.",
  "promotion.budget": "قیمت پیشنهادی شما",
  "promotion.budgetHint": "مبلغ، ارز و شرایط خود را به زبان خودتان بنویسید.",
  "promotion.duration": "مدت",
  "promotion.durationHint": "برای نمونه، دو هفته",
  "promotion.contactNotice":
    "معلومات ذخیره‌شدهٔ پروفایل شما را برای بررسی پیشنهاد و تماس با شما ضمیمه می‌کنیم.",
  "promotion.submit": "ارسال پیشنهاد",
  "promotion.retry": "ارسال دوباره",
  "promotion.pending":
    "پیشنهادتان در این تلفون ذخیره شده است. دوباره کوشش کنید تا دریافت آن بررسی شود.",
  "promotion.saved": "پیش‌نویس در این تلفون ذخیره شد.",
  "promotion.received": "پیشنهاد دریافت شد",
  "promotion.receipt": "پیشنهاد شمارهٔ {id}",
  "promotion.receivedBody":
    "پیشنهادتان در کاتا ذخیره شد. آن را بررسی می‌کنیم و با معلومات ذخیره‌شدهٔ پروفایل شما تماس می‌گیریم.",
  "promotion.another": "ارسال پیشنهاد دیگر",
  "promotion.required": "لطفاً این بخش را پُر کنید.",
  "promotion.tooLong": "لطفاً متن را کوتاه‌تر کنید.",
  "promotion.profileFailed": "معلومات ذخیره‌شدهٔ پروفایل باز نشد. لطفاً دوباره کوشش کنید.",
  "promotion.checkFields": "لطفاً بخش‌های مشخص‌شده را بررسی کنید.",
  "promotion.saveFailed": "پیش‌نویس در این تلفون ذخیره نشد. پیش از خروج دوباره کوشش کنید.",
  "promotion.loadFailed": "پیشنهاد ذخیره‌شده باز نشد. لطفاً دوباره کوشش کنید.",
  "promotion.sendFailed":
    "دریافت پیشنهاد تأیید نشد. پیشنهادتان در این تلفون ذخیره است. پس از اتصال دوباره کوشش کنید.",
  "promotion.rejected": "پیشنهاد پذیرفته نشد. لطفاً معلومات را بررسی کنید و دوباره کوشش کنید.",
  "promotion.receiptSaveFailed": "پیشنهاد دریافت شد، اما تأیید آن در این تلفون ذخیره نشد.",
  "backupNag.title": "از دکان خود پشتیبان بگیرید",
  "backupNag.body": "وارد شوید تا سوابق کارمندان‌تان با گم‌شدن گوشی از بین نرود.",
  "backupNag.cta": "برای پشتیبان‌گیری وارد شوید",
  "backupNag.dismiss": "بستن",

  // Foreground-service (Nearby sync) notification
  "fgs.channelName": "همگام‌سازی نزدیک",
  "fgs.channelDescription": "هنگام همگام‌سازی دفتر شما با تلفون‌های نزدیک نشان داده می‌شود.",
  "fgs.title": "همگام‌سازی نزدیک روشن است",
  "fgs.waiting": "برای باز کردن کاتا ضربه بزنید",
  "fgs.connectedOne": "به ۱ تلفون نزدیک وصل است",
  "fgs.connectedMany": "به {count} تلفون نزدیک وصل است",

  "home.loadFailed": "داده‌های کاتای شما بارگیری نشد. ثبت‌های شما محفوظ است — دوباره امتحان کنید.",
  "home.refreshSignedOut": "برای همگام‌سازی این کاتا دوباره وارد شوید.",
  "home.refreshPending": "بعضی تغییرات هنوز در انتظار است. کاتا دوباره تلاش می‌کند.",
  "home.missingBooksTitle": "کاتاهای باقی‌مانده را دانلود می‌کنید؟",
  "home.missingBooksDescription":
    "در حساب‌تان {count} کاتای دیگر برای دانلود موجود است. ثبت‌های فعلی این تلفون دست‌نخورده می‌ماند.",
  "home.downloadBooks": "دانلود",
  "home.noKaata.title": "هنوز کاتایی نیست",
  "home.noKaata.subtitle": "کاتای دکان خود را بسازید تا دفتر حساب‌تان شروع شود.",
  "home.noKaata.create": "ساختن کاتا",
  "home.noKaata.join": "پیوستن به یک کاتای موجود",
  "home.noKaata.archived": "کاتاهای حذف‌شده ({count})",

  // Settings — only "settings.saved" remains (person/edit auto-save toast).
  "settings.saved": "ذخیره شد",
  "settings.language.label": "زبان",
  "settings.appLock.label": "قفل برنامه",
  "settings.appLock.checking": "در حال بررسی اثر انگشت و شناسایی چهره…",
  "settings.appLock.hintOff":
    "برای باز کردن کاتا با اثر انگشت یا شناسایی چهره، این گزینه را روشن کنید.",
  "settings.appLock.hintOn": "هر بار که کاتا را باز می‌کنید یا به آن برمی‌گردید، قفل را باز کنید.",
  "settings.appLock.fallbackHint": "رمز تلفن نیز برای باز کردن قفل قابل استفاده است.",
  "settings.appLock.legacyHint":
    "قفل با اثر انگشت باز می‌شود. اگر اثر انگشت کار نکرد، با استفاده از رمز تلفن، در تنظیمات امنیتی تلفن یک اثر انگشت اضافه کنید.",
  "settings.appLock.androidPrivacyHint": "وقتی قفل کاتا باز است، می‌توانید از صفحه عکس بگیرید.",
  "settings.appLock.capability.unknown": "در حال بررسی اثر انگشت و شناسایی چهره…",
  "settings.appLock.capability.no_hardware": "این تلفن حسگر پشتیبانی‌شدهٔ اثر انگشت یا چهره ندارد.",
  "settings.appLock.capability.not_enrolled":
    "نخست اثر انگشت یا شناسایی چهره را در تنظیمات تلفن فعال کنید.",
  "settings.appLock.capability.weak":
    "نخست اثر انگشت یا شناسایی امن چهره را در تنظیمات تلفن فعال کنید.",
  "settings.appLock.capability.unavailable":
    "اثر انگشت یا شناسایی چهره فعلاً در دسترس نیست. دوباره تلاش کنید.",
  "settings.appLock.openSettings": "باز کردن تنظیمات تلفن",
  "settings.appLock.openSettingsFailed":
    "تنظیمات تلفن باز نشد. برای فعال‌سازی اثر انگشت یا شناسایی چهره، تنظیمات تلفن را باز کنید.",
  "settings.appLock.error.storage": "کاتا به تنظیم قفل برنامه دسترسی پیدا نکرد.",
  "settings.appLock.error.unavailable": "تأیید هویت فعلاً در دسترس نیست. دوباره تلاش کنید.",
  "settings.appLock.error.not_enrolled":
    "نخست اثر انگشت یا شناسایی چهره را در تنظیمات تلفن فعال کنید.",
  "settings.appLock.error.weak":
    "برای روشن کردن قفل برنامه، اثر انگشت یا شناسایی امن چهره لازم است.",
  "settings.appLock.error.authentication": "هویت شما تأیید نشد. دوباره تلاش کنید.",
  "settings.appLock.error.lockout":
    "اثر انگشت یا شناسایی چهره موقتاً قفل شده است. با رمز تلفن دوباره تلاش کنید.",
  "settings.appLock.error.legacyLockout":
    "اثر انگشت موقتاً قفل شده است. تنظیمات امنیتی تلفن را بررسی کنید و دوباره تلاش کنید.",
  "appLock.auth.enable": "برای روشن کردن قفل کاتا، هویت خود را تأیید کنید",
  "appLock.auth.disable": "برای خاموش کردن قفل کاتا، هویت خود را تأیید کنید",
  "appLock.auth.unlock": "باز کردن قفل کاتا",
  "appLock.auth.passcode": "استفاده از رمز تلفن",
  "appLock.title": "کاتا قفل است",
  "appLock.protected": "در این تلفن قفل است",
  "appLock.reassurance": "تا قفل را باز نکنید، کاتای‌تان پنهان می‌ماند.",
  "appLock.subtitle": "برای ادامه از اثر انگشت، شناسایی چهره یا رمز تلفن استفاده کنید.",
  "appLock.biometricOnlySubtitle": "برای ادامه از اثر انگشت استفاده کنید.",
  "appLock.legacyRecovery":
    "اگر اثر انگشت کار نکرد، با استفاده از رمز تلفن، در تنظیمات امنیتی تلفن یک اثر انگشت اضافه کنید.",
  "appLock.openSecuritySettings": "باز کردن تنظیمات امنیتی",
  "appLock.unlock": "باز کردن قفل",
  "appLock.unlocking": "در حال باز کردن قفل…",
  "appLock.checkFailed": "قفل تلفن خود را باز کنید و دوباره تلاش کنید.",
  "appLock.retry": "تلاش دوباره",
  "appLock.privacyTitle": "کاتا",
  "settings.language.option.system": "پیش‌فرض سیستم",
  "settings.language.option.en": "English",
  "settings.language.option.fa": "دری",
  "settings.language.option.ps": "پښتو",
  "settings.language.changed": "زبان تغییر کرد.",

  // Calendar system — see the English block for why this is independent of
  // language. "هجری شمسی" with the Afghan zodiac months (حمل … حوت).
  "settings.calendar.label": "تقویم",
  "settings.calendar.option.auto": "خودکار",
  "settings.calendar.option.gregorian": "میلادی",
  "settings.calendar.option.jalali": "هجری شمسی",
  "settings.calendar.option.qamari": "هجری قمری",
  "settings.calendar.hint.qamari":
    "تقویم محاسبه‌شده؛ اگر با دیدن ماه در محل شما فرق کند، در حساب تنظیمش کنید.",
  "settings.qamariOffset.label": "تنظیم تاریخ قمری",
  "settings.qamariOffset.hint": "وقتی تاریخ با دیدن ماه در محل شما یک روز فرق دارد",
  "settings.qamariOffset.none": "بدون تغییر",
  "settings.qamariOffset.later1": "یک روز بعد",
  "settings.qamariOffset.later2": "دو روز بعد",
  "settings.qamariOffset.earlier1": "یک روز قبل",
  "settings.qamariOffset.earlier2": "دو روز قبل",
  "settings.qamariOffset.changed": "تاریخ‌های قمری تنظیم شد",
  "settings.calendar.hint.auto": "از زبان شما پیروی می‌کند",
  "settings.calendar.changed": "تقویم تغییر کرد.",
  "settings.entryActionLabels.title": "متن دکمه‌های ثبت",
  "settings.entryActionLabels.description":
    "دکمۀ اول ↓ یعنی مشتری پول آورد. دکمۀ دوم ↑ یعنی مشتری از شما پول گرفت.",
  "settings.entryActionLabels.default": "پیش‌فرض",
  "settings.entryActionLabels.preview": "پیش‌نمایش",
  "settings.entryActionLabels.saveFailed": "متن دکمه‌ها ذخیره نشد. دوباره کوشش کنید.",
  "settings.messageLang.label": "زبان پیام",
  "settings.messageLang.hint": "برای بیل‌ها، یادآوری‌ها و دعوت‌ها.",
  "settings.messageLang.option.auto": "زبان برنامه",
  "settings.messageLang.option.ask": "هر بار پرسیده شود",
  "settings.messageLang.changed": "زبان پیام تغییر کرد.",
  "vaultSettings.billCustomers.label": "زبان هر مشتری",
  "vaultSettings.billCustomers.hint":
    "برای بیل‌ها و یادآوری‌های واتساپ هر مشتری زبان جداگانه انتخاب کنید.",
  "vaultSettings.billCustomers.default": "پیش‌فرض کاتا",
  "vaultSettings.billCustomers.saved": "زبان بیل مشتری تغییر کرد.",
  "vaultSettings.billCustomers.changed":
    "مشتری یا زبان او تغییر کرده است. فهرست تازه را بررسی کنید.",
  "vaultSettings.billCustomers.failed": "زبان مشتریان بارگیری نشد.",
  "settings.currency.label": "ارز پیش‌فرض",
  "settings.currency.hint": "این فقط برچسب است. اعداد تغییر نمیکند.",
  "settings.currency.changed": "ارز تغییر کرد.",
  "home.title": "کاتا.",
  "books.title": "روزنامچه",
  "home.exit.hint": "برای خروج دوباره برگشت را بزنید.",
  "entry.amount.labelTemplate": "مقدار ({code})",

  // Country picker
  "country.title": "انتخاب کشور",
  "currency.title": "انتخاب ارز",
  "currency.others": "واحدهای پول دیگر",
  "currency.search": "جستجو با نام، کد یا نماد ارز",
  "currency.noMatch": "ارزی پیدا نشد.",
  "currency.precisionHint": "کاتا فعلاً برای این ارز تا ۲ رقم اعشار را پشتیبانی می‌کند.",
  "country.search": "جستجو بر اساس نام یا کد",
  "country.noMatch": "موردی پیدا نشد.",

  // Contacts picker
  "contacts.title": "انتخاب از مخاطبین",
  "contacts.search": "جستجو بر اساس نام",
  "contacts.permission.title": "دسترسی به مخاطبین لازم است",
  "contacts.permission.body": "از تنظیمات تلفون اجازه دسترسی به مخاطبین را برای کاتا فعال کنید.",
  "contacts.permission.button": "باز کردن تنظیمات",
  "contacts.empty.none": "هیچ مخاطبی روی این تلفون نیست.",
  "contacts.empty.noMatch": "هیچ مخاطبی با «{query}» مطابقت نمی‌کند.",
  "contacts.noPhone": "بدون شماره",
  "contacts.loadFailed": "مخاطبین شما خوانده نشد. دوباره امتحان کنید.",

  // WhatsApp share — full message body sent to the customer.
  "share.greeting": "سلام {name}.",
  "share.theyOwe.header": "کاتای شما با {accountWith}:",
  "share.theyOwe.amount": "🔴 قرض شما: −{amount} {currency}",
  "share.balanceClosing": "اگر سوالی داشتید، خوش می‌شوم کمک کنم.",
  "share.youOwe.header": "کاتای ما:",
  "share.youOwe.amount": "🟢 قرضدار تان هستم: +{amount} {currency}",
  "share.settled.line": "🤝 کاتای ما کاملاً تصفیه شده.",
  "share.settled.cta": "تشکر.",
  "share.footer": "— فرستاده‌شده از طریق https://kaata.af",
  "share.fullLedger": "کاتای مکمل را اینجا ببینید:",
  "share.currencySettled": "🤝 {currency}: تصفیه شده.",
  "share.billSettled": "🤝 حساب ما تصفیه شد.",
  "share.billUnavailable": "کاتای مکمل ضمیمه نشد. این‌ها فقط بیلانس‌ها هستند.",
  "share.askLang.title": "پیام به کدام زبان فرستاده شود؟",
  "share.edit.title": "ویرایش پیام واتساپ",
  "share.edit.message": "پیام",
  "share.edit.reset": "برگرداندن متن اصلی",
  "share.edit.open": "باز کردن واتساپ",
  "share.edit.withBill":
    "در صورت امکان، لینک دایمی بیل به پیام اضافه می‌شود. هر کسی که لینک را داشته باشد می‌تواند ثبت‌ها و یادداشت‌های آن‌ها را ببیند.",
  "share.edit.withoutBill": "آدرس سایت کاتا به پیام اضافه می‌شود. بیل ضمیمه نمی‌شود.",
  "share.edit.changed": "حساب تغییر کرده است. پیام را دوباره باز کنید تا جزئیات تازه را ببینید.",
  "share.media.label": "افزودن عکس‌ها و پیام‌های صوتی",
  "share.media.files": "افزودن عکس‌ها و پیام‌های صوتی ({count})",
  "share.media.loading": "در حال بررسی پیوست‌ها…",
  "share.media.signIn":
    "برای افزودن فایل‌ها وارد حساب شوید یا پیوست‌ها را خاموش کنید تا بیل بدون فایل فرستاده شود.",
  "share.media.permanent":
    "هر کسی که لینک را دارد، ثبت‌ها، یادداشت‌ها و عکس‌ها را می‌بیند و پیام‌های صوتی را می‌شنود. حتی اگر فایل‌ها را بعداً حذف کنید، در این بیل باقی می‌مانند.",
  "share.media.pending":
    "بعضی فایل‌ها هنوز در این تلفن‌اند. همگام‌سازی کنید و دوباره تلاش کنید یا پیوست‌ها را خاموش کنید تا بیل بدون فایل فرستاده شود.",
  "share.media.failed":
    "فایل‌ها بررسی نشدند. دوباره تلاش کنید یا پیوست‌ها را خاموش کنید تا بیل بدون فایل فرستاده شود.",
  "share.media.sendFailed": "بیل با فایل‌ها فرستاده نشد. دوباره تلاش کنید یا بدون فایل بفرستید.",
  "share.media.audience":
    "هر کسی که لینک بیل را دارد به عکس‌ها و صداهایی که در بیل شامل می‌کنید دسترسی دارد. فایل‌های PDF در ثبت می‌مانند.",

  // Brand
  "brand.wordmark": "کاتا.",

  // Relative time formatting.
  "format.justNow": "همین حالا",
  "format.minutesAgo": "{n} دقیقه پیش",
  "format.hoursAgo": "{n} ساعت پیش",
  "format.yesterday": "دیروز",
  "format.daysAgo": "{n} روز پیش",
  "format.weeksAgo": "{n} هفته پیش",
  "format.am": "ق.ظ",
  "format.pm": "ب.ظ",

  // Common
  "common.cancel": "لغو",
  "common.ok": "باشد",
  "menu.dev.bluetoothTest": "آزمایش بلوتوث (توسعه)",
  "common.back": "برگشت",
  "common.refreshFailed": "تازه‌سازی نشد — اتصال خود را بررسی کنید.",
  "share.whatsappUnavailable": "واتساپ باز نشد. آیا روی این تلفون نصب است؟",
  "common.retry": "تلاش دوباره",
  "common.removed": "{name} از فهرست حذف شد",
  "common.undo": "برگرداندن",
  "common.remove": "حذف",
  "common.remove.title": "{name} از فهرست شما حذف شود؟",
  "common.remove.named": "حذف {name} از فهرست",
  "common.remove.description":
    "ثبت‌ها می‌ماند و می‌توانید این مشتری را دوباره بیاورید.",
  // Shared by the invite/[token] + pair/[token] deep-link screens.
  "common.notNow": "حالا نه",
  "person.ping.nudge": "به {name} در واتساپ خبر بدهید؟",
  "person.ping.nudgeSend": "مرور",
  "common.backToKaata": "بازگشت به کاتا",
  "common.signInToContinue": "برای ادامه وارد شوید",

  // Profile sheet (Phase 7) — Persian counterparts. Section labels in
  // normal case; the SectionHeader atom applies textTransform:"uppercase"
  // at render time. Persian has no case so the transform is a no-op
  // for this locale.
  "menu.title.profile": "پروفایل و تنظیمات",
  "menu.title.vaultSwitcher": "تعویض کاتا",
  "menu.thisKaata.settings": "مدیریت این کاتا",
  "menu.currentKaata": "کاتای فعلی",
  "menu.account.settings": "تنظیمات حساب",
  "menu.account.settings.hint": "امنیت، زبان و حریم خصوصی",
  "menu.help": "راهنما",
  "menu.guide.hint": "تماشای ویدیو و راهنمای گام‌به‌گام",
  "menu.allKaatas": "همه کاتاها",
  "menu.allKaatas.empty": "هنوز کاتایی نیست.",
  "menu.allKaatas.empty.withArchived": "کاتای فعال وجود ندارد.",
  "menu.allKaatas.add": "افزودن کاتا",
  "menu.allKaatas.scan": "اسکن کود جفت‌سازی",
  "menu.allKaatas.scan.hint": "از تلفون دیگر به کاتای موجود بپیوندید",
  "menu.allKaatas.switched": "کاتا تغییر کرد",
  "menu.allKaatas.switchFailed": "تغییر کاتا ناکام شد",
  "menu.allKaatas.archived.view": "حذف‌شده ({count})",
  "menu.allKaatas.options": "گزینه‌های {name}",
  "menu.allKaatas.deleteHint": "برای همه ناپدید می‌شود. تا ۳۰ روز می‌توانید آن را بازیابی کنید.",
  "menu.allKaatas.deleteOwnerOnly": "فقط مالک می‌تواند آن را حذف کند",
  "menu.allKaatas.restoreOwnerOnly": "فقط مالک می‌تواند آن را بازیابی کند",
  "vaultArchived.title": "کاتاهای حذف‌شده",
  "vaultArchived.empty": "کاتای حذف‌شده‌ای وجود ندارد.",
  "vaultArchived.emptySubtitle": "کاتای حذف‌شده تا ۳۰ روز اینجا می‌ماند.",
  "vaultArchived.emptyCta": "بازگشت به کاتاها",
  "vaultArchived.restoreButton": "بازیابی",
  "vaultArchived.restoredToast": "{name} بازیابی شد",
  "vaultArchived.restoreFailed": "بازیابی کاتا انجام نشد",
  "vaultArchived.daysLeft": "{n} روز برای بازیابی مانده",
  "vaultArchived.lastDay": "آخرین روز بازیابی",
  "vaultArchived.onlyHere": "در همین تلفون مانده است",
  "members.singular": "{count} عضو",
  "members.plural": "{count} عضو",
  "vaultPicker.manage": "مدیریت کاتای فعلی",
  "menu.sync": "همگام‌سازی",
  "menu.sync.never": "هنوز همگام نشده",
  "menu.sync.justNow": "همین حالا",
  "menu.sync.minAgo": "{n} دقیقه پیش",
  "menu.sync.hrAgo": "{n} ساعت پیش",
  "menu.sync.dayAgo": "{n} روز پیش",
  "menu.sync.status.busy": "در حال پشتیبان‌گیری…",
  "menu.sync.status.never": "هنوز پشتیبان‌گیری نشده — هنگام اتصال انجام می‌شود.",
  "menu.sync.status.ok": "پشتیبان‌گیری شد • {when}",
  "menu.sync.cloud": "پشتیبان‌گیری ابری",
  "menu.sync.cloud.hint":
    "این کاتا را پشتیبان می‌گیرد و از طریق انترنت با تلفون‌های دیگرتان همگام می‌کند.",
  "menu.sync.cloud.hintOff": "خاموش — این کاتا تنها با تلفون‌های نزدیک همگام می‌شود.",
  "menu.sync.cloud.onToast": "پشتیبان‌گیری ابری روشن شد.",
  "menu.sync.cloud.offToast": "پشتیبان‌گیری ابری خاموش شد.",
  "menu.sync.cloud.failed": "تغییر پشتیبان‌گیری ابری ناکام شد.",
  "menu.sync.done": "همگام شد ({pulled} دریافت، {pushed} ارسال)",
  "menu.sync.failed": "همگام‌سازی ناکام شد",
  "menu.sync.offline": "به نظر می‌رسد آنلاین نیستید.",
  "menu.sync.header.never": "—",

  // In-app "Restore from cloud" confirm screen (Phase 7).
  "restore.confirm.title": "بازیابی از کلاد؟",
  "restore.confirm.body":
    "همه‌چیز روی این تلفون با نسخهٔ کلاد جایگزین می‌شود. هر تغییری که هنوز همگام نشده از بین می‌رود.",
  "restore.confirm.cta": "جایگزینی داده‌های محلی",
  "restore.confirm.cancel": "لغو",
  "restore.toast.noBackup": "برای این حساب نسخهٔ پشتیبانی در کلاد پیدا نشد.",
  "restore.toast.success": "از کلاد بازیابی شد.",
  "restore.toast.successVaults": "{count} دفتر از کلاد بازیابی شد.",
  "restore.toast.partialVaults":
    "بازیابی {count} کاتا هنوز تکمیل نشده است. خودکار دوباره تلاش می‌کنیم.",
  "restore.toast.sessionExpired": "خارج شدید. برای بازیابی دوباره وارد شوید.",
  "restore.toast.timeout": "بازیابی به وقفه خورد. اتصال خود را بررسی کنید.",
  "restore.toast.generic": "بازیابی ناکام شد.",
  // Progress-bar status lines (RestoreProgress).
  "restoreProgress.preparing": "در حال آماده‌سازی…",
  "restoreProgress.finding": "در حال یافتن کاتاهای شما…",
  "restoreProgress.vault": "در حال بازیابی کاتای {current} از {total}…",
  "restoreProgress.vaultOne": "در حال بازیابی کاتای شما…",
  "restoreProgress.finishing": "در حال نهایی‌سازی…",
  // Phase 6: BLE-primary copy. Persian uses "بلوتوث" (Bluetooth) — it's a
  // loanword every Afghan shopkeeper recognizes; "اینترنت/وای‌فای نیاز ندارد"
  // makes the no-connectivity benefit explicit.
  "menu.sync.shopMode": "همگام‌سازی با تلفون‌های نزدیک",
  "menu.sync.shopMode.hint":
    "حتی وقتی کاتا بسته است از طریق بلوتوث یا وای‌فای همگام‌سازی می‌کند — به انترنت نیاز ندارد.",
  "menu.sync.shopMode.hintWithPeers": "{count} تلفون نزدیک",
  "menu.sync.shopMode.hintOnePeer": "۱ تلفون نزدیک",
  "menu.sync.shopMode.hintLooking": "در حال یافتن تلفون‌های نزدیک…",
  "menu.sync.shopMode.startedToast": "همگام‌سازی نزدیک روشن.",
  "menu.sync.shopMode.failed": "تغییر همگام‌سازی نزدیک ناکام شد.",
  "menu.sync.shopMode.fgsFailed":
    "همگام‌سازی نزدیک شروع نشد — لطفاً اجازه اعلان‌ها را بدهید و دوباره امتحان کنید.",
  "menu.sync.bgSync": "همگام‌سازی در پس‌زمینه",
  "menu.sync.bgSync.hint":
    "حتی وقتی کاتا بسته است همگام‌سازی ادامه می‌یابد. کمی بیشتر باتری مصرف می‌کند.",
  "menu.sync.bgSync.hintOff": "فقط زمانی که کاتا باز است همگام‌سازی می‌شود.",
  "menu.sync.bgSync.onToast": "همگام‌سازی پس‌زمینه روشن.",
  "menu.sync.bgSync.offToast": "همگام‌سازی پس‌زمینه خاموش.",
  "menu.sync.bgSync.failed": "تغییر همگام‌سازی پس‌زمینه ناکام شد.",
  "menu.ble.permRationale.title": "اجازه بلوتوث برای یافتن تلفون‌های نزدیک",
  "menu.ble.permRationale.body":
    "کاتا از بلوتوث برای یافتن تلفون دیگر شما و تلفون‌های کارمندان دکان استفاده می‌کند. انترنت لازم نیست. ما هیچ‌گاه موقعیت شما را به اشتراک نمی‌گذاریم.",
  "menu.ble.permRationale.continue": "ادامه",
  "menu.ble.permRationale.cancel": "حالا نه",
  "menu.ble.permDenied.title": "اجازهٔ بلوتوث لازم است",
  "menu.ble.permDenied.body":
    "همگام‌سازی نزدیک برای یافتن تلفون‌های دیگر شما به اجازهٔ بلوتوث نیاز دارد. تنظیمات را باز کنید؟",
  "menu.ble.permDenied.openSettings": "باز کردن تنظیمات",
  "menu.ble.permDenied.cancel": "حالا نه",
  "menu.ble.unsupported": "این تلفون نمی‌تواند بلوتوث ارسال کند — همگام‌سازی نزدیک کار نخواهد کرد.",
  "menu.ble.adapterOff": "بلوتوث خاموش است. برای همگام‌سازی روشن کنید.",
  "menu.ble.peripheralUnsupported":
    "تلفون شما نمی‌تواند به دیگران ارسال کند، اما همچنان می‌تواند تلفون‌های نزدیک کاتا را پیدا کند. از تلفون دیگر بخواهید همگام‌سازی نزدیک را روشن کند.",
  "menu.ble.peerHandshakeFailed":
    "اتصال به یک تلفون نزدیک ناکام شد. ممکن است از کاتای دیگر باشد یا نشست‌شان منقضی شده باشد.",
  "menu.ble.peerDecryptFailed": "ارتباط با تلفون نزدیک قطع شد. در حال تلاش دوباره.",
  "menu.ble.peerOutdated":
    "کاتای یک تلفون نزدیک به به‌روزرسانی نیاز دارد تا بتواند همگام‌سازی کند.",
  // Battery-optimization prompt
  "menu.battery.title": "یک قدم آخر: اجازهٔ پس‌زمینه",
  "menu.battery.description":
    "همگام‌سازی نزدیک نیاز دارد که اندروید اجازه دهد بلوتوث کاتا حتی وقت قفل بودن تلفون فعال بماند. بعد: تنظیمات ← باتری ← بدون محدودیت.",
  "menu.battery.confirm": "باز کردن تنظیمات",
  "menu.battery.skip": "رد کردن — همگام‌سازی نزدیک خاموش",
  "menu.oemAutostart.title": "اجازهٔ خودکار-اجرا به کاتا",
  "menu.oemAutostart.description":
    "برند تلفون شما می‌تواند حتی با دسترسی باتری هم کاتا را در پس‌زمینه متوقف کند. در صفحهٔ بعد، کاتا را پیدا کنید و «خودکار-اجرا» را روشن کنید (یا «بدون محدودیت / اجازهٔ پس‌زمینه»).",
  "menu.oemAutostart.confirm": "باز کردن تنظیمات خودکار-اجرا",
  "wifiUpgrade.title": "همگام‌سازی ~{count} ثبت — حدود {min} دقیقه با بلوتوث",
  "wifiUpgrade.body": "هر دو تلفون را به یک وای‌فای وصل کنید تا در چند ثانیه تمام شود.",
  "wifiUpgrade.tryWifi": "امتحان وای‌فای",
  "wifiUpgrade.stayBle": "ادامه با بلوتوث",
  "wifiUpgrade.cancel": "توقف همگام‌سازی",
  "wifiUpgrade.toast.switched": "به وای‌فای منتقل شد — سریع‌تر",
  "wifiUpgrade.toast.fallback": "اتصال وای‌فای ناکام، با بلوتوث ادامه می‌دهیم",
  "wifiUpgrade.toast.autoDismissed": "با بلوتوث ادامه می‌دهیم",
  "wifiUpgrade.toast.searching": "در حال یافتن تلفون دیگر روی وای‌فای…",
  "menu.account": "حساب",
  "menu.account.signIn": "ورود با گوگل",
  "menu.account.signIn.choose": "ورود به حساب",
  "menu.account.signIn.apple": "ورود با اپل",
  "menu.account.signIn.email": "ورود با ایمیل",
  "menu.account.signIn.toast": "ورود انجام شد",
  "menu.account.signIn.partialToast":
    "وارد شدید، اما {count} کاتا بازیابی نشد. برای تلاش دوباره، دوباره وارد شوید.",
  "menu.account.signIn.failed": "ورود ناموفق — دوباره کوشش کنید",
  "auth.error.recoveryUnavailable":
    "وارد شدید، اما کاتاهای شما بازیابی نشدند. اتصال انترنت را بررسی کنید و دوباره امتحان کنید.",
  "menu.account.signIn.signingIn": "در حال ورود…",
  "menu.account.signIn.restoring": "در حال بازیابی کاتاها…",
  "menu.account.signOut": "خروج",
  "menu.account.signOut.pending": "در حال خروج…",
  "menu.account.signOut.toast": "خروج انجام شد",
  "menu.account.signOut.failed": "خروج ناموفق — دوباره کوشش کنید",
  // Account screen.
  "account.profile.edit": "ویرایش پروفایل",
  "account.title": "حساب",
  "account.profile.section": "مشخصات شما",
  "account.preferences.section": "ترجیحات",
  "account.kaatas.section": "کاتاها",
  "account.archived.row": "کاتاهای حذف‌شده",
  "account.save": "ذخیره تغییرات",
  // Account → Sign-in (see the en table).
  "account.devices.current": "این دستگاه",
  "account.devices.web": "مرورگر وب",
  "account.devices.unknown": "دستگاه ناشناس",
  "account.devices.seen": "آخرین فعالیت {time}",
  "account.devices.failed": "فهرست دستگاه‌ها بارگیری نشد.",
  "account.signin.password.change": "تغییر رمز",
  "account.signin.password.remove": "حذف رمز",
  "account.signin.password.removeHint": "تنها با گوگل یا اپل وارد شوید",
  "account.signin.username": "نام کاربری",
  "account.signin.username.hint": "به دیگران کمک می‌کند حساب شما را پیدا کنند",
  "account.signin.network": "به کاتا وصل نشد. اتصال را بررسی کنید و دوباره امتحان کنید.",
  "account.signin.error": "نشد. دوباره امتحان کنید.",
  "accountPassword.title.set": "گذاشتن رمز",
  "accountPassword.title.change": "تغییر رمز",
  "accountPassword.set.body":
    "ایمیل خود را تأیید کنید و یک رمز کاتا انتخاب کنید تا راه دیگری برای ورود داشته باشید.",
  "accountPassword.set.relayNote":
    "در اپل از گزینهٔ «پنهان کردن ایمیل من» استفاده کرده‌اید. آدرسی را بنویسید که به آن دسترسی دارید.",
  "accountPassword.set.codeSent": "یک کود 6 رقمی به {email} فرستادیم. آن را با رمز نو بنویسید.",
  "accountPassword.set.submit": "گذاشتن رمز",
  "accountPassword.set.done": "ورود با ایمیل {email} فعال شد.",
  "accountPassword.change.current": "رمز فعلی",
  "accountPassword.change.body": "تلفون‌ها و مرورگرهای دیگرتان از حساب خارج می‌شوند.",
  "accountPassword.change.submit": "تغییر رمز",
  "accountPassword.change.done": "رمز تغییر کرد. دستگاه‌های دیگر از حساب خارج شدند.",
  "accountPassword.loadFailed": "حساب شما بار نشد. اتصال را بررسی کنید و دوباره امتحان کنید.",
  "accountPassword.set.fixedEmail": "یک کود 6 رقمی به {email} می‌فرستیم.",
  "accountPassword.remove.title": "رمز خود را حذف می‌کنید؟",
  "accountPassword.remove.body":
    "از این پس فقط با گوگل یا اپل وارد می‌شوید. تلفون‌ها و مرورگرهایی که با رمز وارد شده‌اند از حساب خارج می‌شوند.",
  "accountPassword.remove.cta": "حذف رمز",
  "accountPassword.remove.done": "رمز حذف شد",
  "accountUsername.title": "نام کاربری",
  "accountUsername.body":
    "وقتی «دیگران مرا پیدا کنند» روشن باشد، دیگران می‌توانند شما را با نام کاربری پیدا کنند. اگر رمز داشته باشید، می‌توانید با نام کاربری و رمز هم وارد شوید.",
  "accountUsername.rules":
    "3 تا 30 حرف، عدد یا نشانه؛ فقط حرف‌های کوچک انگلیسی، عدد، _ و .؛ با یک حرف شروع شود.",
  "accountUsername.save": "ذخیرهٔ نام کاربری",
  "accountUsername.remove": "حذف نام کاربری",
  "accountUsername.saved": "نام کاربری ذخیره شد",
  "accountUsername.removed": "نام کاربری حذف شد",
  "security.title": "امنیت",
  "security.hint": "روش‌های ورود، رمز و دستگاه‌ها",
  "security.methods": "روش‌های ورود",
  "security.methodsHelp": "گوگل و اپل را وصل کنید تا با هر کدام وارد همین حساب شوید.",
  "security.connect": "وصل کردن",
  "security.connected": "وصل است",
  "security.notConnected": "وصل نیست",
  "security.disconnect": "جدا کردن",
  "security.inUseHere": "اینجا با همین وارد شده‌اید. برای جدا کردن آن، اول با روش دیگری وارد شوید.",
  "security.isConnected": "{provider} وصل شد",
  "security.isDisconnected": "{provider} جدا شد",
  "security.askDisconnect": "{provider} جدا شود؟",
  "security.askDisconnectBody":
    "دیگر با این حساب {provider} وارد شده نمی‌توانید. تلفون‌ها و مرورگرهایی که با آن وارد شده‌اند از حساب خارج می‌شوند.",
  "security.askDisconnectSameEmail":
    "تلفون‌ها و مرورگرهایی که با آن وارد شده‌اند از حساب خارج می‌شوند. اما {email} آدرس یک روش دیگر ورود این حساب هم است، پس هر کسی که آن حساب {provider} را دارد باز هم وارد شده می‌تواند. اگر می‌خواهید کسی وارد نشود، رمز همان حساب {provider} را تغییر دهید.",
  "security.identityInUse":
    "این حساب {provider} از قبل به یک حساب دیگر کاتا وصل است. با آن وارد شوید تا ببینید در آن چیست. اگر می‌خواهید هر دو یک حساب شود، در واتساپ به ما بنویسید.",
  "security.providerConnected": "یک حساب {provider} دیگر وصل است. اول آن را جدا کنید.",
  "security.notConfirmed": "{provider} آن را تأیید نکرد. دوباره کوشش کنید.",
  "security.googleFailed": "گوگل باز نشد. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
  "security.playServices":
    "گوگل در این تلفون باز نمی‌شود. Google Play Services را در Play Store به‌روز کنید و دوباره کوشش کنید.",
  "security.passwordHelp": "با {email} و رمزتان وارد شده می‌توانید.",
  "security.passwordHelpUsername": "با {email} یا نام کاربری‌تان و رمز وارد شده می‌توانید.",
  "security.noPassword":
    "رمز بگذارید تا با ایمیل یا نام کاربری هم وارد شوید، مثلاً در تلفونی که گوگل ندارد.",
  "security.setPassword": "گذاشتن رمز",
  "security.removeHow": "برای حذف رمز، اول با گوگل یا اپل وارد شوید.",
  "security.forgotPassword":
    "اگر آن را فراموش کرده‌اید، از حساب خارج شوید و «رمز را فراموش کرده‌اید؟» را انتخاب کنید. کود به {email} می‌آید، پس اول مطمئن شوید که آن ایمیل را باز کرده می‌توانید.",
  "security.twoStep": "تأیید دو مرحله‌ای",
  "security.on": "روشن",
  "security.twoStepOff":
    "با آن، برای ورود یک کود از اپی در تلفون شما هم لازم است. اگر کسی رمزتان را بداند، باز هم وارد شده نمی‌تواند.",
  "security.twoStepOn": "برای ورود، یک کود از اپ تأیید هویت هم لازم است.",
  "security.oldPhones":
    "تلفونی که کاتا ۳.۱.۱ یا نسخهٔ قدیمی‌تر دارد، تا وقتی تأیید دو مرحله‌ای روشن است وارد شده نمی‌تواند. اول کاتا را در آن تلفون به‌روز کنید.",
  "security.newPhone":
    "تلفون نو گرفته‌اید؟ این را خاموش و دوباره روشن کنید تا کاتا را به اپ تأیید هویت همان تلفون اضافه کنید.",
  "security.codesLeft": "{n} کود بازیابی باقی مانده است",
  "security.oneCodeLeft": "۱ کود بازیابی باقی مانده است",
  "security.noCodesLeft":
    "هیچ کود بازیابی باقی نمانده است. پیش از آنکه از حساب خارج شوید، کودهای نو بسازید تا اگر تلفون‌تان گم شد، وارد شده بتوانید.",
  "security.turnOn": "روشن کردن",
  "security.turnOff": "خاموش کردن",
  "security.turnedOn": "تأیید دو مرحله‌ای روشن شد",
  "security.turnedOff": "تأیید دو مرحله‌ای خاموش شد",
  "security.newCodes": "کودهای بازیابی نو",
  "security.askNewCodes": "کودهای بازیابی نو ساخته شود؟",
  "security.askNewCodesBody": "کودهای قبلی دیگر کار نمی‌کند.",
  "security.makeCodes": "ساختن کودهای نو",
  "security.unsureCodes":
    "معلوم نشد که کودهای نو ساخته شد یا نه. شاید کودهای قبلی دیگر کار نکند، پس پیش از رفتن از این صفحه، کودهای نو بسازید.",
  "security.askTurnOff": "تأیید دو مرحله‌ای خاموش شود؟",
  "security.askTurnOffBody": "برای ورود دیگر کود لازم نیست و کودهای بازیابی هم کار نمی‌کند.",
  "security.installApp": "یک اپ تأیید هویت، مانند Google Authenticator، نصب کنید.",
  "security.openApp": "کاتا را به آن اضافه کنید.",
  "security.openAppLink": "باز کردن اپ تأیید هویت",
  "security.noAuthenticatorApp": "هیچ اپ تأیید هویت باز نشد. کلید را در اپ خود بنویسید.",
  "security.typeKey": "یا این کلید را در اپ بنویسید:",
  "security.keyInApp":
    "اگر کاتا در اپ تأیید هویت شما است، کودی را که نشان می‌دهد بنویسید. در غیر آن، از نو شروع کنید.",
  "security.startSetupAgain": "شروع دوباره",
  "security.firstCode": "کود 6 رقمی را که اپ نشان می‌دهد بنویسید.",
  "security.setupOver": "وقت این کار تمام شد. از نو شروع کنید.",
  "security.saveCodes": "کودهای بازیابی را نگه دارید",
  "security.saveCodesBody":
    "اگر این تلفون گم شود، با هر کدام از این کودها یک بار وارد شده می‌توانید. آن‌ها را روی کاغذ بنویسید یا جایی غیر از این تلفون نگه دارید. دوباره نشان داده نمی‌شوند.",
  "security.codesHeld": "اول کودهای‌تان را نگه دارید، بعد «نگه داشتم» را بزنید.",
  "security.codesFile": "کودهای بازیابی کاتا",
  "security.codesFileHelp":
    "در کاتا وارد شوید و «کود بازیابی می‌نویسم» را انتخاب کنید. هر کود فقط یک بار کار می‌کند.",
  "security.done": "نگه داشتم",
  "security.copy": "کاپی",
  "security.copied": "کاپی شد",
  "security.confirm": "تأیید کنید که خودتان هستید",
  "security.confirmPassword": "برای این تغییر رمزتان را بنویسید.",
  "security.confirmEmail": "یک کود 6 رقمی به {email} می‌فرستیم.",
  "security.confirmAuthenticator": "تأیید دو مرحله‌ای روشن است، پس برای این تغییر یک کود لازم است.",
  "security.confirmNow": "تأیید",
  "security.codeSent": "کودی را که به {email} فرستادیم بنویسید.",
  "security.usePassword": "با رمز تأیید می‌کنم",
  "security.useEmail": "کود را به ایمیلم بفرستید",
  "security.signInAgain":
    "از حساب خارج شوید، دوباره وارد شوید و این تغییر را در ۱۰ دقیقهٔ اول انجام دهید.",
  "security.outdated": "این صفحه کهنه بود و حالا تازه شد. اگر هنوز لازم است، دوباره کوشش کنید.",
  "security.unsure":
    "معلوم نشد که این کار انجام شد یا نه. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
  "security.unsureEnable":
    "شاید تأیید دو مرحله‌ای روشن شده باشد. پیش از رفتن، دوباره «روشن کردن» را بزنید تا کودهای بازیابی را نگه دارید.",
  "security.unsurePassword":
    "معلوم نشد که رمز ذخیره شد یا نه. بدون آنکه چیزی را تغییر دهید، دکمه را دوباره بزنید.",
  "security.unsureMail": "شاید کود در راه باشد. ایمیل‌تان را ببینید یا کود دیگری بخواهید.",
  "security.unavailable": "این کار فعلاً ممکن نیست. کمی بعد دوباره کوشش کنید.",
  "security.secondStep": "کودتان را بنویسید",
  "security.secondStepBody": "تأیید دو مرحله‌ای برای این حساب روشن است.",
  "security.appCode": "کود اپ تأیید هویت",
  "security.appCodeHelp": "اپ را باز کنید و 6 رقمی را که برای کاتا نشان می‌دهد بنویسید.",
  "security.recoveryCode": "کود بازیابی",
  "security.recoveryCodeHelp":
    "یکی از کودهایی را که نگه داشته‌اید بنویسید. هر کدام فقط یک بار کار می‌کند.",
  "security.useRecovery": "کود بازیابی می‌نویسم",
  "security.useApp": "کود اپ را می‌نویسم",
  "security.wrongCode":
    "این کود درست نیست یا قبلاً استفاده شده است. کود بعدی را بنویسید. اگر هیچ کود اپ کار نمی‌کند، تاریخ و ساعت تلفون‌تان را روی خودکار بگذارید.",
  "security.startAgain": "این ورود دیگر اعتبار ندارد. دوباره وارد شوید.",
  "security.signedOutElsewhere":
    "این تلفون از حساب شما خارج شده است. برای همگام‌سازی دوباره وارد شوید.",
  "security.sessions.title": "دستگاه‌های فعال",
  "security.sessions.help":
    "مرورگرها و تلفون‌هایی که به حساب شما وارد شده‌اند. هر کدام را که نمی‌شناسید، از حساب خارج کنید.",
  "security.sessions.activeNow": "همین حالا فعال",
  "security.sessions.app": "اپ کاتا",
  "security.sessions.signOut": "خروج",
  "security.sessions.others": "خروج از همهٔ دستگاه‌های دیگر",
  "security.sessions.ask": "«{name}» از حساب شما خارج شود؟",
  "security.sessions.askBrowser": "برای باز کردن کاتاهای شما باید دوباره وارد حساب شود.",
  "security.sessions.askPhone":
    "ثبت‌هایی که در آن تلفون است همان‌جا می‌ماند، ولی تا کسی دوباره وارد حساب نشود همگام نمی‌شود.",
  "security.sessions.askOthers": "همهٔ دستگاه‌های دیگر خارج شوند؟",
  "security.sessions.askOthersBody":
    "همهٔ مرورگرها و تلفون‌های دیگر از حساب خارج می‌شوند. ثبت‌هایی که در تلفون‌هاست همان‌جا می‌ماند، ولی تا دوباره وارد حساب نشوید همگام نمی‌شود.",
  "security.sessions.signedOut": "«{name}» از حساب شما خارج شد.",
  "security.sessions.othersSignedOut": "همهٔ دستگاه‌های دیگر از حساب شما خارج شدند.",
  "security.sessions.in": "{browser} در {system}",
  "security.sessions.browserIn": "مرورگر در {system}",
  "security.sessions.browsers": "مرورگرهای دیگر ({n})",
  "security.sessions.browsersHelp":
    "ورودهای قدیمی که از هم جدا نمی‌شوند. هر کدام ۳۰ روز پس از آخرین استفاده خودش تمام می‌شود.",
  "security.sessions.android": "تلفون اندروید",
  "security.sessions.ios": "آیفون یا آیپد",
  "provider.google": "گوگل",
  "provider.apple": "اپل",
  "provider.email": "ایمیل",
  "accountId.label": "کد حساب",
  "accountId.help":
    "این کد از شماست و هیچ‌وقت تغییر نمی‌کند. وقتی از ما کمک می‌خواهید، آن را به ما بدهید. اگر «دیگران مرا پیدا کنند» روشن باشد، دیگران هم می‌توانند شما را با این کد پیدا کنند.",
  "menu.account.signOut.confirm.title": "خارج می‌شوید؟",
  "menu.account.signOut.confirm.body":
    "از حساب {email} خارج می‌شوید. کاتاهای محلی روی تلفون می‌مانند، اما تا ورود دوباره همگام‌سازی و بازیابی کلاد کار نمی‌کند.",
  "menu.account.signOut.confirm.bodyGeneric":
    "کاتاهای محلی روی تلفون می‌مانند، اما تا ورود دوباره همگام‌سازی و بازیابی کلاد کار نمی‌کند.",
  "menu.account.signOut.confirm.cta": "خروج",
  "menu.account.switch": "تعویض حساب",
  "menu.account.localOnlyHint": "برای پشتیبان‌گیری و همگام‌سازی بین تلفون‌ها وارد شوید.",
  "menu.about": "درباره",
  "account.appHealth.section": "وضعیت برنامه",
  "account.appHealth.details": "عیب‌یابی مفصل",
  "account.appHealth.detailsHint": "اطلاعات حافظه و خرابی",
  "account.privacy.section": "حریم خصوصی و داده‌ها",
  "account.discovery.label": "دیگران مرا پیدا کنند",
  "account.discovery.hint":
    "به‌صورت پیش‌فرض روشن است. دیگران می‌توانند با نام، نام کاربری، کد حساب یا شمارهٔ کامل تلفون شما را پیدا کنند. شماره و ایمیل شما پنهان می‌ماند. با روشن بودن این گزینه، میزان فعالیت روزانهٔ شما در نمایه‌تان دیده می‌شود. برای پنهان شدن از کسانی که دوست شما نیستند، این گزینه را خاموش کنید. دوستان‌تان هنوز می‌توانند با نام یا نام کاربری شما را پیدا کنند.",
  "account.discovery.failed": "تنظیم جستجو ذخیره نشد. اتصال خود را بررسی کنید و دوباره کوشش کنید.",
  "peopleSearch.title": "کاربران کاتا",
  "peopleSearch.onKaata": "در کاتا",
  "peopleSearch.placeholder": "نام، @نام‌کاربری یا تلفون",
  "peopleSearch.loading": "جستجو در کاتا…",
  "peopleSearch.failed": "جستجو در کاتا انجام نشد. دوباره کوشش کنید.",
  "peopleSearch.empty": "کاربری در کاتا پیدا نشد",
  "peopleSearch.more": "برای دقیق‌تر شدن جستجو، بیشتر بنویسید",
  "peopleSearch.add": "افزودن",
  "peopleSearch.signIn": "برای پیدا کردن افراد در کاتا وارد شوید",
  "peopleSearch.local": "در کاتای شما",
  "peopleSearch.existing": "در کاتای شما",
  "peopleSearch.friend": "دوست",
  "peopleSearch.connectTitle": "باز کردن حساب با {name}",
  "peopleSearch.connectHint":
    "این شخص در کاتا دعوت حساب دریافت می‌کند. حساب تنها پس از پذیرش او مشترک می‌شود.",
  "peopleSearch.send": "فرستادن دعوت",
  "peopleSearch.sent": "دعوت در کاتا فرستاده شد",
  "peopleSearch.sendFailed": "دعوت فرستاده نشد. دوباره کوشش کنید.",
  "peopleSearch.requestCooldown":
    "این شخص به‌تازگی دعوت شما را رد کرده است. چند دقیقه بعد دوباره کوشش کنید.",
  "peopleSearch.requestPending":
    "یک دعوت از این کاتا در انتظار پاسخ است. منتظر پاسخ بمانید یا دعوت قبلی را لغو کنید.",
  "peopleSearch.requestEnded":
    "این دعوت پایان یافته است. آن را در گزینه‌های اشتراک مخاطب لغو کنید، سپس دعوت تازه‌ای بفرستید.",
  "peopleSearch.unavailable": "این شخص دیگر دعوت جدید دریافت نمی‌کند.",
  "peopleSearch.archived": "این مخاطب بایگانی شده است. پیش از وصل‌شدن، او را بازگردانید.",
  "peopleSearch.requestBody": "{name} شما را به یک حساب مشترک دعوت کرده است.",
  "peopleSearch.review": "بررسی",
  "peopleSearch.decline": "رد کردن",
  "peopleSearch.requestsFailed": "دعوت‌ها بارگیری نشد. برای کوشش دوباره بزنید.",
  "peopleSearch.requestsTitle": "درخواست‌های حساب مشترک",
  "friends.title": "دوستان",
  "friends.hint": "افرادی که هر دو پذیرفته‌اید در کاتا دوست باشید.",
  "friends.empty": "هنوز دوستی ندارید",
  "friends.loading": "در حال بارگیری دوستان…",
  "friends.searchEmpty": "هیچ دوستی با این جستجو پیدا نشد.",
  "friends.offline": "برای بارگیری دوستان‌تان به انترنت وصل شوید.",
  "friends.emptyHint":
    "از جستجوی همیشگی کسی را پیدا کنید، نمایه‌اش را باز کنید و درخواست دوستی بفرستید.",
  "friends.failed": "دوستان‌تان بارگیری نشدند. دوباره کوشش کنید.",
  "friends.more": "بارگیری بیشتر",
  "friends.requestsTitle": "درخواست‌های دوستی",
  "friends.requestBody": "{name} برای‌تان درخواست دوستی فرستاده است.",
  "friends.requestsFailed": "درخواست‌های دوستی بارگیری نشد. برای کوشش دوباره بزنید.",
  "peopleProfile.title": "نمایه",
  "profileActivity.title": "فعالیت",
  "profileActivity.days": "{days} روز فعال در یک سال گذشته",
  "profileActivity.day": "۱ روز فعال در یک سال گذشته",
  "profileActivity.mon": "دوشنبه",
  "profileActivity.wed": "چهارشنبه",
  "profileActivity.fri": "جمعه",
  "profileActivity.less": "کمتر",
  "profileActivity.more": "بیشتر",
  "profileActivity.previousDay": "روز پیش",
  "profileActivity.nextDay": "روز بعد",
  "profileActivity.level.0": "بدون فعالیت",
  "profileActivity.level.1": "فعالیت کم",
  "profileActivity.level.2": "فعالیت متوسط",
  "profileActivity.level.3": "فعالیت زیاد",
  "profileActivity.level.4": "فعالیت بسیار زیاد",
  "profileActivity.loadFailed": "فعالیت شما بارگیری نشد.",
  "peopleProfile.connection": "ارتباط",
  "peopleProfile.gold": "کاتا گولد",
  "peopleQr.title": "وصل‌شدن با کود QR",
  "peopleQr.myCode": "کود من",
  "peopleQr.scanCode": "اسکن کود",
  "peopleQr.showHint": "از شخص دیگر بخواهید این کود را اسکن کند تا نمایهٔ کاتای شما باز شود.",
  "peopleQr.scanHint": "کمره را به سوی کود QR نمایهٔ کاتای او بگیرید.",
  "peopleQr.hidden":
    "برای نشان‌دادن کود QR خود، «دیگران مرا پیدا کنند» را در تنظیمات حساب روشن کنید.",
  "peopleQr.cameraHint": "برای اسکن کود QR نمایهٔ کاتا، اجازهٔ دسترسی به کمره را بدهید.",
  "peopleQr.cameraFailed": "کمره باز نشد. دوباره کوشش کنید.",
  "peopleQr.invalid": "این کود QR مربوط به نمایهٔ کاتا نیست.",
  "peopleQr.own": "این کود QR خود شماست.",
  "peopleQr.scanAgain": "اسکن دوباره",
  "peopleQr.loadFailed": "کود QR شما بارگیری نشد. دوباره کوشش کنید.",
  "peopleQr.codeLabel": "کود QR نمایهٔ کاتای شما",
  "peopleQr.share": "شریک‌کردن کود QR",
  "peopleQr.shareFailed": "کود QR شریک نشد. دوباره کوشش کنید.",
  "peopleProfile.loading": "در حال بارگیری نمایه…",
  "peopleProfile.unavailable": "این نمایه در دسترس نیست.",
  "peopleProfile.failed": "نمایه بارگیری نشد. دوباره کوشش کنید.",
  "peopleProfile.retry": "کوشش دوباره",
  "peopleProfile.offline":
    "آفلاین هستید. برای دیدن نمایه و رسیدگی به درخواست‌ها به انترنت وصل شوید.",
  "peopleProfile.signIn": "برای دیدن نمایه‌ها در کاتا وارد شوید.",
  "peopleProfile.signInAction": "ورود",
  "peopleProfile.addFriend": "افزودن دوست",
  "peopleProfile.incoming": "{name} می‌خواهد دوست شما باشد.",
  "peopleProfile.accept": "پذیرفتن درخواست دوستی",
  "peopleProfile.decline": "رد کردن",
  "peopleProfile.outgoing": "درخواست دوستی فرستاده شد",
  "peopleProfile.cancel": "لغو درخواست",
  "peopleProfile.friends": "دوست هستید",
  "peopleProfile.friendHint":
    "با دوستی آسان‌تر همدیگر را پیدا می‌کنید. حساب مشترک و دسترسی به کاتا دعوت جداگانه می‌خواهد.",
  "peopleProfile.actionFailed": "تأیید این تغییر ممکن نشد. برای دیدن وضعیت، نمایه را تازه کنید.",
  "peopleProfile.refresh": "تازه کردن نمایه",
  "peopleProfile.remove": "حذف از دوستان",
  "peopleProfile.removeTitle": "از دوستان حذف شود؟",
  "peopleProfile.removeBody":
    "{name} را از دوستان‌تان حذف می‌کنید؟ حساب‌های مشترک و عضویت‌های کاتا به همان حال می‌مانند.",
  "peopleProfile.own": "این نمایهٔ شماست",
  "peopleProfile.ownAccount": "تنظیمات حساب",
  "peopleProfile.view": "دیدن نمایه",
  "peopleProfile.actions": "در کاتای شما",
  "peopleProfile.addPrivateCustomer": "افزودن مشتری خصوصی",
  "peopleProfile.addPrivateHint": "این مشتری و ثبت‌هایش را در {kaata} نگه دارید.",
  "peopleProfile.addPrivateFailed": "افزودن مشتری ممکن نشد. برای تلاش دوباره بزنید.",
  "peopleProfile.shareTally": "دعوت به حساب مشترک",
  "peopleProfile.shareTallyHint":
    "داد و گرفت خود با این شخص را در {kaata} ثبت کنید و شیوهٔ اشتراک حساب را انتخاب کنید.",
  "peopleProfile.openTally": "باز کردن حساب مشتری",
  "peopleProfile.openTallyHint": "ثبت‌ها و ماندهٔ حساب خود با این شخص را در {kaata} ببینید.",
  "peopleProfile.tallyPending": "دعوت حساب فرستاده شد",
  "peopleProfile.tallyPendingHint": "منتظر پذیرش دعوت حساب از سوی این شخص هستید.",
  "peopleProfile.managePendingHint":
    "در انتظار پیوستن او هستید. برای مدیریت دعوت، حساب را باز کنید.",
  "peopleProfile.tallyDeclinedHint":
    "این شخص دعوت را رد کرد. هنوز می‌توانید ثبت‌های خود را ببینید.",
  "peopleProfile.tallySyncHint": "برای دیدن حساب در این دستگاه، این کاتا را همگام کنید.",
  "peopleProfile.inviteMember": "دعوت به‌عنوان عضو",
  "peopleProfile.inviteMemberHint":
    "با نقشی که انتخاب می‌کنید، به این شخص دسترسی به {kaata} بدهید.",
  "peopleProfile.memberPending": "دعوت عضویت کاتا در انتظار است",
  "peopleProfile.memberPendingHint": "منتظر پذیرش نقش {role} در {kaata} هستید.",
  "peopleProfile.memberActiveHint":
    "{role} در {kaata}. می‌توانید یک حساب مشترک جداگانه هم داشته باشید.",
  "peopleProfile.memberManageHint":
    "دعوت برای نقش {role} در {kaata} در انتظار پاسخ است. برای بررسی یا تغییر آن بزنید.",
  "peopleProfile.noKaata": "برای باز کردن حساب یا دعوت عضو، یک کاتا را انتخاب کنید.",
  "peopleProfile.actionUnavailable": "نقش شما در این کاتا اجازهٔ این کار را نمی‌دهد.",
  "peopleProfile.actionsFailed": "گزینه‌های اشتراک بارگیری نشدند. دوباره کوشش کنید.",
  "peopleProfile.currentKaata": "کاتای فعلی: {kaata}",
  "peopleProfile.backToProfile": "بازگشت به نمایه",
  "peopleProfile.cooldown": "لطفاً پیش از فرستادن درخواست دوستی دیگر، چند دقیقه صبر کنید.",
  "peopleProfile.requestLimit": "درخواست‌های دوستی در انتظار زیاد است. بعداً دوباره کوشش کنید.",
  "peopleProfile.friendRequired": "برای فرستادن درخواست جدید به این نمایه، نخست دوست شوید.",
  "peopleSearch.saveAs": "ذخیرهٔ مخاطب به نام",
  "peopleSearch.newContact": "مخاطب جدید",
  "peopleSearch.existingContact": "استفاده از مخاطب موجود",
  "peopleSearch.chooseContact": "یک مخاطب انتخاب کنید",
  "peopleSearch.contactHint":
    "برای یکجا ماندن ثبت‌ها، مخاطب موجود را انتخاب کنید یا مخاطب جدید بیفزایید.",
  "account.privacy.label": "سیاست حریم خصوصی",
  "account.deleteAccount.label": "حذف حساب",
  "account.deleteAccount.hint": "برای بازیابی، تا ۳۰ روز دوباره وارد شوید",
  "account.deleteAccount.confirm.title": "حساب‌تان حذف شود؟",
  "account.deleteAccount.confirm.body":
    "نخست از ثبت‌های ذخیره‌شدهٔ شما نسخهٔ ابری می‌گیریم، سپس شما خارج می‌شوید و معلومات این تلفون پاک می‌شود. حساب و معلومات ابری شما ۳۰ روز نگه داشته می‌شود و پس از آن برای همیشه حذف می‌گردد. برای لغو حذف و بازیابی معلومات ابری که هنوز به آن دسترسی دارید، ظرف ۳۰ روز دوباره وارد شوید. یادآوری‌های شخصی و پیش‌نویس‌های «ارسال نشده» فقط در همین تلفون هستند و از بین می‌روند؛ هر کدام را که لازم دارید یادداشت کنید. از صفحهٔ مشتری، صورت‌حساب حساب‌های مشترکی را که دیگر به آن‌ها دسترسی ندارید پیش از حذف خروجی بگیرید. معلوماتی که قبلاً برای همیشه پاک شده برنمی‌گردد. طرف‌های دیگر سابقهٔ حساب مشترک را نگه می‌دارند. حذف حساب هیچ بیلانسی را تصفیه نمی‌کند.",
  "account.deleteAccount.confirm.cta": "حذف حساب",
  "account.deleteAccount.preparing": "در حال ذخیرهٔ نسخهٔ بازیابی…",
  "account.deleteAccount.backupFailed":
    "حذف تکمیل نشد. معلومات این تلفون را نگه دارید، اتصال انترنت را بررسی کنید و پیش از تلاش دوباره، همگام‌سازی را تکمیل کنید.",
  "account.deleteAccount.graceUnavailable":
    "امکان بازیابی هنوز آماده نیست. حساب و معلومات این تلفون نگه داشته شده‌اند. بعداً دوباره تلاش کنید.",
  "account.deleteAccount.recovered": "حذف لغو شد. کاتاهای ابری شما قابل بازیابی است.",
  "account.deleteAccount.lateEdits":
    "تغییرهای تازه در این تلفون محفوظ است. با همان حساب دوباره وارد شوید تا حذف لغو شود و این تغییرها در ابر ذخیره گردد.",
  "account.deleteAccount.restoring": "حذف لغو شد. کاتاهای شما در حال بازیابی است…",
  "account.deleteAccount.failed":
    "حذف حساب ناموفق بود. اتصال‌تان را بررسی کنید و دوباره تلاش کنید.",
  "account.deleteAccount.authRequired":
    "پیش از حذف حساب دوباره وارد شوید. دفتر این تلفن حذف نشده است.",
  "account.retired.title": "حساب این تلفون حذف شده است",
  "account.retired.body":
    "حسابی که این تلفون آخرین بار با آن وارد شده بود، حذف شده است. کاتاهای شما در این تلفون هنوز کار می‌کنند. اگر کمتر از ۳۰ روز از حذف آن گذشته است، با همان حساب دوباره وارد شوید تا حذف لغو شود و همه چیز برگردد. در غیر آن، برای ورود یا پشتیبان‌گیری دوباره، نخست از معلومات مورد نیازتان خروجی بگیرید، سپس این تلفون را از نو تنظیم کنید. این کار همه چیزهایی را که کاتا روی این تلفون نگه می‌دارد پاک می‌کند.",
  "account.retired.pendingTitle": "حذف حساب در انتظار است",
  "account.retired.pendingBody":
    "حساب این تلفون در {date} برای همیشه حذف می‌شود. پیش از آن با همان حساب دوباره وارد شوید تا حذف لغو شود و همه چیز برگردد. تا آن وقت کاتاهای شما در این تلفون کار می‌کنند.",
  "account.retired.signInCancel": "ورود و لغو حذف",
  "account.retired.reset": "از نو تنظیم کردن این تلفون",
  "account.retired.confirm.title": "این تلفون از نو تنظیم شود؟",
  "account.retired.confirm.body":
    "این کار همه چیزهایی را که کاتا روی این تلفون نگه می‌دارد، از جمله همهٔ کاتاها، افراد و ثبت‌ها، پاک می‌کند. نخست از معلومات مورد نیازتان خروجی بگیرید. این کار قابل بازگشت نیست.",
  "account.retired.confirm.cta": "پاک کردن و از نو تنظیم",
  "account.retired.failed": "از نو تنظیم کردن این تلفون ناکام شد. دوباره کوشش کنید.",

  // Vault create (Phase 5.2 — Add a Kaata)
  "vaultNew.title": "برای کاتای‌تان نام بگذارید",
  "vaultNew.titleForced": "برای ادامه، نام کاتا را بنویسید",
  "vaultNew.name.label": "نام کاتا",
  "vaultNew.name.placeholder": "نام مکمل شما یا نام دکان/تجارت شما",
  "vaultNew.name.placeholderNamed": "{name} یا نام دکان/تجارت شما",
  "vaultNew.name.required": "نام لازم است",
  "vaultNew.currency.label": "ارز پیش‌فرض",
  "vaultNew.currency.hint":
    "یک یا چند ارز را انتخاب کنید. برای تعیین ارز پیش‌فرض ثبت‌های تازه، ستاره را بزنید.",
  "vaultNew.localOnlyHint": "وارد نشده‌اید. این کاتا فقط روی همین تلفون می‌ماند تا وقتی وارد شوید.",
  "vaultNew.submit": "ایجاد کاتا",
  "vaultNew.created": "{name} ایجاد شد",
  "vaultNew.failed": "ایجاد کاتا ناکام شد",

  // Vault pair (owner side)
  "vaultPair.title": "افزودن تلفون به این کاتا",
  "vaultPair.twoWay.step1": "۱. بگذارید تلفون دیگر این کود را اسکن کند.",
  "vaultPair.twoWay.step2": "۲. سپس کود آن‌ها را اسکن کنید تا تمام شود.",
  "vaultPair.twoWay.scanTheirCode": "کود آن‌ها را اسکن کنید",
  "vaultPair.twoWay.splitHint": "کود خود را نشان دهید و کود آن‌ها را اسکن کنید — هم‌زمان.",
  "vaultPair.twoWay.yourCode": "کود شما",
  "vaultPair.twoWay.theirCode": "کود آن‌ها",
  "vaultPair.twoWay.scanning.hint": "کمره را روی کود تلفون دیگر بگیرید",
  "vaultPair.twoWay.scanAgain": "دوباره اسکن کنید",
  "vaultPair.twoWay.wrongCode":
    "این کود جفت‌سازی تلفون دیگر نیست. از آن‌ها بخواهید کودشان را نشان دهند، سپس اسکن کنید.",
  "vaultPair.twoWay.bound.headline": "{name} اکنون می‌تواند بپیوندد",
  "vaultPair.twoWay.bound.body":
    "تلفون آن‌ها در حال همگام‌سازی است. وقتی تلفون دیگر «پیوست» را نشان داد می‌توانید این را ببندید.",
  "vaultPair.twoWay.bound.headlineNoName": "تلفون آن‌ها اکنون می‌تواند بپیوندد",
  "vaultPair.twoWay.bound.startOver": "تلفون اشتباه؟ از نو شروع کنید",
  "vaultPair.twoWay.bound.connecting": "این صفحه را باز نگه دارید — تلفون {name} در حال اتصال است…",
  "vaultPair.twoWay.bound.connectingNoName":
    "این صفحه را باز نگه دارید — تلفون آن‌ها در حال اتصال است…",
  "vaultPair.twoWay.paired.headline": "جفت شد با {name}",
  "vaultPair.twoWay.paired.headlineNoName": "جفت شد",
  "vaultPair.twoWay.paired.body":
    "متصل شدید. وقتی تلفون‌ها نزدیک باشند، تغییرات از طریق بلوتوث همگام می‌شوند.",
  "vaultPair.twoWay.camera.headline": "اجازه کمره",
  "vaultPair.twoWay.camera.body": "کاتا برای اسکن کود تلفون دیگر به کمره نیاز دارد.",
  "vaultPair.twoWay.camera.allow": "اجازه کمره",
  "vaultPair.headline": "افزودن تلفون دیگر به",
  "vaultPair.instructions.local":
    "روی تلفون دیگر (همانی که می‌خواهید اضافه کنید):\n" +
    "۱. کاتا را باز کنید.\n" +
    "۲. آیکن پروفایل (بالا-راست) → افزودن کاتا → اسکن کود جفت‌سازی.\n" +
    "۳. دوربین را روی کود زیر بگیرید.",
  "vaultPair.instructions.server":
    "روی تلفون دیگر (همانی که می‌خواهید اضافه کنید):\n" +
    "۱. با همان حساب کاتا وارد شوید.\n" +
    "۲. آیکن پروفایل (بالا-راست) → افزودن کاتا → اسکن کود جفت‌سازی.\n" +
    "۳. دوربین را روی کود زیر بگیرید.",
  "vaultPair.codeExpired": "کود منقضی شد",
  "vaultPair.generating": "در حال ساخت…",
  "vaultPair.issueFailed": "کود جفت‌سازی ساخته نشد. اتصال خود را بررسی کنید و دوباره امتحان کنید.",
  "vaultPair.toast.paired": "یک گوشی وصل شد — از طریق بلوتوث همگام شد",
  "vaultPair.expiresIn": "انقضا در {time}",
  "vaultPair.generateNew": "کود جدید بسازید",
  "vaultPair.sendLink": "به جای آن لینک بفرستید",
  "vaultPair.sendLink.opening": "در حال باز کردن…",
  "vaultPair.shareLinkMessage": "جفت‌سازی تلفون دیگرم با کاتا: {url}",
  "vaultPair.shareLinkReady": "لینک آماده اشتراک",
  "vaultPair.shareLinkFailed": "اشتراک لینک ناکام شد",
  "vaultPair.noActiveKaata": "کاتای فعال نیست",
  "vaultPair.vaultNotFound": "کاتا پیدا نشد",
  "vaultPair.signInFirst": "ابتدا وارد شوید تا تلفون جفت کنید",
  "vaultPair.loadFailed": "بار کردن جفت‌سازی ناکام شد",
  "vaultPair.fineprint.local":
    "تلفون دیگر نیاز ندارد وارد شود — جفت‌سازی مستقیم بین دو تلفون از طریق بلوتوث است.",
  "vaultPair.fineprint.server":
    "تلفون دیگر باید با همان حساب کاتای این یکی وارد شده باشد. برای دعوت دیگری (حساب دیگر)، از «دعوت عضو» استفاده کنید.",
  // D-PAIR-WITH-ROLE — role picker (Persian)
  "vaultPair.role.title": "نقش این تلفون را در",
  "vaultPair.role.subtitle":
    "انتخاب کنید تلفون دیگر پس از جفت‌سازی چه اجازاتی داشته باشد. بعداً قابل تغییر است.",
  "vaultPair.role.owner": "مالک",
  "vaultPair.role.owner.body":
    "کنترل کامل. می‌تواند اعضا را اضافه یا حذف کند، نقش‌ها را تغییر دهد و همه چیز را ویرایش کند.",
  "vaultPair.role.editor": "ویرایشگر",
  "vaultPair.role.editor.body":
    "کارمند روزمره. می‌تواند ورودی‌ها را اضافه و ویرایش کند، اما اعضا را مدیریت نمی‌کند.",
  "vaultPair.role.viewer": "بیننده",
  "vaultPair.role.viewer.body": "می‌تواند مانده‌ها و ثبت‌ها را ببیند و یادداشت بگذارد.",
  "vaultPair.role.continue": "نمایش کود جفت‌سازی",
  "vaultPair.role.committed": "این کود نقش زیر را می‌دهد: {role}",

  // Vault pair (scanner side)
  "vaultPairScan.title": "اسکن کود جفت‌سازی",
  "vaultPairScan.showIdentity.headline": "این را به دکاندار نشان دهید",
  "vaultPairScan.showIdentity.body":
    "آن‌ها این کود را اسکن می‌کنند تا شما را اضافه کنند. پس از اسکن، روی ادامه بزنید.",
  "vaultPairScan.showIdentity.continue": "ادامه",
  "vaultPairScan.permission.headline": "دسترسی دوربین لازم است",
  "vaultPairScan.permission.body":
    "کاتا برای اسکن کود جفت‌سازی روی تلفون دیگر به دوربین نیاز دارد. هیچ عکسی ذخیره یا فرستاده نمی‌شود.",
  "vaultPairScan.permission.allow": "اجازه دادن به دوربین",
  "vaultPairScan.scanning.hint": "دوربین را روی کود QR که تلفون دیگر نشان می‌دهد بگیرید",
  "vaultPairScan.confirm.prefix": "پیوستن به",
  "vaultPairScan.confirm.body.local":
    "این تلفون به عنوان تلفون دوم این کاتا اضافه می‌شود. وقتی دو تلفون نزدیک هم باشند با بلوتوث همگام می‌شوند — انترنت لازم نیست.",
  "vaultPairScan.confirm.body.server":
    "این تلفون به عنوان تلفون دوم این کاتا اضافه می‌شود. ورودی‌ها از طریق انترنت همگام می‌شوند و وقتی دو تلفون نزدیک هم باشند، مستقیم هم.",
  "vaultPairScan.confirm.join": "پیوستن به کاتا",
  "vaultPairScan.confirm.rescan": "اسکن دوباره",
  "vaultPairScan.joining": "در حال پیوستن به {name}…",
  "vaultPairScan.joined.headline": "جفت شد با",
  "vaultPairScan.joined.body.local":
    "وقتی دو تلفون نزدیک هم باشند با بلوتوث همگام می‌شوند. همگام‌سازی نزدیک روشن شد.",
  "vaultPairScan.joined.body.syncing":
    "عضو شدید. اولین همگام‌سازی کامل نشد — وقتی تلفون‌ها نزدیک هم باشند، در پس‌زمینه به‌طور خودکار همگام می‌شود.",
  "vaultPairScan.joined.body.server":
    "دو تلفون با انترنت و نیز با بلوتوث در صورت نزدیکی همگام می‌شوند. همگام‌سازی نزدیک روشن شد.",
  "vaultPairScan.toast.pairedNearby": "جفت شد — در حال همگام‌سازی نزدیک",
  "vaultPairScan.toast.joinedSyncing": "عضو شدید — در حال همگام‌سازی در پس‌زمینه",
  "vaultPairScan.connecting.headline": "حالا بگذارید کود شما را اسکن کنند",
  "vaultPairScan.connecting.body":
    "این را به {name} نشان دهید. به‌محض اینکه آن را در تلفون خود اسکن کنند، جفت‌سازی تمام می‌شود.",
  "vaultPairScan.connecting.status": "در حال اتصال…",
  "vaultPairScan.awaiting.headline": "در انتظار تلفون دیگر",
  "vaultPairScan.awaiting.body":
    "از {name} بخواهید این کود را در تلفون خود اسکن کند — صفحه آن‌ها هم کمره دارد. به‌محض اینکه اسکن کنند، جفت‌سازی تمام می‌شود.",
  "vaultPairScan.awaiting.hostHeadline": "رسیدن به تلفون دیگر ناکام شد",
  "vaultPairScan.awaiting.hostBody":
    "مطمئن شوید تلفون دیگر هنوز کود خود را نشان می‌دهد، بلوتوث روشن است و تلفون‌ها نزدیک هستند. سپس دوباره کوشش کنید.",
  "vaultPairScan.error.headline": "جفت‌سازی ناکام شد",
  "vaultPairScan.error.signInRequired": "ابتدا با همان حساب تلفون دیگر وارد شوید.",
  "vaultPairScan.error.accountMismatch":
    "این کود برای حساب دیگری ساخته شده. از مالک بخواهید دعوت ایمیلی بفرستد.",
  "vaultPairScan.error.generic": "جفت‌سازی ناکام شد",
  "vaultPairScan.error.expired": "این کود جفت‌سازی منقضی شده. از مالک بخواهید کود جدید بسازد.",
  "vaultPairScan.error.unsupported":
    "این کود از نسخه جدیدتر کاتا است. اپ را به‌روز کنید و دوباره کوشش کنید.",
  "vaultPairScan.error.malformed":
    "خواندن این کود ناکام شد. مطمئن شوید کود جفت‌سازی کاتا را اسکن کرده‌اید.",
  "vaultPairScan.error.scannedJoinCode":
    "این کود پیوستن تلفون دیگر است. در تلفونی که کاتا را دارد، آن را باز کنید ← اعضا ← افزودن عضو، سپس آن کود را اسکن کنید.",
  // Joiner split-screen: tells the scanner which phone's code to point at.
  "vaultPairScan.split.hint": "کود تلفونی را که کاتا را دارد اسکن کنید.",
  "vaultPairScan.split.yourCode": "کود شما (تا شما را اضافه کنند)",
  "vaultPairScan.split.theirCode": "کود کاتا",
  // D-PAIR-WITH-ROLE — confirmation role surfacing (Persian)
  "vaultPairScan.confirm.asRole": "به عنوان {role}",
  "vaultPairScan.confirm.roleMissing": "نقش در این کود مشخص نشده — به عنوان ویرایشگر می‌پیوندید.",

  // Pair deep link (app/pair/[token].tsx) — Persian. Speaks about a LINK
  // (لینک) not a code (کود) because the user arrived by tapping a shared
  // URL. NOTE: the English "Shop Mode is on" is rendered in Persian as
  // «همگام‌سازی نزدیک روشن شد» — the fa table consistently calls this
  // feature "Nearby sync" (Phase 6 rename) and "Shop Mode" never appears
  // in Persian copy.
  "pairLink.title": "جفت‌سازی تلفون‌ها",
  "pairLink.unsupported.title": "کد را حضوری اسکن کنید",
  "pairLink.unsupported.body":
    "جفت‌سازی از طریق لینک دیگر پشتیبانی نمی‌شود. از مالک بخواهید کد QR جفت‌سازی را نشان دهد و وقتی نزدیک هم هستید آن را از این تلفون اسکن کنید.",
  "pairLink.signin.body": "برای تکمیل جفت‌سازی، با همان حساب تلفون دیگر وارد شوید.",
  "pairLink.confirm.title": "به {name} بپیوندید؟",
  "pairLink.confirm.body":
    "این تلفون به عنوان تلفون دوم این کاتا اضافه می‌شود. ورودی‌ها از طریق انترنت همگام می‌شوند و وقتی هر دو تلفون روی یک وای‌فای باشند، مستقیم هم.",
  "pairLink.confirm.fromAccount": "از حساب {id}…",
  "pairLink.joined.title": "جفت شد با\n{name}",
  "pairLink.joined.body":
    "هر دو تلفون از این پس وقتی روی یک وای‌فای باشند همگام می‌شوند. همگام‌سازی نزدیک روشن شد.",
  "pairLink.error.missingData": "این لینک جفت‌سازی ناقص است. از مالک بخواهید دوباره بفرستد.",
  "pairLink.error.expired": "این لینک جفت‌سازی منقضی شده. از مالک بخواهید لینک جدید بسازد.",
  "pairLink.error.malformed":
    "این لینک جفت‌سازی خراب است. مطمئن شوید آن را از پیام اصلی باز کرده‌اید.",
  "pairLink.error.accountMismatch":
    "این لینک برای حساب دیگری ساخته شده. از مالک بخواهید دعوت ایمیلی بفرستد.",

  "common.done": "تمام",
  "common.close": "بستن",
  "common.hideKeyboard": "پنهان‌کردن صفحه‌کلید",
  "common.loading": "بارگیری…",
  "common.tryAgain": "دوباره کوشش",

  // Vault settings — Persian
  "vaultSettings.title": "تنظیمات کاتا",
  "vaultSettings.role.owner": "مالک",
  "vaultSettings.role.manager": "مدیر",
  "vaultSettings.role.editor": "ویرایشگر",
  "vaultSettings.role.clerk": "ثبت‌کننده",
  "vaultSettings.role.viewer": "بیننده",
  "vaultSettings.section.details": "مشخصات",
  "vaultSettings.section.members": "اعضا",
  "vaultSettings.section.activity": "فعالیت",
  "vaultSettings.section.danger": "ناحیه خطرناک",
  "vaultSettings.section.membership": "عضویت",
  "vaultSettings.name.label": "نام کاتا",
  "vaultSettings.name.required": "نام لازم است",
  "vaultSettings.name.save": "ذخیره",
  "vaultSettings.currency.label": "ارز پیش‌فرض",
  "vaultSettings.currency.hint":
    "برای ثبت‌های تازه به‌صورت خودکار انتخاب می‌شود. هر ثبت ذخیره‌شده ارز خودش را نگه می‌دارد.",
  "vaultSettings.currencies.label": "ارزهای این کاتا",
  "vaultSettings.currencies.search": "جستجوی ارزها",
  "vaultSettings.currencies.limit":
    "حداکثر ۶۴ ارز را می‌توانید فعال کنید. برای افزودن ارز دیگر، یکی را غیرفعال کنید.",
  "vaultSettings.currencies.hint":
    "ارزهای ثبت‌های تازه را انتخاب کنید. برای تعیین ارز پیش‌فرض، ستاره را بزنید. ثبت‌های قبلی ارز خود را نگه می‌دارند.",
  "vaultSettings.currencies.default": "ارز پیش‌فرض",
  "vaultSettings.section.bills": "بیل‌ها",
  "vaultSettings.billMessage.label": "پیام پیش‌فرض واتساپ",
  "vaultSettings.billMessage.hint": "متن پیام به مشتریان این کاتا را ویرایش کنید.",
  "vaultSettings.billMessage.help":
    "زبان پیام را برای ویرایش انتخاب کنید. اگر بیلانس‌ها را نگذارید، خودکار اضافه می‌شوند.",
  "vaultSettings.billMessage.name": "نام مشتری",
  "vaultSettings.billMessage.kaata": "نام کاتا",
  "vaultSettings.billMessage.balances": "بیلانس‌ها",
  "vaultSettings.billMessage.preview": "نمونهٔ پیام",
  "vaultSettings.billMessage.saved": "پیام پیش‌فرض واتساپ به‌روز شد",
  "vaultSettings.billMessage.changed":
    "این پیام تغییر کرده است. برای دیدن متن تازه، دوباره آن را باز کنید.",
  "vaultSettings.billMessage.invalid": "پیامی تا {max} نویسه وارد کنید.",
  "vaultSettings.billLinks.label": "ارسال لینک بیل",
  "vaultSettings.billLinks.hint":
    "هر کسی که لینک را دارد، بیل، یادداشت‌ها و پیوست‌های آن را می‌بیند. با خاموش کردن، لینک تازه فرستاده نمی‌شود.",
  "vaultSettings.billLinks.saved": "تنظیم لینک بیل به‌روز شد",
  "vaultSettings.billLinks.enabled": "ارسال لینک بیل فعال شد",
  "vaultSettings.billLinks.disabled": "ارسال لینک بیل غیرفعال شد",
  "vaultSettings.billLinks.saveFailed": "تنظیم ذخیره نشد. دوباره تلاش کنید.",
  "vaultSettings.currencies.defaultSummary": "پیش‌فرض: {currency}",
  "vaultSettings.currencies.selectedCount": "{count} انتخاب شده",
  "vaultSettings.currencies.setDefault": "{currency} را پیش‌فرض بسازید",
  "vaultSettings.currencies.changed":
    "تنظیمات ارز تغییر کرده است. این فهرست را ببندید و دوباره باز کنید تا گزینه‌های تازه را ببینید.",
  "vaultSettings.viewOnly": "فقط مشاهده — اجازه مالک لازم است.",
  "vaultSettings.toast.noActive": "کاتای فعال نیست",
  "vaultSettings.toast.notFound": "کاتا پیدا نشد",
  "vaultSettings.toast.loadFailed": "بار کردن کاتا ناکام شد",
  "vaultSettings.toast.saved": "نام کاتا تغییر کرد",
  "vaultSettings.toast.saveFailed": "نام ذخیره نشد. دوباره امتحان کنید.",
  "vaultSettings.toast.currencyUpdated": "ارز به‌روز شد",
  "vaultSettings.toast.currencyFailed": "به‌روزرسانی ارز ناکام شد",
  "vaultSettings.toast.archived": "کاتا حذف شد",
  "vaultSettings.toast.archiveFailed": "حذف نشد. دوباره امتحان کنید.",
  "vaultSettings.archive.success": "کاتا حذف شد. تا ۳۰ روز می‌توانید آن را بازیابی کنید.",
  "vaultSettings.archive.successSwitched":
    "{old} حذف شد. تا ۳۰ روز می‌توانید آن را بازیابی کنید. اکنون {name} باز است.",
  "vaultSettings.archive.successNeedNew": "کاتا حذف شد. برای ادامه یک کاتای جدید بسازید.",
  "vaultSettings.archive.successNeedRestore":
    "کاتا حذف شد. تا ۳۰ روز می‌توانید آن را از اینجا بازیابی کنید.",
  "vaultSettings.toast.left": "از کاتا خارج شدید",
  "vaultSettings.toast.leaveFailed": "خروج ناکام شد",
  "vaultSettings.row.members": "اعضا",
  "vaultSettings.row.members.hint.one": "۱ نفر",
  "vaultSettings.row.members.hint.many": "{count} نفر",
  "vaultSettings.row.invite": "دعوت عضو",
  "vaultSettings.row.invite.hint": "دعوت با ایمیل",
  "vaultSettings.row.addPhone": "افزودن تلفون",
  "vaultSettings.row.addPhone.hint": "جفت‌سازی تلفون دیگر شما",
  "vaultSettings.row.audit": "مشاهده گزارش فعالیت",
  "vaultSettings.row.audit.hint.owner": "همه فعالیت‌های کاتا",
  "vaultSettings.row.audit.hint.editor": "اقدامات شما",
  "vaultSettings.row.audit.viewerEmpty": "گزارش فعالیت برای بینندگان فعال نیست.",
  "vaultSettings.row.transfer": "انتقال مالکیت",
  "vaultSettings.row.leave": "خروج از کاتا",
  "vaultSettings.row.archive": "حذف کاتا",
  "vaultSettings.row.unarchive": "بازیابی کاتا",
  "vaultSettings.toast.unarchived": "کاتا بازیابی شد",
  "vaultSettings.toast.unarchiveFailed": "بازیابی نشد. دوباره امتحان کنید.",
  "vaultSettings.confirm.archive.title": "این کاتا حذف شود؟",
  "vaultSettings.confirm.archive.titleNamed": "«{name}» حذف شود؟",
  "vaultSettings.confirm.archive.body":
    "این کاتا برای همهٔ کسانی که به آن دسترسی دارند ناپدید می‌شود. تا ۳۰ روز می‌توانید آن را بازیابی کنید. پس از آن، مشتریان و ثبت‌هایش برای همیشه حذف می‌شوند.",
  "vaultSettings.confirm.archive.cta": "حذف",
  "vaultSettings.confirm.leave.title": "از این کاتا خارج شوید؟",
  "vaultSettings.confirm.leave.body.owner":
    "شما مالک هستید. اگر تنها مالک باشید، از شما خواسته می‌شود مالکیت را منتقل کنید یا این کاتا را حذف کنید.",
  "vaultSettings.confirm.leave.body.member":
    "دسترسی شما به دفتر این کاتا قطع می‌شود. مالک می‌تواند بعداً شما را دوباره دعوت کند.",
  "vaultSettings.confirm.leave.cta": "خروج",
  "vaultSettings.leave.lastOwner.title": "شما تنها مالک هستید",
  "vaultSettings.leave.lastOwner.body":
    "اگر خارج شوید، این کاتا هیچ مدیری نخواهد داشت. نمی‌توانید کسی را دعوت کنید، تنظیمات را تغییر دهید یا بعداً آن را حذف کنید. به‌جای آن کاتا را حذف کنید، یا اول مالکیت را به یک عضو منتقل کنید.",
  "vaultSettings.leave.lastOwner.archive": "کاتا حذف شود",
  "vaultSettings.leave.lastOwner.transfer": "انتقال مالکیت",
  "vaultSettings.leave.lastOwner.cancel": "لغو",
  "vaultSettings.confirm.transfer.title": "مالکیت منتقل شود؟",
  "vaultSettings.confirm.transfer.body":
    "عضو دیگری را به عنوان مالک جدید انتخاب کنید. شما به ویرایشگر تبدیل می‌شوید مگر این‌که خروج را نیز انتخاب کنید.",
  "vaultSettings.confirm.transfer.cta": "انتخاب عضو",

  "ownershipTransfer.title": "انتقال مالکیت",
  "ownershipTransfer.intro":
    "کسی را دعوت کنید تا مالک این کاتا شود. تا زمان پذیرش، شما مالک می‌مانید و پس از آن به عنوان ویرایشگر دسترسی خواهید داشت. پیش از انتقال، کاتا را در تمام تلفون‌هایی که از این کاتا استفاده می‌کنند به‌روز کنید.",
  "ownershipTransfer.ownerOnly": "فقط مالک می‌تواند مالکیت این کاتا را منتقل کند.",
  "ownershipTransfer.signedOut": "برای ایجاد دعوت مالکیت، وارد حساب خود شوید.",
  "ownershipTransfer.offline": "برای مدیریت دعوت مالکیت به انترنت وصل شوید.",
  "ownershipTransfer.unavailable":
    "برای انتقال، این کاتا باید فعال، کاملاً همگام‌شده و متعلق به حسابی باشد که با آن وارد شده‌اید.",
  "ownershipTransfer.loadFailed": "بررسی دعوت مالکیت ممکن نشد. پیش از ساختن لینک دوباره تلاش کنید.",
  "ownershipTransfer.refresh": "بررسی وضعیت",
  "ownershipTransfer.recipient": "مالک جدید",
  "ownershipTransfer.emailHint":
    "برای پذیرش باید با همین ایمیل وارد شود. فرستادن لینک به شخص دیگر به او مالکیت نمی‌دهد.",
  "ownershipTransfer.create": "ساختن لینک مالکیت",
  "ownershipTransfer.confirmTitle": "مالک جدید دعوت شود؟",
  "ownershipTransfer.confirmBody":
    "{email} می‌تواند مالکیت تمام این کاتا، همراه با اعضا و حساب‌های مشترک آن را بپذیرد. تا زمان پذیرش، شما مالک می‌مانید. پس از پذیرش به عنوان ویرایشگر می‌مانید و فقط مالک جدید می‌تواند مالکیت را دوباره به شما برگرداند.",
  "ownershipTransfer.created": "دعوت مالکیت ایجاد شد",
  "ownershipTransfer.pending": "در انتظار پذیرش",
  "ownershipTransfer.expires": "انقضا: {when}",
  "ownershipTransfer.pendingHint":
    "شما هنوز مالک هستید. گیرنده فقط پس از ورود به حساب و پذیرش این دعوت مالک می‌شود.",
  "ownershipTransfer.linkNotStored":
    "برای حفظ حریم خصوصی، لینک فقط در صفحه‌ای که ساخته شده در دسترس است. برای لینک جدید، این دعوت را لغو و دعوت دیگری ایجاد کنید.",
  "ownershipTransfer.shareEmail": "ارسال با ایمیل",
  "ownershipTransfer.shareMessage":
    "شما را دعوت می‌کنم تا مالک {name} در کاتا شوید. با ایمیل دعوت‌شده وارد شوید و انتقال را این‌جا بررسی کنید: {url}",
  "ownershipTransfer.emailSubject": "دعوت مالکیت برای {name}",
  "ownershipTransfer.shareUnavailable":
    "باز کردن برنامهٔ پیام‌رسان ممکن نشد. می‌توانید لینک را کپی کنید.",
  "ownershipTransfer.cancel": "لغو دعوت",
  "ownershipTransfer.cancelTitle": "دعوت مالکیت لغو شود؟",
  "ownershipTransfer.cancelBody":
    "لینک دیگر کار نخواهد کرد. شما مالک می‌مانید و می‌توانید شخص دیگری را دعوت کنید.",
  "ownershipTransfer.cancelled": "دعوت مالکیت لغو شد",
  "ownershipTransfer.alreadyPending":
    "یک دعوت مالکیت در انتظار است. پیش از ساختن دعوت دیگر، وضعیت آن را بررسی یا آن را لغو کنید.",
  "ownershipTransfer.selfTransfer": "شخص دیگری را انتخاب کنید. شما از قبل مالک این کاتا هستید.",
  "ownershipTransfer.failed":
    "تغییر دعوت مالکیت ممکن نشد. اتصال انترنت را بررسی و دوباره تلاش کنید.",
  "ownershipTransfer.existingMember": "انتخاب یک عضو فعلی",
  "ownershipTransfer.existingMemberHint": "انتقال مستقیم به کسی که در این کاتا عضو است",

  // Members — Persian
  "members.title": "اعضا",
  "members.section.members": "اعضا ({count})",
  "members.section.pending": "دعوت‌های در انتظار ({count})",
  "members.empty": "هنوز عضوی نیست.",
  "members.finishingSetup": "در حال تکمیل راه‌اندازی",
  "members.finishingSetupHint": "دعوت پذیرفته شده است. عضویت هنوز همگام می‌شود.",
  "members.rejoin.section": "آمادهٔ پیوستن دوباره",
  "members.rejoin.hint":
    "این اعضای قبلی دعوت تازه را پذیرفته‌اند. برای پیوستن دوباره، دسترسی‌شان را بازگردانید.",
  "members.rejoin.restore": "بازگرداندن دسترسی",
  "members.rejoin.restoring": "در حال بازگرداندن دسترسی…",
  "members.rejoin.confirmTitle": "دسترسی این عضو بازگردانده شود؟",
  "members.rejoin.confirmBody":
    "{name} دعوت تازهٔ شما را با نقش {role} پذیرفته است. دسترسی او به این کاتا بازگردانده شود؟",
  "members.rejoin.saved": "دسترسی {name} بازگردانده شد",
  "members.rejoin.failed":
    "بازگرداندن دسترسی تأیید نشد. پیش از تلاش دوباره، فهرست اعضا تازه می‌شود.",
  "members.rejoin.loadFailed":
    "بررسی اعضای آمادهٔ پیوستن دوباره ممکن نشد. اتصال انترنت را بررسی کنید و دوباره تلاش کنید.",
  "members.rejoin.retry": "بررسی اعضای بازگشتی",
  "members.nameUnavailable": "نام در دسترس نیست",
  "members.youSuffix": " (شما)",
  "members.transferBanner": "برای انتقال مالکیت روی یک عضو ضربه بزنید.",
  // D-OFFLINE-ADD-MEMBER + D-UI-UNIFICATION — primary/secondary add-member rows (Persian)
  "members.row.addMember": "افزودن عضو",
  "members.row.addMember.hint": "نمایش کیو-آر برای راه‌اندازی حضوری — بدون انترنت کار می‌کند",
  "members.row.sendInvite": "ارسال لینک دعوت",
  "members.row.sendInvite.hint": "ارسال لینک پیوستن از طریق ایمیل — به انترنت نیاز دارد",
  "members.expiresIn.soon": "به زودی",
  "members.expiresIn.hours": "در {hours} ساعت",
  "members.expiresIn.days": "در {days} روز",
  "members.expiresLabel": "انقضا {when}",
  "members.toast.noActive": "کاتای فعال نیست",
  "members.toast.loadFailed": "بار کردن اعضا ناکام شد",
  "members.toast.roleUpdated": "نقش به‌روز شد",
  "members.toast.cannotChangeSelf": "شما نمی‌توانید نقش خود را تغییر دهید.",
  "members.toast.roleFailed": "تغییر نقش ناکام شد",
  "members.toast.removed": "عضو حذف شد",
  "members.toast.removeFailed": "حذف عضو ناکام شد",
  "members.toast.transferred": "مالکیت به {name} منتقل شد",
  "members.toast.transferFailed": "انتقال ناکام شد",
  "members.toast.transferSyncRequired":
    "این تلفون باید پیش از انتقال مالکیت همگام‌سازی را تکمیل کند. به انترنت وصل شوید، بگذارید این کاتا همگام شود و سپس دوباره تلاش کنید.",
  "members.toast.transferNotMember": "{name} دیگر عضو این کاتا نیست. فهرست تازه‌سازی شد.",
  "members.toast.transferPartialRecovered":
    "انتقال کامل نشد. هیچ تغییری اعمال نشد — لطفاً دوباره تلاش کنید.",
  "members.toast.transferPartialUnrecovered":
    "انتقال نیمه‌انجام شد: اکنون دو مالک وجود دارد. روی یکی از آن‌ها ضربه بزنید تا اصلاح شود.",
  "members.sheet.title": "مدیریت {name}",
  "members.sheet.makeEditor": "ویرایشگر کردن",
  "members.sheet.makeViewer": "بیننده کردن",
  "members.sheet.makeManager": "مدیر کردن",
  "members.rolesHelp":
    "مدیرها کارکنان و حد قرض را مدیریت می‌کنند. تنها مالک می‌تواند مدیر تعیین کند، مالکیت را انتقال دهد یا این کاتا را حذف کند.",
  "members.credit.action": "اجازه‌های حد قرض",
  "members.credit.title": "اجازهٔ قرض · {name}",
  "members.credit.inherit": "مطابق نقش",
  "members.credit.inheritHint": "محدودیت مشتری را مطابق نقش این عضو اعمال کن.",
  "members.credit.enforce": "باید حدهای محدود را رعایت کند",
  "members.credit.enforceHint":
    "هر حد محدود را اعمال کن، حتی اگر نقش این عضو معاف باشد. حدهای فقط هشدار همچنان هشدار می‌مانند.",
  "members.credit.bypass": "می‌تواند از حد بگذرد",
  "members.credit.bypassHint":
    "به این عضو اجازهٔ گذشتن از حدهای محدود را بده. هشدارهای قرض همچنان نشان داده می‌شوند.",
  "members.credit.onlineRequired": "برای تغییر اجازهٔ اعضا وارد حساب شوید و به انترنت وصل شوید.",
  "members.credit.loadFailed":
    "اجازه‌های فعلی بارگیری نشد. اتصال را بررسی کنید و دوباره کوشش کنید.",
  "members.credit.saveFailed": "اجازه ذخیره نشد. اتصال را بررسی کنید و دوباره کوشش کنید.",
  "members.credit.memberNeedsSignIn":
    "از این عضو بخواهید وارد حساب شود و همگام کند، سپس اجازهٔ قرض او را تغییر دهید.",
  "members.credit.saved": "اجازهٔ قرض ذخیره شد",
  "members.credit.working": "در حال بررسی اجازه‌های قرض…",
  "members.appleHiddenEmail": "حساب اپل · ایمیل پنهان",
  "members.sheet.makeClerk": "ثبت‌کننده کردن",
  "members.sheet.transfer": "انتقال مالکیت",
  "members.sheet.remove": "حذف از کاتا",
  "members.confirm.remove.title": "این عضو حذف شود؟",
  "members.confirm.remove.body":
    "دسترسی او به این کاتا فوراً قطع می‌شود. سهم‌های گذشته در دفتر و گزارش فعالیت می‌ماند.",
  "members.confirm.remove.cta": "حذف",
  "members.confirm.transfer.title": "{name} مالک شود؟",
  "members.confirm.transfer.body":
    "شما به ویرایشگر تبدیل می‌شوید. فقط {name} می‌تواند اعضا را اضافه یا حذف کند، تنظیمات را تغییر دهد یا مالکیت را به شما بازگرداند. ایشان در همگام‌سازی بعدی این تغییر را خواهد دید.",
  "members.confirm.transfer.fallback": "این عضو",
  "members.confirm.transfer.cta": "{name} مالک شود",
  "members.confirm.transfer.cta.fallback": "مالک شود",

  // Invite — Persian
  "invite.title": "دعوت عضو",
  "invite.link.title": "دعوت با لینک",
  "invite.link.intro":
    "یک لینک برای اشتراک این کاتا بسازید. آن را به یک نفر بفرستید — او لینک را باز می‌کند، وارد می‌شود و می‌پیوندد.",
  "invite.link.create": "ساختن لینک",
  "invite.link.createAnother": "ساختن لینک دیگر",
  "invite.link.viewerDisclosure":
    "بیننده‌ها می‌توانند دفتر کاتا، از جمله همهٔ مانده‌ها و شماره‌های تلفن را ببینند و یادداشت بگذارند.",
  "invite.link.editorDisclosure":
    "ویرایشگرها می‌توانند در این کاتا ثبت اضافه، ویرایش و حذف کنند. در حساب‌های مشترک، ثبت‌های طرف مقابل را تأیید یا رد (نهایی) و حساب مشترک را قطع هم می‌توانند.",
  "invite.link.managerDisclosure":
    "مدیر می‌تواند دفتر، اعضا و حد قرض را مدیریت کند. فقط مالک می‌تواند مدیر تعیین کند، مالکیت را انتقال دهد یا این کاتا را حذف کند.",
  "invite.link.clerkDisclosure":
    "ثبت‌کننده‌ها می‌توانند ثبت تازه اضافه کنند اما هرگز نمی‌توانند سابقه را تغییر دهند یا حذف کنند.",
  "invite.link.ready": "لینک آماده شد",
  "invite.link.readySub":
    "هر کسی این لینک را داشته باشد می‌تواند به‌عنوان {role} بپیوندد. انقضا {when}.",
  "invite.shareWhatsapp": "اشتراک در واتساپ",
  "invite.tooMany":
    "دعوت‌های بی‌جواب زیاد است. چند تا را در بخش اعضا پس بگیرید، یا صبر کنید تا ختم شود.",
  "invite.people.intro": "کسی را در کاتا پیدا کنید و او را به عضویت این کاتا دعوت کنید.",
  "invite.people.searchLabel": "پیدا کردن شخص",
  "invite.people.action": "دعوت",
  "invite.people.change": "انتخاب شخص دیگر",
  "invite.people.changeShort": "تغییر",
  "invite.people.send": "فرستادن دعوت",
  "invite.people.confirmTitle": "به این کاتا دعوت می‌کنید؟",
  "invite.people.confirmBody":
    "{name} را به عنوان {role} دعوت می‌کنید؟ پس از پذیرفتن دعوت، به این کاتا دسترسی خواهد داشت.",
  "invite.people.sent": "دعوت فرستاده شد",
  "invite.people.sentHint":
    "{name} به عنوان {role} دعوت شده است. پس از پذیرفتن می‌تواند بپیوندد. انقضا: {when}.",
  "invite.people.sendAnother": "دعوت شخص دیگر",
  "invite.people.alreadyMember": "این شخص از قبل عضو این کاتا است.",
  "invite.people.unavailable": "این شخص دیگر برای دعوت در دسترس نیست. دوباره جستجو کنید.",
  "invite.people.failed": "دعوت فرستاده نشد. اتصال خود را بررسی کنید و دوباره کوشش کنید.",
  "invite.people.readmission":
    "این شخص قبلاً حذف شده است. از مالک کاتا بخواهید بازگشت او را تنظیم کند.",
  "invite.people.readmissionSent":
    "پس از پذیرش دعوت، بخش اعضا را باز کنید و «دادن دسترسی دوباره» را انتخاب کنید.",
  "invite.people.roleConflict": "این شخص از قبل یک دعوت در انتظار با نقش دیگر دارد.",
  "invite.people.requestsTitle": "دعوت‌های عضویت کاتا",
  "invite.people.requestBody": "{name} شما را دعوت کرده تا به عنوان {role} به {kaata} بپیوندید.",
  "invite.people.requestsFailed": "دعوت‌های عضویت باز نشد. برای کوشش دوباره بزنید.",
  "invite.section.invitee": "دعوت‌شده",
  "invite.section.role": "نقش",
  "invite.section.shareLink": "لینک اشتراک",
  "invite.email.label": "ایمیل",
  "invite.email.placeholder": "name@example.com",
  "invite.email.required": "ایمیل لازم است",
  "invite.email.invalid": "یک ایمیل معتبر وارد کنید",
  "invite.email.alreadyInvited": "این ایمیل قبلاً دعوت شده",
  "invite.email.alreadyMember": "این ایمیل قبلاً عضو است",
  "invite.gmailDotHint":
    "دعوت‌شده باید با حسابی بپذیرد که همین ایمیل را دارد. آدرس‌های جیمیل بدون نقطه مطابقت می‌شوند.",
  "invite.role.manager": "مدیر",
  "invite.role.manager.hint": "مدیریت دفتر، اعضا و حد قرض",
  "invite.role.editor": "ویرایشگر",
  "invite.role.editor.hint": "افزودن، ویرایش و حذف ثبت‌ها",
  "invite.role.clerk": "ثبت‌کننده",
  "invite.role.clerk.hint": "فقط افزودن ثبت — بدون ویرایش و حذف",
  "invite.role.viewer": "بیننده",
  "invite.role.viewer.hint": "دیدن دفتر و گذاشتن یادداشت",
  "invite.submit": "ایجاد دعوت",
  "invite.created": "دعوت ایجاد شد",
  "invite.failed": "ایجاد دعوت ناکام شد",
  "invite.ownerOnly": "فقط مالک یا مدیر کاتا می‌تواند عضو دعوت کند.",
  "invite.adminOwnerOnly": "فقط مالک کاتا می‌تواند مدیر دعوت کند.",
  "invite.adminChoosePerson": "برای دعوت مدیر، یک کاربر کاتا را در بالا انتخاب کنید.",
  "invite.result.sent": "دعوت ارسال شد",
  "invite.result.sub": "{email} · انقضا {when}",
  "invite.copy": "کپی لینک",
  "invite.copy.done": "لینک کپی شد",
  "invite.copy.fallback": "لینک آماده اشتراک",
  "invite.copy.unavailable": "کپی ممکن نیست",
  "invite.link.notOnServer": "این کاتا باید همگام‌سازی شود تا بتوانید آن را به اشتراک بگذارید.",
  "invite.share": "اشتراک از طریق…",
  "invite.shareMessage": "به کاتای من بپیوندید: {url}",
  "invite.again": "دعوت شخص دیگری",
  "invite.expiresIn.soon": "به زودی",
  "invite.expiresIn.lessThanDay": "در کمتر از یک روز",
  "invite.expiresIn.hours": "در {hours} ساعت",
  "invite.expiresIn.days": "در {days} روز",
  "invite.toast.noActive": "کاتای فعال نیست",
  // Blocker banners (see the en table).
  "invite.offline.banner": "آفلاین هستید. ساختن لینک دعوت به انترنت نیاز دارد.",
  "invite.signInRequired": "برای ساختن لینک دعوت، وارد شوید.",

  // Invite acceptance deep link (app/invite/[token].tsx) — Persian. Role
  // labels reuse vaultPair.role.*; expiry phrasing reuses invite.expiresIn.*
  // + members.expiresLabel.
  "inviteAccept.title": "دعوت به کاتا",
  "ownershipAccept.title": "دعوت برای مالکیت",
  "ownershipAccept.heading": "مالک {name} شوید",
  "ownershipAccept.body":
    "{inviter} می‌خواهد مالکیت این کاتا را به شما بدهد. شما اعضا و تنظیمات آن را مدیریت خواهید کرد و می‌توانید آن را حذف کنید. او به عنوان ویرایشگر می‌ماند. با ایمیلی وارد شوید که برای آن دعوت شده‌اید.",
  "ownershipAccept.accept": "پذیرفتن مالکیت",
  "ownershipAccept.done": "دعوت مالکیت {name} پذیرفته شد",
  "ownershipAccept.unavailable":
    "این دعوت مالکیت منقضی یا لغو شده است، یا برای حساب شما نیست. با ایمیلی وارد شوید که مالک دعوت کرده است، یا از او لینک تازه بخواهید.",
  "inviteAccept.invalidLink": "لینک دعوت معتبر نیست",
  "inviteAccept.signin.body":
    "برای پذیرفتن این دعوت، با حسابی وارد شوید که دعوت را دریافت کرده است.",
  "inviteAccept.signin.cta": "ورود",
  "inviteAccept.confirm.title": "به {name} بپیوندید؟",
  "inviteAccept.confirm.body": "{inviter} شما را دعوت کرده است تا به عنوان {role} بپیوندید.",
  "inviteAccept.confirm.someone": "کسی",
  "inviteAccept.confirm.accept": "پذیرفتن و پیوستن",
  "inviteAccept.confirm.decline": "رد کردن",
  "inviteAccept.joining": "در حال پیوستن به کاتا…",
  "inviteAccept.joinedToast": "به {name} پیوستید",
  "inviteAccept.pending.title": "در حال تکمیل اتصال",
  "inviteAccept.readmission.accept": "پذیرفتن دعوت بازگشت",
  "inviteAccept.readmission.body":
    "{inviter} شما را دوباره به‌عنوان {role} دعوت کرده است. پس از پذیرش شما، مالک باید این تلفن را تأیید کند تا دسترسی شما برگردد.",
  "inviteAccept.readmission.waitingTitle": "در انتظار تأیید مالک",
  "inviteAccept.readmission.waitingBody":
    "درخواست بازگشت شما ذخیره شد. مالک باید این تلفن را در بخش اعضا تأیید کند. ما خودکار دوباره بررسی می‌کنیم؛ در این مدت می‌توانید از این صفحه خارج شوید.",
  "inviteAccept.pending.body":
    "دعوت شما پذیرفته شد. کاتا را به انترنت وصل نگه دارید تا راه‌اندازی تکمیل شود. دوباره خودکار تلاش می‌کنیم.",
  "inviteAccept.blocked.title": "راه‌اندازی به کمک نیاز دارد",
  "inviteAccept.blocked.body": "راه‌اندازی تکمیل نشد. از صاحب کاتا کمک بخواهید.",
  "inviteAccept.error.title": "مشکلی پیش آمد",
  "inviteAccept.error.notVisible":
    "این دعوت در این حساب در دسترس نیست. با حسابی وارد شوید که دعوت را دریافت کرده است، یا از دعوت‌کننده دعوت جدید بخواهید.",
  "inviteAccept.error.expired":
    "این دعوت منقضی شده یا دیگر در دسترس نیست. از دعوت‌کننده دعوت جدید بخواهید.",
  "inviteAccept.error.loadFailed": "بار کردن دعوت ناکام شد",
  "inviteAccept.error.rateLimited": "تلاش‌های زیاد. کمی بعد دوباره امتحان کنید.",
  "inviteAccept.error.acceptFailed": "پذیرفتن دعوت ناکام شد",

  // Audit log — Persian
  "auditLog.title": "فعالیت",
  "auditLog.noViewerAccess": "دسترسی گزارش فعالیت برای بینندگان نیست.",
  "auditLog.toast.noActive": "کاتای فعال نیست",
  "auditLog.toast.loadFailed": "بار کردن گزارش فعالیت ناکام شد",
  "auditLog.notAvailable.title": "گزارش فعالیت در دسترس نیست",
  "auditLog.notAvailable.body": "این کاتا گزارش فعالیت سمت سرور ندارد.",
  "auditLog.empty.title": "هنوز فعالیتی نیست",
  "auditLog.empty.body": "فعالیت در این کاتا — ثبت‌ها، افراد و تنظیمات — در اینجا ظاهر می‌شود.",
  "auditLog.endOfHistory": "پایان تاریخچه",
  "auditLog.system": "سیستم",
  "auditLog.kind.inviteIssued": "دعوت ارسال شد",
  "auditLog.kind.inviteAccepted": "دعوت پذیرفته شد",
  "auditLog.kind.roleChanged": "نقش تغییر کرد",
  "auditLog.kind.memberRevoked": "عضو حذف شد",
  "auditLog.kind.memberLeft": "عضو خارج شد",
  "auditLog.kind.vaultArchived": "کاتا حذف شد",
  "auditLog.kind.vaultUnarchived": "کاتا بازیابی شد",
  "auditLog.kind.transferInitiated": "انتقال مالکیت آغاز شد",
  "auditLog.kind.transferCompleted": "مالکیت منتقل شد",
  "auditLog.kind.local.addedMember": "عضو افزوده شد",
  "auditLog.kind.local.addedMemberAs": "عضو افزوده شد به‌عنوان {role}",
  "auditLog.kind.local.roleChangedTo": "نقش به {role} تغییر کرد",
  "auditLog.kind.local.currencyChanged": "ارز تغییر کرد",
  "auditLog.kind.local.currencyChangedTo": "ارز به {value} تغییر کرد",
  "auditLog.kind.local.personDefaultCurrencySet": "ارز پیش‌فرض این شخص: {code}",
  "auditLog.kind.local.personDefaultCurrencyReset":
    "ارز این شخص اکنون به‌صورت خودکار انتخاب می‌شود",
  "auditLog.kind.local.renamed": "نام کاتا تغییر کرد",
  "auditLog.kind.local.renamedTo": "تغییر نام به {value}",
  "auditLog.kind.local.settingChanged": "تنظیم تغییر کرد",
  "auditLog.kind.local.settingChangedKey": "تنظیم تغییر کرد: {key}",
  "auditLog.kind.local.shopProfileUpdated": "مشخصات دکان به‌روز شد",
  "auditLog.kind.local.entryAdded": "ثبت افزوده شد",
  "auditLog.kind.local.entryEdited": "ثبت ویرایش شد",
  "auditLog.kind.local.entryDeleted": "ثبت حذف شد",
  "auditLog.kind.local.personAdded": "نفر افزوده شد",
  "auditLog.kind.local.personRenamed": "نام نفر تغییر کرد",
  "auditLog.kind.local.personNoteUpdated": "یادداشت مشتری تغییر کرد",
  "auditLog.kind.local.personArchived": "نفر بایگانی شد",
  "auditLog.kind.local.personUnarchived": "نفر از بایگانی خارج شد",
  "auditLog.target": "هدف: {id}",
  "auditLog.relative.justNow": "همین حالا",
  "auditLog.relative.minutesAgo": "{n} دقیقه پیش",
  "auditLog.relative.hoursAgo": "{n} ساعت پیش",
  "auditLog.relative.daysAgo": "{n} روز پیش",
  "auditLog.relative.monthsAgo": "{n} ماه پیش",

  // Export
  "vaultSettings.section.export": "گزارش",
  "vaultSettings.row.export": "گزارش کاتا",
  "vaultSettings.row.export.hint": "PDF · CSV",
  "vaultSettings.export.sheetTitle": "گزارش کاتا",
  "vaultSettings.toast.exportFailed": "گزارش ساخته نشد. دوباره تلاش کنید.",
  "personEdit.export": "صورت حساب",
  "personEdit.exportFailed": "صورت حساب ساخته نشد. دوباره تلاش کنید.",
  "export.action.sharePdf": "ارسال به شکل PDF",
  "export.action.shareCsv": "ارسال به شکل CSV",
  "export.action.savePdf": "ذخیرهٔ PDF در تلفون",
  "export.action.saveCsv": "ذخیرهٔ CSV در تلفون",
  "export.saved": "{name} ذخیره شد",
  "export.savedDownloads": "در پوشهٔ Downloads ذخیره شد: {name}",
  "export.doc.statementTitle": "صورت حساب",
  "export.doc.summaryTitle": "گزارش کاتا",
  "export.doc.generated": "تهیه شده در {date}",
  "export.doc.peopleCount": "{n} نفر",
  "export.doc.entriesCount": "{n} ثبت",
  "export.doc.totalCollect": "جمع وصول",
  "export.doc.totalPay": "جمع پرداخت",
  "export.doc.net": "خالص",
  "export.doc.balance": "باقی‌مانده",
  "export.doc.empty": "هنوز ثبتی نیست.",
  "export.doc.customer": "نام مشتری",
  "export.doc.preparedBy": "تهیه‌کننده",
  "export.doc.summarySection": "خلاصهٔ حساب",
  "export.doc.transactionsSection": "فهرست ثبت‌ها",
  "export.doc.peopleSection": "فهرست اشخاص",
  "export.doc.totalGave": "مجموع دادم",
  "export.doc.totalReceived": "مجموع گرفتم",
  "export.doc.settledOn": "تصفیه شد در {date}",
  "export.doc.clearedBy": "صاف‌شده توسط {name} در {date}",
  "export.doc.clearedUnnamed": "صاف‌شده در {date} (نام ثبت نشده)",
  "export.col.date": "تاریخ",
  "export.col.dateShamsi": "تاریخ شمسی",
  "export.col.dateQamari": "تاریخ قمری",
  "export.col.person": "نام",
  "export.col.phone": "تلفون",
  "export.col.note": "یادداشت",
  "export.col.gave": "دادم",
  "export.col.received": "گرفتم",
  "export.col.balance": "باقی‌مانده",
  "export.col.entries": "ثبت‌ها",
  "export.col.num": "شماره",
  "export.col.amount": "مبلغ",
  "export.col.type": "نوع",
  "export.col.status": "وضعیت",
  "export.col.lastActivity": "آخرین ثبت",
  // نمبر not شناسه — the table's Afghan-vernacular rule (شناسه is Iranian register).
  "export.col.id": "نمبر ثبت",
  "export.record.title": "سابقهٔ مشترک با تأییدهای ثبت‌شده",
  "export.record.explanation":
    "مانده شامل ثبت‌های تأییدشده، ثبت‌های بدون نیاز به تأیید و ثبت‌های شخصی است که اینجا جدا مشخص شده‌اند. ثبت بدون نیاز به تأیید به معنای موافقت طرف مقابل نیست. تغییر خالص در انتظار، مبالغ انتقال‌یافته به ماندهٔ آغازین پیشنهادی را دوباره نمی‌شمارد. مبالغ در انتظار بدهی تأییدشده نیستند. ثبت‌های رد یا لغوشده در جمع سهم ندارند. جزئیات خالی بررسی‌کننده ثبت نشده‌اند. نام‌ها نام حساب‌اند، نه هویت حقوقی تأییدشده.",
  "export.record.acknowledgedBalance": "باقی‌ماندهٔ خالص تأییدشده",
  "export.record.pendingBalance": "تغییر خالصِ در انتظار",
  "export.record.privateBalance": "باقی‌ماندهٔ خالص خصوصی",
  "export.record.contribution": "سهم در باقی‌مانده",
  "export.record.status": "وضعیت ثبت",
  "export.record.pending": "در انتظار",
  "export.record.accepted": "پذیرفته شده",
  "export.record.rejected": "رد شده",
  "export.record.cancelled": "لغو شده",
  "export.record.private": "ثبت خصوصی",
  "export.record.sync": "وضعیت همگام‌سازی",
  "export.record.awaitingSync": "در انتظار همگام‌سازی",
  "export.record.acceptanceAwaitingSync": "پذیرش در انتظار همگام‌سازی",
  "export.record.rejectionAwaitingSync": "رد در انتظار همگام‌سازی",
  "export.record.cancellationAwaitingSync": "لغو در انتظار همگام‌سازی",
  "export.record.saved": "در سرور ثبت شده",
  // نمبر, as export.col.id above: شناسه is Iranian register.
  "export.record.tabId": "نمبر حساب مشترک",
  "export.record.author": "ثبت‌کننده",
  "export.record.authorId": "نمبر حساب ثبت‌کننده",
  "export.record.authorRole": "نقش ثبت‌کننده در آن زمان",
  "export.record.recordedAt": "زمان ثبت (UTC)",
  "export.record.reviewer": "بررسی‌کننده",
  "export.record.reviewerId": "نمبر حساب بررسی‌کننده",
  "export.record.reviewerParty": "طرف بررسی‌کننده",
  "export.record.reviewerRole": "نقش بررسی‌کننده در آن زمان",
  "export.record.reviewedAt": "زمان بررسی (UTC)",
  "export.record.reviewVersion": "نسخهٔ عمل بررسی",
  "export.record.reason": "دلیل رد",
  "export.record.cancelledBy": "لغوکننده",
  "export.record.cancelledById": "نمبر حساب لغوکننده",
  "export.record.cancelledAt": "زمان لغو (UTC)",
  "export.record.cancellationId": "نمبر ثبت لغو",
  "export.record.seq": "ترتیب ثبت",
  "export.record.rev": "نسخهٔ ثبت",
  "export.record.unknown": "ثبت نشده",
  "export.record.closedDeleted":
    "به دلیل حذف یک حساب بسته شده است. سابقهٔ مشترک فقط قابل خواندن است.",
  "export.record.archiveTitle": "دورهٔ مشترک قبلی",
  "export.preLinkHistory.title": "سابقهٔ غیرمشترک پیش از پیوند",
  "export.preLinkHistory.note":
    "فقط برای حفظ سابقه است. باقی‌ماندهٔ این ثبت‌ها در ثبت آغازین انتقال یافته و در مجموع فعلی جمع نمی‌شود.",
  "export.record.beforeLink": "پیش از پیوند — بیرون از باقی‌ماندهٔ فعلی",
  "export.record.archiveExplanation":
    "فقط برای حفظ سابقه است. این دوره در باقی‌ماندهٔ فعلی جمع نمی‌شود؛ مبلغ انتقال‌یافتهٔ آن در ثبت آغازینِ دورهٔ بعد آمده است. باقی‌ماندهٔ این بخش مربوط به همان حساب قبلی است.",
  "export.record.scope": "محدودهٔ باقی‌مانده",
  "export.record.current": "صورت‌حساب فعلی",
  "export.record.archived": "دورهٔ مشترک قبلی — بیرون از باقی‌ماندهٔ فعلی",
  "export.record.currency": "واحد پول",
  "export.record.periodBalance": "باقی‌ماندهٔ دورهٔ قبلی",
  "export.record.recordedAmount": "مبلغ ثبت‌شده",
  "export.record.role.account": "صاحب حساب",
  "export.record.side.this": "این طرف",
  "export.record.side.other": "طرف مقابل",

  // Removed people
  "vaultSettings.section.people": "اشخاص",
  "vaultSettings.row.removedPeople": "حذف‌شده از فهرست",
  "peopleRemoved.title": "حذف‌شده از فهرست",
  "peopleRemoved.empty": "کسی از فهرست حذف نشده است.",
  "peopleRemoved.emptySubtitle":
    "مشتری‌هایی که از فهرست حذف می‌کنید، با ثبت‌هایشان اینجا می‌مانند. می‌توانید آن‌ها را دوباره بیاورید.",
  "peopleRemoved.emptyCta": "بازگشت",
  "peopleRemoved.removedAt": "حذف شده {relative}",
  "peopleRemoved.entryCount": "{n} ثبت",
  "peopleRemoved.entryCount.one": "1 ثبت",
  "peopleRemoved.restoreButton": "دوباره به فهرست بیاورید",
  "peopleRemoved.restoredToast": "{name} دوباره در فهرست شما است",
  "peopleRemoved.restoreFailed": "نشد. دوباره کوشش کنید.",
  "peopleRemoved.relative.justNow": "همین حالا",
  "peopleRemoved.relative.minutesAgo": "{n} دقیقه پیش",
  "peopleRemoved.relative.hoursAgo": "{n} ساعت پیش",
  "peopleRemoved.relative.daysAgo": "{n} روز پیش",
  "peopleRemoved.relative.monthsAgo": "{n} ماه پیش",
  // --- App health / diagnostics ---
  // "وضعیت برنامه" matches what preferences.diagnostics.row and
  // account.appHealth.section already call this destination, so the row a user
  // taps and the screen it opens use the same words.
  "diagnostics.title": "وضعیت برنامه",
  "diagnostics.hint":
    "مشکلی وجود دارد؟ گزارش را از طریق واتساپ یا پیامک به پشتیبانی بفرستید، یا آن را کپی کنید و خودتان به اشتراک بگذارید.",
  "diagnostics.copyReport": "کپی گزارش",
  "diagnostics.copying": "در حال کپی…",
  "diagnostics.copied": "کپی شد ✓",
  "diagnostics.sendToSupport": "ارسال به پشتیبانی",
  "diagnostics.sendSms": "ارسال با پیامک",
  "diagnostics.smsHint":
    "گزارش کوتاهی در برنامهٔ پیامک باز می‌شود. هزینهٔ پیامک طبق تعرفهٔ شبکه است.",
  "diagnostics.toast.smsUnavailable":
    "پیامک در این دستگاه در دسترس نیست. گزارش کوتاه پایین را کپی کنید.",
  "diagnostics.toast.smsFailed": "پیامک باز نشد. دوباره تلاش کنید یا گزارش را کپی کنید.",
  "diagnostics.support.intro": "سلام کاتا — برنامه مشکل دارد. این گزارش وضعیت برنامهٔ من است.",
  "diagnostics.toast.copied": "گزارش کپی شد — آن را به پشتیبانی بفرستید",
  "diagnostics.toast.copyFailed": "کپی خودکار نشد — متن پایین را کپی کنید",
  "diagnostics.toast.sendFailed": "واتساپ باز نشد — گزارش را کپی کنید و برای ما بفرستید",
  "diagnostics.fallbackHint":
    "روی متن پایین فشار دهید → همه را انتخاب کنید → کپی، بعد آن را برای ما بفرستید.",
  "diagnostics.section.version": "نسخه",
  "diagnostics.staleBuild":
    "⚠ نسخهٔ جاواسکریپت {js} با نسخهٔ نصب‌شده {native} فرق دارد — بیلد کهنه است؛ آخرین نسخه را دوباره نصب کنید.",
  "diagnostics.section.exits": "چرا برنامه بسته شد (تازه‌ترین اول)",
  "diagnostics.noExits": "سابقه‌ای ثبت نشده (اندروید کمتر از ۱۱، یا نصب تازه).",
  "diagnostics.section.now": "همین حالا",
  "diagnostics.refresh": "تازه‌سازی",

  // Mutual tab — حساب مشترک. Afghan register throughout (کاتا, دکان, لینک
  // as shopkeepers say it); "پیوند" for link-as-verb, "لینک" for the URL.
  "tab.link.title": "اشتراک‌گذاری ثبت‌ها",
  "tab.link.groupScope":
    "با یک دعوت، حساب این مشتری در همهٔ ارزها مشترک می‌شود. ماندهٔ هر ارز جدا می‌ماند.",
  "tab.link.action": "ساختن حساب مشترک",
  "tab.link.confirm.title": "این حساب مشترک شود؟",
  "tab.link.confirm.body":
    "{name} همهٔ ثبت‌های این حساب را می‌بیند و می‌تواند ثبت اضافه کند، قبول کند یا رد کند. ثبت‌های ردشده در ماندهٔ حساب حساب نمی‌شوند. باقی‌ماندهٔ فعلی به شکل یک ثبت آغازین قابل دید منتقل می‌شود.",
  "tab.link.confirm.ok": "پیوند",
  "tab.link.whatsapp": "پیوند و باز کردن واتساپ",
  "tab.link.ready": "دعوت‌نامه آماده است",
  "tab.link.readyBody": "این دعوت‌نامه را به {name} بفرستید تا از برنامهٔ کاتای خود بپیوندد.",
  "tab.link.inviteUnavailable":
    "این حساب قبلاً پیوند شده است. فقط طرفی که آن را ایجاد کرده می‌تواند دعوت‌نامه را بفرستد.",
  "tab.link.failed": "پیوند برقرار نشد. انترنت را بررسی کنید و دوباره امتحان کنید.",
  "tab.link.sent": "لینک فرستاده شد",
  "tab.opening.note": "باقی‌مانده پیش از پیوند",
  "tab.share.whatsapp": "فرستادن لینک در واتساپ",
  "tab.share.copy": "کپی لینک",
  "tab.copied": "لینک کپی شد",
  "tab.share.again": "فرستادن دوبارهٔ لینک",
  "tab.regenerate": "لینک نو (لینک قبلی از کار می‌افتد)",
  "tab.regenerate.title": "لینک نو ساخته شود؟",
  "tab.regenerate.body":
    "لینکی که پیشتر فرستادید برای همه از کار می‌افتد. لینک نو را به {name} بفرستید.",
  "tab.regenerate.ok": "لینک نو",
  "tab.unlink": "قطع پیوند",
  "tab.unlink.title": "پیوند با {name} قطع شود؟",
  "tab.unlink.body":
    "پس از همگام‌سازی، هیچ‌کدام‌تان نمی‌توانید ثبت مشترک نو اضافه کنید یا از این حساب اعلان بفرستید. ثبت‌های پذیرفته‌شده و ماندهٔ تأییدشده محفوظ می‌مانند. ثبت‌های در انتظار هنوز طبق همان قواعد قابل بررسی یا لغو هستند. ثبت‌های نو در کتاب خودتان شخصی هستند.",
  "tab.unlink.pending":
    "قطع پیوند در انتظار همگام‌سازی است. برای توقف اشتراک در هر دو تلفون به انترنت وصل شوید.",
  "tab.history.pending":
    "پیش از پیوند دوباره، ثبت‌های در انتظار دورهٔ مشترک قبلی را بررسی و همگام کنید.",
  "tab.history.changed":
    "تاریخچهٔ مشترک تغییر کرده است. آن را تازه کنید و پیش از پیوند دوباره ماندهٔ آغازین را بررسی کنید.",
  "tab.history.openingRequired":
    "این طرف هنوز ماندهٔ مشترک تأییدشده دارد. پیوند دوباره به ماندهٔ آغازینی نیاز دارد که طرف دیگر بتواند بررسی کند.",
  "tab.balance.confirmed": "ماندهٔ تأییدشدهٔ مشترک: {amount} {currency}",
  "tab.balance.pending": "{count} در انتظار · تغییر خالص {amount} {currency}",
  "tab.unlinked": "پیوند قطع شد",
  "tab.chip.linked": "پیوند شده · {name}",
  "tab.chip.waiting": "در انتظار پیوستن",
  "tab.chip.declined": "دعوت رد شد",
  "tab.chip.expired": "دعوت منقضی شد",
  "tab.invite.declinedHint": "می‌توانید دعوت را لغو کنید و مشتری را در کاتای خود نگه دارید.",
  "tab.invite.private": "خصوصی نگه دارید",
  "tab.invite.privateHint":
    "با خصوصی نگه داشتن مشتری، دعوت لغو می‌شود و ثبت‌های شما باقی می‌مانند.",
  "tab.invite.manage": "مدیریت دعوت",
  "tab.invite.unfinished": "راه‌اندازی حساب مشترک ناتمام است",
  "tab.invite.alreadyJoined": "او قبلاً پیوسته است. حساب مشترک هنوز باز است.",
  "tab.invite.changed": "این دعوت تغییر کرده است. وضعیت آن را بررسی کنید و دوباره کوشش کنید.",
  "tab.invite.syncFirst": "پیش از لغو دعوت، ثبت‌های تازه را همگام کنید.",
  "tab.invite.failed": "لغو دعوت تأیید نشد. اتصال انترنت را بررسی کنید و دوباره کوشش کنید.",
  "tab.invite.cancel": "لغو دعوت",
  "tab.invite.cancelBody":
    "لینک دعوت از کار می‌افتد. مشتری و ثبت‌های قبلی در کاتای شما می‌مانند. ثبت‌های تازه خصوصی خواهند بود.",
  "tab.invite.cancelled": "دعوت لغو شد. ثبت‌های تازه خصوصی هستند.",
  "tab.beforeLinking": "پیش از پیوند · {count}",
  "tab.notSent": "فرستاده نشد · {count}",
  "tab.notSent.body":
    "این ثبت‌ها به حساب مشترک افزوده نشدند. برای بررسی شما در این تلفون نگه‌داری شده‌اند و در ماندهٔ حساب شامل نیستند.",
  "tab.status.new": "نو",
  "auth.redirect.title": "برای ادامه وارد شوید",
  "auth.redirect.subtitle": "با حساب کاتای خود وارد شوید. کاتاهای قبلی شما خودکار بازیابی می‌شوند.",
  "tab.status.accepted": "پذیرفته شده",
  "tab.feedback.accepted": "ثبت ({amount}) پذیرفته شد.",
  "tab.feedback.rejected": "ثبت ({amount}) رد شد و در بیلانس حساب نمی‌شود.",
  "tab.feedback.manyAccepted": "{count} ثبت پذیرفته شد.",
  "tab.feedback.manyRejected": "{count} ثبت رد شد و در بیلانس حساب نمی‌شود.",
  "tab.feedback.mixed": "{accepted} پذیرفته شد، {rejected} رد شد. ثبت‌های ردشده حساب نمی‌شوند.",
  "tab.status.pending": "در انتظار",
  "tab.status.disputed": "رد شده",
  "tab.status.voided": "حذف شد",
  "tab.status.sending": "در حال ارسال…",
  "tab.addedBy": "ثبت‌شده توسط {name}",
  "tab.addedByYou": "ثبت‌شده توسط شما",
  "tab.disputedReason": "رد شده: {reason}",
  "tab.void": "باطل کردن",
  "tab.cancel": "حذف ثبت",
  "tab.void.title": "این ثبت حذف شود؟",
  "tab.void.body":
    "ثبت با خط خورده دیده می‌شود و دیگر حساب نمی‌شود. اگر مقدار غلط بود، یک ثبت نو اضافه کنید.",
  "tab.voided": "ثبت حذف شد",
  "tab.removal.request": "درخواست حذف",
  "tab.removal.requestCount": "درخواست حذف ({count})",
  "tab.removal.requested": "حذف خواسته شده",
  "tab.removal.awaitingApproval": "حذف خواسته شده. شما جواب بدهید.",
  "tab.removal.approve": "بلی، حذف شود",
  "tab.removal.decline": "بماند",
  "tab.removal.requestTitle": "درخواست حذف فرستاده شود؟",
  "tab.removal.requestBody":
    "از طرف مقابل بخواهید ثبت‌های انتخاب‌شده ({count}) را حذف کند. تا بلی نگوید، حساب می‌شود.",
  "tab.removal.approveTitle": "برای هر دوی شما حذف شود؟",
  "tab.removal.approveBody":
    "از حساب هر دو طرف حذف می‌شود و بیلانس تغییر می‌کند.",
  "tab.removal.declineTitle": "این ثبت بماند؟",
  "tab.removal.declineBody": "در حساب مشترک می‌ماند.",
  "tab.removal.sent": "درخواست فرستاده شد",
  "tab.removal.approved": "برای هر دوی شما حذف شد",
  "tab.removal.declined": "ثبت می‌ماند",
  "tab.removal.failed": "نشد. دوباره کوشش کنید.",
  "tab.removal.partial":
    "{count} از {total} درخواست فرستاده شد. ثبت‌های دیگر را ببینید و دوباره کوشش کنید.",
  "tab.accept": "تأیید",
  "tab.accepted": "تأیید شد",
  "tab.rejectedHint": "در ماندهٔ حساب حساب نمی‌شود.",
  "tab.reviewFinal": "این ثبت قبلاً پذیرفته یا رد شده است. برای تلاش دوباره، یک ثبت جدید بفرستید.",
  "tab.reject": "رد کردن",
  "tab.dispute": "افزودن دلیل…",
  "tab.dispute.title": "دلیل رد · {amount}",
  "tab.dispute.reasonLabel": "مشکل چیست؟",
  "tab.dispute.reasonPlaceholder": "مثلاً 300 دادم، نه 500",
  "tab.dispute.reasonRequired": "دلیلی بنویسید تا {name} بفهمد.",
  "tab.dispute.reasonTooLong": "کمتر از 300 حرف بنویسید.",
  "tab.dispute.send": "فرستادن دلیل",
  "tab.dispute.notFound": "این ثبت دیگر در حساب مشترک نیست.",
  "tab.disputed": "رد شد — از ماندهٔ حساب حذف شد",
  "tab.closed": "این حساب مشترک بسته شده است.",
  "tab.closedNote":
    "اشتراک در {date} متوقف شد. ثبت‌های تأییدشده محفوظ‌اند و ثبت‌های در انتظار هنوز قابل بررسی هستند. ثبت‌های تازه اینجا شخصی هستند.",
  "tab.settle.confirm":
    "بیلانس بررسی‌شده با {name} صفر است. این ثبت‌ها به سابقهٔ مشترک هر دوی شما منتقل و صفحهٔ تازه باز شود؟ ثبت‌ها محفوظ می‌مانند و می‌توانید از همین حساب مشترک استفاده کنید.",
  "tab.settle.pending": "پیش از صاف‌کردن حساب، ثبت‌ها و درخواست‌های حذف در انتظار را بررسی کنید.",
  "tab.settle.changed": "سابقهٔ مشترک تغییر کرده است. آن را بررسی کنید و دوباره کوشش کنید.",
  "tab.settle.failed": "حساب مشترک صاف نشد. به انترنت وصل شوید و دوباره کوشش کنید.",
  "tab.settle.history": "صاف‌شده توسط {name} · {date}",
  "tab.reviewedBy": "بررسی‌کننده: {name}",
  "tab.cancelledBy": "لغوکننده: {name}",
  "tab.needsConnection": "برای ثبت در حساب مشترک آنلاین شوید.",
  "tab.editLocked":
    "طرف مقابل این ثبت را قبول کرده است. آن را باز کنید و اصلاح یا حذف را درخواست کنید.",
  "tab.currencyLocked": "پیش از تغییر ارز، پیوند حساب‌های مشترک را قطع کنید.",
  "tab.duplicateHint": "پیشتر توسط {name} ثبت شده — بررسی کنید دو بار حساب نشود.",
  "tab.them": "او",
  "tab.row.pending": "{count} برای بررسی",
  "tab.row.awaiting": "{count} در انتظار تأیید",
  "tab.row.notDownloaded": "حساب مشترک هنوز دانلود نشده",
  "tab.notDownloaded":
    "این حساب مشترک هنوز روی این تلفن دانلود نشده است. بیلانس آن پس از دانلود نمایش داده می‌شود؛ اگر همین‌طور ماند، اتصال انترنت را بررسی کنید.",
  "tab.invite.message":
    "{name} یک حساب کاتا را با شما شریک کرده است. لینک را باز کنید تا باقی‌مانده را ببینید و ثبت اضافه یا تأیید کنید:\n{url}",
  "tab.join.title": "حساب مشترک",
  "tab.join.from": "{name} یک حساب مشترک با شما دارد",
  "tab.join.balanceLabel": "باقی‌مانده",
  "tab.join.entries": "{count} ثبت",
  "tab.join.join": "پیوستن",
  "tab.join.pickKaata": "این حساب برای کدام کاتا است؟",
  "tab.join.pickContact": "{name} در کاتای شما کیست؟",
  "tab.join.newContact": "مخاطب نو",
  "tab.join.noCurrencyKaata": "برای این حساب به یک کاتا به {currency} ضرورت دارید.",
  "tab.join.createKaata": "ساختن کاتا به {currency}",
  "tab.join.done": "با {name} پیوند شد",
  "tab.join.closed": "این حساب مشترک بسته شده است.",
  "tab.join.openingChanged":
    "ثبت‌های مربوط به این دعوت‌نامه تغییر کرده‌اند. از فرستنده بخواهید این پیوند را لغو کند و لینک نو بفرستد. ثبت‌های موجود شما تغییر نکرده‌اند.",
  "tab.join.notFound": "این لینک دیگر معتبر نیست.",
  "tab.join.currencyMismatch": "کاتای شما به {kaata} است؛ این حساب به {tab} است.",
  "tab.join.sameKaata": "حساب مشترک با کاتای خودتان ساخته نمی‌شود.",
  "tab.join.sameAccount":
    "شما همین حالا در طرف دیگرِ این حساب مشترک هستید (کاتای خودتان است یا عضو آن هستید). با یک حساب دیگر وارد شوید.",
  "tab.join.alreadyLinked": "این مخاطب از قبل یک حساب مشترک دارد.",
  "tab.join.currencyNotSynced":
    "تغییر ارز کاتای شما هنوز به سرور نرسیده است. اتصال انترنت را بررسی کنید و دوباره تلاش کنید.",
  "tab.join.currencyIntro": "کاتای شما به {kaata} است. این حساب مشترک به {tab} است.",
  "tab.join.switchCurrency": "تغییر {name} به {currency}",
  "tab.join.switchEmptyHint": "هنوز ثبتی ندارد، پس چیزی تغییر نمی‌کند.",
  "tab.join.switchRelabelHint": "مبالغ موجود به {currency} نشان داده می‌شوند و تبدیل نمی‌شوند.",
  "tab.join.lockedByTab": "به خاطر یک حساب مشترک به {currency} قفل است",
  "tab.join.lockedByRole": "فقط مالک یا مدیر می‌تواند ارز این کاتا را تغییر دهد",
  "tab.join.createSeparate": "ساختن یک کاتای جداگانه به {currency}",
  "tab.join.orPick": "یا یک کاتا را به {currency} تغییر دهید",
  "tab.join.switchConfirmTitle": "{name} به {currency} تغییر کند؟",
  "tab.join.currencyPreset":
    "این حساب مشترک از {currency} استفاده می‌کند. کاتا به همین ارز ساخته می‌شود.",
  "tab.join.suggestTitle": "با شماره‌ای که این دعوت از آن آمده مطابقت دارد",
  "tab.join.suggestFromPhone": "از مخاطبین تلفن شما",
  "tab.join.suggestFromInvite": "از دعوت‌نامه",
  "tab.join.suggestWillCreate": "به کاتا و مخاطبین تلفن شما اضافه می‌شود",
  "tab.join.suggestWillAdd": "به کاتای شما اضافه می‌شود",
  "tab.join.linkTo": "پیوند می‌خورد با",
  "tab.join.chooseElse": "انتخاب کس دیگری",
  "tab.join.joinAs": "پیوند با {name}",
  "tab.join.searchContacts": "جستجوی مخاطبین",
  "tab.join.inKaata": "در کاتای شما",
  "tab.join.switched": "{name} حالا از {currency} استفاده می‌کند",
  "tab.notify.channel": "حساب‌های مشترک",
  "tab.notify.channelDescription": "تغییرات ثبت‌های مشترک و یادآوری‌های سررسید.",
  "tab.notify.fallbackTitle": "حساب مشترک",
  "tab.notify.newEntries": "{count} ثبت نو برای بررسی",
  "tab.notify.reviewed": "ثبت‌های شما بررسی شد",
  "tab.notify.settled": "حساب مشترک شما تصفیه شد.",
  "tab.notify.sharedDue": "وقت بررسی ثبت مشترک شما رسیده است.",
  "tab.notify.unlinked": "پیوند حساب مشترک شما قطع شد.",
  "tab.notify.accepted": "ثبت شما قبول شد.",
  "tab.notify.rejected": "ثبت شما رد شد و دیگر در ماندهٔ حساب حساب نمی‌شود.",
  "tab.notify.voided": "یک ثبت در حساب مشترک لغو شد.",
  "tab.notify.actionFailed": "پاسخ شما فرستاده نشد. برای بررسی، کاتا را باز کنید.",
};

// Pashto. Complete key coverage is enforced against the English source table.
const ps: Record<Key, string> = {
  "backups.title": "شاتړونه",
  "backups.menuHint": "د کاتا کلاوډ او ستاسو شخصي کاپۍ",
  "backups.cloud": "د کاتا کلاوډ",
  "backups.cloudHint":
    "ستاسو د حساب کاتې په اوتومات ډول همغږې کېږي. هره لاندې نېټه له دې موبایل څخه وروستۍ تایید شوې همغږي ښيي.",
  "backups.cloudSignedOut":
    "په نینجا حالت کې معلومات په همدې موبایل کې پاتې کېږي، مګر که لاندې شخصي شاتړ چالان کړئ. د کاتا کلاوډ لپاره حساب ته ننوځئ.",
  "backups.lastUpload": "وروستۍ تایید شوې همغږي: {when}",
  "backups.neverUploaded": "له دې موبایل څخه لا کومه همغږي نه ده تایید شوې",
  "backups.kaataName": "«{name}»",
  "backups.unsent.in": "په {names} کې",
  "backups.unsent.onlyIn": "په {names} کې. نورې کاتې خوندي دي.",
  "backups.unsent.more": "{name} او {count} نورو کاتو",
  "backups.noKaatas": "لا د شاتړ لپاره کاتا نشته.",
  "backups.syncNow": "اوس همغږي کول",
  "backups.cloudUpToDate": "د کاتا له کلاوډ سره همغږی شو",
  "backups.why.sending": "د کاتا کلاوډ ته لېږل کېږي",
  "backups.why.queued": "ثبتونه په همدې ټیلیفون کې خوندي دي. چې کاتا خلاصه وي، پخپله یې بیا لېږي.",
  "backups.why.later":
    "د کاتا کلاوډ لا نه دي اخیستي. ثبتونه په همدې ټیلیفون کې خوندي دي او کاتا یې پخپله بیا لېږي.",
  "backups.why.unreachable":
    "اوس د کاتا کلاوډ ته نه رسېږي. ثبتونه په همدې ټیلیفون کې خوندي دي او کاتا یې پخپله بیا لېږي.",
  "backups.why.clock":
    "د دې ټیلیفون ساعت مخکې دی یا مخکې و. د ټیلیفون په امستنو کې نېټه او وخت وګورئ. ثبتونه په همدې ټیلیفون کې خوندي دي.",
  "backups.why.account": "دا ثبتونه په بل حساب لیکل شوي دي. یوازې هماغه حساب یې لېږلی شي.",
  "backups.why.refused":
    "د کاتا کلاوډ ځینې ثبتونه ونه منل. همدا کاتا خلاصه کړئ، هلته په نښه شوي دي.",
  "backups.why.declined": "د کاتا کلاوډ یو بدلون ونه مانه. هغه یوازې په همدې ټیلیفون کې دی.",
  "backups.why.files":
    "مبلغونه د کاتا په کلاوډ کې دي. یو انځور، غږیز پیغام یا فایل لا نه دی لېږل شوی.",
  "backups.until": "تر {when} هر څه د کاتا په کلاوډ کې دي.",
  "backups.sync.sent": "هر څه ولېږل شول.",
  "backups.sync.offline": "انټرنېټ نشته. چې وصل شي، کاتا ثبتونه لېږي.",
  "backups.sync.unreachable": "د کاتا کلاوډ ځواب ورنه کړ. لږ وروسته بیا هڅه وکړئ.",
  "backups.sync.unchecked": "د لېږلو لپاره څه نه دي پاتې. خو کاتا اوس ټولې کاتې ونه شوې کتلای.",
  "backups.syncFailed": "کاتا همدا اوس هڅه وکړه. ځینې ثبتونه لا نه دي لېږل شوي.",
  "backups.restoreCloud": "د کاتا له کلاوډ څخه بېرته راوستل",
  "backups.offline": "د کاتا له کلاوډ سره د همغږۍ یا بېرته راوستلو لپاره انټرنېټ سره وصل شئ.",
  "backups.readFailed": "د شاتړ حالت ونه لوستل شو. بیا هڅه وکړئ.",
  "backups.personal": "شخصي شاتړونه",
  "backups.setup.title": "اوتومات شاتړ تنظیم کړئ",
  "backups.setup.body":
    "یوه کاپي په خپله کلاوډ فضا کې وساتئ، څو خپل حسابونه په بل ټیلیفون کې بېرته را وګرځوئ.",
  "backups.personalHint":
    "د خپلو ثبتونو د اوتومات شاتړ لپاره Google Drive، iCloud Drive یا دواړه ونښلوئ.",
  "backups.personalHintAndroid": "د خپلو ثبتونو د اوتومات شاتړ لپاره Google Drive ونښلوئ.",
  "backups.personalRestoreHint": "وټاکئ چې خپل شخصي شاتړ له کوم ځایه بېرته راوړئ.",
  "backups.googleDrive": "Google Drive",
  "backups.icloudDrive": "iCloud Drive",
  "backups.automaticOn": "اوتومات شاتړ چالان دی",
  "backups.automaticPaused": "اوتومات شاتړ اوس درېدلی دی",
  "backups.automaticOff": "اوتومات شاتړ بند دی",
  "backups.state.saved": "خوندي دی",
  "backups.state.off": "بند",
  "backups.state.cut": "وصل نه دی",
  "backups.places": "حسابونه چېرته خوندي دي",
  "backups.about": "د شاتړونو په اړه",
  "backups.manage": "سمبالول",
  "backups.lastBackup": "وروستی شاتړ: {when}",
  "backups.backupQueued": "د {when} شاتړ iCloud ته لېږلو ته منتظر دی",
  "backups.noBackupYet": "لومړي شاتړ ته منتظر دی",
  "backups.autoBackupEmpty": "اوتومات شاتړ به د معلوماتو له ثبتېدو وروسته پیل شي.",
  "backups.backingUp": "شاتړ روان دی…",
  "backups.connect": "له {destination} سره نښلول",
  "backups.reconnect": "له {destination} سره بیا نښلول",
  "backups.reconnectHint": "د اوتومات شاتړ د دوام لپاره بیا ونښلوئ.",
  "backups.backUpNow": "اوس شاتړ واخلئ",
  "backups.backupSaved": "شاتړ خوندي شو",
  "backups.uploadQueued": "پورته کېدو ته په تمه دی",
  "backups.ownedScope":
    "شخصي شاتړ هغه کاتې رانغاړي چې تاسو یې مالک یاست. د نورو کاتې تر هغه د کاتا له کلاوډ سره همغږي کېږي چې لاسرسی ورته لرئ. عکسونه، د PDF فایلونه او غږیز یادښتونه جلا همغږي کېږي. نالېږل شوې ضمیمې په همدې ټیلیفون کې پاتې کېږي.",
  "backups.coverage": "په دې شاتړ کې: {included} کاتې شاملې دي، {skipped} پرېښودل شوې دي",
  "backups.skippedPending": "د دې شاتړ پر وخت د پرېښودل شوو کاتو بدلونونه لا نه وو همغږي شوي.",
  "backups.noOwnedVaults": "په دې موبایل کې د شاتړ لپاره ستاسو په ملکیت کې کومه کاتا نشته.",
  "backups.turnOff": "اوتومات شاتړ بندول",
  "backups.restoreLatest": "وروستی شاتړ بېرته راوستل",
  "backups.restoreLatestTitle": "له {destination} څخه شاتړ بېرته راوړئ؟",
  "backups.restoreLatestBody":
    "کاتا به په {destination} کې ستاسو وروستی شخصي شاتړ ولټوي او له بېرته راوستلو وروسته به بیا چالان شي. دا کار تش نصب ته اړتیا لري.",
  "backups.saveFile": "شاتړ په موبایل کې خوندي کړئ",
  "backups.saveFileHint": "له انټرنېټ پرته هم کېږي. فایل شخصي وساتئ.",
  "backups.savedFile": "شاتړ د {name} په نوم خوندي شو.",
  "backups.restoreFile": "له فایل څخه شاتړ بېرته راوستل",
  "backups.restoreFileHint": "د کاتا یو ZIP شاتړ غوره کړئ",
  "backups.readableBackup": "شاتړونه د لوستلو وړ ZIP فایلونه دي. د شاتړ فولډر شخصي وساتئ.",
  "backups.providerOffline": "له شخصي کلاوډ څخه د شاتړ یا بېرته راوستلو لپاره انټرنېټ سره وصل شئ.",
  "backups.providerUnavailable": "د شاتړ دا ځای اوس نشته.",
  "backups.icloudUnavailable": "د آیفون په امستنو کې iCloud ته ننوځئ او iCloud Drive چالان کړئ.",
  "backups.providerError": "د شاتړ کار بشپړ نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "backups.noRemoteBackup": "په {destination} کې د دې کاتا حساب یا حالت لپاره شاتړ پیدا نه شو.",
  "backups.statusUnknown": "د شاتړ حالت نه دی معلوم",
  "backups.restorePersonal": "شخصي شاتړ بېرته راوستل",
  "backups.restoreRestriction":
    "د شخصي شاتړ بېرته راوستل تش نصب ته اړتیا لري. د حساب شاتړ هماغه کاتا حساب او انټرنېټ ته اړتیا لري. د نینجا شاتړ له انټرنېټ پرته په نینجا حالت کې بېرته راوستل کېدای شي.",
  "backups.restoring": "شاتړ بېرته راوستلو ته چمتو دی. کاتا بیا چالانېږي…",
  "backups.restored": "شاتړ بېرته راوستل شو",
  "backups.onDevice": "په دې موبایل کې",
  "backups.localSaved": "د بېرته راوستلو کاپي: {when}",
  "backups.localNone": "په دې موبایل کې لا د بېرته راوستلو کاپي نشته",
  "backups.localHint":
    "کاتا په همدې موبایل کې د بېرته راوستلو کاپي ساتي. دا کاپي د موبایل د ورکېدو یا بیا تنظیمېدو پر وړاندې ساتنه نه کوي.",
  "backups.error.ownership":
    "په دې موبایل کې داسې معلومات شته چې د دې حساب په شخصي شاتړ کې نه شي شاملېدای.",
  "backups.error.ownershipUnavailable":
    "د کاتا کلاوډ مالکیت تایید نه کړای شو. لږ وروسته بیا هڅه وکړئ.",
  "backups.error.differentAccount":
    "د دې شاتړ هماغه کاتا حساب وکاروئ. د نینجا شاتړ باید په نینجا حالت کې بېرته راوستل شي.",
  "backups.error.notEmpty":
    "په دې نصب کې له مخکې معلومات شته. شخصي شاتړ یوازې تش نصب ته بېرته راوستل کېدای شي.",
  "backups.error.invalid": "دا فایل د کاتا معتبر شاتړ نه دی، یا خراب شوی دی.",
  "backups.error.empty": "لا د شاتړ لپاره معلومات نشته.",
  "backups.error.unsupported": "د اپ په دې نسخه کې شخصي شاتړ نشته. کاتا تازه کړئ او بیا هڅه وکړئ.",
  "backups.error.saveUnavailable": "په موبایل کې د شاتړ خوندي کول په نصب شوي کاتا اپ کې شوني دي.",
  "backups.error.tooLarge": "دا شاتړ په دې موبایل کې د ساتلو یا بېرته راوستلو لپاره ډېر لوی دی.",
  "backups.error.sessionChanged": "ستاسو حساب بدل شو. له دوام مخکې د شاتړونو پاڼه بیا خلاصه کړئ.",
  "backups.error.busy": "د شاتړ بل کار روان دی. لږ وروسته بیا هڅه وکړئ.",
  "backups.error.generic": "د شاتړ کار بشپړ نه شو. د فایل ځای وګورئ او بیا هڅه وکړئ.",
  "tab.recordingMode.unknown":
    "له بدلونونو مخکې د دې حساب د ثبت امستنې تازه کړئ. شته ثبتونه لا هم لیدل کېږي.",
  "notificationSettings.syncPending":
    "د نښلولي حساب د خبرتیاوو ځینې بدلونونه همغږۍ ته په تمه دي. د پلي کېدو لپاره یې له انټرنېټ سره ونښلئ.",
  "tab.link.clientUpdate": "د بې تاییده ثبتونو د کارولو لپاره کاټا تازه کړئ.",
  "notificationSettings.title": "د خبرتیاوو امستنې",
  "notificationSettings.contact.title": "د اړیکې خبرتیاوې",
  "notificationSettings.description":
    "په دې ټیلیفون کې ستاسو د ټولو کاټاګانو د خبرتیاوو اصلي امستنې. د هرې اړیکې خبرتیاوې د هغې له پاڼې بدلولای شئ.",
  "notificationSettings.contact.hint": "په دې کاټا کې د دې اړیکې پر ټولو اسعارو پلي کېږي.",
  "notificationSettings.useDefaults": "د اپ امستنې کارول",
  "notificationSettings.useDefaults.hint": "د دې اړیکې د خبرتیاوو د جلا امستلو لپاره یې بند کړئ.",
  "notificationSettings.enabled": "خبرتیاوې فعالول",
  "notificationSettings.enabled.hint": "یوازې خبرتیاوې دروي؛ د خبرتیاوو مخینه او یادونې پاتې کېږي.",
  "notificationSettings.masterOff":
    "د اپ خبرتیاوې بندې دي. لومړی یې د اپ د خبرتیاوو په امستنو کې فعالې کړئ.",
  "notificationSettings.types": "په دې اړه خبر راکړئ",
  "notificationSettings.tallies": "نوي ثبتونه",
  "notificationSettings.reviews": "د منلو او ردولو پرېکړې",
  "notificationSettings.cancellations": "د ثبتونو ړنګول",
  "notificationSettings.connections": "د نښلول شوو حسابونو بدلونونه",
  "notificationSettings.reminders": "شخصي او ګډې یادونې",
  "notificationSettings.delivery": "د خبرتیا ډول",
  "notificationSettings.sound": "غږ",
  "notificationSettings.vibration": "رپېدل",
  "notificationSettings.foreground": "د کاټا د کارولو پر مهال خبرتیاوې",
  "notificationSettings.foreground.hint":
    "که خبرتیاوې بندې هم وي، د ګډ حساب بدلونونه په مخینه کې پاتې کېږي.",
  "notificationSettings.reviewActions": "د منلو او ردولو تڼۍ",
  "notificationSettings.reviewActions.hint":
    "یوازې د تایید غوښتونکو ثبتونو له بشپړو جزیاتو سره، څو لومړی مبلغ ووینئ.",
  "notificationSettings.privacy": "محرمیت",
  "notificationSettings.previews": "د خبرتیا جزیات",
  "notificationSettings.preview.full": "نومونه او مبلغونه",
  "notificationSettings.preview.name": "یوازې نومونه",
  "notificationSettings.preview.private": "ټول جزیات پټول",
  "notificationSettings.preview.hint":
    "ټاکي چې په قلف شوې پرده څه ښکاره شي. بشپړ جزیات په کاټا کې پاتې کېږي.",
  "notificationSettings.quietHours": "د چوپتیا ساعتونه",
  "notificationSettings.quietHours.hint":
    "په دې سیمه‌ییزو ساعتونو کې خبرتیا نه راځي؛ بدلونونه په مخینه کې لیدل کېږي.",
  "notificationSettings.quiet.start": "له",
  "notificationSettings.quiet.end": "تر",
  "notificationSettings.quiet.allowReminders": "شخصي یادونې فعالې ساتل",
  "notificationSettings.quiet.allowReminders.hint":
    "شخصي یادونې لا هم خبر درکوي. ګډې یادونې غلې پاتې کېږي.",
  "notificationSettings.quiet.bypass": "د چوپتیا په ساعتونو کې اجازه",
  "notificationSettings.quiet.invalid": "د پیل او پای وختونه باید جلا وي.",
  "notificationSettings.permission": "د ټیلیفون اجازه",
  "notificationSettings.permission.granted": "په دې ټیلیفون کې خبرتیاوو ته اجازه شته.",
  "notificationSettings.permission.denied": "خبرتیاوې د ټیلیفون په امستنو کې بندې دي.",
  "notificationSettings.permission.notAsked": "د خبرتیاوو د ترلاسه کولو لپاره اجازه ورکړئ.",
  "notificationSettings.permission.unavailable":
    "د نښلولي حساب خبرتیاوې د کاټا نصب شوې نسخې ته اړتیا لري.",
  "notificationSettings.permission.request": "خبرتیاوو ته اجازه ورکول",
  "notificationSettings.permission.settings": "د ټیلیفون امستنې پرانیستل",
  "notificationSettings.saveFailed": "د خبرتیاوو امستنې خوندي نه شوې. بیا هڅه وکړئ.",
  "notificationSettings.scopeChanged": "دا حساب یا کاټا بدله شوې. د خبرتیاوو امستنې بیا پرانیزئ.",
  "notificationSettings.reset": "سپارښتل شوې امستنې بېرته راوستل",
  "notificationSettings.reset.title": "سپارښتل شوې امستنې بېرته راوستل شي؟",
  "notificationSettings.reset.body": "یوازې په دې ټیلیفون کې ستاسې خبرتیاوې بدلوي.",
  "notificationSettings.channel.soundVibration": "غږ او رپېدل",
  "notificationSettings.channel.sound": "یوازې غږ",
  "notificationSettings.channel.vibration": "یوازې رپېدل",
  "notificationSettings.channel.silent": "چوپ",
  "notificationSettings.alert.private": "په کاټا کې نوی بدلون لرئ.",
  "notificationSettings.alert.tally": "{name} یو ثبت زیات کړ.",
  "notificationSettings.alert.review": "{name} یو ثبت وکوت.",
  "notificationSettings.alert.cancellation": "{name} یو ثبت لغوه کړ.",
  "notificationSettings.alert.connection": "یو نښلول شوی حساب بدل شو.",
  "tab.notify.detail.recorded": "{name} یو مبلغ ({amount}) ثبت کړ.",
  "tab.recordingMode.label": "د حساب ثبتولو ډول",
  "tab.recordingMode.notify": "دواړه ثبتولای شي",
  "tab.recordingMode.notifyHint":
    "دواړه کسان ثبتونه زیاتولای شي. ثبتونه د بل کس له تایید پرته سمدستي په حساب کې راځي.",
  "tab.recordingMode.review": "تایید ته اړتیا",
  "tab.recordingMode.reviewHint":
    "دواړه کسان ثبتونه زیاتولای شي. هر ثبت د بل کس تر منلو یا ردولو پورې په تمه پاتې کېږي.",
  "tab.recordingMode.oneWay": "خبر ورکول",
  "tab.recordingMode.oneWayFixed": "خبر ورکول",
  "tab.recordingMode.oneWayHint":
    "تاسو ثبتونه سمدستي لیکئ. بل کس یوازې حساب کتلای شي او خبرتیاوې ترلاسه کوي؛ د هر ثبت تایید ته اړتیا نشته.",
  "tab.recordingMode.oneWayReadOnly":
    "یوازې د دې اړیکې جوړوونکی ثبتونه زیاتولای شي. تاسو حساب کتلای شئ او خبرتیاوې ترلاسه کوئ.",
  "tab.recordingMode.fixed": "دا اړیکه «{mode}» کاروي. د بدلولو لپاره یې پرې او بیا ونښلوئ.",
  "tab.status.recorded": "بې له تاییده ثبت شوی",
  "export.record.recordedBalance": "بې له تاییده ثبت شوی",
  "export.record.recorded": "بې له تاییده ثبت شوی",
  "tab.balance.recorded": "ثبت شوی: {amount}",
  "tab.link.serverUpdate": "دا ځانګړنه د سرور تازه کولو ته اړتیا لري. وروسته بیا هڅه وکړئ.",
  "tab.group.currencies": "ګډ اسعار: {currencies}",
  "tab.group.pendingMode":
    "یو بلنلیک د «{mode}» په ډول پیل شوی. په همدا ډول یې بشپړ کړئ. د بل ډول لپاره شریکول بند او بیا یې ونښلوئ.",
  "tab.group.readyBody":
    "یو بلنلیک دا حساب په ټولو لیکل شویو اسعارو کې شریکوي. د هر ډول اسعارو پاتې حساب جلا پاتې کېږي.",
  "tab.group.confirm.notifyBody":
    "ټول اسعار په یوه حساب کې له {name} سره شریک کړئ. د هر ډول اسعارو پاتې حساب جلا وي. دواړه کسان د هر ثبت له جلا تایید پرته بدلونونه ثبتولای شي.",
  "tab.group.confirm.reviewBody":
    "ټول اسعار په یوه حساب کې له {name} سره شریک کړئ. د هر ډول اسعارو پاتې حساب جلا وي. دواړه کسان ثبتونه زیاتولای شي او بل کس هر ثبت ګوري.",
  "tab.group.confirm.oneWayBody":
    "ټول اسعار په یوه حساب کې له {name} سره شریک کړئ. د هر ډول اسعارو پاتې حساب جلا وي. یوازې تاسو ثبتونه زیاتوئ؛ بل کس حساب ګوري او خبرتیاوې ترلاسه کوي.",
  "tab.group.balances": "د اسعارو له مخې پاتې حسابونه",
  "tab.group.joinToSee":
    "د هر ډول اسعارو د پاتې حساب او ثبتونو د لیدلو لپاره له دې ګډ حساب سره یوځای شئ.",
  "tab.group.unlinkBody":
    "د دې حساب د ټولو اسعارو شریکول بند کړئ. اوسني ثبتونه او پاتې حسابونه د دواړو کسانو په تاریخچه کې پاتې کېږي.",
  "tab.group.conflict":
    "دا پېرودونکی له مخکې جلا ګډ حسابونه لري. د ټولو اسعارو لپاره د یوه ګډ حساب تر جوړولو مخکې هغه حسابونه اداره کړئ.",
  "tab.group.currencyHistory":
    "د دې اسعارو د پخوانیو ثبتونو د شاملولو لپاره، د حساب شریکول بند او بیا یې ونښلوئ.",
  "tab.group.pending":
    "ګډ بلنلیک لا هم بشپړېدو ته په تمه دی. د دې کس د ثبتونو تر بدلولو مخکې بیا هڅه وکړئ.",
  "tab.group.syncFirst": "تر نښلولو مخکې دا کاټه همغږې کړئ، څو ټول اوسني ثبتونه پکې شامل شي.",
  "tab.link.confirm.notifyBody":
    "{name} دا حساب او بدلونونه یې ویني. هر ثبت جلا تایید ته اړتیا نه لري. د هغه په یوځای کېدو اوسنی پاتې حساب د پیل په یوه ثبت کې راځي.",
  "tab.link.confirm.oneWayBody":
    "یوازې تاسو ثبتونه زیاتولای شئ. {name} حساب او بدلونونه یې ګوري او د هر ثبت تایید ته اړتیا نه لري. د هغه په یوځای کېدو اوسنی پاتې حساب د پیل په یوه ثبت کې راځي.",
  "tab.invite.notifyMessage":
    "{name} د کاټا بدلونونه درسره شریکوي. یو ځل یوځای شئ، ثبتونه وګورئ او خبرتیاوې ترلاسه کړئ. د هر ثبت تایید ته اړتیا نشته:\n{url}",
  "tab.invite.oneWayMessage":
    "{name} یو کاټا حساب درسره شریکوي. یوازې هغه ثبتونه زیاتولای شي. یو ځل یوځای شئ، حساب وګورئ او د هر ثبت له تایید پرته خبرتیاوې ترلاسه کړئ:\n{url}",
  "onboarding.subtitle": "ستاسو او د هغو خلکو ترمنځ یوه شخصي کاټه چې باور پرې لرئ.",
  "onboarding.name.label": "ستاسې نوم",
  "onboarding.name.placeholder": "سلطان",
  "onboarding.lastName.label": "تخلص",
  "onboarding.lastName.placeholder": "احمدي",
  "onboarding.phone.label": "د ټیلیفون شمېره",
  "onboarding.phone.required": "د ټیلیفون شمېره اړینه ده",
  "onboarding.phone.hint": "د وسیلو د نښلولو پر مهال ستاسې له ډلې سره مرسته کوي چې تاسې ومومي.",
  "onboarding.continue": "دوام ورکړئ",
  "onboarding.nameRequired": "نوم اړین دی",
  "recovery.selfPlaceholderName": "تاسې",
  "onboardingLanguage.title": "خپله ژبه غوره کړئ",
  "onboardingLanguage.subtitle": "خپله خوښه ژبه غوره کړئ. وروسته یې د حساب په برخه کې بدلولی شئ.",
  "onboardingMode.title": "له Kaata سره پیل وکړئ",
  "onboardingMode.subtitle": "غوره کړئ چې خپل حسابونه څنګه خوندي کړئ او لاسرسی ورته ولرئ.",
  "onboardingMode.account.label": "له کارن حساب سره",
  "onboardingMode.account.body":
    "ستاسو حسابونه د کاتا په کلاوډ کې هم ساتل کېږي. که دا ټیلیفون ورک یا خراب شي، په بل ټیلیفون کې ننوځئ او ټول بېرته راځي. خلک ستاسو حساب موندلی شي؛ دا د حساب په امستنو کې بندولی شئ.",
  "onboardingMode.google.title": "د Google له لارې ننوځئ",
  "onboardingMode.apple.title": "د Apple له لارې ننوځئ",
  "onboardingMode.offline.label": "د نینجا حالت",
  "onboardingMode.offline.body":
    "کارن حساب ته اړتیا نشته. ستاسې حسابونه په عادي ډول په همدې ټیلیفون کې پاتې کېږي او د خلکو په لټون کې نه ښکاره کېږئ.",
  "onboardingMode.offline.title": "د نینجا په حالت کې دوام ورکړئ",
  "onboardingMode.offline.warning":
    "که دا ټیلیفون ورک کړئ، د خپلو حسابونو د بېرته راګرځولو لپاره شاتړ ته اړتیا لرئ. د کاټې له جوړولو وروسته شخصي شاتړ فعالولی شئ.",
  "onboardingMode.signInFailed": "ننوتل بریالي نه شول. بیا هڅه وکړئ.",
  "onboardingMode.signInFailed.network":
    "د ننوتلو پر مهال له Kaata سره اړیکه ټینګه نه شوه. خپل انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "onboardingMode.signInFailed.playServices":
    "دا ټیلیفون د ننوتلو لپاره د Google Play Services نوې نسخې ته اړتیا لري. په Play Store کې یې نوې کړئ، یا پرته له کارن حسابه دوام ورکړئ.",
  "onboardingMode.expoGoHint":
    "ننوتل په اصلي اپ کې کار کوي؛ اوس د نینجا په حالت کې دوام ورکولی شئ.",
  "onboardingMode.back": "شاته",
  "onboardingMode.email.title": "د برېښنالیک له لارې دوام ورکړئ",
  "onboardingProfile.title": "ستاسې پېژندپاڼه",
  "onboardingProfile.subtitle":
    "له هغو کسانو سره مرسته وکړئ چې ګډ حسابونه ورسره لرئ، څو تاسې وپېژني.",
  "onboardingProfile.signedInHint": "د {email} په حساب ننوتلي یاست",
  "onboardingProfile.continue": "دوام ورکړئ",
  "onboardingProfile.nameRequired": "خپل نوم ولیکئ",
  "onboardingProfile.shopRequired": "خپلې کاټې ته نوم ورکړئ",
  "onboardingProfile.joinExisting": "له مخکې شته کاټې سره یوځای کېږم",
  "onboardingKaata.title": "کاټه د څه لپاره کاروئ؟",
  "onboardingKaata.subtitle": "د لاندې پټې تڼۍ درته برابروو. وروسته یې په پروفایل کې بدلولی شئ.",
  "kaataUse.setting": "د لاندې پټې تڼۍ",
  "kaataUse.description": "د خپلو ټولو کاټو لپاره یو ترتیب وټاکئ. حسابونه مو نه بدلېږي.",
  "kaataUse.personal": "شخصي کارونه",
  "kaataUse.personal.hint": "خپل پاتې حسابونه او ورځني لګښتونه وڅارئ.",
  "kaataUse.hawala": "حواله",
  "kaataUse.hawala.hint": "حوالې ثبت کړئ او رسیدونه ولېږئ.",
  "kaataUse.inventory": "توکي",
  "kaataUse.inventory.hint": "د کاټه ګولډ په مرسته توکي او پلور اداره کړئ.",
  "onboardingKaata.name.label": "د کاروبار یا دوکان نوم",
  "onboardingKaata.name.placeholder": "د احمد خوراکي توکو دوکان",
  "onboardingKaata.name.exchange": "د احمد صرافي",
  "onboardingKaata.name.required": "د خپل کاروبار یا دوکان نوم ولیکئ",
  "onboardingKaata.submit": "زما کاټه جوړه کړئ",
  "onboardingSuccess.title": "ستاسې کاټه چمتو ده",
  "onboardingSuccess.body":
    "یو کس ورزیات کړئ، بیا چې څه ورکوئ یا ترلاسه کوئ، ثبت یې کړئ. Kaata مو پاتې حساب ساتي.",
  "onboardingSuccess.ledgerLabel": "ستاسې کاټه",
  "onboardingSuccess.cta": "زما کاټه پرانیزئ",
  "welcomeBanner.title": "کاټې ته ښه راغلاست",
  "welcomeBanner.addCustomer":
    "د لومړي پېرودونکي لپاره «لټون یا زیاتول» او بیا «نوی پېرودونکی» ووهئ.",
  "welcomeBanner.openCustomer": "د پېرودونکي د حساب لیدلو لپاره د هغه پر نوم ووهئ.",
  "welcomeBanner.emptyReadOnly": "په دې کاټه کې لا پېرودونکي نشته.",
  "guide.title": "د کاټې د کارولو لار",
  "guide.watch": "په YouTube کې یې وګورئ",
  "guide.videoError": "ویډیو خلاصه نه شوه. دا لینک کاپي کړئ او په خپل براوزر کې یې پرانیزئ.",
  "guide.gettingStarted": "پیل",
  "guide.navigation.title": "د کاټې برخې او خبرتیاوې",
  "guide.navigation.body":
    "د پاڼې له لاندې پټې څخه «کور»، «ورځنی دفتر»، «توکي» او «ډشبورډ» ته تللی شئ. ځینې برخې ستاسو د لاسرسي له مخې ښکاري. د امستنو لپاره په لاندې پټه کې «پروفایل» او د خبرتیاوو لپاره د کور پاڼې په سر کې د زنګ نښه ووهئ.",
  "guide.add.title": "پېرودونکی زیاتول",
  "guide.add.body":
    "د کور پاڼې په لاندې ښي اړخ کې «لټون یا زیاتول» ووهئ. د ټیلیفون له اړیکو یو کس وټاکئ یا «نوی پېرودونکی» ووهئ، نوم یې ولیکئ او د زیاتولو تڼۍ ووهئ چې حساب یې پرانیستل شي. د ټیلیفون شمېره وروسته هم زیاتولی شئ.",
  "guide.entry.title": "پیسې یا توکي ثبتول",
  "guide.entry.body":
    "په کور پاڼه کې د پېرودونکي حساب پرانیزئ. که پیسې یا توکي ورکوئ، «ورکړل» ووهئ. که پیسې درکوي، «ترلاسه کړل» ووهئ. اندازه ولیکئ، د پیسو ډول وګورئ او «خوندي کړئ» ووهئ. په کور پاڼه کې «د اخیستلو پیسې» ستاسو طلب او «ورکونکې پیسې» ستاسو پور ښيي.",
  "guide.search.title": "پېرودونکي لټول او چاڼول",
  "guide.search.body":
    "په کور پاڼه کې «لټون یا زیاتول» ووهئ. که یوازې د لیدلو اجازه لرئ، «لټون» ووهئ. نوم یا د ټیلیفون شمېره ولیکئ. د لړلیک د ترتیب یا چاڼ لپاره د لټون تر څنګ د تنظیم نښه ووهئ. دا ټاکنه په کور پاڼه کې هم پلي کېږي. په هغو کاټو کې چې لاسرسی ورته لرئ د وړیا لټون لپاره «ټولې کاټې» وټاکئ. د هر پېرودونکي حساب په هره کاټه کې جلا دی.",
  "guide.switch.title": "کاټه بدلول یا زیاتول",
  "guide.switch.body":
    "هره کاټه جلا دفتر دی او خپل پېرودونکي او حسابونه لري. د کور پاڼې په سر کې د کاټې پر نوم ووهئ. بله کاټه وټاکئ یا د نوي دفتر لپاره «کاټه ورزیاته کړئ» ووهئ.",
  "guide.business": "بېلونه، نغدې، توکي او راپورونه",
  "guide.bill.title": "بېل جوړول",
  "guide.bill.body":
    "«ورځنی دفتر» پرانیزئ او «د بېلونو کتاب» وټاکئ. لاندې ښي اړخ ته «نوی بېل» ووهئ. توکي، مقدار او بیې ورزیاتې کړئ او ورکړل شوې پیسې ولیکئ. په کاټه ګولډ کې له زېرمې ټاکل شوي توکي د بېل د خوندي کولو پر وخت له زېرمې کمېږي. که پېرودونکی یوازې یوه برخه ورکوي، «حساب ټاکل» ووهئ او د پېرودونکي شخصي حساب وټاکئ. چې «بېل خوندي کول» ووهئ، پاتې پیسې یې په هماغه حساب کې ثبتېږي. بېل چاپولی شئ یا یې د PDF په بڼه لېږلی شئ.",
  "guide.cash.title": "د ورځې په پای کې نغدې شمېرل",
  "guide.cash.body":
    "«ورځنی دفتر» پرانیزئ او «د نغدو کتاب» وټاکئ. بیا ورځ او د پیسو ډول وټاکئ. «د پیل نغدې ثبت کړئ» ووهئ او د ورځې د پیل پیسې ولیکئ. د ورځې په اوږدو کې «نغدې راغلې» او «نغدې ووتلې» وکاروئ. د بېلونو نغدې په خپله حسابېږي. «نغدې وشمېرئ» ووهئ او د صندوق پیسې ولیکئ چې توپیر ووینئ. که «ورځنی دفتر» نه ښکاري، له مالک څخه د لاسرسي اجازه وغواړئ.",
  "guide.inventory.title": "د زېرمې کتل او د توکو زیاتول",
  "guide.inventory.body":
    "«د زېرمې بېلګه» وړیا وګورئ. د زېرمې پر ارزښت ووهئ چې د توکو ارزښت د پېر په بیه وګورئ. له کاټه ګولډ او د سمون له اجازې سره «توکی زیاتول» ووهئ او نوم، واحد او لومړنۍ اندازه ولیکئ. د توکي د کوډ لپاره بارکوډ سکین کولای شئ. که ورځني دفتر ته لاسرسی لرئ، د پېرود یا پلور ثبتولو لپاره توکی پرانیزئ. پېرودونکي ته د پلور یا د یوې برخې د پیسو اخیستلو لپاره نوی بېل جوړ کړئ.",
  "guide.dashboard.title": "د ډشبورډ راپورونه کتل",
  "guide.dashboard.body":
    "«ډشبورډ» پرانیزئ او د پلور او لګښتونو د پرتله کولو لپاره د پیسو ډول او موده وټاکئ. د پېرودونکو حسابونه د نن ورځې پاتې پیسې ښيي. د «دا کاټه» راپور وړیا دی. له کاټه ګولډ سره «ټولې کاټې» وټاکئ چې ټولیز حساب ووینئ.",
  "onboardingRestore.title": "بېرته ښه راغلاست",
  "onboardingRestore.checking": "ستاسې کاټې لټول کېږي",
  "onboardingRestore.checkingHint": "ستاسې په حساب کې خوندي شوي معلومات کتل کېږي.",
  "onboardingRestore.subtitleVaults": "ستاسې په حساب کې خوندي شوې کاټې: {count}",
  "onboardingRestore.restore.title": "له کلاوډ څخه بېرته راوړئ",
  "onboardingRestore.restore.bodyVaults":
    "خپل کسان، ثبتونه او کاټې دې ټیلیفون ته بېرته راوړئ.",
  "onboardingRestore.fresh.title": "له سره پیل وکړئ",
  "onboardingRestore.fresh.body": "نوې کاټه جوړه کړئ. ستاسې خوندي شوې کاټې په کلاوډ کې پاتې کېږي.",
  "onboardingRestore.fresh.confirmTitle": "له تشې کاټې پیل کوئ؟",
  "onboardingRestore.fresh.confirmBody":
    "ستاسې د کاټو شاتړ په کلاوډ کې خوندي پاتې کېږي، خو اوس به دې ټیلیفون ته بېرته را نه وړل شي. وروسته د بېرته راوستلو لپاره بیا ننوتلی شئ.",
  "onboardingRestore.restoring": "ستاسې کاټه بېرته راوړل کېږي…",
  "onboardingRestore.tryAgain": "بیا هڅه وکړئ",
  "onboardingRestore.startFresh": "له سره پیل وکړئ",
  "onboardingRestore.resumeTitle": "ستاسې کاټه لا په لاره ده",
  "onboardingRestore.resumeBody": "چې انټرنېټ وي، پخپله دوام کوي.",
  "onboardingRestore.errorTitle": "بېرته راوړل بریالي نه شول",
  "onboardingRestore.errorSessionExpired":
    "ستاسې د ننوتلو موده پای ته رسېدلې. د بېرته راوستلو لپاره بیا ننوځئ.",
  "onboardingRestore.signInAgain": "بیا ننوځئ",
  "onboardingRestore.errorTimeout": "انټرنېټ ډېر ورو و. له ښه انټرنېټ سره بیا هڅه وکړئ.",
  "onboardingRestore.errorGeneric": "ستونزه رامنځته شوه. بیا هڅه وکړئ.",
  "onboardingCalendar.title": "خپل کلیز غوره کړئ",
  "onboardingCalendar.subtitle":
    "هغه نېټې وکاروئ چې ورسره بلد یاست. وروسته یې د حساب په برخه کې بدلولی شئ.",
  "auth.email.signIn.title": "د برېښنالیک له لارې ننوځئ",
  "auth.email.signIn.subtitle": "د خپل Kaata حساب برېښنالیک یا کارن نوم او پټنوم وکاروئ.",
  "auth.email.identifier": "برېښنالیک یا کارن نوم",
  "auth.email.password": "پټنوم",
  "auth.email.signIn.submit": "ننوځئ",
  "auth.email.forgot": "پټنوم مو هېر شوی؟",
  "auth.email.toSignUp": "کارن حساب جوړ کړئ",
  "auth.email.toSignIn": "له مخکې کارن حساب لرئ؟ ننوځئ",
  "auth.email.signUp.title": "د Kaata کارن حساب جوړ کړئ",
  "auth.email.signUp.subtitle": "د پتې د تایید لپاره به یو 6 رقمي کوډ ستاسې برېښنالیک ته ولېږو.",
  "auth.email.email": "برېښنالیک",
  "auth.email.newPassword": "د Kaata پټنوم",
  "auth.email.newPassword.helper": "دا پټنوم یوازې د کاتا لپاره وکاروئ.",
  "auth.email.sendCode": "کوډ ولېږئ",
  "auth.email.gmail": "د Google له لارې دوام ورکړئ: پټنوم ته اړتیا نشته",
  "auth.email.providerHint": "د Google یا Apple له لارې مو حساب جوړ کړی؟ هماغه تڼۍ وکاروئ.",
  "auth.email.recovery.providerHint":
    "که مو له دې لارو یوه د حساب جوړولو لپاره کارولې وي، په هماغه لاره ننوځئ.",
  "auth.email.code.title": "خپل برېښنالیک وګورئ",
  "auth.email.code.sent":
    "{email} ته مو یو 6 رقمي کوډ ولېږه. که په دې پته له مخکې د Kaata حساب وي، په برېښنالیک کې د ننوتلو لارښوونه شته.",
  "auth.email.code.label": "6 رقمي کوډ",
  "auth.email.code.spam": "له یوې دقیقې وروسته هم څه نه دي راغلي؟ د سپم پوښۍ وګورئ.",
  "auth.email.code.resend": "نوی کوډ ولېږئ",
  "auth.email.code.resendIn": "له {time} وروسته نوی کوډ ولېږئ",
  "auth.email.code.resent": "نوی کوډ درلېږل کېږي.",
  "auth.email.code.changeEmail": "برېښنالیک بدل کړئ",
  "auth.email.code.passwordAgain": "د Kaata هغه پټنوم بیا ولیکئ چې غوره کړی مو و.",
  "auth.email.code.submit": "کارن حساب جوړ کړئ",
  "auth.email.forgot.title": "خپل پټنوم بیا وټاکئ",
  "auth.email.forgot.subtitle":
    "هغه برېښنالیک ولیکئ چې پرې ننوځئ. که د Kaata پټنوم ولري، د بیا ټاکلو لپاره به کوډ ورولېږو.",
  "auth.email.backToSignIn": "د ننوتلو پاڼې ته ورشئ",
  "auth.email.reset.title": "نوی پټنوم غوره کړئ",
  "auth.email.reset.sent":
    "که {email} د Kaata پټنوم ولري، یو 6 رقمي کوډ مو ورلېږلی دی. کوډ او نوی پټنوم ولیکئ.",
  "auth.email.reset.newPassword": "نوی پټنوم",
  "auth.email.reset.submit": "خوندي کړئ او ننوځئ",
  "auth.email.required": "د خپل برېښنالیک پته ولیکئ.",
  "auth.email.identifierRequired": "خپل برېښنالیک یا کارن نوم ولیکئ.",
  "auth.email.passwordRequired": "خپل پټنوم ولیکئ.",
  "auth.email.codeRequired": "په برېښنالیک کې راغلی 6 رقمي کوډ ولیکئ.",
  "auth.password.show": "پټنوم وښایئ",
  "auth.password.hide": "پټنوم پټ کړئ",
  "auth.error.email.format": "د برېښنالیک سمه پته ولیکئ، لکه name@example.com.",
  "auth.error.email.relay": "د Apple پټه منځګړې پته دلته نه شي کارېدلی. د خپل برېښنالیک پته ولیکئ.",
  "auth.error.email.disposable":
    "لنډمهاله برېښنالیک پتې نه شي کارېدلی. داسې پته ولیکئ چې تل یې کاروئ.",
  "auth.error.email.required": "د ننوتلو لپاره د برېښنالیک پته ولیکئ.",
  "auth.error.email.inUse": "د Kaata بل حساب دا برېښنالیک کاروي. بله پته ولیکئ.",
  "auth.error.password.too_short": "لږ تر لږه 8 توري، شمېرې یا نښې ولیکئ.",
  "auth.error.password.too_long": "128 یا لږ توري وکاروئ.",
  "auth.error.password.whitespace": "د پټنوم له پیل یا پای څخه تشه لرې کړئ.",
  "auth.error.password.digits": "یوه کلمه ورزیاته کړئ یا لږ تر لږه 12 شمېرې ولیکئ.",
  "auth.error.password.common": "دا پټنوم ډېر عام دی. څو بې‌اړیکې کلمې وکاروئ.",
  "auth.error.password.personal": "خپل برېښنالیک، کارن نوم یا د ټیلیفون شمېره په پټنوم کې مه لیکئ.",
  "auth.error.password.pattern": "تکراري توري او د 123456 په څېر پرله‌پسې شمېرې مه کاروئ.",
  "auth.error.password.weak": "پیاوړی پټنوم غوره کړئ.",
  "auth.error.code.invalid":
    "دا کوډ سم نه دی یا یې وخت تېر شوی. تر ټولو نوی برېښنالیک وکاروئ یا نوی کوډ ولېږئ.",
  "auth.error.accountExists": "په دې برېښنالیک له مخکې د Kaata حساب شته. خپل حساب ته ننوځئ.",
  "auth.error.invalidCredentials": "برېښنالیک، کارن نوم یا پټنوم سم نه دی.",
  "auth.error.wrongPassword": "ستاسې اوسنی پټنوم سم نه دی.",
  "auth.error.noPassword": "دا حساب لا د Kaata پټنوم نه لري.",
  "auth.error.passwordExists": "دا حساب له مخکې د Kaata پټنوم لري.",
  "auth.error.username.format":
    "له 3 تر 30 کوچني لاتین توري، شمېرې، _ یا . وکاروئ او په توري یې پیل کړئ.",
  "auth.error.username.reserved": "دا کارن نوم نه شي کارېدلی. بل غوره کړئ.",
  "auth.error.username.taken": "دا کارن نوم بل چا اخیستی. بل غوره کړئ.",
  "auth.error.name.invalid": "ستاسې نوم باید له 2 تر 60 توري ولري.",
  "auth.error.name.provider": "ستاسې نوم له Google یا Apple څخه اخیستل شوی.",
  "auth.error.tooManyAttempts": "هڅې ډېرې شوې. څو دقیقې تم شئ، بیا هڅه وکړئ.",
  "auth.error.tooManyAttempts.wait": "هڅې ډېرې شوې. له {time} وروسته بیا هڅه وکړئ.",
  "auth.error.tooManyEmails": "د دې برېښنالیک لپاره غوښتنې ډېرې شوې. لږ تم شئ، بیا هڅه وکړئ.",
  "auth.error.tooManyEmails.wait":
    "د دې برېښنالیک لپاره غوښتنې ډېرې شوې. له {time} وروسته بیا هڅه وکړئ.",
  "auth.error.rateLimited": "هڅې ډېرې شوې. څو دقیقې تم شئ، بیا هڅه وکړئ.",
  "auth.error.rateLimited.wait": "هڅې ډېرې شوې. له {time} وروسته بیا هڅه وکړئ.",
  "auth.error.emailUnavailable":
    "اوس د برېښنالیک کوډونه نه شي لېږل کېدای. Google یا Apple وکاروئ، یا وروسته بیا هڅه وکړئ.",
  "auth.error.busy": "Kaata بوخت دی. لږ وروسته بیا هڅه وکړئ.",
  "auth.error.accountDisabled": "دا حساب غیرفعال شوی دی.",
  "auth.error.accountDeletionExpired":
    "د بېرته راوستلو 30 ورځنۍ موده پای ته رسېدلې. دا حساب د تل لپاره ړنګېږي.",
  "auth.error.sessionExpired": "له حسابه وتلي یاست. بیا ننوځئ او بیا هڅه وکړئ.",
  "auth.error.emailFixed": "ستاسې پټنوم باید ستاسې د حساب له برېښنالیک پتې سره تړلی وي.",
  "auth.error.providerSessionRequired": "د پټنوم د لرې کولو لپاره د Google یا Apple له لارې ننوځئ.",
  "auth.error.tokenExpired": "ننوتلو ډېر وخت واخیست. بیا ننوځئ.",
  "auth.error.secureConnection":
    "ستاسې ټیلیفون له کاټې سره خوندي اړیکه ټینګه نه کړای شوه. د ټیلیفون نېټه او وخت وګورئ. که ستونزه دوام وکړي، له ملاتړ سره اړیکه ونیسئ. ستاسې خوندي شوي حسابونه لا هم په همدې ټیلیفون کې دي.",
  "auth.error.networkConnection":
    "له کاټې سره اړیکه ټینګه نه شوه. له وای‌فای څخه د سیم‌کارت انټرنېټ ته، یا برعکس، واوړئ او بیا هڅه وکړئ. ستاسې خوندي شوي حسابونه لا هم په همدې ټیلیفون کې دي.",
  "auth.error.privateDns":
    "ستاسې ټیلیفون د شخصي DNS د کارولو پر مهال کاټه ونه موندله. د شخصي DNS امستنې وګورئ یا بله شبکه وازمویئ. ستاسې خوندي شوي حسابونه لا هم په همدې ټیلیفون کې دي.",
  "auth.error.vpnConnection":
    "ستاسې ټیلیفون د VPN د نښلېدو پر مهال کاټه ونه موندله. د VPN اړیکه وګورئ یا بله شبکه وازمویئ. ستاسې خوندي شوي حسابونه لا هم په همدې ټیلیفون کې دي.",
  "auth.error.networkAccess":
    "دا شبکه له کاټې سره وصل نه شوه. که وای‌فای ننوتلو ته اړتیا لري، لومړی ننوځئ، یا د سیم‌کارت انټرنېټ وازمویئ. ستاسې خوندي شوي حسابونه لا هم په همدې ټیلیفون کې دي.",
  "auth.error.googleNetwork":
    "ګوګل د ننوتلو لپاره وصل نه شو. بله شبکه وازمویئ یا «په برېښنالیک دوام» وټاکئ.",
  "auth.error.appleUnavailable":
    "د Apple له لارې ننوتل اوس شوني نه دي. مهرباني وکړئ د ننوتلو بله لاره وټاکئ.",
  "auth.wait.seconds": "{n} ثانیې",
  "auth.wait.minute": "1 دقیقه",
  "auth.wait.minutes": "{n} دقیقې",
  "auth.wait.hour": "1 ساعت",
  "auth.wait.hours": "{n} ساعته",
  "auth.error.recoveryUnavailable":
    "حساب ته ننوتلي یاست، خو ستاسو کاټې بېرته راوګرځول نه شوې. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "accountPassword.title.set": "پټنوم وټاکئ",
  "accountPassword.title.change": "پټنوم بدل کړئ",
  "accountPassword.set.body":
    "خپل برېښنالیک تایید کړئ او د کاټې پټنوم وټاکئ، څو د ننوتلو بله لار هم ولرئ.",
  "accountPassword.set.relayNote":
    "تاسو په اپل کې خپل برېښنالیک پټ کړی دی. داسې برېښنالیک پته ولیکئ چې لاسرسی ورته لرئ.",
  "accountPassword.set.codeSent": "موږ {email} ته ۶ رقمي کوډ ولېږه. له خپل نوي پټنوم سره یې ولیکئ.",
  "accountPassword.set.submit": "پټنوم وټاکئ",
  "accountPassword.set.done": "اوس په {email} هم ننوتلی شئ.",
  "accountPassword.change.current": "اوسنی پټنوم",
  "accountPassword.change.body": "ستاسو نور ټیلیفونونه او براوزرونه له حسابه وځي.",
  "accountPassword.change.submit": "پټنوم بدل کړئ",
  "accountPassword.change.done": "پټنوم بدل شو. نورې وسیلې له حسابه ووتلې.",
  "accountPassword.loadFailed": "ستاسو حساب راوړل نه شو. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "accountPassword.set.fixedEmail": "موږ به {email} ته ۶ رقمي کوډ ولېږو.",
  "accountPassword.remove.title": "خپل پټنوم لرې کوئ؟",
  "accountPassword.remove.body":
    "له دې وروسته یوازې په ګوګل یا اپل ننوځئ. کوم ټیلیفونونه او براوزرونه چې په پټنوم ننوتلي دي، له حسابه وځي.",
  "accountPassword.remove.cta": "پټنوم لرې کړئ",
  "accountPassword.remove.done": "پټنوم لرې شو",
  "accountUsername.title": "کارن‌نوم",
  "accountUsername.body":
    "کله چې «خلک مې ومومي» فعال وي، خلک مو په کارن‌نوم موندلی شي. که پټنوم لرئ، په کارن‌نوم او پټنوم هم ننوتلی شئ.",
  "accountUsername.rules":
    "له ۳ تر ۳۰ تورو: د انګلیسي واړه توري، شمېرې، _ او .؛ په توري دې پیل شي.",
  "accountUsername.save": "کارن‌نوم خوندي کړئ",
  "accountUsername.remove": "کارن‌نوم لرې کړئ",
  "accountUsername.saved": "کارن‌نوم خوندي شو",
  "accountUsername.removed": "کارن‌نوم لرې شو",
  "security.title": "امنیت",
  "security.hint": "د ننوتلو لارې، پټنوم او وسیلې",
  "security.methods": "د ننوتلو لارې",
  "security.methodsHelp": "ګوګل او اپل ونښلوئ، څو په هر یوه همدې حساب ته ننوځئ.",
  "security.connect": "نښلول",
  "security.connected": "نښلول شوی",
  "security.notConnected": "نه دی نښلول شوی",
  "security.disconnect": "بېلول",
  "security.inUseHere": "دلته په همدې ننوتلي یاست. د بېلولو لپاره یې لومړی په بله لار ننوځئ.",
  "security.isConnected": "{provider} ونښلول شو",
  "security.isDisconnected": "{provider} بېل شو",
  "security.askDisconnect": "{provider} بېل کړئ؟",
  "security.askDisconnectBody":
    "د {provider} په دې حساب به نور ننوتلی نه شئ. کوم ټیلیفونونه او براوزرونه چې پرې ننوتلي دي، له حسابه وځي.",
  "security.askDisconnectSameEmail":
    "کوم ټیلیفونونه او براوزرونه چې پرې ننوتلي دي، له حسابه وځي. خو {email} د دې حساب د ننوتلو د بلې لارې پته هم ده، نو څوک چې د {provider} هغه حساب لري، بیا هم ننوتلی شي. که غواړئ چې څوک ننوتلی نه شي، د {provider} د هماغه حساب پټنوم بدل کړئ.",
  "security.identityInUse":
    "د {provider} دا حساب له مخکې د کاټې بل حساب پرانیزي. پرې ننوځئ چې وګورئ څه پکې دي. که غواړئ دواړه یو حساب شي، په واټساپ کې راته ولیکئ.",
  "security.providerConnected": "د {provider} بل حساب نښلول شوی دی. لومړی هغه بېل کړئ.",
  "security.notConfirmed": "{provider} دا تایید نه کړه. بیا هڅه وکړئ.",
  "security.googleFailed": "ګوګل پرانیستل نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "security.playServices":
    "ګوګل په دې ټیلیفون کې نه پرانیستل کېږي. Google Play Services په Play Store کې نوې کړئ او بیا هڅه وکړئ.",
  "security.passwordHelp": "په {email} او خپل پټنوم ننوتلی شئ.",
  "security.passwordHelpUsername": "په {email} یا خپل کارن‌نوم او پټنوم ننوتلی شئ.",
  "security.noPassword":
    "پټنوم وټاکئ، څو په برېښنالیک یا کارن‌نوم هم ننوتلی شئ، لکه په داسې ټیلیفون کې چې ګوګل نه لري.",
  "security.setPassword": "پټنوم وټاکئ",
  "security.removeHow": "د پټنوم د لرې کولو لپاره لومړی په ګوګل یا اپل ننوځئ.",
  "security.forgotPassword":
    "که مو هېر شوی وي، له حسابه ووځئ او «پټنوم مو هېر شوی؟» وټاکئ. کوډ {email} ته درځي، نو لومړی ډاډه شئ چې هغه برېښنالیک پرانیستلی شئ.",
  "security.twoStep": "دوه پړاویز تایید",
  "security.on": "چالان",
  "security.twoStepOff":
    "له دې سره د ننوتلو لپاره ستاسو د ټیلیفون له یوه اپ څخه کوډ هم پکار دی. که څوک مو پټنوم هم زده کړي، بیا هم ننوتلی نه شي.",
  "security.twoStepOn": "د ننوتلو لپاره د هویت د تایید له اپ څخه کوډ هم پکار دی.",
  "security.oldPhones":
    "په کوم ټیلیفون کې چې کاټه ۳.۱.۱ یا زړه نسخه وي، تر څو چې دوه پړاویز تایید چالان وي، حساب ته نه شي ننوتلی. لومړی کاټه په هغه ټیلیفون کې نوې کړئ.",
  "security.newPhone":
    "نوی ټیلیفون مو اخیستی؟ دا بند او بیا چالان کړئ، څو کاټه د هماغه ټیلیفون د هویت د تایید اپ ته ورزیاته کړئ.",
  "security.codesLeft": "د بیا رغونې {n} کوډونه پاتې دي",
  "security.oneCodeLeft": "د بیا رغونې ۱ کوډ پاتې دی",
  "security.noCodesLeft":
    "د بیا رغونې هېڅ کوډ نه دی پاتې. له حسابه تر وتلو مخکې نوي کوډونه جوړ کړئ، څو که ټیلیفون مو ورک شي ننوتلی شئ.",
  "security.turnOn": "چالان کړئ",
  "security.turnOff": "بند کړئ",
  "security.turnedOn": "دوه پړاویز تایید چالان شو",
  "security.turnedOff": "دوه پړاویز تایید بند شو",
  "security.newCodes": "د بیا رغونې نوي کوډونه",
  "security.askNewCodes": "د بیا رغونې نوي کوډونه جوړ کړئ؟",
  "security.askNewCodesBody": "پخواني کوډونه مو نور کار نه کوي.",
  "security.makeCodes": "نوي کوډونه جوړ کړئ",
  "security.unsureCodes":
    "معلومه نه شوه چې نوي کوډونه جوړ شول که نه. ښايي پخواني کوډونه نور کار ونه کړي، نو له دې پاڼې تر وتلو مخکې نوي کوډونه جوړ کړئ.",
  "security.askTurnOff": "دوه پړاویز تایید بند کړئ؟",
  "security.askTurnOffBody":
    "د ننوتلو لپاره به نور کوډ نه پوښتل کېږي او د بیا رغونې کوډونه هم کار نه کوي.",
  "security.installApp": "د هویت د تایید یو اپ نصب کړئ، لکه Google Authenticator.",
  "security.openApp": "کاټه ورزیاته کړئ.",
  "security.openAppLink": "د هویت د تایید اپ پرانیزئ",
  "security.noAuthenticatorApp": "د هویت د تایید هېڅ اپ خلاص نه شو. کیلي په خپل اپ کې ولیکئ.",
  "security.typeKey": "یا دا کیلي په اپ کې ولیکئ:",
  "security.keyInApp":
    "که کاټه ستاسو د هویت د تایید په اپ کې وي، هغه کوډ ولیکئ چې ښیي یې. که نه، له سره پیل کړئ.",
  "security.startSetupAgain": "له سره پیل کړئ",
  "security.firstCode": "هغه ۶ رقمي کوډ ولیکئ چې اپ یې ښیي.",
  "security.setupOver": "د دې کار وخت پای ته ورسېد. له سره یې پیل کړئ.",
  "security.saveCodes": "د بیا رغونې کوډونه وساتئ",
  "security.saveCodesBody":
    "که دا ټیلیفون ورک شي، له دې کوډونو په هر یوه یو ځل ننوتلی شئ. پر کاغذ یې ولیکئ، یا یې له دې ټیلیفون پرته بل ځای وساتئ. بیا نه ښودل کېږي.",
  "security.codesHeld": "لومړی خپل کوډونه وساتئ، بیا «ومې ساتل» ووهئ.",
  "security.codesFile": "د کاټې د بیا رغونې کوډونه",
  "security.codesFileHelp":
    "کاټې ته ننوځئ او «د بیا رغونې کوډ لیکم» وټاکئ. هر کوډ یوازې یو ځل کار کوي.",
  "security.done": "ومې ساتل",
  "security.copy": "کاپي",
  "security.copied": "کاپي شو",
  "security.confirm": "تایید کړئ چې دا تاسو یاست",
  "security.confirmPassword": "د دې بدلون لپاره خپل پټنوم ولیکئ.",
  "security.confirmEmail": "{email} ته به یو ۶ رقمي کوډ ولېږو.",
  "security.confirmAuthenticator": "دوه پړاویز تایید چالان دی، نو د دې بدلون لپاره کوډ پکار دی.",
  "security.confirmNow": "تایید",
  "security.codeSent": "هغه کوډ ولیکئ چې {email} ته مو لېږلی.",
  "security.usePassword": "په پټنوم یې تاییدوم",
  "security.useEmail": "کوډ مې برېښنالیک ته ولېږئ",
  "security.signInAgain": "له حسابه ووځئ، بیا ننوځئ او دا بدلون په لومړیو ۱۰ دقیقو کې وکړئ.",
  "security.outdated": "دا پاڼه زړه وه او اوس تازه شوه. که لا هم پکار وي، بیا هڅه وکړئ.",
  "security.unsure": "معلومه نه شوه چې دا کار وشو که نه. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "security.unsureEnable":
    "ښايي دوه پړاویز تایید چالان شوی وي. تر وتلو مخکې بیا «چالان کړئ» ووهئ چې د بیا رغونې کوډونه وساتئ.",
  "security.unsurePassword":
    "معلومه نه شوه چې پټنوم خوندي شو که نه. بې له دې چې څه بدل کړئ، تڼۍ بیا ووهئ.",
  "security.unsureMail": "ښايي کوډ په لاره کې وي. خپل برېښنالیک وګورئ یا بل کوډ وغواړئ.",
  "security.unavailable": "دا کار اوس ممکن نه دی. لږ وروسته بیا هڅه وکړئ.",
  "security.secondStep": "خپل کوډ ولیکئ",
  "security.secondStepBody": "د دې حساب لپاره دوه پړاویز تایید چالان دی.",
  "security.appCode": "د هویت د تایید د اپ کوډ",
  "security.appCodeHelp": "اپ پرانیزئ او هغه ۶ رقمونه ولیکئ چې د کاټې لپاره یې ښیي.",
  "security.recoveryCode": "د بیا رغونې کوډ",
  "security.recoveryCodeHelp": "له هغو کوډونو یو ولیکئ چې ساتلي مو دي. هر یو یوازې یو ځل کار کوي.",
  "security.useRecovery": "د بیا رغونې کوډ لیکم",
  "security.useApp": "د اپ کوډ لیکم",
  "security.wrongCode":
    "دا کوډ سم نه دی یا مخکې کارېدلی دی. راتلونکی کوډ ولیکئ. که د اپ هېڅ کوډ کار نه کوي، د خپل ټیلیفون نېټه او وخت اتومات کړئ.",
  "security.startAgain": "دا ننوتل نور اعتبار نه لري. بیا ننوځئ.",
  "security.signedOutElsewhere": "دا ټیلیفون ستاسو له حسابه وتلی دی. د همغږۍ لپاره بیا ننوځئ.",
  "security.sessions.title": "فعالې وسیلې",
  "security.sessions.help":
    "هغه براوزرونه او ټیلیفونونه چې ستاسو حساب ته ننوتلي دي. کومه وسیله چې نه پېژنئ، له حسابه یې وباسئ.",
  "security.sessions.activeNow": "همدا اوس فعاله",
  "security.sessions.app": "د کاټې اپ",
  "security.sessions.signOut": "وتل",
  "security.sessions.others": "له نورو ټولو وسیلو وتل",
  "security.sessions.ask": "«{name}» له حسابه وباسئ؟",
  "security.sessions.askBrowser": "ستاسو د کاټو د پرانیستلو لپاره باید بیا حساب ته ننوځي.",
  "security.sessions.askPhone":
    "کوم ثبتونه چې په هغه ټیلیفون کې دي هلته پاتې کېږي، خو تر هغو نه همغږي کېږي چې څوک بیا حساب ته ننوځي.",
  "security.sessions.askOthers": "له نورو ټولو وسیلو ووځئ؟",
  "security.sessions.askOthersBody":
    "نور ټول براوزرونه او ټیلیفونونه له حسابه وځي. کوم ثبتونه چې په ټیلیفونونو کې دي هلته پاتې کېږي، خو تر بیا ننوتلو پورې نه همغږي کېږي.",
  "security.sessions.signedOut": "«{name}» له حسابه ووتله.",
  "security.sessions.othersSignedOut": "نورې ټولې وسیلې له حسابه ووتلې.",
  "security.sessions.in": "{browser} په {system} کې",
  "security.sessions.browserIn": "براوزر په {system} کې",
  "security.sessions.browsers": "نور براوزرونه ({n})",
  "security.sessions.browsersHelp":
    "زاړه ننوتل چې یو له بله نه بېلېږي. هر یو له وروستي کارېدو ۳۰ ورځې وروسته پخپله پای ته رسېږي.",
  "security.sessions.android": "انډرایډ ټیلیفون",
  "security.sessions.ios": "آیفون یا آیپېډ",
  "provider.google": "ګوګل",
  "provider.apple": "اپل",
  "provider.email": "برېښنالیک",
  "accountId.label": "د حساب کوډ",
  "accountId.help":
    "دا کوډ ستاسو دی او هېڅکله نه بدلېږي. کله چې له موږ مرسته غواړئ، دا کوډ راکړئ. که «خلک مې ومومي» فعال وي، خلک مو په دې کوډ هم موندلی شي.",
  "auth.redirect.title": "د دوام لپاره ننوځئ",
  "auth.redirect.subtitle": "خپل کاټه حساب وکاروئ. پخوانۍ کاټې به مو په خپله بېرته راوګرځي.",
  "account.differentAccount.title": "په دې ټیلیفون کې بل کارن حساب شته",
  "account.differentAccount.body":
    "دا ټیلیفون له {oldEmail} سره تړلی دی. تاسې {newEmail} ته ننوځئ. څه کول غواړئ؟",
  "account.differentAccount.keep": "حساب بدل کړئ، زما معلومات وساتئ",
  "account.differentAccount.wipe": "حساب بدل کړئ، له سره پیل وکړئ",
  "account.differentAccount.cancel": "لغوه کړئ",
  "preferences.title": "غوراوي",
  "preferences.currency.section": "اسعار",
  "preferences.currency.defaultHint":
    "د نویو کاټو لپاره کارېږي. هره کاټه یې په جلا توګه بدلولی شي.",
  "preferences.region.section": "سیمه",
  "preferences.country.label": "له مخکې ټاکل شوی هېواد",
  "preferences.country.hint":
    "د نویو اړیکو د هېواد ټاکنه له دې ځایه پیلېږي. شته ټیلیفون شمېرې نه بدلوي.",
  "preferences.country.changed": "له مخکې ټاکل شوی هېواد بدل شو.",
  "preferences.appearance.section": "بڼه",
  "preferences.appearance.theme": "رنګیزه بڼه",
  "preferences.appearance.themeHint": "روښانه، تیاره، یا د سیستم له مخې.",
  "preferences.notifications.section": "خبرتیاوې",
  "preferences.notifications.reminders": "یادونې",
  "preferences.notifications.remindersHint": "د ناتادیه شویو پیسو په اړه خبرتیا ترلاسه کړئ.",
  "preferences.comingSoon": "ژر راځي",
  "preferences.diagnostics.section": "د ستونزو موندنه",
  "preferences.diagnostics.row": "د اپ حالت",
  "preferences.diagnostics.rowHint":
    "د حافظې او ناڅاپي بندېدو معلومات. که درڅخه وغوښتل شي، د پردې انځور واخلئ.",
  "settings.saved": "خوندي شول",
  "settings.language.label": "ژبه",
  "settings.appLock.label": "د اپ قلف",
  "settings.appLock.checking": "د ګوتې نښې او د مخ پېژندنې ملاتړ کتل کېږي…",
  "settings.appLock.hintOff": "کاتا ته د ننوتلو لپاره د ګوتې نښه یا د مخ پېژندنه فعاله کړئ.",
  "settings.appLock.hintOn": "هر ځل چې کاتا پرانیزئ یا بېرته ورته راشئ، قلف یې خلاص کړئ.",
  "settings.appLock.fallbackHint": "د ټیلیفون پټ کوډ هم د قلف خلاصولو لپاره کارولی شئ.",
  "settings.appLock.legacyHint":
    "قلف د ګوتې په نښه خلاصېږي. که د ګوتې نښه کار ونه کړي، د ټیلیفون په امنیتي تنظیماتو کې د خپل پټ کوډ په وسیله د ګوتې نښه ورزیاته کړئ.",
  "settings.appLock.androidPrivacyHint": "کله چې د کاتا قلف خلاص وي، د پردې انځور اخیستلای شئ.",
  "settings.appLock.capability.unknown": "د ګوتې نښې او د مخ پېژندنې ملاتړ کتل کېږي…",
  "settings.appLock.capability.no_hardware":
    "دا ټیلیفون د ګوتې نښې یا د مخ پېژندنې مناسب حسګر نه لري.",
  "settings.appLock.capability.not_enrolled":
    "لومړی د ټیلیفون په تنظیماتو کې د ګوتې نښه یا د مخ پېژندنه فعاله کړئ.",
  "settings.appLock.capability.weak":
    "لومړی د ټیلیفون په تنظیماتو کې د ګوتې نښه یا د مخ خوندي پېژندنه فعاله کړئ.",
  "settings.appLock.capability.unavailable":
    "د ګوتې نښه یا د مخ پېژندنه اوس د کارولو وړ نه ده. بیا هڅه وکړئ.",
  "settings.appLock.openSettings": "د ټیلیفون تنظیمات پرانیزئ",
  "settings.appLock.openSettingsFailed":
    "د ټیلیفون تنظیمات پرانیستل نه شول. د ګوتې نښې یا د مخ پېژندنې د فعالولو لپاره یې په خپله پرانیزئ.",
  "settings.appLock.error.storage": "کاتا د اپ د قلف تنظیم ته لاسرسی ونه موند.",
  "settings.appLock.error.unavailable": "اوس هویت نه شي تاییدېدای. بیا هڅه وکړئ.",
  "settings.appLock.error.not_enrolled":
    "لومړی د ټیلیفون په تنظیماتو کې د ګوتې نښه یا د مخ پېژندنه فعاله کړئ.",
  "settings.appLock.error.weak":
    "د اپ د قلف د فعالولو لپاره د ګوتې نښه یا د مخ خوندي پېژندنه اړینه ده.",
  "settings.appLock.error.authentication": "ستاسو هویت تایید نه شو. بیا هڅه وکړئ.",
  "settings.appLock.error.lockout":
    "د ګوتې نښه یا د مخ پېژندنه لنډمهاله بنده ده. د ټیلیفون په پټ کوډ بیا هڅه وکړئ.",
  "settings.appLock.error.legacyLockout":
    "د ګوتې نښه لنډمهاله بنده ده. د ټیلیفون امنیتي تنظیمات وګورئ او بیا هڅه وکړئ.",
  "appLock.auth.enable": "د کاتا د قلف د فعالولو لپاره خپل هویت تایید کړئ",
  "appLock.auth.disable": "د کاتا د قلف د بندولو لپاره خپل هویت تایید کړئ",
  "appLock.auth.unlock": "د کاتا قلف خلاص کړئ",
  "appLock.auth.passcode": "د ټیلیفون پټ کوډ وکاروئ",
  "appLock.title": "کاتا قلف ده",
  "appLock.protected": "په دې ټیلیفون کې قلف ده",
  "appLock.reassurance": "تر څو یې قلف خلاص نه کړئ، ستاسو کاتا پټه پاتې کېږي.",
  "appLock.subtitle": "د دوام لپاره د ګوتې نښه، د مخ پېژندنه یا د ټیلیفون پټ کوډ وکاروئ.",
  "appLock.biometricOnlySubtitle": "د دوام لپاره د ګوتې نښه وکاروئ.",
  "appLock.legacyRecovery":
    "که د ګوتې نښه کار ونه کړي، د ټیلیفون په امنیتي تنظیماتو کې د خپل پټ کوډ په وسیله د ګوتې نښه ورزیاته کړئ.",
  "appLock.openSecuritySettings": "امنیتي تنظیمات پرانیزئ",
  "appLock.unlock": "قلف خلاص کړئ",
  "appLock.unlocking": "قلف خلاصېږي…",
  "appLock.checkFailed": "د خپل ټیلیفون قلف خلاص کړئ او بیا هڅه وکړئ.",
  "appLock.retry": "بیا هڅه وکړئ",
  "appLock.privacyTitle": "کاتا",
  "settings.language.option.system": "د ټیلیفون ټاکل شوې ژبه",
  "settings.language.option.en": "English",
  "settings.language.option.fa": "دری",
  "settings.language.changed": "ژبه بدله شوه.",
  "settings.calendar.label": "کلیز",
  "settings.calendar.option.auto": "په خپله",
  "settings.calendar.option.gregorian": "میلادي",
  "settings.calendar.option.jalali": "هجري لمریز",
  "settings.calendar.option.qamari": "هجري قمري",
  "settings.calendar.hint.qamari":
    "دا کلیز د محاسبې له مخې دی. که ستاسو د سپوږمۍ له لیدلو سره توپیر ولري، په حساب کې یې سم کړئ.",
  "settings.qamariOffset.label": "قمري نېټه سمه کړئ",
  "settings.qamariOffset.hint": "کله چې نېټه ستاسو د سپوږمۍ له لیدلو سره یوه ورځ توپیر ولري",
  "settings.qamariOffset.none": "بدلون نشته",
  "settings.qamariOffset.later1": "۱ ورځ وروسته",
  "settings.qamariOffset.later2": "۲ ورځې وروسته",
  "settings.qamariOffset.earlier1": "۱ ورځ مخکې",
  "settings.qamariOffset.earlier2": "۲ ورځې مخکې",
  "settings.qamariOffset.changed": "قمري نېټې سمې شوې",
  "settings.calendar.hint.auto": "ستاسو د ژبې له مخې ټاکل کېږي",
  "settings.calendar.changed": "کلیز بدل شو.",
  "settings.entryActionLabels.title": "د ثبت تڼیو متن",
  "settings.entryActionLabels.description":
    "لومړۍ تڼۍ ↓ چې پېرودونکي پیسې درکړې. دویمه تڼۍ ↑ چې پېرودونکي له تاسو پیسې واخیستې.",
  "settings.entryActionLabels.default": "اصلي",
  "settings.entryActionLabels.preview": "مخکتنه",
  "settings.entryActionLabels.saveFailed": "د تڼیو متن خوندي نه شو. بیا هڅه وکړئ.",
  "settings.messageLang.label": "د پیغام ژبه",
  "settings.messageLang.hint": "د بلونو، یادونو او بلنو لپاره.",
  "settings.messageLang.option.auto": "د اپ ژبه",
  "settings.messageLang.option.ask": "هر ځل پوښتنه وکړئ",
  "settings.messageLang.changed": "د پیغام ژبه بدله شوه.",
  "vaultSettings.billCustomers.label": "د هر پېرودونکي ژبه",
  "vaultSettings.billCustomers.hint":
    "د هر پېرودونکي د بلونو او واټساپ یادونو لپاره جلا ژبه وټاکئ.",
  "vaultSettings.billCustomers.default": "د کاټې اصلي ټاکنه",
  "vaultSettings.billCustomers.saved": "د پېرودونکي د بل ژبه بدله شوه.",
  "vaultSettings.billCustomers.changed": "پېرودونکی یا یې ژبه بدله شوې ده. نوی لېست وګورئ.",
  "vaultSettings.billCustomers.failed": "د پېرودونکو ژبې پورته نه شوې.",
  "settings.currency.label": "ټاکل شوې پیسه",
  "settings.currency.hint":
    "دا یوازې د مبلغونو د ښودلو د پیسې نوم بدلوي. پخواني ثبتونه بلې پیسې ته نه اړوي.",
  "settings.currency.changed": "پیسه بدله شوه.",
  "country.title": "هېواد وټاکئ",
  "currency.title": "د پیسو واحد وټاکئ",
  "currency.others": "نورې پولي واحدونه",
  "currency.search": "په نوم، کوډ یا نښه یې ولټوئ",
  "currency.noMatch": "د پیسو واحد ونه موندل شو.",
  "currency.precisionHint": "کاتا اوس د دې پیسو واحد لپاره تر ۲ اعشاري ځایونو پورې ملاتړ کوي.",
  "country.search": "په نوم یا کوډ یې ولټوئ",
  "country.noMatch": "پایله ونه موندل شوه.",
  "updatePrompt.title": "تازه کول اړین دي",
  "updatePrompt.body":
    "ستاسو د کاټې نسخه د دوام لپاره ډېره پخوانۍ ده. د اپ د کارولو لپاره تر ټولو نوې نسخه نصب کړئ.",
  "updatePrompt.install": "v{version} نصب کړئ",
  "updatePrompt.installGeneric": "نوې نسخه نصب کړئ",
  "updatePrompt.openFailed": "د ښکته کولو لینک پرانیستل نه شو. kaata.af/download ته ورشئ.",
  "updateBanner.title": "نوې نسخه شته · v{version}",
  "updateBanner.cta": "تازه کړئ",
  "updateBanner.learnMore": "نور معلومات",
  "updateBanner.dismiss": "بند کړئ",
  "sponsorBanner.sponsored": "سوداګریز اعلان",
  "sponsorBanner.watch": "ویډیو وګورئ",
  "sponsorBanner.visit": "وېب‌پاڼه وګورئ",
  "sponsorBanner.chat": "په واټس‌اپ کې خبرې وکړئ",
  "sponsorBanner.gold": "وړیا کاټه او کاټه ګولډ پرتله کړئ",
  "sponsorBanner.mute": "د ویډیو غږ بند کړئ",
  "sponsorBanner.unmute": "غږ چالان کړئ",
  "sponsorBanner.videoFailed": "ویډیو ونه غږېده.",
  "sponsorBanner.openFailed": "د اعلان لینک پرانیستل نه شو.",
  "sponsorBanner.promote": "خپل کاروبار اعلانول غواړئ؟",
  "sponsorBanner.formHint": "د اعلان وړاندیز فورمه پرانیزئ.",
  "promotion.title": "خپل کاروبار اعلان کړئ",
  "promotion.intro":
    "ووایئ چې څه اعلانول غواړئ او څومره پیسې وړاندیز کوئ. ستاسو وړاندیز به وګورو او اړیکه به درسره ونیسو.",
  "promotion.proposal": "څه اعلانول غواړئ؟",
  "promotion.proposalHint":
    "د خپل کاروبار، توکي یا خدمت او هغه اعلان په اړه ولیکئ چې په پام کې مو دی.",
  "promotion.budget": "ستاسو د بیې وړاندیز",
  "promotion.budgetHint": "مبلغ، اسعار او خپل شرطونه په خپلو ټکو ولیکئ.",
  "promotion.duration": "موده",
  "promotion.durationHint": "د بېلګې په توګه، دوه اونۍ",
  "promotion.contactNotice":
    "ستاسو د پروفایل خوندي معلومات به له وړاندیز سره یوځای کړو، چې هغه وګورو او اړیکه درسره ونیسو.",
  "promotion.submit": "وړاندیز واستوئ",
  "promotion.retry": "بیا یې واستوئ",
  "promotion.pending":
    "ستاسو وړاندیز په دې ټیلیفون کې خوندي دی. بیا هڅه وکړئ چې ترلاسه کېدل یې وکتل شي.",
  "promotion.saved": "مسوده په دې ټیلیفون کې خوندي شوه.",
  "promotion.received": "وړاندیز ترلاسه شو",
  "promotion.receipt": "وړاندیز #{id}",
  "promotion.receivedBody":
    "ستاسو وړاندیز په کاتا کې خوندي شو. هغه به وګورو او د پروفایل د خوندي معلوماتو له لارې به اړیکه درسره ونیسو.",
  "promotion.another": "بل وړاندیز واستوئ",
  "promotion.required": "مهرباني وکړئ دا برخه ډکه کړئ.",
  "promotion.tooLong": "مهرباني وکړئ دا متن لنډ کړئ.",
  "promotion.profileFailed":
    "ستاسو د پروفایل خوندي معلومات ونه لوستل شول. مهرباني وکړئ بیا هڅه وکړئ.",
  "promotion.checkFields": "مهرباني وکړئ نښه شوې برخې وګورئ.",
  "promotion.saveFailed": "مسوده په دې ټیلیفون کې خوندي نه شوه. تر وتلو مخکې بیا هڅه وکړئ.",
  "promotion.loadFailed": "خوندي شوی وړاندیز پرانیستل نه شو. مهرباني وکړئ بیا هڅه وکړئ.",
  "promotion.sendFailed":
    "د وړاندیز ترلاسه کېدل تایید نه شول. وړاندیز په دې ټیلیفون کې خوندي دی. له نښلېدو وروسته بیا هڅه وکړئ.",
  "promotion.rejected": "وړاندیز ونه منل شو. مهرباني وکړئ معلومات وګورئ او بیا هڅه وکړئ.",
  "promotion.receiptSaveFailed": "وړاندیز ترلاسه شو، خو تایید یې په دې ټیلیفون کې خوندي نه شو.",
  "backupNag.title": "د خپل دوکان بیک‌اپ جوړ کړئ",
  "backupNag.body":
    "خپل حساب ته ننوځئ، څو د ټیلیفون د ورکېدو په صورت کې ستاسو د کارکوونکو ثبتونه خوندي پاتې شي.",
  "backupNag.cta": "د بیک‌اپ لپاره ننوځئ",
  "backupNag.dismiss": "بند کړئ",
  "account.profile.edit": "پروفایل سم کړئ",
  "account.title": "حساب",
  "account.profile.section": "ستاسو معلومات",
  "account.preferences.section": "غوره توبونه",
  "account.kaatas.section": "کاټې",
  "account.archived.row": "ړنګې شوې کاټې",
  "account.save": "بدلونونه خوندي کړئ",
  "account.devices.current": "دا وسیله",
  "account.devices.web": "وېب براوزر",
  "account.devices.unknown": "ناپېژندل شوې وسیله",
  "account.devices.seen": "وروستی فعالیت {time}",
  "account.devices.failed": "د وسیلو لېست راوړل نه شو.",
  "account.signin.password.change": "پټنوم بدل کړئ",
  "account.signin.password.remove": "پټنوم لرې کړئ",
  "account.signin.password.removeHint": "یوازې د ګوګل یا اپل له لارې ننوځئ",
  "account.signin.username": "کارن‌نوم",
  "account.signin.username.hint": "له خلکو سره مرسته کوي چې ستاسې حساب ومومي",
  "account.signin.network": "له کاټې سره اړیکه ټینګه نه شوه. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "account.signin.error": "دا کار ونه شو. بیا هڅه وکړئ.",
  "account.appHealth.section": "د اپ حالت",
  "account.appHealth.details": "بشپړ تشخیصي معلومات",
  "account.appHealth.detailsHint": "د حافظې او ناڅاپي بندېدو معلومات",
  "account.privacy.section": "محرمیت او معلومات",
  "account.discovery.label": "خلک مې ومومي",
  "account.discovery.hint":
    "په اصل کې فعال دی. خلک مو په نوم، کارن‌نوم، د حساب په کوډ یا بشپړه ټیلیفون شمېره موندلی شي. شمېره او برېښنالیک مو پټ پاتې کېږي. چې دا امستنه فعاله وي، د ورځني فعالیت کچه مو په پېژندپاڼه کې ښکاري. له هغو کسانو د ځان پټولو لپاره یې بند کړئ چې ملګري مو نه دي. ملګري مو لا هم په نوم یا کارن‌نوم موندلی شي.",
  "account.discovery.failed": "د لټون امستنه خوندي نه شوه. خپل اتصال وګورئ او بیا هڅه وکړئ.",
  "peopleSearch.title": "د کاټا کارنان",
  "peopleSearch.onKaata": "په کاټا کې",
  "peopleSearch.placeholder": "نوم، @کارن‌نوم یا ټیلیفون",
  "peopleSearch.loading": "په کاټا کې لټون…",
  "peopleSearch.failed": "په کاټا کې لټون ونه شو. بیا هڅه وکړئ.",
  "peopleSearch.empty": "په کاټا کې څوک ونه موندل شول",
  "peopleSearch.more": "د لټون د کره کولو لپاره نور ولیکئ",
  "peopleSearch.add": "زیاتول",
  "peopleSearch.signIn": "په کاټا کې د خلکو موندلو لپاره ننوځئ",
  "peopleSearch.local": "ستاسو په کاټا کې",
  "peopleSearch.existing": "ستاسو په کاټا کې",
  "peopleSearch.friend": "ملګری",
  "peopleSearch.connectTitle": "له {name} سره حساب پرانیزئ",
  "peopleSearch.connectHint":
    "دا کس به په کاټا کې د حساب بلنه ترلاسه کړي. حساب یوازې د هغه له منلو وروسته شریکېږي.",
  "peopleSearch.send": "بلنه ولېږئ",
  "peopleSearch.sent": "په کاټا کې بلنه ولېږل شوه",
  "peopleSearch.sendFailed": "بلنه ونه لېږل شوه. بیا هڅه وکړئ.",
  "peopleSearch.requestCooldown": "دې کس تازه ستاسو بلنه رد کړې ده. څو دقیقې وروسته بیا هڅه وکړئ.",
  "peopleSearch.requestPending":
    "له دې کاټې یوه بلنه د ځواب په تمه ده. ځواب ته یې انتظار وکړئ یا مخکنۍ بلنه لغوه کړئ.",
  "peopleSearch.requestEnded":
    "دا بلنه پای ته رسېدلې ده. د اړیکې د شریکولو په غوراویو کې یې لغوه کړئ، بیا نوې بلنه ولېږئ.",
  "peopleSearch.unavailable": "دا کس نورې نوې بلنې نه شي ترلاسه کولای.",
  "peopleSearch.archived": "دا اړیکه آرشیف شوې ده. له وصلېدو مخکې یې بېرته راولئ.",
  "peopleSearch.requestBody": "{name} تاسو ګډ حساب ته بللي یاست.",
  "peopleSearch.review": "وګورئ",
  "peopleSearch.decline": "رد کړئ",
  "peopleSearch.requestsFailed": "بلنې را نه وړل شوې. د بیا هڅې لپاره کېکاږئ.",
  "peopleSearch.requestsTitle": "د ګډ حساب غوښتنې",
  "friends.title": "ملګري",
  "friends.hint": "هغه کسان چې تاسو او هغوی په کاټا کې ملګرتیا منلې ده.",
  "friends.empty": "تر اوسه ملګري نه لرئ",
  "friends.loading": "ملګري را روان دي…",
  "friends.searchEmpty": "ستاسو له لټون سره سمون لرونکی ملګری ونه موندل شو.",
  "friends.offline": "د ملګرو د راوړلو لپاره له انټرنېټ سره وصل شئ.",
  "friends.emptyHint":
    "په عادي لټون کې څوک ومومئ، پېژندپاڼه یې خلاصه کړئ او د ملګرتیا غوښتنه ورولېږئ.",
  "friends.failed": "ملګري مو را نه وړل شول. بیا هڅه وکړئ.",
  "friends.more": "نور راوړئ",
  "friends.requestsTitle": "د ملګرتیا غوښتنې",
  "friends.requestBody": "{name} درته د ملګرتیا غوښتنه لېږلې ده.",
  "friends.requestsFailed": "د ملګرتیا غوښتنې را نه وړل شوې. د بیا هڅې لپاره کېکاږئ.",
  "peopleProfile.title": "پېژندپاڼه",
  "profileActivity.title": "فعالیت",
  "profileActivity.days": "په تېر کال کې {days} فعالې ورځې",
  "profileActivity.day": "په تېر کال کې ۱ فعاله ورځ",
  "profileActivity.mon": "دوشنبه",
  "profileActivity.wed": "چهارشنبه",
  "profileActivity.fri": "جمعه",
  "profileActivity.less": "لږ",
  "profileActivity.more": "ډېر",
  "profileActivity.previousDay": "مخکینۍ ورځ",
  "profileActivity.nextDay": "راتلونکې ورځ",
  "profileActivity.level.0": "فعالیت نشته",
  "profileActivity.level.1": "لږ فعالیت",
  "profileActivity.level.2": "منځنی فعالیت",
  "profileActivity.level.3": "ډېر فعالیت",
  "profileActivity.level.4": "ډېر زیات فعالیت",
  "profileActivity.loadFailed": "فعالیت مو را نه وړل شو.",
  "peopleProfile.connection": "اړیکه",
  "peopleProfile.gold": "کاټه ګولډ",
  "peopleQr.title": "د QR له لارې وصل شئ",
  "peopleQr.myCode": "زما کوډ",
  "peopleQr.scanCode": "کوډ سکین کړئ",
  "peopleQr.showHint": "له بل کس وغواړئ چې دا کوډ سکین کړي، څو ستاسو د کاټا پېژندپاڼه پرانیزي.",
  "peopleQr.scanHint": "کمره د هغه کس د کاټا پېژندپاڼې QR کوډ ته ونیسئ.",
  "peopleQr.hidden": "د خپل QR کوډ د ښودلو لپاره، د حساب په امستنو کې «خلک مې ومومي» فعال کړئ.",
  "peopleQr.cameraHint": "د کاټا د پېژندپاڼې QR کوډ د سکین لپاره کمرې ته د لاسرسي اجازه ورکړئ.",
  "peopleQr.cameraFailed": "کمره چالانه نه شوه. بیا هڅه وکړئ.",
  "peopleQr.invalid": "دا د کاټا د پېژندپاڼې QR کوډ نه دی.",
  "peopleQr.own": "دا ستاسو خپل QR کوډ دی.",
  "peopleQr.scanAgain": "بیا سکین کړئ",
  "peopleQr.loadFailed": "ستاسو QR کوډ را نه وړل شو. بیا هڅه وکړئ.",
  "peopleQr.codeLabel": "ستاسو د کاټا پېژندپاڼې QR کوډ",
  "peopleQr.share": "QR کوډ شریک کړئ",
  "peopleQr.shareFailed": "ستاسو QR کوډ شریک نه شو. بیا هڅه وکړئ.",
  "peopleProfile.loading": "پېژندپاڼه را روانه ده…",
  "peopleProfile.unavailable": "دا پېژندپاڼه په لاسرسي کې نه ده.",
  "peopleProfile.failed": "پېژندپاڼه را نه وړل شوه. بیا هڅه وکړئ.",
  "peopleProfile.retry": "بیا هڅه وکړئ",
  "peopleProfile.offline": "انټرنېټ نه لرئ. د پېژندپاڼې او غوښتنو لپاره انټرنېټ سره وصل شئ.",
  "peopleProfile.signIn": "د کاټا پېژندپاڼو لیدلو لپاره ننوځئ.",
  "peopleProfile.signInAction": "ننوځئ",
  "peopleProfile.addFriend": "ملګری زیات کړئ",
  "peopleProfile.incoming": "{name} غواړي ستاسو ملګری شي.",
  "peopleProfile.accept": "د ملګرتیا غوښتنه ومنئ",
  "peopleProfile.decline": "رد کړئ",
  "peopleProfile.outgoing": "د ملګرتیا غوښتنه ولېږل شوه",
  "peopleProfile.cancel": "غوښتنه لغوه کړئ",
  "peopleProfile.friends": "ملګري یاست",
  "peopleProfile.friendHint":
    "ملګرتیا د یو بل موندل اسانه کوي. ګډ حساب او کاټې ته لاسرسی جلا بلنې غواړي.",
  "peopleProfile.actionFailed": "بدلون تایید نه شو. د حالت لیدلو لپاره پېژندپاڼه تازه کړئ.",
  "peopleProfile.refresh": "پېژندپاڼه تازه کړئ",
  "peopleProfile.remove": "ملګری لرې کړئ",
  "peopleProfile.removeTitle": "ملګری لرې کړئ؟",
  "peopleProfile.removeBody":
    "{name} له ملګرو لرې کوئ؟ ګډ حسابونه او د کاټې غړیتوبونه پر خپل حال پاتې کېږي.",
  "peopleProfile.own": "دا ستاسو پېژندپاڼه ده",
  "peopleProfile.ownAccount": "د حساب امستنې",
  "peopleProfile.view": "پېژندپاڼه وګورئ",
  "peopleProfile.actions": "ستاسو په کاټه کې",
  "peopleProfile.addPrivateCustomer": "شخصي پېرودونکی زیات کړئ",
  "peopleProfile.addPrivateHint": "دا پېرودونکی او ثبتونه یې په {kaata} کې وساتئ.",
  "peopleProfile.addPrivateFailed": "پېرودونکی زیات نه شو. د بیا هڅې لپاره ټک وکړئ.",
  "peopleProfile.shareTally": "ګډ حساب ته بلنه ورکړئ",
  "peopleProfile.shareTallyHint":
    "له دې کس سره خپل حساب په {kaata} کې ثبت کړئ او د شریکولو لاره یې غوره کړئ.",
  "peopleProfile.openTally": "د پېرودونکي حساب پرانیزئ",
  "peopleProfile.openTallyHint": "له دې کس سره خپل ثبتونه او پاتې حساب په {kaata} کې وګورئ.",
  "peopleProfile.tallyPending": "د حساب بلنه ولېږل شوه",
  "peopleProfile.tallyPendingHint": "د دې کس له خوا د حساب بلنې منلو ته انتظار دی.",
  "peopleProfile.managePendingHint": "د یوځای کېدو په تمه یاست. د بلنې د تنظیم لپاره حساب پرانیزئ.",
  "peopleProfile.tallyDeclinedHint": "دې کس بلنه رد کړه. خپل ثبتونه لا هم لیدلی شئ.",
  "peopleProfile.tallySyncHint": "په دې وسیله د حساب لیدلو لپاره دا کاټه همغږې کړئ.",
  "peopleProfile.inviteMember": "د غړي په توګه بلنه ورکړئ",
  "peopleProfile.inviteMemberHint": "په خپل غوره شوي رول سره دې کس ته {kaata} ته لاسرسی ورکړئ.",
  "peopleProfile.memberPending": "د کاټې بلنه د منلو په تمه ده",
  "peopleProfile.memberPendingHint": "په {kaata} کې د {role} رول منلو ته یې انتظار دی.",
  "peopleProfile.memberActiveHint": "په {kaata} کې {role}. جلا ګډ حساب هم ورسره لرلای شئ.",
  "peopleProfile.memberManageHint":
    "په {kaata} کې د {role} بلنه د ځواب په تمه ده. د کتلو یا بدلولو لپاره کېکاږئ.",
  "peopleProfile.noKaata": "د حساب پرانیستلو یا غړي بللو لپاره یوه کاټه غوره کړئ.",
  "peopleProfile.actionUnavailable": "په دې کاټه کې ستاسو رول د دې کار اجازه نه لري.",
  "peopleProfile.actionsFailed": "د شریکولو لارې را نه وړل شوې. بیا هڅه وکړئ.",
  "peopleProfile.currentKaata": "اوسنۍ کاټه: {kaata}",
  "peopleProfile.backToProfile": "پېژندپاڼې ته بېرته لاړ شئ",
  "peopleProfile.cooldown": "د ملګرتیا بله غوښتنه تر لېږلو مخکې څو دقیقې صبر وکړئ.",
  "peopleProfile.requestLimit": "د ملګرتیا ډېرې غوښتنې په تمه دي. وروسته بیا هڅه وکړئ.",
  "peopleProfile.friendRequired": "دې پېژندپاڼې ته د نوې غوښتنې لېږلو لپاره لومړی ملګري شئ.",
  "peopleSearch.saveAs": "اړیکه په دې نوم خوندي کړئ",
  "peopleSearch.newContact": "نوې اړیکه",
  "peopleSearch.existingContact": "شته اړیکه وکاروئ",
  "peopleSearch.chooseContact": "یوه اړیکه غوره کړئ",
  "peopleSearch.contactHint":
    "د ثبتونو د یوځای ساتلو لپاره شته اړیکه غوره کړئ، یا نوې اړیکه زیاته کړئ.",
  "account.privacy.label": "د محرمیت تګلاره",
  "account.deleteAccount.label": "حساب ړنګ کړئ",
  "account.deleteAccount.hint": "په بیا ننوتلو سره د بېرته راګرځولو لپاره ۳۰ ورځې وخت لرئ",
  "account.deleteAccount.confirm.title": "خپل حساب ړنګوئ؟",
  "account.deleteAccount.confirm.body":
    "موږ به ستاسو د خوندي شوو ثبتونو بیک‌اپ جوړ کړو، له حسابه به مو وباسو او د دې ټیلیفون معلومات به پاک کړو. ستاسو حساب او د کلاوډ معلومات به ۳۰ ورځې وساتل شي، بیا به د تل لپاره ړنګ شي. په ۳۰ ورځو کې بیا ننوځئ، څو ړنګول لغوه کړئ او هغه خوندي شوي کلاوډ معلومات بېرته را وګرځوئ چې لا هم لاسرسی ورته لرئ. شخصي یادونې او «نه دي لېږل شوې» مسودې یوازې په دې ټیلیفون کې دي او له منځه ځي؛ نو اړینې یې درسره ولیکئ. لومړی د پېرودونکي له مخ څخه د هغو شریکو حسابونو حسابپاڼې وباسئ چې نور ورته لاسرسی نه لرئ. پخوا د تل لپاره پاک شوي معلومات نه شي راګرځېدلی. نور ګډونوال د شریکو ثبتونو تاریخچه ساتي. ړنګول پاتې حساب نه تصفیه کوي.",
  "account.deleteAccount.confirm.cta": "حساب ړنګ کړئ",
  "account.deleteAccount.preparing": "د بېرته راګرځولو کاپي خوندي کېږي…",
  "account.deleteAccount.backupFailed":
    "ړنګول بشپړ نه شول. د دې ټیلیفون معلومات وساتئ، خپله اړیکه وګورئ او له بیا هڅې مخکې همغږي بشپړه کړئ.",
  "account.deleteAccount.graceUnavailable":
    "د بېرته راګرځولو ساتنه تراوسه چمتو نه ده. ستاسو حساب او د دې ټیلیفون معلومات ساتل شوي دي. وروسته بیا هڅه وکړئ.",
  "account.deleteAccount.recovered": "ړنګول لغوه شول. ستاسو د کلاوډ کاټې بېرته راګرځېدلی شي.",
  "account.deleteAccount.lateEdits":
    "نوي بدلونونه په دې ټیلیفون کې خوندي ساتل شوي دي. په همدې حساب بیا ننوځئ، څو ړنګول لغوه کړئ او بیک‌اپ یې جوړ کړئ.",
  "account.deleteAccount.restoring": "ړنګول لغوه شول. ستاسو کاټې بېرته راګرځول کېږي…",
  "account.deleteAccount.failed": "ستاسو حساب ړنګ نه شو. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "account.deleteAccount.authRequired":
    "د خپل حساب له ړنګولو مخکې بیا ننوځئ. ستاسو د ټیلیفون حساب کتاب نه دی لرې شوی.",
  "account.retired.title": "د دې ټیلیفون حساب ړنګ شوی دی",
  "account.retired.body":
    "هغه حساب ړنګ شوی دی چې دا ټیلیفون وروستی ځل ورته ننوتلی و. ستاسو کاټې لا هم په دې ټیلیفون کې کار کوي. که حساب له ۳۰ ورځو څخه لږ مخکې ړنګ شوی وي، په هماغه حساب ننوځئ، څو ړنګول لغوه کړئ او هر څه بېرته ترلاسه کړئ. که نه، د بیا ننوتلو یا بیک‌اپ جوړولو لپاره لومړی خپل اړین معلومات وباسئ، بیا دا ټیلیفون د کاټې له پلوه له سره تنظیم کړئ. دا کار ټول هغه معلومات پاکوي چې کاټه یې په دې ټیلیفون کې ساتي.",
  "account.retired.pendingTitle": "د حساب ړنګول تر کار لاندې دي",
  "account.retired.pendingBody":
    "د دې ټیلیفون حساب به په {date} د تل لپاره ړنګ شي. تر هغې مخکې په همدې حساب ننوځئ، څو ړنګول لغوه کړئ او هر څه بېرته ترلاسه کړئ. تر هغه وخته ستاسو کاټې لا هم په دې ټیلیفون کې کار کوي.",
  "account.retired.signInCancel": "د ړنګولو د لغوه کولو لپاره ننوځئ",
  "account.retired.reset": "د دې ټیلیفون کاټه له سره تنظیم کړئ",
  "account.retired.confirm.title": "د دې ټیلیفون کاټه له سره تنظیموئ؟",
  "account.retired.confirm.body":
    "دا ټول هغه معلومات پاکوي چې کاټه یې په دې ټیلیفون کې ساتي، د هرې کاټې، هر کس او هر ثبت په ګډون. لومړی خپل اړین معلومات وباسئ. دا کار بېرته نه شي ګرځېدای.",
  "account.retired.confirm.cta": "پاک او له سره تنظیم کړئ",
  "account.retired.failed": "د دې ټیلیفون کاټه له سره تنظیم نه شوه. بیا هڅه وکړئ.",
  "selection.start": "غوره کړئ",
  "selection.contacts": "پېرودونکي غوره کړئ",
  "selection.tallies": "ثبتونه غوره کړئ",
  "selection.count": "{count} غوره شوي",
  "selection.all": "ټول غوره کړئ",
  "selection.clear": "د ټولو ټاکنه لرې کړئ",
  "selection.allResults": "ټولې پایلې غوره کړئ",
  "selection.clearResults": "د پایلو ټاکنه لرې کړئ",
  "selection.close": "بشپړ شو",
  "selection.hint": "د دې توکي د غوره کولو یا د ټاکنې لرې کولو لپاره دوه ځله پرې ټک وکړئ.",
  "selection.removeContactsTitle": "{count} پېرودونکي ستاسو له لېسته لرې شي؟",
  "selection.removeContactsDescription":
    "ثبتونه پاتې کېږي او بېرته یې راوستلی شئ.",
  "selection.contactsRemoved": "{count} پېرودونکي له لېسته لرې شول",
  "selection.deleteTalliesTitle": "{count} ثبتونه ړنګ شي؟",
  "selection.deleteTalliesDescription":
    "پاتې حساب بدلېږي. له ړنګولو وروسته یې بیا نه شئ موندلای.",
  "selection.talliesDeleted": "{count} ثبتونه ړنګ شول",
  "selection.partialFailure": "{count} توکي نوي نه شول. بیا هڅه وکړئ.",
  "selection.remove": "له لېسته لرې کړئ",
  "selection.delete": "ړنګ کړئ",
  "selection.empty": "د توکو د غوره کولو لپاره پرې ټک وکړئ",
  "selection.summary.transactions": "{count} ثبتونه",
  "selection.summary.transaction": "{count} ثبت",
  "selection.summary.transactionsLabel": "ثبتونه",
  "selection.summary.debt": "ټول ورکړل شوي",
  "selection.summary.credit": "ټول ترلاسه شوي",
  "selection.summary.remaining": "پاتې حساب",
  "selection.summary.collect": "د اخیستلو پاتې پیسې",
  "selection.summary.pay": "د ورکولو پاتې پیسې",
  "selection.summary.unavailable": "د ځینو غوره شویو حسابونو معلومات په دې ټیلیفون کې نشته.",
  "home.findAdd": "لټون یا زیاتول",
  "home.findAdd.accessibility": "پېرودونکي ولټوئ یا زیات یې کړئ",
  "home.newCustomer": "نوی پېرودونکی",
  "home.tab.collect": "د اخیستلو پیسې",
  "home.tab.pay": "د ورکولو پیسې",
  "home.total.label.collect": "د اخیستلو پیسې",
  "home.total.net": "خالص بیلانس",
  "home.total.net.collect": "هغوی ستاسې پوروړي دي",
  "home.total.net.pay": "تاسې د هغوی پوروړي یاست",
  "home.total.label.pay": "ورکونکې پیسې",
  "home.total.nextCurrency": "راتلونکی اسعار",
  "home.total.allCurrencies": "ټول اسعار",
  "home.total.previousCurrency": "مخکینی اسعار",
  "home.total.pending": "ګډ حسابونه لا ډاونلوډېږي. ټولې پیسې به د چمتو کېدو وروسته ښکاره شي.",
  "home.empty.title": "تر اوسه پېرودونکي نشته",
  "home.empty.subtitle": "د حسابونو د ثبت پیل لپاره یو پېرودونکی ورزیات کړئ.",
  "home.empty.collect.title": "لا اخیستونکې پیسې نشته",
  "home.empty.collect.subtitle":
    "د ښي لوري لاندې تڼۍ ووهئ او د هغه کس حساب ورزیات کړئ چې حساب ورسره لرئ؛ د هر پېرودونکي لپاره یو حساب.",
  "home.empty.pay.title": "لا د چا پوروړي نه یاست",
  "home.empty.pay.subtitle":
    "چې توکي یا پیسې په پور اخلئ، د هماغه کس له پاڼې یې ثبت کړئ او دلته به ښکاره شي.",
  "home.from.someone": "له {count} کس څخه",
  "home.from.many": "له {count} کسانو څخه",
  "common.more": "نور",
  "customers.listOptions": "ترتیب او چاڼ",
  "customers.search": "پېرودونکي ولټوئ",
  "search.openHint": "لټون او چاڼ له اړوندو پایلو سره پرانیزي.",
  "search.filters": "چاڼونه",
  "search.showResults": "پایلې وښایئ",
  "search.clearQuery": "لټون پاک کړئ",
  "search.signInAgain": "په خپلو ټولو کاټو کې د لټون لپاره بیا ننوځئ",
  "search.clearAll": "ټول فلټرونه پاک کړئ",
  "customers.search.clear": "د پېرودونکو لټون پاک کړئ",
  "customers.search.title": "د لټون پایلې",
  "customers.search.result": "1 پېرودونکی وموندل شو",
  "customers.search.results": "{count} پېرودونکي وموندل شول",
  "customers.filteredCount.one": "{count} پېرودونکی",
  "customers.filteredCount.other": "{count} پېرودونکي",
  "customers.noResults": "اړوند پېرودونکي ونه موندل شول",
  "customers.noTallies": "لا حسابونه نشته",
  "customers.sort": "پېرودونکي ترتیب کړئ",
  "customers.sort.multiCurrencyHelp":
    "د مبلغ له مخې ترتیب هغه وخت شونی دی چې د بیلانسونو اسعار یو شان وي.",
  "customers.balanceFilter": "بیلانسونه",
  "customers.balanceFilter.all": "ټول پېرودونکي",
  "customers.balanceFilter.collect": "یوازې د اخیستلو پیسې",
  "customers.balanceFilter.pay": "یوازې د ورکولو پیسې",
  "customers.balanceFilter.help":
    "د ټاکل شوو اسعارو بیلانسونه کتل کېږي؛ یو پېرودونکی په دواړو فلټرونو کې راتلای شي.",
  "customers.balanceFilter.clear": "د بیلانس فلټر پاک کړئ",
  "customers.currencyFilter": "اسعار",
  "customers.currencyFilter.all": "ټول اسعار",
  "customers.currencyFilter.clear": "د اسعارو فلټر پاک کړئ",
  "customers.sort.selectCurrencyHelp":
    "د مبلغ له مخې د ترتیب لپاره له پورته څخه د اسعارو یوازې یو ډول وټاکئ.",
  "customers.sort.outstanding_name": "لومړی ناتصفیه شوي حسابونه · د الفبا په ترتیب",
  "customers.sort.recent": "وروستي فعالیتونه",
  "customers.sort.name_asc": "نوم · د الفبا په ترتیب",
  "customers.sort.name_desc": "نوم · د الفبا په سرچپه ترتیب",
  "customers.sort.amount_desc": "پیسې · لومړی ډېرې",
  "customers.sort.amount_asc": "پیسې · لومړی لږې",
  "customers.sort.date_asc": "وروستی ثبت · لومړی زاړه",
  "customers.filtered":
    "{direction}: له {total} پېرودونکو څخه {shown} · د پورته ټولو پیسو له ډلې {amount}",
  "customers.noGroupResults": "په دې خوا کې د غوره شویو ډلو پېرودونکي نشته.",
  "home.fab.blockedArchived": "دا کاټه ړنګه شوې ده. بېرته یې را وګرځوئ یا بله وټاکئ.",
  "home.title": "کاتا.",
  "books.title": "ورځنی دفتر",
  "home.exit.hint": "د وتلو لپاره د بېرته تګ تڼۍ بیا ووهئ.",
  "home.loadFailed": "ستاسو د کاټې معلومات راوړل نه شول. ستاسو ثبتونه خوندي دي؛ بیا هڅه وکړئ.",
  "home.refreshSignedOut": "د دې کاټې د همغږۍ لپاره بیا ننوځئ.",
  "home.refreshPending": "ځینې بدلونونه لا هم پاتې دي. کاټه به بیا هڅه وکړي.",
  "home.missingBooksTitle": "پاتې کاټې ډاونلوډ کړئ؟",
  "home.missingBooksDescription":
    "ستاسو په حساب کې {count} نورې کاټې د ډاونلوډ لپاره شته. د دې ټیلیفون اوسني ثبتونه پر خپل ځای پاتې کېږي.",
  "home.downloadBooks": "ډاونلوډ",
  "home.noKaata.title": "تراوسه کاټې نشته",
  "home.noKaata.subtitle": "د حساب کتاب د پیل لپاره د خپل دوکان کاټه جوړه کړئ.",
  "home.noKaata.create": "کاټه جوړه کړئ",
  "home.noKaata.join": "له شته کاټې سره یوځای شئ",
  "home.noKaata.archived": "ړنګې شوې کاټې وګورئ ({count})",
  "common.cancel": "لغوه کړئ",
  "common.ok": "سمه ده",
  "menu.dev.bluetoothTest": "د بلوتوث ازموینه (پراختیا)",
  "common.back": "شاته",
  "common.refreshFailed": "معلومات تازه نه شول؛ خپله اړیکه وګورئ.",
  "common.retry": "بیا هڅه وکړئ",
  "common.done": "وشول",
  "common.close": "وتړئ",
  "common.hideKeyboard": "کیبورډ پټ کړئ",
  "common.loading": "راوړل کېږي…",
  "common.tryAgain": "بیا هڅه وکړئ",
  "common.removed": "{name} له لېسته لرې شو",
  "common.undo": "بېرته راګرځول",
  "common.remove": "لرې کړئ",
  "common.remove.title": "{name} ستاسو له لېسته لرې شي؟",
  "common.remove.named": "{name} له لېسته لرې کړئ",
  "common.remove.description":
    "ثبتونه پاتې کېږي او دا پېرودونکی بېرته راوستلی شئ.",
  "common.notNow": "اوس نه",
  "common.backToKaata": "کاټې ته ستانه شئ",
  "common.signInToContinue": "د دوام لپاره ننوځئ",
  "person.action.iGave": "ورکړل",
  "person.action.iReceived": "ترلاسه کړل",
  "person.balance.theyOwe": "هغه ستاسې پوروړی دی",
  "person.balance.youOwe": "تاسې د هغه پوروړي یاست",
  "person.balance.settled": "حساب پاک دی",
  "person.balance.notSettled": "حساب نه دی پاک شوی",
  "person.empty.title": "لا ثبت نشته",
  "person.empty.subtitle":
    "دا پېرودونکی په لټون کې موندلای شئ. د «ورکړل» یا «ترلاسه کړل» له لومړي ثبت وروسته به په اصلي پاڼه کې هم ښکاره شي.",
  "person.settle.row": "دا حساب تصفیه کړئ",
  "person.settle.confirm.title": "حساب تصفیه شي؟",
  "person.settle.confirm.body":
    "له {name} سره د دې حساب لاندې کرښه باسي. ثبتونه د تصفیه شوي تاریخ په توګه ستاسې په کتابچه کې پاتې کېږي او راتلونکی ثبت په نوې پاڼه پیلېږي.",
  "person.settle.confirm.cta": "کرښه وباسئ",
  "person.settle.done": "حساب تصفیه شو. نوې پاڼه.",
  "person.settle.visibility.title": "حساب تصفیه شو",
  "person.settle.visibility.description": "دا حساب د تصفیه شویو حسابونو په لېست کې پاتې شي؟ که یې پټ کړئ، په لټون کې یې لا هم موندلی شئ.",
  "person.settle.visibility.keep": "د تصفیه شویو حسابونو په لېست کې یې وساتئ",
  "person.settle.visibility.hide": "د تصفیه شویو حسابونو له لېست څخه یې پټ کړئ",
  "person.settle.visibility.show": "د تصفیه شویو حسابونو په لېست کې یې وښایئ",
  "person.settle.visibility.failed": "د تصفیه شویو حسابونو لېست تازه نه شو. بیا هڅه وکړئ.",
  "person.settle.failed": "حساب تصفیه نه شو. بیا هڅه وکړئ.",
  "person.settle.notZero": "د تصفیې لپاره باید پاتې حساب صفر وي.",
  "person.hawalaUnsent":
    "د دې پېرودونکي یوه حواله لا نه ده لېږل شوې. د لېږلو یا لرې کولو لپاره یې د حوالې پاڼه پرانیزئ.",
  "home.safety.safe": "حسابونه خوندي دي",
  "home.safety.saving": "خوندي کېږي…",
  "home.safety.offline": "په همدې ټیلیفون کې خوندي شو",
  "home.safety.slow": "ځینې ثبتونه لا نه دي رسېدلي",
  "home.safety.signedOut": "له حسابه وتلي یاست",
  "home.safety.phone": "یوازې په ټیلیفون کې",
  "home.safety.copyLater": "نوي ثبتونه وروسته کاپي کېږي",
  "home.safety.copyStopped": "نوي ثبتونه نه کاپي کېږي",
  "home.safety.unknown": "اوس معلومه نه شوه",
  "home.safety.inCloud": "د کاټې په کلاوډ کې",
  "home.safety.inCloudAndCopy": "د کاټې په کلاوډ کې، کاپي په {drives} کې",
  "home.safety.inDrives": "په {drives} کې",
  "home.safety.both": "{first} او {second}",
  "home.safety.thenDrives": "{where}، وروسته په {drives} کې",
  "home.safety.laterInDrives": "وروسته په {drives} کې",
  "home.safety.rest": "نور په {drives} کې، {when}",
  "home.safety.whenOnline": "چې انټرنېټ وصل شي، د کاټې کلاوډ ته ځي",
  "home.safety.notInCloud": "لا د کاټې په کلاوډ کې نه دي",
  "home.safety.driveCut": "{drive} وصل نه دی",
  "home.safety.driveOld": "{drive} نوې کاپي نه لري",
  "home.safety.newStay": "نوي ثبتونه یوازې دلته",
  "home.safety.noCopy": "لا کاپي نه لري",
  "home.safety.again": "کاټه بیا هڅه کوي",
  "home.safety.connect": "ونښلوئ",
  "home.safety.look": "وګورئ",
  "home.safety.signIn": "ننوځئ",
  "home.safety.backUp": "خوندي کړئ",
  "home.safety.opens": "شاتړونه پرانیزي",
  "home.lostHawalas.title": "هغه حوالې چې ونه منل شوې",
  "home.lostHawalas.body":
    "تاسو نور د دې کاټې ورځني دفتر ته لاسرسی نه لرئ. دا حوالې په هېڅ حساب کې نه شمېرل کېږي. له لرې کولو مخکې یې معلومات د کاټې مالک ته ورکړئ.",
  "person.history.show": "{count} تصفیه شوي حسابونه · ټول وګورئ",
  "person.history.hide": "یوازې اوسنی حساب وښایئ",
  "home.pinCustomer": "د لېست په سر کې ټینګول",
  "home.unpinCustomer": "له سر څخه لرې کول",
  "home.customerPinned": "د لېست په سر کې ټینګ شو",
  "home.customerUnpinned": "د لېست له سر څخه لرې شو",
  "home.customerActions": "د پېرودونکي غوراوي",
  "home.settled.show": "تصفیه شوي حسابونه وګورئ",
  "home.settled.hide": "تصفیه شوي حسابونه پټ کړئ",
  "home.settled.count": "تصفیه شوي حسابونه: {count}",
  "home.settled.searchHidden": "پټ حسابونه په نوم یا د ټیلیفون په شمېره ولټوئ.",
  "person.history.seeSettled": "تصفیه شوي ثبتونه وګورئ",
  "person.history.hideSettled": "تصفیه شوي ثبتونه پټ کړئ",
  "person.history.settledCount": "تصفیه شوي ثبتونه: {count}",
  "person.history.settledOn": "تصفیه شوی · {date}",
  "person.freshChapter.title": "ټول حساب تصفیه شوی",
  "person.freshChapter.subtitle": "نوې پاڼه. پخوانی ګډ حساب مو لاندې ساتل شوی دی.",
  "person.ping.button": "د واټساپ پیغام",
  "person.ping.hint": "د {name} لپاره د حساب پیغام وګورئ او سم یې کړئ.",
  "person.ping.preparing": "ستاسې یادونه چمتو کېږي…",
  "person.ping.opening": "WhatsApp پرانیستل کېږي…",
  "person.search.placeholder": "یادښتونه یا پیسې ولټوئ",
  "person.search.clear": "لټون پاک کړئ",
  "person.date.title": "د نېټې له مخې چاڼ کړئ",
  "person.date.all": "ټولې نېټې",
  "person.date.today": "نن",
  "person.date.last7": "تېرې 7 ورځې",
  "person.date.last30": "تېرې 30 ورځې",
  "person.date.month": "دا میاشت",
  "person.date.custom": "د خوښې موده",
  "person.date.pickStart": "د پیل نېټه غوره کړئ",
  "person.date.pickEnd": "د پای نېټه غوره کړئ؛ د یوې ورځې لپاره پر هماغې ورځې بیا ټک وکړئ",
  "person.date.rangeReady": "د نوې مودې د پیل لپاره پر یوې نېټې ټک وکړئ",
  "person.date.chooseRange": "د مودې لپاره دوه نېټې غوره کړئ",
  "person.date.startTime": "د پیل وخت",
  "person.date.endTime": "د پای وخت",
  "person.date.invalidTimes":
    "سم وختونه غوره کړئ؛ د پای وخت باید د پیل له وخت سره برابر یا ترې وروسته وي.",
  "person.date.timeUnavailable": "د وخت ټاکونکی پرانیستل نه شو. بیا هڅه وکړئ.",
  "person.date.apply": "موده وکاروئ",
  "person.date.clear": "د نېټې چاڼ لرې کړئ",
  "person.date.active": "د نېټې چاڼ: {range}",
  "person.date.previousMonth": "تېره میاشت",
  "person.date.nextMonth": "راتلونکې میاشت",
  "person.date.type": "نېټه ولیکئ",
  "person.date.typeAll": "ټول ۸ عددونه ولیکئ، د بېلګې په توګه {example}",
  "person.date.typeInvalid": "داسې نېټه نشته. داسې یې ولیکئ: {example}",
  "person.date.typeOutside": "دا نېټه دلته نه شي ټاکل کېدای.",
  "person.date.typeFinish": "لومړی نېټه بشپړه ولیکئ یا یوه ورځ وټاکئ.",
  "person.date.weekday.0": "ی",
  "person.date.weekday.1": "د",
  "person.date.weekday.2": "س",
  "person.date.weekday.3": "چ",
  "person.date.weekday.4": "پ",
  "person.date.weekday.5": "ج",
  "person.date.weekday.6": "ش",
  "person.filters.title": "د ثبتونو ترتیب او فلټر",
  "person.filters.all": "ټول ثبتونه",
  "person.filters.received": "یوازې مې واخیستل",
  "person.filters.gave": "یوازې مې ورکړل",
  "person.filters.sort": "د ثبتونو ترتیب",
  "person.filters.newest": "لومړی نوي ثبتونه",
  "person.filters.oldest": "لومړی زاړه ثبتونه",
  "person.flows.gave": "ورکړل ({count})",
  "person.flows.received": "ترلاسه کړل ({count})",
  "person.flows.hint":
    "په شته تاریخ کې ثبت شوې ورکړې او ترلاسه شوې پیسې یا توکي. لومړني پاتې حسابونه نوي ثبتونه نه شمېرل کېږي.",
  "person.flows.carryover": "د مخکیني پاتې حساب {amount} هم پکې شامل دي",
  "person.flows.carryoverHint":
    "په مبلغ کې مخکینی پاتې حساب هم شامل دی. شمېر یوازې ثبتونه ښيي.",
  "person.search.result": "{count} اړوند ثبت",
  "person.search.results": "{count} اړوند ثبتونه",
  "person.search.balanceHint": "په پاتې حساب کې ټول ثبتونه شامل دي",
  "person.search.empty.title": "اړوند ثبتونه ونه موندل شول",
  "person.search.empty.subtitle": "بل یادښت یا مبلغ ولټوئ، یا چاڼونه لرې کړئ.",
  "person.delete.title": "دا ثبت ړنګ شي؟",
  "person.delete.description":
    "نور په پاتې حساب کې نه شمېرل کېږي. له ړنګولو وروسته یې بیا نه شئ موندلای.",
  "person.delete.confirm": "ړنګ کړئ",
  "person.sheet.edit": "سم کړئ",
  "person.sheet.delete": "ړنګ کړئ",
  "person.row.noEntries": "لا ثبت نشته",
  "person.row.settled": "حساب پاک دی",
  "personEdit.title": "پېرودونکی سم کړئ",
  "personEdit.name.label": "نوم",
  "personEdit.firstName.label": "نوم",
  "personEdit.lastName.label": "تخلص",
  "personEdit.phone.label": "د WhatsApp شمېره",
  "customerNote.label": "د پېرودونکي یادښت",
  "customerNote.add": "د پېرودونکي یادښت ورزیات کړئ",
  "customerNote.placeholder": "هغه څه چې همکاران مو باید د دې پېرودونکي په اړه پوه شي",
  "customerNote.visibility":
    "هغه کسان یې لیدلی شي چې دې کاټې ته لاسرسی لري. په بلونو یا پیغامونو کې نه لېږل کېږي.",
  "customerNote.expand": "بشپړ یادښت ولولئ",
  "customerNote.collapse": "یادښت راټول کړئ",
  "customerNote.authorUnavailable": "لیکونکی معلوم نه دی",
  "customerNote.firstRecordedBy": "لومړی ثبت د {name} له خوا",
  "customerNote.updatedBy": "وروستی بدلون د {name} له خوا",
  "customerNote.history": "تاریخچه",
  "customerNote.historyTitle": "د یادښت تاریخچه",
  "customerNote.cleared": "یادښت پاک شو",
  "customerNote.saved": "یادښت ثبت شو",
  "customerNote.current": "اوسنی",
  "customerNote.by": "د {name} له خوا",
  "customerNote.olderChanges": "پخواني بدلونونه",
  "customerNote.historyFailed": "پخواني بدلونونه را خلاص نه شول. بیا هڅه وکړئ.",
  "customerNote.changed":
    "چا د دې پېرودونکي یادښت بدل کړی دی. دا پاڼه وتړئ او بیا یې پرانیزئ، څو تر سمولو مخکې نوی یادښت ولولئ.",
  "tallyNotes.title": "د ثبت یادښت",
  "tallyNotes.add": "یادښت زیات کړئ",
  "tallyNotes.save": "د ثبت یادښت خوندي کړئ",
  "tallyNotes.blankAmountHint": "د ثبت د یادښت خوندي کولو لپاره د پیسو اندازه تشه پرېږدئ.",
  "tallyNotes.hint": "هغو کسانو ته پیغام پرېږدئ چې په دې کاټه کې ثبتونه لیکي.",
  "tallyNotes.placeholder": "ستاسې همکاران څه ثبت کړي؟",
  "tallyNotes.invalidText": "تر {count} تورو پورې یادښت ولیکئ.",
  "tallyNotes.numberLabel": "شمېره (اختیاري)",
  "tallyNotes.invalidNumber": "تر ۶ اعشاري رقمونو پورې سمه شمېره ولیکئ.",
  "tallyNotes.loadFailed": "د ثبتونو یادښتونه را خلاص نه شول.",
  "tallyNotes.delete": "یادښت ړنګ کړئ",
  "tallyNotes.deleteTitle": "دا یادښت ړنګ شي؟",
  "tallyNotes.deleteBody":
    "یادښت به د کاټې د ټولو غړو لپاره د دې پېرودونکي د ثبتونو له تاریخچې څخه ړنګ شي.",
  "tallyNotes.deleted": "یادښت ړنګ شو",
  "tallyNotes.emptyLedger": "همکارانو ته د پیغام پرېښودو لپاره لاندې «یادښت زیات کړئ» ووهئ.",
  "personEdit.currency.label": "د ثبتونو اصلي اسعار",
  "personEdit.currency.inherit": "اتومات (که نه، {currency})",
  "personEdit.currency.inherited": "اتومات",
  "personEdit.currency.hint":
    "اتومات د دې کس یوازیني ثبت شوي اسعار ټاکي که فعال وي؛ که نه، د کاټې اصلي اسعار کاروي. د پخوانیو ثبتونو اسعار نه بدلېږي.",
  "personEdit.currency.unavailable":
    "{currency} نور فعال نه دي. نوي ثبتونه د کاټې په اصلي اسعارو کېږي.",
  "personEdit.save": "بدلونونه خوندي کړئ",
  "personAdd.title": "کس ورزیات یا پیدا کړئ",
  "personAdd.new": "کس ورزیات کړئ",
  "personFind.title": "کس پیدا کړئ",
  "personFind.placeholder": "د نوم یا شمېرې له مخې ولټوئ",
  "personFind.empty.subtitle": "دې کاټې ته ورزیات شوي کسان به دلته ښکاره شي.",
  "personAdd.firstName.placeholder": "احمد",
  "personAdd.lastName.placeholder": "کریمي",
  "personAdd.add": "{name} ورزیات کړئ",
  "personAdd.phone.hint": "په WhatsApp کې د یادونو لېږلو لپاره اړینه ده.",
  "personAdd.phone.invalid":
    "د ټاکل شوي هېواد د ټیلیفون شمېره ولیکئ، یا یې له + او د هېواد له کوډ سره ولیکئ.",
  "personAdd.phone.conflict": "دا شمېره له مخکې د {name} له خوا کارول کېږي",
  "personAdd.phone.isSelf": "دا ستاسې خپله شمېره ده — ځان نه شئ ورزیاتولی.",
  "personAdd.save.storageFull": "د ټیلیفون حافظه مو ډکه ده. لږ ځای تش کړئ او بیا هڅه وکړئ.",
  "personAdd.save.storageBusy": "Kaata د بدلونونو په خوندي کولو بوخت دی. لږ تم شئ او بیا هڅه وکړئ.",
  "personAdd.save.failed":
    "د دې کس خوندي کول بشپړ نه شول. Kaata بېرته پرانیزئ او بیا هڅه وکړئ. که ستونزه دوام وکړي، د «د اپ حالت» راپور شریک کړئ.",
  "personAdd.section.matches": "اړوندې پایلې",
  "personAdd.section.existing": "له مخکې په دې کاټه کې شته",
  "personAdd.section.recent": "وروستي",
  "personAdd.section.fromPhone": "ستاسې له ټیلیفون څخه",
  "personAdd.section.allContacts": "ټولې اړیکې",
  "personAdd.noMatch": "د «{query}» په نوم څوک ونه موندل شول.",
  "personAdd.empty.title": "دلته لا څوک نشته",
  "personAdd.empty.subtitle": "د لومړي کس د ورزیاتولو لپاره پورته یو نوم ولیکئ.",
  "personAdd.rightAmount.new": "نوی",
  "personAdd.rightAmount.settled": "حساب پاک دی",
  "personAdd.personNotFound": "کس ونه موندل شو.",
  "personAdd.phone.placeholderGeneric": "د ټیلیفون شمېره",
  "personAdd.contacts.allow":
    "د خپل ټیلیفون له اړیکو د کس د ورزیاتولو لپاره اړیکو ته د لاسرسي اجازه ورکړئ",
  "personAdd.contacts.openSettings": "په امستنو کې اړیکو ته لاسرسی فعال کړئ",
  "personAdd.contacts.manage": "په امستنو کې نورې اړیکې غوره کړئ",
  "personAdd.contacts.failed":
    "امستنې پرانیستل نه شوې. د ټیلیفون د امستنو له اپ څخه اړیکو ته د لاسرسي اجازه ورکولی شئ.",
  "personAdd.moreResults": "+{count} نور — د پایلو د کمولو لپاره لیکلو ته دوام ورکړئ",
  "personAdd.moreContacts": "د نورو اړیکو د موندلو لپاره نوم یا شمېره ولیکئ.",
  "contacts.title": "د ټیلیفون له اړیکو څخه وټاکئ",
  "contacts.search": "په نوم یې ولټوئ",
  "contacts.permission.title": "اړیکو ته د لاسرسي اجازه اړینه ده",
  "contacts.permission.body":
    "د دې لنډې لارې د کارولو لپاره د ټیلیفون تنظیمات پرانیزئ او کاټې ته خپلو اړیکو ته د لاسرسي اجازه ورکړئ.",
  "contacts.permission.button": "تنظیمات پرانیزئ",
  "contacts.empty.none": "په دې ټیلیفون کې اړیکې نشته.",
  "contacts.empty.noMatch": "له «{query}» سره سمون لرونکې اړیکه ونه موندل شوه.",
  "contacts.noPhone": "شمېره نشته",
  "contacts.loadFailed": "ستاسو اړیکې لوستل نه شوې. بیا هڅه وکړئ.",
  "person.ping.nudge": "{name} په واټس‌اپ خبر کړو؟",
  "person.ping.nudgeSend": "وګورئ",
  "personEdit.export": "د حساب پاڼه صادره کړئ",
  "personEdit.exportFailed": "صادره نه شوه. بیا هڅه وکړئ.",
  "peopleRemoved.title": "له لېسته لرې شوي",
  "peopleRemoved.empty": "له لېسته څوک نه دي لرې شوي.",
  "peopleRemoved.emptySubtitle":
    "هغه پېرودونکي چې لرې یې کوئ، له خپلو ثبتونو سره دلته پاتې کېږي او بېرته یې راوستلی شئ.",
  "peopleRemoved.emptyCta": "بېرته",
  "peopleRemoved.removedAt": "{relative} لرې شو",
  "peopleRemoved.entryCount": "{n} ثبتونه",
  "peopleRemoved.entryCount.one": "1 ثبت",
  "peopleRemoved.restoreButton": "بېرته لېست ته راولئ",
  "peopleRemoved.restoredToast": "{name} بېرته ستاسو په لېست کې دی",
  "peopleRemoved.restoreFailed": "ونه شو. بیا هڅه وکړئ.",
  "peopleRemoved.relative.justNow": "همدا اوس",
  "peopleRemoved.relative.minutesAgo": "{n} دقیقې مخکې",
  "peopleRemoved.relative.hoursAgo": "{n} ساعته مخکې",
  "peopleRemoved.relative.daysAgo": "{n} ورځې مخکې",
  "peopleRemoved.relative.monthsAgo": "{n} میاشتې مخکې",
  "groups.filter": "ډلې",
  "groups.filterHelp": "ډلې غوره کړئ، څو د دې ډلو پېرودونکي ښکاره شي.",
  "groups.all": "ټول پېرودونکي",
  "groups.ungrouped": "بې ډلې",
  "groups.none": "هېڅ ډله نشته",
  "groups.manage": "ډلې تنظیم کړئ",
  "groups.help":
    "د دې کاټې لپاره خپلې ډلې جوړې کړئ. هر پېرودونکی په څو ډلو کې شاملېدای شي. ډلې لړلیک منظموي؛ د لاسرسي اجازه یا پاتې حسابونه نه بدلوي.",
  "groups.personAction": "د پېرودونکي ډلې",
  "groups.personHelp": "د دې پېرودونکي لپاره په دې کاټه کې یوه یا څو ډلې غوره کړئ.",
  "groups.members.help":
    "په دې ډله کې د پېرودونکو د شاملولو لپاره نښه پرې ولګوئ، او د ایستلو لپاره نښه لرې کړئ. بدلونونه د «بشپړ شو» په وهلو یا شاته تلو سره خوندي کېږي.",
  "groups.members.viewHelp": "په دې ډله کې پېرودونکي.",
  "groups.members.search": "پېرودونکي ولټوئ",
  "groups.members.none": "په دې ډله کې لا پېرودونکي نشته.",
  "groups.members.missing": "دا ډله نور نشته.",
  "groups.members.open": "ډله د پېرودونکو، سمولو او ړنګولو سره پرانیزي",
  "groups.memberCountOne": "{count} پېرودونکی",
  "groups.memberCount": "{count} پېرودونکي",
  "groups.empty": "لا ډلې نشته.",
  "groups.name": "د ډلې نوم",
  "groups.namePlaceholder": "لکه کورنۍ یا لوېدیځه محله",
  "groups.nameInvalid": "د ډلې لپاره له 1 تر 40 تورو نوم وکاروئ.",
  "groups.nameDuplicate": "په دې نوم له مخکې یوه ډله شته.",
  "groups.add": "ډله زیاته کړئ",
  "groups.view": "ډله: {name}",
  "groups.viewMany": "ډلې: {name}",
  "groups.clearFilter": "بیا ټول پېرودونکي ښيي",
  "reminders.channel": "د پېرودونکو یادونې",
  "credit.title": "د پور حدونه",
  "creditAlerts.title": "د پور ګډې خبرتیاوې",
  "creditAlerts.help":
    "د یوې قاعدې ټول شرطونه باید پوره شي. د هرې قاعدې پوره کېدل خبرتیا ورکولی شي. اسعار یو بل ته نه بدلېږي.",
  "creditAlerts.baseline":
    "اوسنی حساب د پیل ټکی دی. کله چې حد نوی پوره شي، خبرتیا درځي؛ له حد څخه په ښکته کېدو سره بیا چمتو کېږي.",
  "creditAlerts.defaultHelp": "دا قاعدې پر هر پېرودونکي جلا پلي کېږي.",
  "creditAlerts.usesDefault": "د کاټا اصلي قاعدې کارول کېږي",
  "creditAlerts.custom": "د دې پېرودونکي ځانګړې قاعدې",
  "creditAlerts.rule": "قاعده {n}",
  "creditAlerts.allConditions": "کله چې دا ټول شرطونه پوره شي، خبر راکړئ",
  "creditAlerts.collect": "هغوی ستاسې پوروړي دي",
  "creditAlerts.pay": "تاسې د هغوی پوروړي یاست",
  "creditAlerts.and": "او",
  "creditAlerts.or": "یا",
  "creditAlerts.atLeast": "لږ تر لږه",
  "creditAlerts.currency": "د پیسو واحد",
  "creditAlerts.amount": "مقدار",
  "creditAlerts.addCondition": "د اسعارو شرط زیاتول",
  "creditAlerts.addRule": "بله قاعده زیاتول",
  "creditAlerts.removeRule": "قاعده لرې کول",
  "creditAlerts.removeCondition": "شرط لرې کول",
  "creditAlerts.current": "اوسنی: {amount} {currency}",
  "creditAlerts.reached": "پوره شوی",
  "creditAlerts.notReached": "نه دی پوره شوی",
  "creditAlerts.unknown": "حساب نه دی موجود",
  "creditAlerts.off": "ګډې خبرتیاوې بندې دي. د پیل لپاره یوه قاعده زیاته کړئ.",
  "creditAlerts.save": "ګډې خبرتیاوې خوندي کول",
  "creditAlerts.saved": "ګډې خبرتیاوې خوندي شوې",
  "creditAlerts.reset": "د کاټا اصلي قاعدې کارول",
  "creditAlerts.resetDone": "د کاټا اصلي قاعدې بېرته راوګرځېدې",
  "creditAlerts.invalid":
    "د هر شرط لپاره مثبت مقدار ولیکئ. په هره قاعده کې هر اسعار یوازې یو ځل وکاروئ.",
  "creditAlerts.linkHelp": "د بېلابېلو اسعارو حدونه یوځای کړئ.",
  "notificationSettings.creditAlerts": "د پور د حد خبرتیاوې",
  "creditAlerts.notify.channel": "د پور د حد خبرتیاوې",
  "creditAlerts.notify.collect": "د یوه پېرودونکي پور تاسې ته د پور حد ته ورسېد.",
  "creditAlerts.notify.pay": "یوه پېرودونکي ته ستاسې پور د پور حد ته ورسېد.",
  "creditAlerts.notify.collectNamed": "تاسې ته د {name} پور د پور حد ته ورسېد.",
  "creditAlerts.notify.payNamed": "{name} ته ستاسې پور د پور حد ته ورسېد.",
  "creditAlerts.notify.limitCollect": "تاسې ته د یوه پېرودونکي پور د {currency} د پور حد ته ورسېد.",
  "creditAlerts.notify.limitPay": "یوه پېرودونکي ته ستاسې پور د {currency} د پور حد ته ورسېد.",
  "creditAlerts.notify.limitCollectNamed": "تاسې ته د {name} پور د {currency} د پور حد ته ورسېد.",
  "creditAlerts.notify.limitPayNamed": "{name} ته ستاسې پور د {currency} د پور حد ته ورسېد.",
  "credit.notifyOwners": "د پور حد ته په رسېدو مالک او مدیران خبر کړئ",
  "credit.notifyHelp":
    "په ټولو اسعارو کې دواړه حدونه رانغاړي. کله چې بیلانس له حد څخه ښکته شي، خبرتیا بیا چمتو کېږي.",
  "credit.saveNotifications": "د خبرتیا تنظیم خوندي کړئ",
  "credit.notifySaved": "د پور د حد خبرتیاوې خوندي شوې",
  "credit.notifySaveFailed": "د خبرتیا تنظیم خوندي نه شو. خپل انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "credit.notifyPartial":
    "د پور حد خوندي شو، خو د خبرتیا تنظیم خوندي نه شو. د خبرتیا تنظیم بیا خوندي کړئ.",
  "credit.notifyPartialUnavailable":
    "د پور حد خوندي شو. د خبرتیا تنظیم یې د سرور تازه کولو ته اړتیا لري او نه دی بدل شوی.",
  "credit.notifyUnavailable":
    "د پور د حد خبرتیاوې د سرور تازه کولو ته اړتیا لري. ستاسې د خبرتیا تنظیم نه دی بدل شوی.",
  "credit.defaultTitle": "د پور عمومي حد",
  "credit.defaultHelp":
    "پر هر هغه پېرودونکي پلي کېږي چې خپل ځانګړی حد نه لري، په راتلونکي کې ورزیاتېدونکي پېرودونکي هم پکې شامل دي. د پېرودونکي خپل حد تل لومړیتوب لري.",
  "credit.usesDefault":
    "دا پېرودونکی خپل ځانګړی حد نه لري، نو د کاټې عمومي حد پرې پلي کېږي. دلته په خوندي کولو سره ورته ځانګړی حد ټاکئ.",
  "credit.defaultRow": "د پور عمومي حد",
  "credit.defaultRowHint": "د هغو پېرودونکو لپاره چې خپل حد نه لري",
  "credit.maxCollect": "تر ټولو ډېر پور چې هغوی یې زموږ پوروړي کېدای شي",
  "credit.currency": "د پور د حد اسعار",
  "credit.currencyHelp": "هر اسعار خپل جلا حدونه لري. پیسې نه یوځای کېږي او نه بدلېږي.",
  "credit.balanceHelp": "حدونه د پاتې پور له مخې حسابېږي. هغه ورکړه چې پور کموي، خبرداری نه راولي.",
  "credit.saveCurrency": "د {currency} حدونه خوندي کړئ",
  "credit.unsavedCurrencies": "اسعار چې بدلونونه یې نه دي خوندي شوي: {count}",
  "credit.outstanding": "پاتې پور: {amount}",
  "credit.discardTitle": "له خوندي کولو پرته وځئ؟",
  "credit.discardHelp":
    "د پور د حد ناخوندي شوي بدلونونه به له منځه ولاړ شي. خوندي شوي حدونه به پاتې شي.",
  "credit.discard": "بدلونونه پرېږدئ",
  "credit.maxPay": "تر ټولو ډېر پور چې موږ یې د هغوی پوروړي کېدای شو",
  "credit.unlimited": "حد نشته",
  "credit.warnMode": "یوازې خبرداری",
  "credit.hardMode": "پر مامورینو محدودیت ولګوئ",
  "credit.editorsMode": "پر سمون کوونکو او مامورینو محدودیت ولګوئ",
  "credit.modeHelp":
    "خبرداری یا محدودیت غوره کړئ. د غړو جلا اجازې بدلولی شي چې څوک باید حتمي حد مراعات کړي.",
  "credit.hardHelp":
    "هغه کارکوونکي چې حتمي حد پرې پلي کېږي، د هغو ثبتونو لپاره چې د پور کچه بدلوي، انټرنېټي کتنې ته اړتیا لري. هغه ثبتونه چې شته پور کموي، لا هم اجازه لري. مالک او مدیران له حدونو اوښتی شي؛ د غړو استثناوې یوازې پر حتمي حدونو پلي کېږي.",
  "credit.forCustomer": "د {name} لپاره",
  "credit.zeroHelp": "که حد نه غواړئ، ځای تش پرېږدئ. 0 په هغه لوري کې د هېڅ پور اجازه نه ورکوي.",
  "credit.loadFailed": "حدونه راوړل نه شول. شاته لاړ شئ او بیا یې پرانیزئ.",
  "credit.limitLeft": "حد {limit} · {left} پاتې",
  "credit.limitOver": "حد {limit} · {over} تر حد ډېر",
  "credit.clerksNeedSignIn":
    "د محدودیتونو له فعالولو مخکې، له هر اړوند کارکوونکي وغواړئ چې ننوځي او معلومات همغږي کړي.",
  "credit.warning": "دا ثبت د پور له حده اوړي",
  "credit.blocked": "د پور له حده واوښت. دا ثبت خوندي نه شو.",
  "transfer.refused": "لېږد رد شو. د دواړو حسابونو بیلانس پر خپل حال پاتې دی.",
  "credit.pending": "د سرور تایید ته په تمه",
  "credit.pendingChange": "دا بدلون د سرور تایید ته په تمه دی. خوندي شوی ثبت نه دی بدل شوی.",
  "credit.refusedChange":
    "دا بدلون رد شو، ځکه د پور له حده اوړي. خوندي شوی ثبت نه دی بدل شوی.",
  "credit.intentEdit": "ثبت سم کړئ",
  "credit.intentDelete": "ثبت ړنګ کړئ",
  "credit.pendingHold": "په تمه دي چې سرور حد وګوري. تر تایید پورې هېڅ شی مه سپارئ.",
  "credit.signInToSend": "نه دي لېږل شوي: ننوځئ چې سرور یې وګوري",
  "credit.refusalOne": "حد د {name} یو ثبت ودراوه: {what}، {when}",
  "credit.refusalMany":
    "حد په تېرو 30 ورځو کې {count} ثبتونه ودرول. وروستی د {name} له خوا: {what}، {when}",
  "credit.refusalSomeone": "یو کارکوونکی",
  "credit.refused": "د پور له حده واوښت — ثبت نه شو",
  "credit.intentsTitle": "په تمه / نه دي ثبت شوي",
  "credit.onlineSave":
    "چې ننوځئ، د حد هر ځل خوندي کول انټرنېټ ته اړتیا لري، څو ټول ټیلیفونونه یو شان قاعده ولري.",
  "credit.saveFailed": "حدونه خوندي نه شول. خپل انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "credit.limitInvalid": "صفر یا مثبت مبلغ ولیکئ چې تر دوو اعشاري ځایونو پورې ولري",
  "credit.recorded": "ثبت شو",
  "credit.statusOver": "د پور له حده اوښتی",
  "credit.statusReached": "د پور حد ته رسېدلی",
  "credit.statusNear": "د پور حد ته نږدې",
  "credit.save": "حدونه خوندي کړئ",
  "credit.saved": "د پور حدونه خوندي شول",
  "reminders.title": "یادونې",
  "sharedDue.personal": "یوازې زه",
  "sharedDue.both": "موږ دواړه",
  "sharedDue.offer": "د حساب د تصفیې لپاره یوه ورځ وټاکئ",
  "sharedDue.offerDescription": "که حساب لا پاتې وي، کاتا به دواړو ته یادونه وکړي.",
  "sharedDue.chooseDate": "نېټه وټاکئ",
  "sharedDue.hint":
    "که ثبت تایید شوی وي او حساب لا پاتې وي، دواړه به په کاټه کې یادونه ترلاسه کړئ. د ټیلیفون خبرتیاوې د هر کس په امستنو پورې اړه لري.",
  "sharedDue.notificationsTitle": "ګډه یادونه ټاکل شوې ده",
  "sharedDue.notificationsOff":
    "پر خپل ټیلیفون د یادونې ترلاسه کولو لپاره د کاتا خبرتیاوې فعالې کړئ.",
  "sharedDue.notificationsPending": "د ټیلیفون خبرتیاوې لا چمتو نه دي. یادونه په کاتا کې کتلای شئ.",
  "sharedDue.otherNotificationsOff":
    "تر څو چې بل کس د ټیلیفون خبرتیاوې فعالې کړي، ښايي یادونه یوازې په کاتا کې وویني.",
  "sharedDue.save": "موږ دواړو ته یادونه وکړه",
  "sharedDue.removed": "ګډه یادونه ړنګه شوه.",
  "sharedDue.unavailable": "اوس داسې ګډ حساب نشته چې یادونه ورته وټاکئ.",
  "sharedDue.changed": "پاتې حساب یا یادونه بدله شوې ده. له خوندي کولو مخکې تازه معلومات وګورئ.",
  "sharedDue.loadFailed": "ګډه یادونه پرانیستل نه شوه. د انټرنېټ اړیکه وګورئ او بیا هڅه وکړئ.",
  "sharedDue.saveFailed": "بدلون تایید نه شو. د ګډې یادونې د کتلو لپاره یې بیا پرانیزئ.",
  "reminders.personal": "یوازې ستاسې لپاره په دې ټیلیفون کې دي. پېرودونکي ته څه نه لېږل کېږي.",
  "reminders.add": "یادونه زیاته کړئ",
  "reminders.once": "یو ځل",
  "reminders.daily": "هره ورځ",
  "reminders.weekly": "هره اونۍ",
  "reminders.monthly": "هره میاشت",
  "reminders.chooseWeekdays": "هرې ورځې چې غواړئ، غوره یې کړئ.",
  "reminders.chooseOneDay": "لږ تر لږه یوه ورځ غوره کړئ.",
  "reminders.repeatEvery": "تکرار په هرو",
  "reminders.oneMonth": "1 میاشت",
  "reminders.monthCount": "{months} میاشتې",
  "reminders.monthlyDate": "د تکرار ورځ او میاشت (میلادي)",
  "reminders.monthlyCalendar":
    "میاشتنۍ یادونې د میلادي کلیز له مخې دي. له 1 تر 28 ورځ غوره کړئ، څو دا نېټه په هره میاشت کې وي.",
  "reminders.monthDayRange": "له 1 تر 28 یوه ورځ غوره کړئ.",
  "reminders.onMonthlyDay": "د هرې میلادي میاشتې په {day} ورځ، په {time}",
  "reminders.onMonthInterval": "په هرو {months} میلادي میاشتو کې، په {day} ورځ، په {time}",
  "reminders.scheduleLimit":
    "په دې ټیلیفون کې د دې مهالوېش د خبرتیاوو لپاره نور ځای نشته. د اونۍ لږې ورځې یا اوږده موده غوره کړئ، یا بله یادونه لرې کړئ.",
  "reminders.date": "نېټه",
  "reminders.time": "وخت",
  "reminders.weekday": "د اونۍ ورځ",
  "reminders.everyDay": "هره ورځ په {time}",
  "reminders.everyWeekday": "هره {weekday} په {time}",
  "reminders.next": "راتلونکې: {date}",
  "reminders.due": "وخت یې رسېدلی",
  "reminders.dueShortcut": "د هغو یادونو شمېر چې وخت یې رسېدلی: {count}",
  "reminders.all": "ټولې",
  "reminders.empty": "دلته لا یادونې نشته.",
  "reminders.noDue": "د هېڅ یادونې وخت نه دی رسېدلی.",
  "reminders.markDone": "د بشپړې شوې په نښه کړئ",
  "reminders.saved": "یادونه خوندي شوه.",
  "reminders.future": "راتلونکې نېټه او وخت غوره کړئ.",
  "reminders.unavailable": "دا پېرودونکی نور نشته.",
  "reminders.permissionDenied": "خوندي شوه. خبرتیاوې بندې دي؛ دا یادونه به په Kaata کې ښکاره شي.",
  "reminders.notificationsOff":
    "د Kaata خبرتیاوې بندې دي، نو یادونې یوازې په اپ کې ښکاري. په خپل وخت د خبرتیا لپاره یې په امستنو کې فعالې کړئ.",
  "reminders.permissionUnavailable": "خوندي شوه. دا نسخه په Kaata کې دننه د یادونو ملاتړ کوي.",
  "reminders.nativeFailed":
    "خوندي شوه. د ټیلیفون خبرتیاوې مهالویش نه شوې؛ یادونه په Kaata کې پاتې ده.",
  "reminders.limit": "دا ټیلیفون تر 40 پورې فعالې یادونې لرلی شي.",
  "reminders.loadFailed":
    "په دې ټیلیفون کې یادونې ونه لوستل شوې. بیا هڅه وکړئ؛ که ستونزه دوام وکړي، Kaata له سره پرانیزئ.",
  "reminders.notifyBody": "د پېرودونکي د یادونې وخت رسېدلی. د لیدلو لپاره یې Kaata پرانیزئ.",
  "reminders.notifyBodyNamed":
    "وخت دی چې {name} ته د حساب یادونه وکړئ. د لېږلو لپاره Kaata پرانیزئ.",
  "entry.settledLocked":
    "دا حساب تصفیه شوی. د سمولو لپاره یې نوی ثبت ولیکئ.",
  "entry.hawalaLocked": "دا له یوې حوالې راغلی. د بدلولو لپاره حواله پرانیزئ.",
  // Tally calculator
  "calculator.open": "حسابګر پرانیزئ",
  "calculator.title": "حسابګر",
  "calculator.close": "حسابګر وتړئ",
  "calculator.nextNote": "یادښت ته لاړ شئ",
  "calculator.useAmount": "مبلغ وکاروئ",
  "calculator.expression": "محاسبه",
  "calculator.result": "پایله",
  "calculator.history": "تېرې محاسبې",
  "calculator.historyTitle": "د دې ثبت محاسبې",
  "calculator.historyEmpty": "ستاسو محاسبې به دلته ښکاره شي.",
  "calculator.clearHistory": "تېرې محاسبې پاکې کړئ",
  "calculator.backToCalculator": "بېرته حسابګر ته",
  "calculator.recallCalculation": "محاسبه بیا وکاروئ: {expression}",
  "calculator.clear": "ټول پاک کړئ",
  "calculator.delete": "وروستی رقم پاک کړئ",
  "calculator.add": "جمع کړئ",
  "calculator.subtract": "تفریق کړئ",
  "calculator.multiply": "ضرب کړئ",
  "calculator.divide": "ووېشئ",
  "calculator.percent": "سلنه",
  "calculator.equals": "پایله محاسبه کړئ",
  "calculator.sign": "نښه بدله کړئ",
  "calculator.parentheses": "قوسونه",
  "calculator.doubleZero": "دوه صفرونه",
  "calculator.decimal": "اعشاري ټکی",
  "calculator.memory": "حافظه",
  "calculator.memoryClear": "حافظه پاکه کړئ",
  "calculator.memoryRecall": "د حافظې شمېره وکاروئ",
  "calculator.memoryAdd": "پایله د حافظې له شمېرې سره جمع کړئ",
  "calculator.memorySubtract": "پایله د حافظې له شمېرې څخه تفریق کړئ",
  "calculator.invalid": "محاسبه بیا وګورئ.",
  "calculator.divisionByZero": "پر صفر وېشل نه شي کېدای.",
  "calculator.tooComplex": "دا محاسبه ډېره اوږده ده. څو برخې ترې لرې کړئ.",
  "calculator.tooLarge": "دا مبلغ د یوه ثبت لپاره ډېر لوی دی.",
  "calculator.positiveAmount": "له صفر څخه لوی مبلغ وکاروئ.",
  "calculator.incomplete": "د مبلغ د کارولو لپاره محاسبه بشپړه کړئ.",
  "calculator.rounded": "تر ۲ اعشاري ځایونو پورې نږدې شوی",
  "calculator.memoryEmpty": "حافظه تشه ده",
  "calculator.helper": "دلته محاسبه وکړئ، بیا مبلغ په خپل ثبت کې وکاروئ.",
  "entry.amount.label": "مبلغ (AFN)",
  "entry.note.label": "یادښت",
  "entry.date.label": "نېټه او وخت",
  "entry.time.label": "وخت",
  "entry.more.show": "نور وښایئ",
  "entry.more.hide": "لږ وښایئ",
  "entry.currency.label": "اسعار",
  "entry.currency.fixed":
    "د دې ثبت اسعار ثابت دي. د بل اسعارو لپاره نوی ثبت زیات کړئ.",
  "entry.currency.disabled": "دا اسعار نور د دې کاټې لپاره فعال نه دي. فعال اسعار وټاکئ.",
  "currency.view": "د اسعارو لید",
  "entry.note.placeholder": "اوړه او چای",
  "entry.save": "خوندي کړئ",
  "entry.saveChanges": "بدلونونه خوندي کړئ",
  "entry.context.to": "ته",
  "entry.context.from": "له",
  "entry.edit.title": "سمون · {verb}",
  "entry.edit.hint":
    "لوری نه شي بدلېدای. د «{otherVerb}» د ثبتولو لپاره دا ثبت ړنګ کړئ او نوی ورزیات کړئ.",
  "entry.notFound": "دا ثبت نور دلته نشته.",
  "entry.showDetails": "د ثبت جزییات وښایئ",
  "entry.left.theyOwe": "پاتې طلب {amount}",
  "entry.left.youOwe": "پاتې پور {amount}",
  "entry.left.settled": "تصفیه",
  "entry.hideDetails": "د ثبت جزییات پټ کړئ",
  "entry.options": "د ثبت غوراوي",
  "entry.addedBy": "د {name} له خوا ورزیات شوی",
  "entry.editedBy": "{name} سمون ورکړی",
  "entry.editedByOnly": "{name} سمون ورکړی",
  "entry.by.you": "تاسو",
  "entry.by.self": "{name} (تاسو)",
  "entry.by.someone": "بل غړی",
  "entry.invalidAmount": "له صفر څخه لوی مبلغ ولیکئ، تر دوو اعشاري ځایونو پورې",
  "entry.noActiveVault": "فعاله کاټه نشته. د دوام لپاره یوه جوړه کړئ.",
  "entry.vaultArchived": "دا کاټه ړنګه شوې ده. بېرته یې را وګرځوئ یا بله وټاکئ.",
  "entry.saved": "ثبت خوندي شو",
  "entry.updated": "ثبت تازه شو",
  "entry.edit.changed":
    "دا ثبت د سمون پر مهال بدل شوی دی. د تازه معلوماتو لپاره یې بیا پرانیزئ.",
  "entry.currency.editHint": "مبلغ هماغه لیکل شوی عدد پاتې کېږي. که اړتیا وي، بدل یې کړئ.",
  "entry.currency.needsSync":
    "د دې ثبت د تازه کولو لپاره انټرنېټ سره وصل شئ، بیا یې د اسعارو بدلولو هڅه وکړئ.",
  "entry.deleted": "ثبت ړنګ شو",
  "entry.deleteFailed": "ړنګول ونه شول. بیا هڅه وکړئ.",
  "entry.saveFailed": "خوندي کول ونه شول. بیا هڅه وکړئ.",
  "entry.roleDenied": "تاسو دلته یوازې کتلی شئ. له مالک څخه اجازه وغواړئ.",
  "entry.signingUnavailable":
    "د خوندي ثبت چمتو کول ونه شول. بیا هڅه وکړئ؛ که ستونزه دوام وکړي، کاټه بیا پرانیزئ.",
  "projectionConflicts.toast.roleGate": "ستاسو واک بدل شوی دی؛ دا بدلون خوندي نه شو.",
  "projectionConflicts.toast.serverRejected":
    "سرور ستاسو وروستی بدلون ونه مانه. مهرباني وکړئ معلومات تازه کړئ.",
  "entry.amount.labelTemplate": "مبلغ ({code})",
  "auditLog.title": "فعالیت",
  "auditLog.noViewerAccess": "کتونکي د فعالیتونو مخینې ته لاسرسی نه لري.",
  "auditLog.toast.noActive": "فعاله کاټه نشته",
  "auditLog.toast.loadFailed": "د فعالیتونو مخینه پورته نه شوه",
  "auditLog.notAvailable.title": "فعالیت نشته",
  "auditLog.notAvailable.body": "دا کاټه په سرور کې د فعالیتونو مخینه نه لري.",
  "auditLog.empty.title": "تر اوسه فعالیت نشته",
  "auditLog.empty.body": "د دې کاټې فعالیتونه — ثبتونه، کسان او امستنې — به دلته ښکاري.",
  "auditLog.endOfHistory": "د مخینې پای",
  "auditLog.system": "سیستم",
  "auditLog.kind.inviteIssued": "بلنه ولېږل شوه",
  "auditLog.kind.inviteAccepted": "بلنه ومنل شوه",
  "auditLog.kind.roleChanged": "ونډه بدله شوه",
  "auditLog.kind.memberRevoked": "غړی لرې شو",
  "auditLog.kind.memberLeft": "غړی ووت",
  "auditLog.kind.vaultArchived": "کاټه ړنګه شوه",
  "auditLog.kind.vaultUnarchived": "کاټه بېرته راوګرځول شوه",
  "auditLog.kind.transferInitiated": "د مالکیت سپارل پیل شول",
  "auditLog.kind.transferCompleted": "مالکیت وسپارل شو",
  "auditLog.kind.local.addedMember": "غړی زیات شو",
  "auditLog.kind.local.addedMemberAs": "غړی د {role} په توګه زیات شو",
  "auditLog.kind.local.roleChangedTo": "ونډه {role} ته بدله شوه",
  "auditLog.kind.local.currencyChanged": "د پیسو ډول بدل شو",
  "auditLog.kind.local.currencyChangedTo": "د پیسو ډول {value} ته بدل شو",
  "auditLog.kind.local.personDefaultCurrencySet": "د دې کس اصلي اسعار: {code}",
  "auditLog.kind.local.personDefaultCurrencyReset": "د دې کس اسعار اوس په اتومات ډول ټاکل کېږي",
  "auditLog.kind.local.renamed": "د کاټې نوم بدل شو",
  "auditLog.kind.local.renamedTo": "نوم {value} ته بدل شو",
  "auditLog.kind.local.settingChanged": "امستنه بدله شوه",
  "auditLog.kind.local.settingChangedKey": "امستنه بدله شوه: {key}",
  "auditLog.kind.local.shopProfileUpdated": "د دوکان پېژندپاڼه تازه شوه",
  "auditLog.kind.local.entryAdded": "ثبت زیات شو",
  "auditLog.kind.local.entryEdited": "ثبت سم شو",
  "auditLog.kind.local.entryDeleted": "ثبت ړنګ شو",
  "auditLog.kind.local.personAdded": "کس زیات شو",
  "auditLog.kind.local.personRenamed": "د کس نوم بدل شو",
  "auditLog.kind.local.personNoteUpdated": "د پېرودونکي یادښت بدل شو",
  "auditLog.kind.local.personArchived": "کس ارشیف شو",
  "auditLog.kind.local.personUnarchived": "کس له ارشیفه راوایستل شو",
  "auditLog.target": "موخه: {id}",
  "auditLog.relative.justNow": "همدا اوس",
  "auditLog.relative.minutesAgo": "{n} دقیقې مخکې",
  "auditLog.relative.hoursAgo": "{n} ساعته مخکې",
  "auditLog.relative.daysAgo": "{n} ورځې مخکې",
  "auditLog.relative.monthsAgo": "{n} میاشتې مخکې",
  "menu.title.profile": "پروفایل او تنظیمات",
  "menu.title.vaultSwitcher": "کاټه بدله کړئ",
  "menu.thisKaata.settings": "دا کاټه اداره کړئ",
  "menu.currentKaata": "اوسنۍ کاټه",
  "menu.account.settings": "د حساب تنظیمات",
  "menu.account.settings.hint": "امنیت، ژبه او محرمیت",
  "menu.help": "مرسته",
  "menu.guide.hint": "ویډیو وګورئ یا ګام په ګام لارښوونې ولولئ",
  "menu.allKaatas": "ټولې کاټې",
  "menu.allKaatas.empty": "تراوسه کاټې نشته.",
  "menu.allKaatas.empty.withArchived": "فعاله کاټې نشته.",
  "menu.allKaatas.add": "کاټه ورزیاته کړئ",
  "menu.allKaatas.scan": "د نښلولو کوډ سکین کړئ",
  "menu.allKaatas.scan.hint": "له بل ټیلیفون څخه له شته کاټې سره یوځای شئ",
  "menu.allKaatas.switched": "کاټه بدله شوه",
  "menu.allKaatas.switchFailed": "کاټه بدله نه شوه",
  "menu.allKaatas.archived.view": "ړنګې شوې ({count})",
  "menu.allKaatas.options": "د {name} انتخابونه",
  "menu.allKaatas.deleteHint": "له ټولو ورکېږي. تر ۳۰ ورځو پورې یې بېرته راګرځولای شئ.",
  "menu.allKaatas.deleteOwnerOnly": "یوازې مالک یې ړنګولای شي",
  "menu.allKaatas.restoreOwnerOnly": "یوازې مالک یې بېرته راګرځولای شي",
  "vaultArchived.title": "ړنګې شوې کاټې",
  "vaultArchived.empty": "ړنګې شوې کاټې نشته.",
  "vaultArchived.emptySubtitle": "ړنګه شوې کاټه دلته تر ۳۰ ورځو پورې پاتې کېږي.",
  "vaultArchived.emptyCta": "کاټو ته ستانه شئ",
  "vaultArchived.restoreButton": "بېرته یې را وګرځوئ",
  "vaultArchived.restoredToast": "{name} بېرته راوګرځول شوه",
  "vaultArchived.restoreFailed": "کاټه بېرته راوګرځول نه شوه",
  "vaultArchived.daysLeft": "د بېرته راګرځولو {n} ورځې پاتې دي",
  "vaultArchived.lastDay": "د بېرته راګرځولو وروستۍ ورځ",
  "vaultArchived.onlyHere": "په همدې ټیلیفون کې پاتې ده",
  "vaultPicker.manage": "اوسنۍ کاټه اداره کړئ",
  "menu.sync": "همغږي",
  "menu.sync.never": "تراوسه همغږې شوې نه ده",
  "menu.sync.justNow": "همدا اوس",
  "menu.sync.minAgo": "{n} دقیقې مخکې",
  "menu.sync.hrAgo": "{n} ساعته مخکې",
  "menu.sync.dayAgo": "{n} ورځې مخکې",
  "menu.sync.status.busy": "بیک‌اپ جوړېږي…",
  "menu.sync.status.never": "تراوسه بیک‌اپ نه دی جوړ شوی؛ له انټرنېټ سره په نښلېدو به جوړ شي.",
  "menu.sync.status.ok": "بیک‌اپ جوړ شوی • {when}",
  "menu.sync.cloud": "د کلاوډ بیک‌اپ",
  "menu.sync.cloud.hint":
    "د دې کاټې بیک‌اپ جوړوي او د انټرنېټ له لارې یې ستاسو له نورو ټیلیفونونو سره همغږې کوي.",
  "menu.sync.cloud.hintOff": "بند دی؛ دا کاټه یوازې له نږدې ټیلیفونونو سره همغږې کېږي.",
  "menu.sync.cloud.onToast": "د کلاوډ بیک‌اپ فعال شو.",
  "menu.sync.cloud.offToast": "د کلاوډ بیک‌اپ بند شو.",
  "menu.sync.cloud.failed": "د کلاوډ بیک‌اپ بدل نه شو.",
  "menu.sync.done": "همغږي شوه ({pulled} ترلاسه، {pushed} ولېږل شول)",
  "menu.sync.failed": "همغږي ناکامه شوه",
  "menu.sync.offline": "داسې ښکاري چې له انټرنېټ سره نه یاست نښتي.",
  "menu.sync.header.never": "—",
  "menu.sync.shopMode": "له نږدې ټیلیفونونو سره همغږي",
  "menu.sync.shopMode.hint":
    "د بلوتوث یا وای‌فای له لارې همغږي روانه ساتي، ان که کاټه بنده وي. انټرنېټ ته اړتیا نشته.",
  "menu.sync.shopMode.hintWithPeers": "{count} نږدې ټیلیفونونه",
  "menu.sync.shopMode.hintOnePeer": "۱ نږدې ټیلیفون",
  "menu.sync.shopMode.hintLooking": "نږدې ټیلیفونونه لټول کېږي…",
  "menu.sync.shopMode.failed": "له نږدې ټیلیفونونو سره همغږي بدله نه شوه.",
  "menu.sync.shopMode.fgsFailed":
    "له نږدې ټیلیفونونو سره همغږي پیل نه شوه؛ مهرباني وکړئ د خبرتیاوو اجازه ورکړئ او بیا هڅه وکړئ.",
  "menu.sync.shopMode.startedToast": "له نږدې ټیلیفونونو سره همغږي فعاله شوه.",
  "menu.sync.bgSync": "په شالید کې همغږي",
  "menu.sync.bgSync.hint": "همغږي روانه ساتي، ان که کاټه بنده وي. لږه زیاته بیټرۍ کاروي.",
  "menu.sync.bgSync.hintOff": "یوازې هغه مهال همغږي کېږي چې کاټه پرانیستې وي.",
  "menu.sync.bgSync.onToast": "په شالید کې همغږي فعاله شوه.",
  "menu.sync.bgSync.offToast": "په شالید کې همغږي بنده شوه.",
  "menu.sync.bgSync.failed": "په شالید کې همغږي بدله نه شوه.",
  "menu.ble.permRationale.title": "د نږدې ټیلیفونونو د موندلو لپاره د بلوتوث اجازه ورکړئ",
  "menu.ble.permRationale.body":
    "کاټه په دوکان کې ستاسو د بل ټیلیفون او د کارکوونکو د ټیلیفونونو د موندلو لپاره بلوتوث کاروي. انټرنېټ ته اړتیا نشته. موږ هېڅکله ستاسو موقعیت نه شریکوو.",
  "menu.ble.permRationale.continue": "دوام ورکړئ",
  "menu.ble.permRationale.cancel": "اوس نه",
  "menu.ble.permDenied.title": "د بلوتوث اجازه اړینه ده",
  "menu.ble.permDenied.body":
    "له نږدې ټیلیفونونو سره همغږي ستاسو د نورو ټیلیفونونو د موندلو لپاره د بلوتوث اجازې ته اړتیا لري. د اجازې ورکولو لپاره تنظیمات پرانیزو؟",
  "menu.ble.permDenied.openSettings": "تنظیمات پرانیزئ",
  "menu.ble.permDenied.cancel": "اوس نه",
  "menu.ble.unsupported":
    "دا ټیلیفون د بلوتوث خپرونه نه شي کولای؛ له نږدې ټیلیفونونو سره همغږي دلته کار نه کوي.",
  "menu.ble.adapterOff": "بلوتوث بند دی. له نږدې ټیلیفونونو سره د همغږۍ لپاره یې فعال کړئ.",
  "menu.ble.peripheralUnsupported":
    "ستاسو ټیلیفون نورو ته د بلوتوث خپرونه نه شي کولای، خو د کاټې نږدې ټیلیفونونه موندلی شي. له بل ټیلیفون څخه وغواړئ چې نږدې همغږي فعاله کړي.",
  "menu.ble.peerHandshakeFailed":
    "له نږدې ټیلیفون سره نښلېدل ونه شول. کېدای شي د بلې کاټې وي یا یې د ننوتلو موده پای ته رسېدلې وي.",
  "menu.ble.peerDecryptFailed": "له نږدې ټیلیفون سره اړیکه پرې شوه. بیا هڅه کېږي.",
  "menu.ble.peerOutdated": "یوه نږدې کاټه له همغږۍ مخکې تازه کولو ته اړتیا لري.",
  "menu.battery.title": "وروستی ګام: په شالید کې د کار اجازه ورکړئ",
  "menu.battery.description":
    "له نږدې ټیلیفونونو سره د همغږۍ لپاره Android باید د کاټې د بلوتوث لټون روان وساتي، ان که ټیلیفون مو قلف وي یا په جېب کې وي. بل ګام: تنظیمات ← بیټرۍ ← بې محدودیت.",
  "menu.battery.confirm": "تنظیمات پرانیزئ",
  "menu.battery.skip": "تېر شئ؛ له نږدې ټیلیفونونو سره همغږي بنده کړئ",
  "menu.oemAutostart.title": "کاټې ته د خپل‌سري پیل اجازه ورکړئ",
  "menu.oemAutostart.description":
    "ستاسو د ټیلیفون جوړوونکی ښايي د بیټرۍ له اجازې سره هم کاټه په شالید کې بنده کړي. په بل مخ کې کاټه ومومئ او خپل‌سری پیل (یا «محدود یې مه کړئ / په شالید کې اجازه ورکړئ») فعال کړئ.",
  "menu.oemAutostart.confirm": "د خپل‌سري پیل تنظیمات پرانیزئ",
  "menu.account": "حساب",
  "menu.account.signIn": "د ګوګل له لارې ننوځئ",
  "menu.account.signIn.choose": "ننوځئ",
  "menu.account.signIn.apple": "د اپل له لارې ننوځئ",
  "menu.account.signIn.email": "د برېښنالیک له لارې ننوځئ",
  "menu.account.signIn.toast": "حساب ته ننوتئ",
  "menu.account.signIn.partialToast":
    "حساب ته ننوتئ، خو {count} کاټې بېرته راوګرځول نه شوې. د بیا هڅې لپاره بیا ننوځئ.",
  "menu.account.signIn.failed": "ننوتل ونه شول؛ بیا هڅه وکړئ",
  "menu.account.signIn.signingIn": "حساب ته ننوتل کېږي…",
  "menu.account.signIn.restoring": "ستاسو کاټې بېرته راګرځول کېږي…",
  "menu.account.signOut": "له حسابه ووځئ",
  "menu.account.signOut.pending": "له حسابه وتل کېږي…",
  "menu.account.signOut.toast": "له حسابه ووتئ",
  "menu.account.signOut.failed": "له حسابه وتل ونه شول؛ بیا هڅه وکړئ",
  "menu.account.signOut.confirm.title": "له حسابه وځئ؟",
  "menu.account.signOut.confirm.body":
    "له {email} څخه به ووځئ. ستاسو د ټیلیفون کاټې دلته پاتې کېږي، خو تر بیا ننوتلو پورې د کلاوډ همغږي او بېرته راګرځول کار نه کوي.",
  "menu.account.signOut.confirm.bodyGeneric":
    "ستاسو د ټیلیفون کاټې دلته پاتې کېږي، خو تر بیا ننوتلو پورې د کلاوډ همغږي او بېرته راګرځول کار نه کوي.",
  "menu.account.signOut.confirm.cta": "له حسابه ووځئ",
  "menu.account.switch": "حساب بدل کړئ",
  "menu.account.localOnlyHint": "د بیک‌اپ او د ټیلیفونونو ترمنځ د همغږۍ د فعالولو لپاره ننوځئ.",
  "menu.about": "په اړه",
  "members.singular": "{count} غړی",
  "members.plural": "{count} غړي",
  "ownershipTransfer.title": "مالکیت وسپارئ",
  "ownershipTransfer.intro":
    "یو څوک راوبلئ چې د دې کاټې مالکیت واخلي. تر هغه چې بلنه ومني، تاسو مالک پاتې کېږئ؛ بیا به د سمونګر په توګه لاسرسی لرئ. تر سپارلو مخکې ټول هغه ټیلیفونونه تازه کړئ چې دا کاټه کاروي.",
  "ownershipTransfer.ownerOnly": "یوازې مالک د دې کاټې مالکیت سپارلای شي.",
  "ownershipTransfer.signedOut": "د مالکیت د بلنې جوړولو لپاره ننوځئ.",
  "ownershipTransfer.offline": "د مالکیت د دې بلنې د سمبالولو لپاره له انټرنېټ سره وصل شئ.",
  "ownershipTransfer.unavailable":
    "تر سپارلو مخکې باید دا کاټه فعاله وي، بشپړه همغږې شوې وي او مالکیت یې ستاسو په ننوتلي حساب پورې تړلی وي.",
  "ownershipTransfer.loadFailed": "د مالکیت بلنې ونه کتل شوې. د لینک تر جوړولو مخکې بیا هڅه وکړئ.",
  "ownershipTransfer.refresh": "حالت وګورئ",
  "ownershipTransfer.recipient": "نوی مالک",
  "ownershipTransfer.emailHint":
    "د منلو لپاره باید په همدې برېښنالیک ننوځي. بل چا ته د لینک لېږل هغه ته مالکیت نه ورکوي.",
  "ownershipTransfer.create": "د مالکیت لینک جوړ کړئ",
  "ownershipTransfer.confirmTitle": "نوي مالک ته بلنه ورکړئ؟",
  "ownershipTransfer.confirmBody":
    "{email} به وکولای شي د دې ټولې کاټې، د غړو او ګډو حسابونو په ګډون، مالکیت ومني. تر منلو پورې تاسو مالک پاتې کېږئ. تر منلو وروسته به د سمونګر په توګه پاتې شئ او یوازې نوی مالک به وکولای شي مالکیت بېرته تاسو ته وسپاري.",
  "ownershipTransfer.created": "د مالکیت بلنه جوړه شوه",
  "ownershipTransfer.pending": "د منلو په تمه",
  "ownershipTransfer.expires": "په {when} پای ته رسېږي",
  "ownershipTransfer.pendingHint":
    "تاسو لا هم مالک یاست. بلل شوی کس یوازې له ننوتلو او د دې بلنې تر منلو وروسته مالک کېږي.",
  "ownershipTransfer.linkNotStored":
    "د محرمیت لپاره، لینک یوازې په هغه پاڼه کې ښکاري چې پکې جوړ شوی. د نوي لینک د اخیستلو لپاره دا بلنه لغوه او بله جوړه کړئ.",
  "ownershipTransfer.shareEmail": "په برېښنالیک یې ولېږئ",
  "ownershipTransfer.shareMessage":
    "بلنه درکوم چې په کاټه کې د {name} مالک شئ. په هغه برېښنالیک ننوځئ چې بلنه ورته شوې او د مالکیت سپارل دلته وګورئ: {url}",
  "ownershipTransfer.emailSubject": "د {name} د مالکیت بلنه",
  "ownershipTransfer.shareUnavailable": "د پیغامونو اپ پرانیستل نه شو. لینک کاپي کولای شئ.",
  "ownershipTransfer.cancel": "بلنه لغوه کړئ",
  "ownershipTransfer.cancelTitle": "د مالکیت بلنه لغوه کړئ؟",
  "ownershipTransfer.cancelBody":
    "لینک به نور کار ونه کړي. تاسو به مالک پاتې شئ او بل چا ته به بلنه ورکولای شئ.",
  "ownershipTransfer.cancelled": "د مالکیت بلنه لغوه شوه",
  "ownershipTransfer.alreadyPending":
    "د مالکیت یوه بلنه له مخکې د منلو په تمه ده. تر بلې جوړولو مخکې یې حالت وګورئ یا یې لغوه کړئ.",
  "ownershipTransfer.selfTransfer": "بل کس وټاکئ. تاسو له مخکې د دې کاټې مالک یاست.",
  "ownershipTransfer.failed": "د مالکیت بلنه تازه نه شوه. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "ownershipTransfer.existingMember": "یو اوسنی غړی وټاکئ",
  "ownershipTransfer.existingMemberHint": "مالکیت نېغ هغه چا ته وسپارئ چې له مخکې په دې کاټه کې دی",
  "members.title": "غړي",
  "members.section.members": "غړي ({count})",
  "members.section.pending": "د منلو په تمه بلنې ({count})",
  "members.empty": "تر اوسه غړي نشته.",
  "members.finishingSetup": "د چمتووالي په حال کې",
  "members.finishingSetupHint": "بلنه منل شوې ده. غړیتوب لا هم همغږي کېږي.",
  "members.rejoin.section": "بیا یوځای کېدو ته چمتو",
  "members.rejoin.hint":
    "دې پخوانیو غړو نوې بلنه منلې ده. د بیا یوځای کېدو لپاره یې لاسرسی بېرته ورکړئ.",
  "members.rejoin.restore": "لاسرسی بېرته ورکړئ",
  "members.rejoin.restoring": "لاسرسی بېرته ورکول کېږي…",
  "members.rejoin.confirmTitle": "د دې غړي لاسرسی بېرته ورکړئ؟",
  "members.rejoin.confirmBody":
    "{name} ستاسو نوې بلنه د {role} په توګه منلې ده. دې کاټې ته یې لاسرسی بېرته ورکړئ؟",
  "members.rejoin.saved": "د {name} لاسرسی بېرته ورکړل شو",
  "members.rejoin.failed":
    "د لاسرسي بېرته ورکول تایید نه شول. له بیا هڅې مخکې به د غړو لړ تازه شي.",
  "members.rejoin.loadFailed":
    "د بیا یوځای کېدو لپاره چمتو غړي ونه کتل شول. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "members.rejoin.retry": "بېرته راتلونکي غړي وګورئ",
  "members.nameUnavailable": "نوم نشته",
  "members.youSuffix": " (تاسو)",
  "members.transferBanner": "د مالکیت د سپارلو لپاره د یوه غړي نوم ووهئ.",
  "members.row.addMember": "غړی زیات کړئ",
  "members.row.addMember.hint": "د مخامخ نښلولو لپاره QR وښایئ — بې انټرنېټه هم کار کوي",
  "members.row.sendInvite": "د بلنې لینک ولېږئ",
  "members.row.sendInvite.hint": "د ګډون لینک په برېښنالیک ولېږئ — انټرنېټ غواړي",
  "members.expiresIn.soon": "ژر",
  "members.expiresIn.hours": "په {hours} ساعتونو کې",
  "members.expiresIn.days": "په {days} ورځو کې",
  "members.expiresLabel": "په {when} پای ته رسېږي",
  "members.toast.noActive": "فعاله کاټه نشته",
  "members.toast.loadFailed": "غړي پورته نه شول",
  "members.toast.roleUpdated": "ونډه تازه شوه",
  "members.toast.cannotChangeSelf": "خپله ونډه نه شئ بدلولای.",
  "members.toast.roleFailed": "ونډه بدله نه شوه",
  "members.toast.removed": "غړی لرې شو",
  "members.toast.removeFailed": "غړی لرې نه شو",
  "members.toast.transferred": "مالکیت {name} ته وسپارل شو",
  "members.toast.transferFailed": "مالکیت ونه سپارل شو",
  "members.toast.transferSyncRequired":
    "د مالکیت تر سپارلو مخکې باید د دې ټیلیفون همغږي بشپړه شي. له انټرنېټ سره وصل شئ، پرېږدئ دا کاټه همغږې شي، بیا هڅه وکړئ.",
  "members.toast.transferNotMember": "{name} نور د دې کاټې غړی نه دی. لېست تازه شو.",
  "members.toast.transferPartialRecovered":
    "مالکیت بشپړ ونه سپارل شو. څه نه دي بدل شوي — بیا هڅه وکړئ.",
  "members.toast.transferPartialUnrecovered":
    "مالکیت نیمګړی سپارل شوی: اوس دوه مالکان شته. د سمولو لپاره د یوه مالک غورنۍ پرانیزئ.",
  "members.sheet.title": "{name} سمبال کړئ",
  "members.sheet.makeEditor": "سمونګر یې کړئ",
  "members.sheet.makeViewer": "کتونکی یې کړئ",
  "members.sheet.makeManager": "سمبالوونکی یې کړئ",
  "members.rolesHelp":
    "سمبالوونکي کارکوونکي او د پور حدونه سمبالوي. یوازې مالکان سمبالوونکي ټاکلای، مالکیت سپارلای او دا کاټه ړنګولای شي.",
  "members.credit.action": "د پور د حد واکونه",
  "members.credit.title": "د پور واکونه · {name}",
  "members.credit.inherit": "د ونډې له مخې",
  "members.credit.inheritHint": "د دې غړي د ونډې لپاره د پېرودونکي ټاکلی محدودیت وکاروئ.",
  "members.credit.enforce": "کلک حدونه باید مراعات کړي",
  "members.credit.enforceHint":
    "ټول کلک حدونه پرې پلي کړئ، ان که د دې غړي ونډه ترې مستثنا وي. یوازې د خبرتیا حدونه به هماغسې خبرتیاوې پاتې شي.",
  "members.credit.bypass": "له حدونو اوښتلای شي",
  "members.credit.bypassHint":
    "دې غړي ته له کلکو حدونو د اوښتلو اجازه ورکړئ. د پور خبرتیاوې به لا هم ښکاري.",
  "members.credit.onlineRequired": "د غړي د واکونو د بدلولو لپاره ننوځئ او له انټرنېټ سره وصل شئ.",
  "members.credit.loadFailed": "اوسني واکونه پورته نه شول. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "members.credit.saveFailed": "واک خوندي نه شو. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "members.credit.memberNeedsSignIn":
    "له دې غړي وغواړئ چې ننوځي او همغږي وکړي، بیا یې د پور واک بدل کړئ.",
  "members.credit.saved": "د پور واک خوندي شو",
  "members.credit.working": "د پور واکونه کتل کېږي…",
  "members.appleHiddenEmail": "د اپل حساب · برېښنالیک پټ دی",
  "members.sheet.makeClerk": "کارکوونکی یې کړئ",
  "members.sheet.transfer": "مالکیت وسپارئ",
  "members.sheet.remove": "له کاټې یې لرې کړئ",
  "members.confirm.remove.title": "دا غړی لرې کړئ؟",
  "members.confirm.remove.body":
    "دې کاټې ته به یې لاسرسی سمدستي پای ته ورسېږي. پخواني کارونه یې په کاټه او د فعالیتونو په مخینه کې پاتې کېږي.",
  "members.confirm.remove.cta": "لرې کړئ",
  "members.confirm.transfer.title": "{name} مالک کړئ؟",
  "members.confirm.transfer.body":
    "ستاسو ونډه به سمونګر ته بدله شي. یوازې {name} به وکولای شي غړي زیات یا لرې کړي، امستنې بدلې کړي یا مالکیت بېرته تاسو ته وسپاري. دا بدلون به د هغوی د ټیلیفون په راتلونکې همغږۍ کې ښکاره شي.",
  "members.confirm.transfer.fallback": "دا غړی",
  "members.confirm.transfer.cta": "{name} مالک کړئ",
  "members.confirm.transfer.cta.fallback": "مالک یې کړئ",
  "ownershipAccept.title": "د مالکیت بلنه",
  "ownershipAccept.heading": "د {name} مالک شئ",
  "ownershipAccept.body":
    "{inviter} تاسو ته د دې کاټې مالکیت درسپاري. غړي او امستنې به یې تاسو سمبالوئ او ړنګولای یې هم شئ. هغه به د سمونګر په توګه پاتې شي. په هغه برېښنالیک ننوځئ چې بلنه یې ورته کړې.",
  "ownershipAccept.accept": "مالکیت ومنئ",
  "ownershipAccept.done": "د {name} د مالکیت بلنه ومنل شوه",
  "ownershipAccept.unavailable":
    "د مالکیت دا بلنه پای ته رسېدلې، لغوه شوې یا ستاسو حساب ته نشته. په هغه برېښنالیک ننوځئ چې مالک بلنه ورته کړې، یا د نوي لینک غوښتنه ترې وکړئ.",
  "inbox.title": "خبرتیاوې",
  "inbox.bell": "خبرتیاوې، {count} نالوستې",
  "inbox.unread": "نالوستې",
  "inbox.markAll": "ټولې د لوستل شویو په نښه کړئ",
  "inbox.seeAll": "ټولې خبرتیاوې وګورئ",
  "inbox.empty": "ټولې خبرتیاوې مو لوستې دي. د ګډو حسابونو بدلونونه به دلته ښکاره شي.",
  "inbox.unavailable": "د خبرتیاوو د راوړلو لپاره له انټرنېټ سره وصل شئ.",
  "inbox.signIn": "د ګډو حسابونو د خبرتیاوو د لیدلو لپاره ننوځئ.",
  "inbox.failed": "خبرتیاوې نوې نه شوې.",
  "inbox.retry": "د بیا هڅې لپاره ټک وکړئ.",
  "inbox.openFailed": "دا حساب پرانیستل نه شو. خپل انټرنېټ او د لاسرسي اجازه وګورئ.",
  "tab.notify.detail.new": "{name} یو ثبت ({amount}) زیات کړ. ویې منئ یا یې رد کړئ.",
  "tab.notify.detail.accepted": "ستاسې ثبت ({amount}) د {name} له خوا ومنل شو.",
  "tab.notify.detail.rejected":
    "ستاسې ثبت ({amount}) د {name} له خوا رد شو. په پاتې حساب کې نه شمېرل کېږي.",
  "tab.notify.detail.voided": "{name} یو ثبت ({amount}) ړنګ کړ.",
  "tab.savedSignIn": "په دې ټیلیفون کې خوندي شول. {name} ته د لېږلو لپاره ننوځئ.",
  "tab.link.title": "د ثبتونو شریکول",
  "tab.link.groupScope":
    "یوه بلنه د دې پېرودونکي حساب په ټولو اسعارو کې شریکوي. د هرې کرنسۍ پاتې حساب جلا وي.",
  "tab.link.action": "ګډ حساب جوړ کړئ",
  "tab.link.confirm.title": "دا حساب شریک کړئ؟",
  "tab.link.confirm.body":
    "{name} به د دې حساب هر ثبت ویني او ثبتونه زیاتولای، منلای یا ردولای شي. رد شوي ثبتونه ښکاري، خو په پاتې حساب کې نه شمېرل کېږي. اوسنی پاتې حساب د یوه ښکاره پیلني ثبت په توګه لېږدول کېږي.",
  "tab.link.confirm.ok": "ونښلوئ",
  "tab.link.whatsapp": "ونښلوئ او واټساپ پرانیزئ",
  "tab.link.ready": "بلنه چمتو ده",
  "tab.link.readyBody": "دا بلنه {name} ته ولېږئ، څو د خپل کاټه اپ له لارې ګډون وکړي.",
  "tab.link.inviteUnavailable":
    "دا حساب له مخکې نښلول شوی. یوازې هغه لوری یې بلنه شریکولای شي چې جوړ کړی یې دی.",
  "tab.link.failed": "ونښلول نه شو. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "tab.link.sent": "لینک ولېږل شو",
  "tab.opening.note": "تر نښلولو مخکې پاتې حساب",
  "tab.share.whatsapp": "لینک په واټساپ کې ولېږئ",
  "tab.share.copy": "لینک کاپي کړئ",
  "tab.copied": "لینک کاپي شو",
  "tab.share.again": "لینک بیا ولېږئ",
  "tab.regenerate": "نوی لینک (پخوانی نور کار نه کوي)",
  "tab.regenerate.title": "نوی لینک جوړ کړئ؟",
  "tab.regenerate.body":
    "هغه لینک چې مخکې مو لېږلی، د ټولو کسانو لپاره به کار پرېږدي. نوی لینک {name} ته ولېږئ.",
  "tab.regenerate.ok": "نوی لینک",
  "tab.unlink": "اړیکه پرې کړئ",
  "tab.unlink.title": "له {name} سره اړیکه پرې کړئ؟",
  "tab.unlink.body":
    "له همغږي کېدو وروسته، هېڅ لوری نوي ګډ ثبتونه یا د دې حساب له لارې خبرتیاوې نه شي لېږلای. منل شوي ثبتونه او تایید شوی پاتې حساب ساتل کېږي. په تمه ثبتونه د هماغو اصولو له مخې لا هم کتل یا لغوه کېدای شي. ستاسو په خپله کاټه کې نوي ثبتونه شخصي دي.",
  "tab.unlink.pending":
    "د اړیکې پرې کول همغږي کېدو ته په تمه دي. د دواړو ټیلیفونونو د ګډ کار د درولو لپاره انټرنېټ سره وصل شئ.",
  "tab.history.pending":
    "تر بیا نښلولو مخکې، د پخوانۍ ګډې دورې په تمه ثبتونه وګورئ او همغږې یې کړئ.",
  "tab.history.changed":
    "ګډه تاریخچه بدله شوې ده. تازه یې کړئ او تر بیا نښلولو مخکې لومړنی پاتې حساب وګورئ.",
  "tab.history.openingRequired":
    "دا کس لا هم تایید شوی ګډ پاتې حساب لري. د بیا نښلولو لپاره داسې لومړنی پاتې حساب پکار دی چې بل لوری یې بیاکتنه وکړای شي.",
  "tab.balance.confirmed": "تایید شوی ګډ پاتې حساب: {amount} {currency}",
  "tab.balance.pending": "{count} په تمه · خالص بدلون {amount} {currency}",
  "tab.unlinked": "اړیکه پرې شوه",
  "tab.chip.linked": "نښلول شوی · {name}",
  "tab.chip.waiting": "د یوځای کېدو په تمه",
  "tab.chip.declined": "بلنه رد شوه",
  "tab.chip.expired": "بلنه پای ته ورسېده",
  "tab.invite.declinedHint": "تاسو کولای شئ بلنه لغوه کړئ او پېرودونکی په خپله کاټه کې وساتئ.",
  "tab.invite.private": "شخصي یې وساتئ",
  "tab.invite.privateHint": "شخصي ساتل بلنه لغوه کوي او ستاسو ثبتونه ساتي.",
  "tab.invite.manage": "بلنه اداره کړئ",
  "tab.invite.unfinished": "د ګډ حساب جوړول نیمګړي دي",
  "tab.invite.alreadyJoined": "هغه مخکې یوځای شوی دی. ګډ حساب لا هم پرانیستی دی.",
  "tab.invite.changed": "دا بلنه بدله شوې ده. حالت یې وګورئ او بیا هڅه وکړئ.",
  "tab.invite.syncFirst": "د بلنې له لغوه کولو مخکې خپل نوي ثبتونه همغږي کړئ.",
  "tab.invite.failed": "د بلنې لغوه کېدل تایید نه شول. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "tab.invite.cancel": "بلنه لغوه کړئ",
  "tab.invite.cancelBody":
    "د بلنې لینک نور کار نه کوي. پېرودونکی او پخواني ثبتونه ستاسو په کاټه کې پاتې کېږي. نوي ثبتونه به شخصي وي.",
  "tab.invite.cancelled": "بلنه لغوه شوه. نوي ثبتونه شخصي دي.",
  "tab.beforeLinking": "تر نښلولو مخکې · {count}",
  "tab.notSent": "نه دي لېږل شوې · {count}",
  "tab.notSent.body":
    "دا ثبتونه ګډ حساب ته زیات نه شول. د بیاکتنې لپاره په دې ټیلیفون کې ساتل شوي او په پاتې حساب کې نه شمېرل کېږي.",
  "tab.status.new": "نوی",
  "tab.status.accepted": "ومنل شو",
  "tab.feedback.accepted": "ثبت ({amount}) ومنل شو.",
  "tab.feedback.rejected": "ثبت ({amount}) رد شو. په پاتې حساب کې نه شمېرل کېږي.",
  "tab.feedback.manyAccepted": "{count} ثبتونه ومنل شول.",
  "tab.feedback.manyRejected": "{count} ثبتونه رد شول. په پاتې حساب کې نه شمېرل کېږي.",
  "tab.feedback.mixed": "{accepted} ومنل شول، {rejected} رد شول. رد شوي ثبتونه نه شمېرل کېږي.",
  "tab.status.pending": "په تمه",
  "tab.status.disputed": "رد شو",
  "tab.status.voided": "ړنګ شو",
  "tab.status.sending": "لېږل کېږي…",
  "tab.addedBy": "د {name} له خوا زیات شوی",
  "tab.addedByYou": "ستاسو له خوا زیات شوی",
  "tab.disputedReason": "رد شو: {reason}",
  "tab.void": "لغوه یې کړئ",
  "tab.cancel": "ثبت ړنګ کړئ",
  "tab.void.title": "دا ثبت ړنګ شي؟",
  "tab.void.body":
    "ښکاره پاتې کېږي، کرښه پرې راکاږل کېږي او نور نه شمېرل کېږي. که مبلغ ناسم و، نوی ثبت زیات کړئ.",
  "tab.voided": "ثبت ړنګ شو",
  "tab.removal.request": "د ړنګولو غوښتنه",
  "tab.removal.requestCount": "د ړنګولو غوښتنه ({count})",
  "tab.removal.requested": "ړنګول غوښتل شوي",
  "tab.removal.awaitingApproval": "ړنګول غوښتل شوي. تاسو ځواب ورکړئ.",
  "tab.removal.approve": "هو، ړنګ دې شي",
  "tab.removal.decline": "پاتې دې شي",
  "tab.removal.requestTitle": "د ړنګولو غوښتنه ولېږئ؟",
  "tab.removal.requestBody":
    "له بل لوري وغواړئ چې ټاکل شوي ثبتونه ({count}) ړنګ کړي. تر څو هو ونه وايي، حسابېږي.",
  "tab.removal.approveTitle": "د دواړو لپاره ړنګ شي؟",
  "tab.removal.approveBody":
    "د دواړو لورو له حسابه ړنګېږي او پاتې حساب بدلېږي.",
  "tab.removal.declineTitle": "دا ثبت پاتې شي؟",
  "tab.removal.declineBody": "په ګډ حساب کې پاتې کېږي.",
  "tab.removal.sent": "غوښتنه ولېږل شوه",
  "tab.removal.approved": "د دواړو لپاره ړنګ شو",
  "tab.removal.declined": "ثبت پاتې کېږي",
  "tab.removal.failed": "ونه شو. بیا هڅه وکړئ.",
  "tab.removal.partial":
    "له {total} غوښتنو څخه {count} ولېږل شوې. پاتې ثبتونه وګورئ او بیا هڅه وکړئ.",
  "tab.accept": "ومنئ",
  "tab.accepted": "ومنل شو",
  "tab.rejectedHint": "په پاتې حساب کې نه شمېرل کېږي.",
  "tab.reviewFinal": "دا ثبت له مخکې بیاکتل شوی. د بیا هڅې لپاره نوی ثبت ولېږئ.",
  "tab.reject": "رد کړئ",
  "tab.dispute": "لامل ولیکئ…",
  "tab.dispute.title": "ردول · {amount}",
  "tab.dispute.reasonLabel": "څه ناسم دي؟",
  "tab.dispute.reasonPlaceholder": "لکه: ما 300 ورکړي، 500 نه",
  "tab.dispute.reasonRequired": "لامل ولیکئ، څو {name} پرې پوه شي.",
  "tab.dispute.reasonTooLong": "تر 300 تورو یې لنډ وساتئ.",
  "tab.dispute.send": "ثبت رد کړئ",
  "tab.dispute.notFound": "دا ثبت نور په ګډ حساب کې نشته.",
  "tab.disputed": "رد شو — له پاتې حسابه وایستل شو",
  "tab.closed": "دا ګډ حساب تړل شوی.",
  "tab.closedNote":
    "ګډ کار په {date} ودرول شو. تایید شوي ثبتونه ساتل کېږي او په تمه ثبتونه لا هم کتل کېدای شي. دلته نوي ثبتونه شخصي دي.",
  "tab.settle.confirm":
    "له {name} سره بیاکتل شوی پاتې حساب صفر دی. دا ثبتونه ستاسو دواړو ګډې مخینې ته ولېږدوئ او نوې پاڼه پیل کړئ؟ ریکارډونه خوندي پاتې کېږي او دا ګډ حساب همداسې کارولای شئ.",
  "tab.settle.pending": "د دې حساب تر تصفیې مخکې په تمه ثبتونه او د ړنګولو غوښتنې حل کړئ.",
  "tab.settle.changed": "ګډه مخینه بدله شوه. بیا یې وګورئ او د تصفیې هڅه بیا وکړئ.",
  "tab.settle.failed": "دا ګډ حساب تصفیه نه شو. له انټرنېټ سره وصل شئ او بیا هڅه وکړئ.",
  "tab.settle.history": "د {name} له خوا تصفیه شو · {date}",
  "tab.reviewedBy": "بیاکتونکی: {name}",
  "tab.cancelledBy": "د {name} له خوا لغوه شوې",
  "tab.needsConnection": "ګډ حساب ته د ثبت د زیاتولو لپاره له انټرنېټ سره وصل شئ.",
  "tab.editLocked":
    "بل لوري دا ثبت منلی. پرانیزئ یې او د سمولو یا ړنګولو غوښتنه وکړئ.",
  "tab.currencyLocked": "د پیسو د ډول تر بدلولو مخکې د ګډو حسابونو اړیکې پرې کړئ.",
  "tab.duplicateHint": "د {name} له خوا له مخکې ثبت شوې — وګورئ چې دوه ځله ونه شمېرل شي.",
  "tab.them": "بل لوری",
  "tab.row.pending": "{count} د بیاکتنې لپاره",
  "tab.row.awaiting": "{count} تایید ته په تمه",
  "tab.row.notDownloaded": "ګډ حساب لا نه دی ډاونلوډ شوی",
  "tab.notDownloaded":
    "دا ګډ حساب لا دې ټیلیفون ته نه دی ډاونلوډ شوی. کله چې ډاونلوډ شي، پاتې حساب به یې ښکاره شي؛ که دا حالت دوام وکړي، خپله اړیکه وګورئ.",
  "tab.invite.message":
    "{name} تاسو سره د کاټې حساب شریکوي. د پاتې حساب د لیدلو او د ثبتونو د زیاتولو یا منلو لپاره لینک پرانیزئ:\n{url}",
  "tab.join.title": "ګډ حساب",
  "tab.join.from": "{name} تاسو سره حساب شریکوي",
  "tab.join.balanceLabel": "پاتې حساب",
  "tab.join.entries": "{count} ثبتونه",
  "tab.join.join": "ګډون وکړئ",
  "tab.join.pickKaata": "دا د کومې کاټې لپاره دی؟",
  "tab.join.pickContact": "{name} ستاسو په کاټه کې څوک دی؟",
  "tab.join.newContact": "نوې اړیکه",
  "tab.join.noCurrencyKaata": "د دې حساب لپاره په {currency} کاټې ته اړتیا لرئ.",
  "tab.join.createKaata": "په {currency} کاټه جوړه کړئ",
  "tab.join.done": "له {name} سره ونښلول شو",
  "tab.join.closed": "دا ګډ حساب تړل شوی.",
  "tab.join.openingChanged":
    "د دې بلنې اړوند ثبتونه بدل شوي دي. له لېږونکي وغواړئ چې دا تړاو لغوه کړي او نوی لینک درولېږي. ستاسو اوسني ثبتونه نه دي بدل شوي.",
  "tab.join.notFound": "دا لینک نور اعتبار نه لري.",
  "tab.join.currencyMismatch": "ستاسو کاټه په {kaata} ده؛ دا حساب په {tab} دی.",
  "tab.join.sameKaata": "له خپلې کاټې سره حساب نه شئ شریکولای.",
  "tab.join.sameAccount":
    "تاسو له مخکې د دې ګډ حساب په بل لوري کې یاست (دا ستاسو کاټه ده، یا یې غړی یاست). په بل حساب ګډون وکړئ.",
  "tab.join.alreadyLinked": "دا کس له مخکې ګډ حساب لري.",
  "tab.join.currencyNotSynced":
    "ستاسو د کاټې د پیسو د ډول بدلون لا سرور ته نه دی رسېدلی. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "tab.join.currencyIntro": "ستاسو کاټه په {kaata} ده. دا ګډ حساب په {tab} دی.",
  "tab.join.switchCurrency": "{name} په {currency} وکاروئ",
  "tab.join.switchEmptyHint": "تر اوسه ثبت نشته، نو څه نه بدلېږي.",
  "tab.join.switchRelabelHint":
    "اوسني مبلغونه به په {currency} وښودل شي، د اسعارو بدلون پرې نه محاسبه کېږي.",
  "tab.join.lockedByTab": "د ګډ حساب له امله په {currency} تړل شوی",
  "tab.join.lockedByRole": "یوازې مالک یا سمبالوونکی د دې کاټې د پیسو ډول بدلولای شي",
  "tab.join.createSeparate": "په {currency} جلا کاټه جوړه کړئ",
  "tab.join.orPick": "یا د یوې کاټې د پیسو ډول {currency} ته بدل کړئ",
  "tab.join.switchConfirmTitle": "د {name} د پیسو ډول {currency} ته بدل کړئ؟",
  "tab.join.currencyPreset": "دا ګډ حساب {currency} کاروي. کاټه په همدې پیسو جوړېږي.",
  "tab.join.suggestTitle": "له هغې شمېرې سره سمون خوري چې دا بلنه ترې راغلې",
  "tab.join.suggestFromPhone": "ستاسو د ټیلیفون له اړیکو څخه",
  "tab.join.suggestFromInvite": "له بلنې څخه",
  "tab.join.suggestWillCreate": "ستاسو کاټې او د ټیلیفون اړیکو ته زیاتېږي",
  "tab.join.suggestWillAdd": "ستاسو کاټې ته زیاتېږي",
  "tab.join.linkTo": "له دې سره به ونښلول شي",
  "tab.join.chooseElse": "بل کس وټاکئ",
  "tab.join.joinAs": "له {name} سره یې ونښلوئ",
  "tab.join.searchContacts": "اړیکې ولټوئ",
  "tab.join.inKaata": "ستاسو په کاټه کې",
  "tab.join.switched": "{name} اوس {currency} کاروي",
  "tab.notify.channel": "ګډ حسابونه",
  "tab.notify.channelDescription": "د ګډو ثبتونو بدلونونه او د ټاکلي وخت یادونې.",
  "tab.notify.fallbackTitle": "ګډ حساب",
  "tab.notify.newEntries": "{count} نوي ثبتونه د بیاکتنې لپاره",
  "tab.notify.reviewed": "ستاسو ثبتونه بیاکتل شول",
  "tab.notify.settled": "ستاسو ګډ حساب تصفیه شو.",
  "tab.notify.sharedDue": "ستاسو د ګډ حساب د کتلو وخت دی.",
  "tab.notify.unlinked": "ستاسو د ګډ حساب اړیکه پرې شوه.",
  "tab.notify.accepted": "ستاسو ثبت ومنل شو.",
  "tab.notify.rejected": "ستاسو ثبت رد شو او نور په پاتې حساب کې نه شمېرل کېږي.",
  "tab.notify.voided": "ستاسو په ګډ حساب کې یو ثبت ړنګ شو.",
  "tab.notify.actionFailed":
    "ستاسو ځواب ونه لېږل شو. د دې ثبت د بیاکتنې لپاره کاټه پرانیزئ.",
  "invite.title": "غړي ته بلنه ورکړئ",
  "invite.link.title": "په لینک بلنه ورکړئ",
  "invite.link.intro":
    "د دې کاټې د شریکولو لپاره لینک جوړ کړئ. یوه کس ته یې ولېږئ — هغه به یې پرانیزي، ننوځي او ګډون به وکړي.",
  "invite.link.create": "لینک جوړ کړئ",
  "invite.link.createAnother": "بل لینک جوړ کړئ",
  "invite.link.viewerDisclosure":
    "کتونکي د دې کاټې دفتر، ټول پاتې حسابونه او د ټیلیفون شمېرې لیدلای شي او یادښت پرېښودلای شي.",
  "invite.link.editorDisclosure":
    "سمونګر په دې کاټه کې ثبتونه زیاتولای، سمولای او ړنګولای شي. په ګډو حسابونو کې د بل لوري ثبتونه هم منلای یا ردولای شي؛ دا پرېکړه وروستۍ ده. د حساب اړیکه هم پرېکولای شي.",
  "invite.link.managerDisclosure":
    "مدیران دفتر، غړي او د پور حدونه سمبالولای شي. یوازې مالک مدیران ټاکلای شي، مالکیت لېږدولای شي یا دا کاټه ړنګولای شي.",
  "invite.link.clerkDisclosure":
    "کارکوونکي نوي ثبتونه زیاتولای شي، خو پخوانۍ مخینه هېڅکله نه شي بدلولای یا ړنګولای.",
  "invite.link.ready": "لینک چمتو دی",
  "invite.link.readySub":
    "هر څوک چې دا لینک لري د {role} په توګه ګډون کولای شي. په {when} پای ته رسېږي.",
  "invite.shareWhatsapp": "په واټساپ کې یې شریک کړئ",
  "invite.tooMany":
    "بې ځوابه بلنې ډېرې دي. ځینې یې په غړو کې بېرته واخلئ، یا صبر وکړئ چې پای ته ورسېږي.",
  "invite.people.intro": "په کاټا کې یو څوک ومومئ او د دې کاټې غړیتوب ته یې راوبلئ.",
  "invite.people.searchLabel": "یو کس ومومئ",
  "invite.people.action": "بلنه",
  "invite.people.change": "بل څوک غوره کړئ",
  "invite.people.changeShort": "بدلول",
  "invite.people.send": "بلنه ولېږئ",
  "invite.people.confirmTitle": "دې کاټې ته بلنه ورکوئ؟",
  "invite.people.confirmBody":
    "{name} ته د {role} په توګه بلنه ورکوئ؟ د بلنې له منلو وروسته به دې کاټې ته لاسرسی ولري.",
  "invite.people.sent": "بلنه ولېږل شوه",
  "invite.people.sentHint":
    "{name} ته د {role} په توګه بلنه ورکړل شوې. له منلو وروسته ګډون کولای شي. پای: {when}.",
  "invite.people.sendAnother": "بل کس ته بلنه ورکړئ",
  "invite.people.alreadyMember": "دا کس له مخکې د دې کاټې غړی دی.",
  "invite.people.unavailable": "دا کس نور د بلنې لپاره نشته. بیا لټون وکړئ.",
  "invite.people.failed": "بلنه ونه لېږل شوه. خپل انټرنېټ وګورئ او بیا هڅه وکړئ.",
  "invite.people.readmission":
    "دا کس مخکې لرې شوی و. د کاټې له مالک څخه د هغه د بېرته راتګ غوښتنه وکړئ.",
  "invite.people.readmissionSent":
    "کله چې بلنه ومني، د غړو برخه پرانیزئ او «لاسرسی بېرته ورکړئ» وټاکئ.",
  "invite.people.roleConflict": "دا کس له مخکې په بل رول کې یوه ناتایید شوې بلنه لري.",
  "invite.people.requestsTitle": "د کاټې د غړیتوب بلنې",
  "invite.people.requestBody": "{name} تاسو ته په {kaata} کې د {role} په توګه د ګډون بلنه درکړې.",
  "invite.people.requestsFailed": "د غړیتوب بلنې پرانیستل نه شوې. د بیا هڅې لپاره یې ووهئ.",
  "invite.section.invitee": "بلل شوی کس",
  "invite.section.role": "رول",
  "invite.section.shareLink": "لینک شریک کړئ",
  "invite.email.label": "برېښنالیک",
  "invite.email.placeholder": "name@example.com",
  "invite.email.required": "برېښنالیک اړین دی",
  "invite.email.invalid": "سم برېښنالیک ولیکئ",
  "invite.email.alreadyInvited": "دې برېښنالیک ته له مخکې بلنه ورکړل شوې",
  "invite.email.alreadyMember": "دا برېښنالیک له مخکې غړی دی",
  "invite.gmailDotHint":
    "بلل شوی کس باید په هغه حساب بلنه ومني چې همدا برېښنالیک کاروي. د Gmail پتې له ټکو پرته سره پرتله کېږي.",
  "invite.role.manager": "مدیر",
  "invite.role.manager.hint": "دفتر، غړي او د پور حدونه سمبال کړئ",
  "invite.role.editor": "سمونګر",
  "invite.role.editor.hint": "ثبتونه زیات، سم او ړنګ کړئ",
  "invite.role.viewer": "کتونکی",
  "invite.role.viewer.hint": "دفتر وګورئ او یادښت پرېږدئ",
  "invite.role.clerk": "کارکوونکی",
  "invite.role.clerk.hint": "یوازې د ثبتونو زیاتول — سمول او ړنګول نه شي کولای",
  "invite.submit": "بلنه جوړه کړئ",
  "invite.created": "بلنه جوړه شوه",
  "invite.failed": "بلنه جوړه نه شوه",
  "invite.ownerOnly": "یوازې د کاټې مالک یا مدیر غړو ته بلنه ورکولای شي.",
  "invite.adminOwnerOnly": "یوازې د کاټې مالک مدیر ته بلنه ورکولای شي.",
  "invite.adminChoosePerson": "د مدیر د بلنې لپاره پورته د کاټې یو کاروونکی وټاکئ.",
  "invite.result.sent": "بلنه ولېږل شوه",
  "invite.result.sub": "{email} · په {when} پای ته رسېږي",
  "invite.copy": "لینک کاپي کړئ",
  "invite.copy.done": "لینک کاپي شو",
  "invite.copy.fallback": "لینک د شریکولو لپاره چمتو دی",
  "invite.copy.unavailable": "کاپي کول نشته",
  "invite.link.notOnServer": "د دې کاټې تر شریکولو مخکې باید همغږي یې بشپړه شي.",
  "invite.share": "له دې لارې یې شریک کړئ…",
  "invite.shareMessage": "زما په کاټه کې ګډون وکړئ: {url}",
  "invite.again": "بل چا ته بلنه ورکړئ",
  "invite.expiresIn.soon": "ژر",
  "invite.expiresIn.lessThanDay": "تر یوې ورځې په کمه موده کې",
  "invite.expiresIn.hours": "په {hours} ساعتونو کې",
  "invite.expiresIn.days": "په {days} ورځو کې",
  "invite.toast.noActive": "فعاله کاټه نشته",
  "invite.offline.banner": "انټرنېټ نه لرئ. د بلنې لینک جوړول انټرنېټ غواړي.",
  "invite.signInRequired": "د بلنې لینک جوړولو لپاره ننوځئ.",
  "inviteAccept.title": "د کاټې بلنه",
  "inviteAccept.invalidLink": "د بلنې لینک ناسم دی",
  "inviteAccept.signin.body": "د دې بلنې د منلو لپاره په هغه حساب ننوځئ چې بلنه یې ترلاسه کړې ده.",
  "inviteAccept.signin.cta": "ننوځئ",
  "inviteAccept.confirm.title": "په {name} کې ګډون وکړئ؟",
  "inviteAccept.confirm.body": "{inviter} تاسو ته د {role} په توګه د ګډون بلنه درکړې.",
  "inviteAccept.confirm.someone": "یو چا",
  "inviteAccept.confirm.accept": "ومنئ او ګډون وکړئ",
  "inviteAccept.confirm.decline": "رد یې کړئ",
  "inviteAccept.joining": "په کاټه کې ګډون کېږي…",
  "inviteAccept.joinedToast": "په {name} کې مو ګډون وکړ",
  "inviteAccept.pending.title": "ستاسو نښلول بشپړېږي",
  "inviteAccept.readmission.accept": "د بېرته راتګ بلنه ومنئ",
  "inviteAccept.readmission.body":
    "{inviter} تاسو ته د {role} په توګه د بېرته راتګ بلنه درکړې ده. ستاسو له منلو وروسته، مالک باید دا ټیلیفون تایید کړي چې لاسرسی مو بېرته فعال شي.",
  "inviteAccept.readmission.waitingTitle": "د مالک تایید ته انتظار",
  "inviteAccept.readmission.waitingBody":
    "ستاسو د بېرته راتګ غوښتنه خوندي شوه. مالک باید دا ټیلیفون د غړو په برخه کې تایید کړي. موږ به بیا په اتومات ډول وګورو؛ تر هغه وخته له دې پاڼې وتلی شئ.",
  "inviteAccept.pending.body":
    "ستاسو بلنه ومنل شوه. د چمتو کولو د بشپړولو لپاره کاټه له انټرنېټ سره وصل وساتئ. بیا به په خپله هڅه وکړو.",
  "inviteAccept.blocked.title": "چمتو کول مرستې ته اړتیا لري",
  "inviteAccept.blocked.body": "چمتو کول بشپړ نه شول. د کاټې له مالک څخه مرسته وغواړئ.",
  "inviteAccept.error.title": "ستونزه پېښه شوه",
  "inviteAccept.error.notVisible":
    "دا بلنه په دې حساب کې نشته. په هغه حساب ننوځئ چې بلنه یې ترلاسه کړې، یا له بلنه ورکوونکي نوې بلنه وغواړئ.",
  "inviteAccept.error.expired":
    "د دې بلنې موده پای ته رسېدلې یا نور نشته. له بلنه ورکوونکي نوې بلنه وغواړئ.",
  "inviteAccept.error.loadFailed": "بلنه پورته نه شوه",
  "inviteAccept.error.rateLimited": "هڅې ډېرې شوې. وروسته بیا هڅه وکړئ.",
  "inviteAccept.error.acceptFailed": "بلنه ونه منل شوه",
  "wifiUpgrade.title": "د شاوخوا {count} ثبتونو همغږي؛ پر بلوتوث نږدې {min} دقیقې",
  "wifiUpgrade.body":
    "دواړه ټیلیفونونه له یوه وای‌فای سره ونښلوئ، څو په څو ثانیو کې پای ته ورسېږي.",
  "wifiUpgrade.tryWifi": "وای‌فای وازمویئ",
  "wifiUpgrade.stayBle": "پر بلوتوث دوام ورکړئ",
  "wifiUpgrade.cancel": "همغږي ودروئ",
  "wifiUpgrade.toast.switched": "د چټکې همغږۍ لپاره وای‌فای ته واوښت",
  "wifiUpgrade.toast.fallback": "پر وای‌فای نښلېدل ونه شول؛ بلوتوث کارول کېږي",
  "wifiUpgrade.toast.autoDismissed": "پر بلوتوث دوام کوي",
  "wifiUpgrade.toast.searching": "بل ټیلیفون په وای‌فای کې لټول کېږي…",
  "vaultPair.title": "له دې کاټې سره ټیلیفون ونښلوئ",
  "vaultPair.twoWay.step1": "۱. پرېږدئ چې بل ټیلیفون دا کوډ سکین کړي.",
  "vaultPair.twoWay.step2": "۲. بیا د بشپړولو لپاره د هغه کوډ سکین کړئ.",
  "vaultPair.twoWay.scanTheirCode": "د بل ټیلیفون کوډ سکین کړئ",
  "vaultPair.twoWay.splitHint": "خپل کوډ وښایئ او د هغه کوډ سکین کړئ؛ دواړه په یو وخت کې.",
  "vaultPair.twoWay.yourCode": "ستاسو کوډ",
  "vaultPair.twoWay.theirCode": "د بل ټیلیفون کوډ",
  "vaultPair.twoWay.scanning.hint": "کمره د بل ټیلیفون کوډ ته ونیسئ",
  "vaultPair.twoWay.scanAgain": "بیا یې سکین کړئ",
  "vaultPair.twoWay.wrongCode":
    "دا د بل ټیلیفون د نښلولو کوډ نه دی. ترې وغواړئ چې خپل کوډ وښيي، بیا یې سکین کړئ.",
  "vaultPair.twoWay.bound.headline": "{name} اوس یوځای کېدای شي",
  "vaultPair.twoWay.bound.body":
    "د هغه ټیلیفون همغږي کېږي. کله چې بل ټیلیفون د یوځای کېدو پیغام وښيي، دا مخ تړلی شئ.",
  "vaultPair.twoWay.bound.headlineNoName": "بل ټیلیفون اوس یوځای کېدای شي",
  "vaultPair.twoWay.bound.startOver": "ناسم ټیلیفون دی؟ له سره پیل کړئ",
  "vaultPair.twoWay.bound.connecting": "دا مخ پرانیستی وساتئ؛ د {name} ټیلیفون نښلېږي…",
  "vaultPair.twoWay.bound.connectingNoName": "دا مخ پرانیستی وساتئ؛ بل ټیلیفون نښلېږي…",
  "vaultPair.twoWay.paired.headline": "له {name} سره ونښلول شو",
  "vaultPair.twoWay.paired.headlineNoName": "ونښلول شو",
  "vaultPair.twoWay.paired.body":
    "تاسو ونښلېدئ. کله چې ټیلیفونونه نږدې وي، بدلونونه د بلوتوث له لارې همغږي کېږي.",
  "vaultPair.twoWay.camera.headline": "د کمرې اجازه ورکړئ",
  "vaultPair.twoWay.camera.body": "کاټه د بل ټیلیفون د کوډ د سکین کولو لپاره کمرې ته اړتیا لري.",
  "vaultPair.twoWay.camera.allow": "د کمرې اجازه ورکړئ",
  "vaultPair.headline": "بل ټیلیفون ورسره ونښلوئ:",
  "vaultPair.instructions.local":
    "په بل ټیلیفون کې (هغه چې غواړئ ورزیات یې کړئ):\n۱. کاټه پرانیزئ.\n۲. د پروفایل نښه (ښي پاس) ← کاټه ورزیاته کړئ ← د نښلولو کوډ سکین کړئ.\n۳. کمره یې لاندې کوډ ته ونیسئ.",
  "vaultPair.instructions.server":
    "په بل ټیلیفون کې (هغه چې غواړئ ورزیات یې کړئ):\n۱. د کاټې په هماغه حساب ننوځئ.\n۲. د پروفایل نښه (ښي پاس) ← کاټه ورزیاته کړئ ← د نښلولو کوډ سکین کړئ.\n۳. کمره یې لاندې کوډ ته ونیسئ.",
  "vaultPair.codeExpired": "د کوډ موده پای ته ورسېده",
  "vaultPair.generating": "جوړېږي…",
  "vaultPair.issueFailed": "د نښلولو کوډ جوړ نه شو. خپله اړیکه وګورئ او بیا هڅه وکړئ.",
  "vaultPair.toast.paired": "یو ټیلیفون یوځای شو؛ د بلوتوث له لارې همغږی شو",
  "vaultPair.expiresIn": "په {time} کې یې موده پای ته رسېږي",
  "vaultPair.generateNew": "نوی کوډ جوړ کړئ",
  "vaultPair.sendLink": "پر ځای یې لینک ولېږئ",
  "vaultPair.sendLink.opening": "پرانیستل کېږي…",
  "vaultPair.shareLinkMessage": "زما بل ټیلیفون له کاټې سره ونښلوئ: {url}",
  "vaultPair.shareLinkReady": "لینک د شریکولو لپاره چمتو دی",
  "vaultPair.shareLinkFailed": "لینک شریک نه شو",
  "vaultPair.noActiveKaata": "فعاله کاټه نشته",
  "vaultPair.vaultNotFound": "کاټه ونه موندل شوه",
  "vaultPair.signInFirst": "د ټیلیفون د نښلولو لپاره لومړی ننوځئ",
  "vaultPair.loadFailed": "د نښلولو معلومات راوړل نه شول",
  "vaultPair.fineprint.local":
    "بل ټیلیفون حساب ته ننوتلو ته اړتیا نه لري؛ دواړه ټیلیفونونه نېغ په نېغه د بلوتوث له لارې نښلول کېږي.",
  "vaultPair.fineprint.server":
    "بل ټیلیفون باید د همدې ټیلیفون د کاټې حساب ته ننوتلی وي. بل کس (بل حساب) ته د بلنې لپاره «غړي ته بلنه ورکړئ» وکاروئ.",
  "vaultPair.role.title": "په دې کاټه کې د ټیلیفون واک وټاکئ:",
  "vaultPair.role.subtitle":
    "وټاکئ چې بل ټیلیفون تر نښلېدو وروسته د څه کولو اجازه ولري. وروسته یې بدلولی شئ.",
  "vaultPair.role.owner": "مالک",
  "vaultPair.role.owner.body":
    "بشپړ واک لري. غړي ورزیاتولی یا لرې کولی شي، واکونه بدلولی شي او هر څه سمولی او ړنګولی شي.",
  "vaultPair.role.editor": "سمونګر",
  "vaultPair.role.editor.body":
    "د ورځنیو کارونو کارکوونکی. ثبتونه ورزیاتولی او سمولی شي، خو غړي نه شي اداره کولی.",
  "vaultPair.role.viewer": "کتونکی",
  "vaultPair.role.viewer.body": "پاتې حسابونه او ثبتونه لیدلای شي او یادښت پرېښودلای شي.",
  "vaultPair.role.continue": "د نښلولو کوډ وښایئ",
  "vaultPair.role.committed": "دا کوډ دا واک ورکوي: {role}",
  "vaultPairScan.title": "د نښلولو کوډ سکین کړئ",
  "vaultPairScan.showIdentity.headline": "دا دوکاندار ته وښایئ",
  "vaultPairScan.showIdentity.body":
    "هغه دا کوډ سکین کوي چې تاسو ورزیات کړي. کله چې یې سکین کړ، «دوام ورکړئ» ووهئ.",
  "vaultPairScan.showIdentity.continue": "دوام ورکړئ",
  "vaultPairScan.permission.headline": "کمرې ته د لاسرسي اجازه اړینه ده",
  "vaultPairScan.permission.body":
    "کاټه په بل ټیلیفون کې د ښودل شوي نښلولو کوډ د سکین کولو لپاره کمرې ته اړتیا لري. موږ هېڅ عکس نه ثبتوو او نه یې پورته کوو.",
  "vaultPairScan.permission.allow": "د کمرې اجازه ورکړئ",
  "vaultPairScan.scanning.hint": "کمره په بل ټیلیفون کې ښودل شوي QR کوډ ته ونیسئ",
  "vaultPairScan.confirm.prefix": "یوځای شئ:",
  "vaultPairScan.confirm.body.local":
    "دا ټیلیفون به د کاټې دویمه وسیله شي. دواړه ټیلیفونونه به یو بل ته د نږدې کېدو پر مهال د بلوتوث له لارې همغږي کېږي؛ انټرنېټ ته اړتیا نشته.",
  "vaultPairScan.confirm.body.server":
    "دا ټیلیفون به د کاټې دویمه وسیله شي. ستاسو ثبتونه به د انټرنېټ له لارې، او کله چې دواړه ټیلیفونونه نږدې وي، نېغ په نېغه همغږي کېږي.",
  "vaultPairScan.confirm.join": "له کاټې سره یوځای شئ",
  "vaultPairScan.confirm.rescan": "بیا سکین کړئ",
  "vaultPairScan.joining": "له {name} سره یوځای کېږي…",
  "vaultPairScan.joined.headline": "ورسره ونښلول شو:",
  "vaultPairScan.joined.body.local":
    "دواړه ټیلیفونونه به یو بل ته د نږدې کېدو پر مهال د بلوتوث له لارې همغږي کېږي. له نږدې ټیلیفونونو سره همغږي فعاله ده.",
  "vaultPairScan.joined.body.syncing":
    "تاسو یوځای شوئ. لومړۍ همغږي بشپړه نه شوه؛ کله چې ټیلیفونونه نږدې وي، په خپله به په شالید کې بشپړه شي.",
  "vaultPairScan.joined.body.server":
    "دواړه ټیلیفونونه به د انټرنېټ له لارې، او د نږدې کېدو پر مهال د بلوتوث له لارې همغږي کېږي. له نږدې ټیلیفونونو سره همغږي فعاله ده.",
  "vaultPairScan.toast.pairedNearby": "ونښلول شو؛ اوس له نږدې همغږي کېږي",
  "vaultPairScan.toast.joinedSyncing": "یوځای شو؛ په شالید کې همغږي کېږي",
  "vaultPairScan.connecting.headline": "اوس پرېږدئ چې هغه ستاسو کوډ سکین کړي",
  "vaultPairScan.connecting.body":
    "دا {name} ته وښایئ. کله چې یې په خپل ټیلیفون سکین کړي، نښلول بشپړېږي.",
  "vaultPairScan.connecting.status": "نښلېږي…",
  "vaultPairScan.awaiting.headline": "بل ټیلیفون ته په تمه دی",
  "vaultPairScan.awaiting.body":
    "له {name} څخه وغواړئ چې دا کوډ په خپل ټیلیفون سکین کړي؛ د هغه په مخ کې هم کمره شته. کله چې یې سکین کړي، نښلول بشپړېږي.",
  "vaultPairScan.awaiting.hostHeadline": "له بل ټیلیفون سره اړیکه ټینګه نه شوه",
  "vaultPairScan.awaiting.hostBody":
    "ډاډ ترلاسه کړئ چې بل ټیلیفون لا هم خپل کوډ ښيي، بلوتوث فعال دی او ټیلیفونونه نږدې دي. بیا هڅه وکړئ.",
  "vaultPairScan.error.headline": "نښلول ونه شول",
  "vaultPairScan.error.signInRequired": "لومړی د بل ټیلیفون په هماغه حساب ننوځئ.",
  "vaultPairScan.error.accountMismatch":
    "دا کوډ د بل حساب لپاره جوړ شوی دی. له مالک څخه وغواړئ چې پر ځای یې د برېښنالیک بلنه درولېږي.",
  "vaultPairScan.error.generic": "نښلول ناکام شول",
  "vaultPairScan.error.expired":
    "د دې نښلولو کوډ موده پای ته رسېدلې ده. له مالک څخه وغواړئ چې نوی کوډ جوړ کړي.",
  "vaultPairScan.error.unsupported":
    "دا کوډ د کاټې له نوې نسخې څخه دی. اپ تازه کړئ او بیا هڅه وکړئ.",
  "vaultPairScan.error.malformed":
    "دا کوډ لوستل نه شو. ډاډ ترلاسه کړئ چې د کاټې د نښلولو کوډ مو سکین کړی دی.",
  "vaultPairScan.error.scannedJoinCode":
    "دا د بل ټیلیفون د یوځای کېدو کوډ دی. په هغه ټیلیفون کې چې کاټه لري، کاټه پرانیزئ ← غړي ← غړی ورزیات کړئ، بیا هغه کوډ سکین کړئ.",
  "vaultPairScan.split.hint": "کوډ په هغه ټیلیفون کې سکین کړئ چې کاټه لري.",
  "vaultPairScan.split.yourCode": "ستاسو کوډ (چې تاسو ورزیات کړي)",
  "vaultPairScan.split.theirCode": "د کاټې کوډ",
  "vaultPairScan.confirm.asRole": "د {role} په توګه",
  "vaultPairScan.confirm.roleMissing":
    "په دې کوډ کې واک نه دی ټاکل شوی؛ د سمونګر په توګه یوځای کېږئ.",
  "pairLink.title": "ټیلیفونونه ونښلوئ",
  "pairLink.unsupported.title": "کوډ په مخامخ ډول سکین کړئ",
  "pairLink.unsupported.body":
    "د لینک له لارې نښلول نور نه کېږي. له مالک څخه وغواړئ چې د نښلولو QR کوډ دروښيي او کله چې یو بل ته نږدې یاست، په دې ټیلیفون یې سکین کړئ.",
  "pairLink.signin.body": "د نښلولو د بشپړولو لپاره د بل ټیلیفون په هماغه حساب ننوځئ.",
  "pairLink.confirm.title": "له {name} سره یوځای کېږئ؟",
  "pairLink.confirm.body":
    "دا ټیلیفون به د کاټې دویمه وسیله شي. ستاسو ثبتونه به د انټرنېټ له لارې، او کله چې دواړه ټیلیفونونه په یوه وای‌فای وي، نېغ په نېغه همغږي کېږي.",
  "pairLink.confirm.fromAccount": "له {id} حساب څخه…",
  "pairLink.joined.title": "ورسره ونښلول شو:\n{name}",
  "pairLink.joined.body":
    "دواړه ټیلیفونونه به اوس په یوه وای‌فای کې همغږي کېږي. د دوکان حالت فعال دی.",
  "pairLink.error.missingData":
    "په دې نښلولو لینک کې معلومات کم دي. له مالک څخه وغواړئ چې بیا یې درولېږي.",
  "pairLink.error.expired":
    "د دې نښلولو لینک موده پای ته رسېدلې ده. له مالک څخه وغواړئ چې نوی لینک جوړ کړي.",
  "pairLink.error.malformed":
    "دا نښلولو لینک ناسم دی. ډاډ ترلاسه کړئ چې له اصلي پیغام څخه مو پرانیستی دی.",
  "pairLink.error.accountMismatch":
    "دا لینک د بل حساب لپاره جوړ شوی دی. له مالک څخه وغواړئ چې پر ځای یې د برېښنالیک بلنه درولېږي.",
  "restore.confirm.title": "له کلاوډ څخه یې بېرته را وګرځوو؟",
  "restore.confirm.body":
    "په دې ټیلیفون کې به ټول معلومات ستاسو د کلاوډ په کاپي بدل شي. دلته شوي هر هغه بدلونونه چې تراوسه همغږي شوي نه دي، له منځه ځي.",
  "restore.confirm.cta": "د ټیلیفون معلومات بدل کړئ",
  "restore.confirm.cancel": "لغوه کړئ",
  "restore.toast.noBackup": "د دې حساب لپاره د کلاوډ بیک‌اپ ونه موندل شو.",
  "restore.toast.success": "له کلاوډ څخه بېرته راوګرځول شوه.",
  "restore.toast.successVaults": "{count} کاټې له کلاوډ څخه بېرته راوګرځول شوې.",
  "restore.toast.partialVaults":
    "د {count} کاټو بېرته راګرځول لا بشپړ نه دي. په اوتومات ډول به بیا هڅه وکړو.",
  "restore.toast.sessionExpired": "له حسابه وتلي یاست. د بېرته راګرځولو لپاره بیا ننوځئ.",
  "restore.toast.timeout": "د بېرته راګرځولو وخت پای ته ورسېد. خپله اړیکه وګورئ.",
  "restore.toast.generic": "بېرته راګرځول ناکام شول.",
  "restoreProgress.preparing": "چمتو کېږي…",
  "restoreProgress.finding": "ستاسو کاټې لټول کېږي…",
  "restoreProgress.vault": "له {total} څخه {current} کاټه بېرته راګرځول کېږي…",
  "restoreProgress.vaultOne": "ستاسو کاټه بېرته راګرځول کېږي…",
  "restoreProgress.finishing": "بشپړېږي…",
  "vaultNew.title": "خپلې کاټې ته نوم ورکړئ",
  "vaultNew.titleForced": "د دوام لپاره د خپلې کاټې نوم ولیکئ",
  "vaultNew.name.label": "د کاټې نوم",
  "vaultNew.name.placeholder": "ستاسو بشپړ نوم یا د دوکان/سوداګرۍ نوم",
  "vaultNew.name.placeholderNamed": "{name} یا ستاسو د دوکان/سوداګرۍ نوم",
  "vaultNew.name.required": "نوم اړین دی",
  "vaultNew.currency.label": "اصلي اسعار",
  "vaultNew.currency.hint":
    "یو یا څو اسعار وټاکئ. د نویو ثبتونو د اصلي اسعارو ټاکلو لپاره پر ستوري ټک وکړئ.",
  "vaultNew.localOnlyHint":
    "حساب ته نه یاست ننوتلي. تر ننوتلو پورې به دا کاټه یوازې په دې ټیلیفون کې وي.",
  "vaultNew.submit": "کاټه جوړه کړئ",
  "vaultNew.created": "{name} جوړه شوه",
  "vaultNew.failed": "کاټه جوړه نه شوه",
  "vaultSettings.title": "د کاټې تنظیمات",
  "vaultSettings.role.owner": "مالک",
  "vaultSettings.role.manager": "مدیر",
  "vaultSettings.role.editor": "سمونګر",
  "vaultSettings.role.clerk": "کارکوونکی",
  "vaultSettings.role.viewer": "کتونکی",
  "vaultSettings.section.details": "معلومات",
  "vaultSettings.section.members": "غړي",
  "vaultSettings.section.activity": "فعالیتونه",
  "vaultSettings.section.danger": "حساس کارونه",
  "vaultSettings.section.membership": "غړیتوب",
  "vaultSettings.name.label": "د کاټې نوم",
  "vaultSettings.name.required": "نوم اړین دی",
  "vaultSettings.name.save": "خوندي کړئ",
  "vaultSettings.currency.label": "اصلي اسعار",
  "vaultSettings.currency.hint":
    "د نوو ثبتونو لپاره په خپله ټاکل کېږي. هر خوندي شوی ثبت خپل اسعار ساتي.",
  "vaultSettings.currencies.label": "د دې کاټې اسعار",
  "vaultSettings.currencies.search": "اسعار ولټوئ",
  "vaultSettings.currencies.limit":
    "تاسو تر ۶۴ پورې اسعار فعالولی شئ. د نورو اسعارو د زیاتولو لپاره یو غیر فعال کړئ.",
  "vaultSettings.currencies.hint":
    "د نوو ثبتونو اسعار وټاکئ. د اصلي اسعارو لپاره ستوری ووهئ. پخواني ثبتونه خپل اسعار ساتي.",
  "vaultSettings.currencies.default": "اصلي اسعار",
  "vaultSettings.section.bills": "بلونه",
  "vaultSettings.billMessage.label": "د واټساپ اصلي پیغام",
  "vaultSettings.billMessage.hint": "د دې کاټې پېرودونکو ته د پیغام متن سم کړئ.",
  "vaultSettings.billMessage.help":
    "د سمون لپاره د پیغام ژبه وټاکئ. که بیلانسونه پرېږدئ، په خپله ورزیاتېږي.",
  "vaultSettings.billMessage.name": "د پېرودونکي نوم",
  "vaultSettings.billMessage.kaata": "د کاټې نوم",
  "vaultSettings.billMessage.balances": "بیلانسونه",
  "vaultSettings.billMessage.preview": "د پیغام بېلګه",
  "vaultSettings.billMessage.saved": "د واټساپ اصلي پیغام تازه شو",
  "vaultSettings.billMessage.changed": "دا پیغام بدل شوی. د نوي متن لیدلو لپاره یې بیا پرانیزئ.",
  "vaultSettings.billMessage.invalid": "تر {max} تورو پورې یو پیغام ولیکئ.",
  "vaultSettings.billLinks.label": "د بشپړ حساب لینک",
  "vaultSettings.billLinks.hint":
    "هر څوک چې لینک لري، بل، یادښتونه او ضمیمې یې لیدلی شي. په بندولو سره یې نوی لینک نه لېږل کېږي.",
  "vaultSettings.billLinks.saved": "د حساب د لینک امستنې تازه شوې",
  "vaultSettings.billLinks.enabled": "د حساب لینکونه فعال شول",
  "vaultSettings.billLinks.disabled": "د حساب لینکونه بند شول",
  "vaultSettings.billLinks.saveFailed": "دا امستنه خوندي نه شوه. بیا هڅه وکړئ.",
  "vaultSettings.currencies.defaultSummary": "اصلي: {currency}",
  "vaultSettings.currencies.selectedCount": "{count} ټاکل شوي",
  "vaultSettings.currencies.setDefault": "{currency} اصلي وټاکئ",
  "vaultSettings.currencies.changed":
    "د اسعارو امستنې بدلې شوې. دا لړ وتړئ او بیا یې پرانیزئ چې وروستي انتخابونه وګورئ.",
  "vaultSettings.viewOnly": "یوازې یې کتلی شئ؛ د مالک اجازه اړینه ده.",
  "vaultSettings.toast.noActive": "فعاله کاټه نشته",
  "vaultSettings.toast.notFound": "کاټه ونه موندل شوه",
  "vaultSettings.toast.loadFailed": "کاټه راوړل نه شوه",
  "vaultSettings.toast.saved": "د کاټې نوم بدل شو",
  "vaultSettings.toast.saveFailed": "نوم خوندي نه شو. بیا هڅه وکړئ.",
  "vaultSettings.toast.currencyUpdated": "پیسه بدله شوه",
  "vaultSettings.toast.currencyFailed": "پیسه بدله نه شوه",
  "vaultSettings.toast.archived": "کاټه ړنګه شوه",
  "vaultSettings.toast.archiveFailed": "ړنګه نه شوه. بیا هڅه وکړئ.",
  "vaultSettings.archive.success": "کاټه ړنګه شوه. تر ۳۰ ورځو پورې یې بېرته راګرځولای شئ.",
  "vaultSettings.archive.successSwitched":
    "{old} ړنګه شوه. تر ۳۰ ورځو پورې یې بېرته راګرځولای شئ. اوس {name} پرانیستې ده.",
  "vaultSettings.archive.successNeedNew": "کاټه ړنګه شوه. د دوام لپاره نوې کاټه جوړه کړئ.",
  "vaultSettings.archive.successNeedRestore":
    "کاټه ړنګه شوه. تر ۳۰ ورځو پورې یې له همدې ځایه بېرته راګرځولای شئ.",
  "vaultSettings.toast.left": "له کاټې ووتئ",
  "vaultSettings.toast.leaveFailed": "وتل ناکام شول",
  "vaultSettings.row.members": "غړي",
  "vaultSettings.row.members.hint.one": "۱ کس",
  "vaultSettings.row.members.hint.many": "{count} کسان",
  "vaultSettings.row.invite": "غړي ته بلنه ورکړئ",
  "vaultSettings.row.invite.hint": "د برېښنالیک له پتې سره تړلې بلنه",
  "vaultSettings.row.addPhone": "ټیلیفون ورزیات کړئ",
  "vaultSettings.row.addPhone.hint": "خپل بل ټیلیفون ونښلوئ",
  "vaultSettings.row.audit": "د فعالیتونو تاریخچه وګورئ",
  "vaultSettings.row.audit.hint.owner": "د کاټې ټول فعالیتونه",
  "vaultSettings.row.audit.hint.editor": "ستاسو کړنې",
  "vaultSettings.row.audit.viewerEmpty": "د فعالیتونو تاریخچه د کتونکو لپاره نه ده چمتو.",
  "vaultSettings.row.transfer": "مالکیت ولېږدوئ",
  "vaultSettings.row.leave": "له کاټې ووځئ",
  "vaultSettings.row.archive": "کاټه ړنګه کړئ",
  "vaultSettings.row.unarchive": "کاټه بېرته راوګرځوئ",
  "vaultSettings.toast.unarchived": "کاټه بېرته راوګرځول شوه",
  "vaultSettings.toast.unarchiveFailed": "بېرته راوګرځول نه شوه. بیا هڅه وکړئ.",
  "vaultSettings.confirm.archive.title": "دا کاټه ړنګه کړئ؟",
  "vaultSettings.confirm.archive.titleNamed": "«{name}» ړنګه شي؟",
  "vaultSettings.confirm.archive.body":
    "دا کاټه له ټولو هغو کسانو ورکېږي چې لاسرسی ورته لري. تر ۳۰ ورځو پورې یې بېرته راګرځولای شئ. وروسته یې پېرودونکي او ثبتونه د تل لپاره ړنګېږي.",
  "vaultSettings.confirm.archive.cta": "ړنګه کړئ",
  "vaultSettings.confirm.leave.title": "له دې کاټې ووځئ؟",
  "vaultSettings.confirm.leave.body.owner":
    "تاسو مالک یاست. که یوازینی مالک یاست، درڅخه به وغوښتل شي چې مالکیت بل چا ته وسپارئ یا دا کاټه ړنګه کړئ.",
  "vaultSettings.confirm.leave.body.member":
    "دې کاټې ته به ستاسو لاسرسی پای ته ورسېږي. مالک وروسته بیا بلنه درکولای شي.",
  "vaultSettings.confirm.leave.cta": "ووځئ",
  "vaultSettings.leave.lastOwner.title": "تاسو یوازینی مالک یاست",
  "vaultSettings.leave.lastOwner.body":
    "که ووځئ، دا کاټه به سمبالوونکی ونه لري. وروسته به نه شئ کولای څوک راوبلئ، امستنې بدلې کړئ یا یې ړنګه کړئ. پر ځای یې کاټه ړنګه کړئ، یا لومړی مالکیت یوه غړي ته وسپارئ.",
  "vaultSettings.leave.lastOwner.archive": "پر ځای یې ړنګه کړئ",
  "vaultSettings.leave.lastOwner.transfer": "مالکیت وسپارئ",
  "vaultSettings.leave.lastOwner.cancel": "لغوه کړئ",
  "vaultSettings.confirm.transfer.title": "مالکیت وسپارئ؟",
  "vaultSettings.confirm.transfer.body":
    "بل غړی د نوي مالک په توګه وټاکئ. ستاسو ونډه به سمونګر ته بدله شي، مګر که د وتلو پرېکړه هم وکړئ.",
  "vaultSettings.confirm.transfer.cta": "غړی وټاکئ",
  "vaultSettings.section.export": "صادرول",
  "vaultSettings.row.export": "کاټه صادره کړئ",
  "vaultSettings.row.export.hint": "PDF · CSV",
  "vaultSettings.export.sheetTitle": "کاټه صادره کړئ",
  "vaultSettings.toast.exportFailed": "صادره نه شوه. بیا هڅه وکړئ.",
  "vaultSettings.section.people": "کسان",
  "vaultSettings.row.removedPeople": "له لېسته لرې شوي",
  "share.greeting": "سلام {name}.",
  "share.theyOwe.header": "له {accountWith} سره ستاسو کاټه:",
  "share.theyOwe.amount": "🔴 ستاسو پور: −{amount} {currency}",
  "share.balanceClosing": "که کومه پوښتنه لرئ، راته ووایاست.",
  "share.youOwe.header": "زموږ کاټه:",
  "share.youOwe.amount": "🟢 ستاسو پر ما پور: +{amount} {currency}",
  "share.settled.line": "🤝 زموږ د کاټې حساب په بشپړه توګه تصفیه دی.",
  "share.settled.cta": "مننه.",
  "share.footer": "— د https://kaata.af له لارې لېږل شوی",
  "share.fullLedger": "بشپړ حساب کتاب دلته وګورئ:",
  "share.currencySettled": "🤝 {currency}: تصفیه شوی.",
  "share.billSettled": "🤝 تصفیه شو.",
  "share.billUnavailable": "بشپړ حساب کتاب ورسره ونه نښلول شو. دا یوازې بیلانسونه دي.",
  "share.askLang.title": "په کومه ژبه یې ولېږو؟",
  "share.edit.title": "د واټساپ پیغام سم کړئ",
  "share.edit.message": "پیغام",
  "share.edit.reset": "اصلي متن بېرته راوړئ",
  "share.edit.open": "واټساپ پرانیزئ",
  "share.edit.withBill":
    "که شونې وي، د بل دایمي لینک ورزیاتېږي. هر څوک چې لینک ولري، ثبتونه او د هغو یادښتونه لیدلی شي.",
  "share.edit.withoutBill": "د کاټې د وېبپاڼې پته ورزیاتېږي. بل نه ورسره نښلول کېږي.",
  "share.edit.changed": "حساب بدل شوی دی. د تازه معلوماتو لپاره پیغام بیا پرانیزئ.",
  "share.media.label": "انځورونه او غږیز پیغامونه ورزیات کړئ",
  "share.media.files": "انځورونه او غږیز پیغامونه ورزیات کړئ ({count})",
  "share.media.loading": "ضمیمې کتل کېږي…",
  "share.media.signIn":
    "د فایلونو زیاتولو لپاره ننوځئ یا ضمیمې بندې کړئ چې بل له فایلونو پرته ولېږئ.",
  "share.media.permanent":
    "هر څوک چې لینک لري، ثبتونه، یادښتونه او انځورونه لیدلی شي او غږیز پیغامونه اورېدلی شي. که فایلونه وروسته ړنګ هم کړئ، په دې بل کې پاتې کېږي.",
  "share.media.pending":
    "ځینې فایلونه لا هم په دې موبایل کې دي. همغږي وکړئ او بیا هڅه وکړئ یا ضمیمې بندې کړئ چې بل له فایلونو پرته ولېږئ.",
  "share.media.failed":
    "فایلونه ونه کتل شول. بیا هڅه وکړئ یا ضمیمې بندې کړئ چې بل له فایلونو پرته ولېږئ.",
  "share.media.sendFailed":
    "بل له فایلونو سره ونه لېږل شو. بیا هڅه وکړئ یا یې له فایلونو پرته ولېږئ.",
  "share.media.audience":
    "هر څوک چې د بل لینک لري، ورسره شریک شوي عکسونه او غږیز یادښتونه کتلای او اورېدلای شي. د PDF فایلونه په ثبت کې پاتې کېږي.",
  "brand.wordmark": "کاټه.",
  "format.justNow": "همدا اوس",
  "format.minutesAgo": "{n} دقیقې مخکې",
  "format.hoursAgo": "{n} ساعته مخکې",
  "format.yesterday": "پرون",
  "format.daysAgo": "{n} ورځې مخکې",
  "format.weeksAgo": "{n} اوونۍ مخکې",
  "format.am": "له غرمې مخکې",
  "format.pm": "له غرمې وروسته",
  "fgs.channelName": "له نږدې ټیلیفونونو سره همغږي",
  "fgs.channelDescription":
    "هغه مهال ښکاري چې کاټه ستاسو حساب کتاب له نږدې ټیلیفونونو سره همغږی ساتي.",
  "fgs.title": "له نږدې ټیلیفونونو سره همغږي فعاله ده",
  "fgs.waiting": "د کاټې د پرانیستلو لپاره ووهئ",
  "fgs.connectedOne": "له ۱ نږدې ټیلیفون سره نښتی دی",
  "fgs.connectedMany": "له {count} نږدې ټیلیفونونو سره نښتی دی",
  "share.whatsappUnavailable": "واټس‌اپ پرانیستل نه شو. په دې ټیلیفون کې نصب دی؟",
  "diagnostics.title": "د اپ روغتیا",
  "diagnostics.hint":
    "څه کار نه کوي؟ راپور د واټساپ یا SMS له لارې ملاتړ ته ولېږئ، یا یې کاپي او پخپله شریک کړئ.",
  "diagnostics.copyReport": "راپور کاپي کړئ",
  "diagnostics.copying": "کاپي کېږي…",
  "diagnostics.copied": "کاپي شو ✓",
  "diagnostics.sendToSupport": "ملاتړ ته یې ولېږئ",
  "diagnostics.sendSms": "په SMS یې ولېږئ",
  "diagnostics.smsHint": "لنډ راپور ستاسو د SMS په اپ کې پرانیستل کېږي. د شبکې لګښت پرې راتلی شي.",
  "diagnostics.toast.smsUnavailable": "په دې وسیله SMS نه شته. لاندې لنډ راپور کاپي کړئ.",
  "diagnostics.toast.smsFailed": "SMS پرانیستل نه شو. بیا هڅه وکړئ یا راپور کاپي کړئ.",
  "diagnostics.support.intro": "سلام کاټه — په اپ کې څه کار نه کوي. دا زما د اپ د روغتیا راپور دی.",
  "diagnostics.toast.copied": "راپور کاپي شو — ملاتړ ته یې ولېږئ",
  "diagnostics.toast.copyFailed": "په خپله کاپي نه شو — لاندې متن کاپي کړئ",
  "diagnostics.toast.sendFailed": "واټساپ پرانیستل نه شو — راپور کاپي او راولېږئ",
  "diagnostics.fallbackHint": "لاندې متن اوږد ونیسئ ← ټول وټاکئ ← کاپي کړئ، بیا یې راولېږئ.",
  "diagnostics.section.version": "نسخه",
  "diagnostics.staleBuild":
    "⚠ د اپ دننه JS {js} ≠ اصلي نسخه {native} — پخوانۍ نسخه روانه ده؛ وروستی APK بیا نصب کړئ.",
  "diagnostics.section.exits": "اپ ولې بند شو (تر ټولو نوی لومړی)",
  "diagnostics.noExits": "د بندېدو ریکارډ نشته (Android < 11، یا نوی نصب چې مخکې نه دی بند شوی).",
  "diagnostics.section.now": "همدا اوس",
  "diagnostics.refresh": "تازه کړئ",
  "export.action.sharePdf": "د PDF په بڼه یې شریک کړئ",
  "export.action.shareCsv": "د CSV په بڼه یې شریک کړئ",
  "export.action.savePdf": "PDF په ټیلیفون کې خوندي کړئ",
  "export.action.saveCsv": "CSV په ټیلیفون کې خوندي کړئ",
  "export.saved": "{name} خوندي شو",
  "export.savedDownloads": "د {name} په نوم په ډاونلوډونو کې خوندي شو",
  "export.doc.statementTitle": "د حساب پاڼه",
  "export.doc.summaryTitle": "د کاټې راپور",
  "export.doc.generated": "په {date} جوړ شو",
  "export.doc.peopleCount": "{n} کسان",
  "export.doc.entriesCount": "{n} ثبتونه",
  "export.doc.totalCollect": "ټولې اخیستل کېدونکې پیسې",
  "export.doc.totalPay": "ټولې ورکول کېدونکې پیسې",
  "export.doc.net": "خالص",
  "export.doc.balance": "پاتې حساب",
  "export.doc.empty": "تر اوسه ثبت نشته.",
  "export.doc.customer": "پېرودونکی",
  "export.doc.preparedBy": "چمتو کوونکی",
  "export.doc.summarySection": "د حساب لنډیز",
  "export.doc.transactionsSection": "ثبتونه",
  "export.doc.peopleSection": "کسان",
  "export.doc.totalGave": "ټول ورکړل شوي",
  "export.doc.totalReceived": "ټول ترلاسه شوي",
  "export.doc.settledOn": "په {date} تصفیه شو",
  "export.doc.clearedBy": "د {name} له خوا په {date} تصفیه شو",
  "export.doc.clearedUnnamed": "په {date} تصفیه شو (نوم نه دی ثبت شوی)",
  "export.col.date": "نېټه",
  "export.col.dateShamsi": "نېټه (شمسي)",
  "export.col.dateQamari": "نېټه (قمري)",
  "export.col.person": "نوم",
  "export.col.phone": "ټیلیفون",
  "export.col.note": "یادښت",
  "export.col.gave": "ورکړل",
  "export.col.received": "ترلاسه کړل",
  "export.col.balance": "پاتې حساب",
  "export.col.entries": "ثبتونه",
  "export.col.num": "#",
  "export.col.amount": "مبلغ",
  "export.col.type": "ډول",
  "export.col.status": "حالت",
  "export.col.lastActivity": "وروستی فعالیت",
  "export.col.id": "د ثبت پېژند",
  "export.record.title": "د ثبت شویو منلو سره ګډ ریکارډ",
  "export.record.explanation":
    "په پاتې حساب کې منل شوي ثبتونه، بې له تاییده ثبت شوي مبلغونه او دلته جلا ښودل شوي شخصي ثبتونه شمېرل کېږي. بې له تاییده ثبت د بل کس د موافقې معنا نه لري. په تمه خالص بدلون لومړني وړاندیز شوي حساب ته لېږدول شوي مبلغونه بیا نه شمېري. په تمه مبلغونه تایید شوی پور نه دی. رد شوي او لغوه شوي ثبتونه صفر شمېرل کېږي. د بیاکتونکي ورک جزییات نه دي ثبت شوي. نومونه د حساب نومونه دي، تایید شوي قانوني هویتونه نه دي.",
  "export.record.acknowledgedBalance": "منل شوی خالص پاتې حساب",
  "export.record.pendingBalance": "په تمه خالص بدلون",
  "export.record.privateBalance": "شخصي خالص پاتې حساب",
  "export.record.contribution": "پر پاتې حساب اغېز",
  "export.record.status": "د ریکارډ حالت",
  "export.record.pending": "په تمه",
  "export.record.accepted": "ومنل شو",
  "export.record.rejected": "رد شو",
  "export.record.cancelled": "لغوه شوه",
  "export.record.private": "شخصي ثبت",
  "export.record.sync": "د همغږۍ حالت",
  "export.record.awaitingSync": "د همغږۍ په تمه",
  "export.record.acceptanceAwaitingSync": "منل د همغږۍ په تمه دي",
  "export.record.rejectionAwaitingSync": "ردول د همغږۍ په تمه دي",
  "export.record.cancellationAwaitingSync": "لغوه کول د همغږۍ په تمه دي",
  "export.record.saved": "په سرور کې ثبت شوې",
  "export.record.tabId": "د ګډ حساب پېژند",
  "export.record.author": "زیاتوونکی",
  "export.record.authorId": "د زیاتوونکي د حساب مرجع",
  "export.record.authorRole": "د زیاتوونکي د هماغه وخت ونډه",
  "export.record.recordedAt": "د ثبت وخت (UTC)",
  "export.record.reviewer": "بیاکتونکی",
  "export.record.reviewerId": "د بیاکتونکي د حساب مرجع",
  "export.record.reviewerParty": "د بیاکتونکي لوری",
  "export.record.reviewerRole": "د بیاکتونکي د هماغه وخت ونډه",
  "export.record.reviewedAt": "د بیاکتنې وخت (UTC)",
  "export.record.reviewVersion": "د بیاکتنې د کړنې نسخه",
  "export.record.reason": "د ردولو لامل",
  "export.record.cancelledBy": "لغوه کوونکی",
  "export.record.cancelledById": "د لغوه کوونکي حساب مرجع",
  "export.record.cancelledAt": "د لغوه کولو وخت (UTC)",
  "export.record.cancellationId": "د لغوه کولو د ریکارډ پېژند",
  "export.record.seq": "د ریکارډ لړۍ",
  "export.record.rev": "د ریکارډ سمون",
  "export.record.unknown": "نه دی ثبت شوی",
  "export.record.closedDeleted":
    "د یوه حساب د ړنګېدو له امله وتړل شو. ګډ ریکارډ یوازې د لیدلو لپاره دی.",
  "export.record.archiveTitle": "پخوانۍ ګډه دوره",
  "export.preLinkHistory.title": "تر نښلولو مخکې شخصي مخینه",
  "export.preLinkHistory.note":
    "یوازې د مخینې لپاره دي. د دې ریکارډونو پاتې حساب لا دمخه د پیل په ثبت کې لېږدول شوی او په اوسني ټولیز حساب کې نه شمېرل کېږي.",
  "export.record.beforeLink": "تر نښلولو مخکې — په اوسني پاتې حساب کې نه شمېرل کېږي",
  "export.record.archiveExplanation":
    "یوازې د پخوانۍ مخینې ثبوت دی. دا دوره په اوسني پاتې حساب کې نه شمېرل کېږي؛ لېږدول شوی مبلغ یې په یوه وروسته پیل شوي ثبت کې ښودل کېږي. د لاندې دورې پاتې حساب په همدې پخواني حساب پورې تړاو لري.",
  "export.record.scope": "د پاتې حساب محدوده",
  "export.record.current": "اوسنۍ حساب پاڼه",
  "export.record.archived": "پخوانۍ ګډه دوره — په اوسني پاتې حساب کې نه شمېرل کېږي",
  "export.record.currency": "د پیسو ډول",
  "export.record.periodBalance": "د پخوانۍ دورې پاتې حساب",
  "export.record.recordedAmount": "ثبت شوی مبلغ",
  "export.record.role.account": "د حساب مالک",
  "export.record.side.this": "دا لوری",
  "export.record.side.other": "بل لوری",
  "settings.language.option.ps": "پښتو",
};

const TABLES = { en, fa, ps } as const;
export type LocaleCode = keyof typeof TABLES;

// Active locale, computed once at module load. The current launch's strings
// reflect this. When we add a manual override toggle, this will read from
// app_meta first.
/** Supported language tags, independent of text direction and the chosen calendar. */
export function localeFromLanguageTag(tag: string | null | undefined): LocaleCode | null {
  const language = (tag ?? "").trim().toLowerCase().replaceAll("_", "-").split("-")[0];
  if (language === "fa" || language === "prs") return "fa";
  if (language === "ps") return "ps";
  return language === "en" ? "en" : null;
}

function pickLocale(): LocaleCode {
  const first = getLocales()[0];
  return localeFromLanguageTag(first?.languageCode ?? first?.languageTag) ?? "en";
}

let currentLocale: LocaleCode = pickLocale();

// Subscribers for live locale updates. lib/direction.ts uses this to flip
// the layout direction when the user picks a new language in Settings —
// any component using useIsRTL() (or useLocale()) re-renders without an
// app restart. Notifications fire AFTER currentLocale is updated, so a
// subscriber's callback can re-read getLocale() and see the new value.
const localeListeners = new Set<() => void>();

function notifyLocaleChange(): void {
  // Snapshot the set so a listener that unsubscribes itself during
  // notification doesn't mutate the iteration target.
  for (const fn of [...localeListeners]) {
    try {
      fn();
    } catch (err) {
      // Listener bugs shouldn't break other listeners. Log and continue.
      console.warn("[i18n] locale listener threw", err);
    }
  }
}

export function subscribeLocale(fn: () => void): () => void {
  localeListeners.add(fn);
  return () => {
    localeListeners.delete(fn);
  };
}

export function getLocale(): LocaleCode {
  return currentLocale;
}

export function isPersianScript(): boolean {
  return currentLocale === "fa" || currentLocale === "ps";
}

export type LocalePref = "system" | LocaleCode;

// Read the stored override from app_meta and apply it. Called by _layout.tsx
// during the async init phase, before the app reaches first render. If no
// override is set (or the value is 'system'), currentLocale stays at whatever
// pickLocale() chose at module load (the device locale).
//
// We notify subscribers after applying — the typical caller is the init
// effect, which runs BEFORE first render, so no consumers exist yet and the
// notify is a no-op. It's still correct to notify in case anything has
// already subscribed (e.g., a future provider that mounts above the gate).
export async function initLocaleFromPref(): Promise<void> {
  try {
    const pref = (await getAppMeta("locale_pref")) as LocalePref | null;
    if (pref === "en" || pref === "fa" || pref === "ps") {
      if (currentLocale !== pref) {
        currentLocale = pref;
        notifyLocaleChange();
      }
    }
    // 'system' or null → leave at device locale.
  } catch {
    // app_meta unreadable — fall back to device locale silently.
  }
}

// Imperatively change the active locale. Strings update on the next render
// for any component that reads them through t(). Caller is responsible for
// also persisting the choice (see setLocalePref in db.ts via app_meta).
//
// Subscribers (via subscribeLocale) are notified after the update — this is
// how lib/direction.ts's useIsRTL() re-renders consumers when language
// switches in Settings.
export function setLocale(pref: LocalePref): void {
  const next: LocaleCode = pref === "system" ? pickLocale() : pref;
  if (currentLocale === next) return;
  currentLocale = next;
  notifyLocaleChange();
}

// ---- Message language (share pipeline) ----
// Outgoing messages (WhatsApp ledger ping, invite link) and the shared-ledger
// web page can be in a different language than the app UI — most shopkeepers
// keep the app in English but message customers in Dari. The device's old
// "share_lang_pref" is a fallback until this Kaata saves a language.
//   'auto' — follow the app language (default; the pre-setting behavior)
//   'ask'  — a picker sheet asks before every send
//   'en' / 'fa' / 'ps' — always that language
export type ShareLangPref = "auto" | "ask" | LocaleCode;

export async function getShareLangPref(): Promise<ShareLangPref> {
  try {
    const v = await getAppMeta("share_lang_pref");
    return v === "ask" || v === "en" || v === "fa" || v === "ps" ? v : "auto";
  } catch {
    return "auto";
  }
}

// Resolve a non-'ask' preference to a concrete locale. 'ask' never reaches
// here — callers surface the picker sheet and pass the user's choice instead.
export function resolveShareLang(pref: Exclude<ShareLangPref, "ask">): LocaleCode {
  return pref === "auto" ? getLocale() : pref;
}

// Look up a string for the active locale. Falls back to English if the key
// is missing from the localized table (e.g., during partial translation).
// `vars` substitutes `{placeholder}` tokens with their string values.
export function t(key: Key, vars?: Record<string, string | number>): string {
  return tIn(currentLocale, key, vars);
}

// Same lookup for an explicit locale, independent of the app UI language.
// Used by lib/share.ts so a message can be composed in the user's chosen
// message language. Do NOT emulate this by flipping setLocale() around a
// call — that notifies subscribers and re-renders every useIsRTL consumer.
export function tIn(locale: LocaleCode, key: Key, vars?: Record<string, string | number>): string {
  const localized = TABLES[locale][key];
  const template = (localized && localized.length > 0 ? localized : en[key]) ?? key;
  if (!vars) return template;
  return Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), template);
}

/**
 * True when a self display name is the restore-time placeholder minted by
 * ensureLocalSelfForRestore ("You"/"شما"/"تاسو") rather than a name the user or
 * their sign-in provider actually supplied. Checked against all supported locales'
 * literals — the mint uses the active UI locale, but the user may switch
 * languages later. Callers use this to avoid propagating the placeholder
 * into signed events, member mirrors, or WhatsApp-visible surfaces.
 */
export function isPlaceholderSelfName(name: string): boolean {
  const trimmed = name.trim();
  return Object.keys(TABLES).some(
    (locale) => trimmed === tIn(locale as LocaleCode, "recovery.selfPlaceholderName"),
  );
}

// Re-evaluate the locale after the user (eventually) toggles a manual
// override. Currently device-driven only.
export function refreshLocale(): void {
  currentLocale = pickLocale();
}
