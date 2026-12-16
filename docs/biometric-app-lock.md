# Biometric app lock

## User control

**App lock is on by default** on phones with supported, enrolled strong
biometrics. On a fresh install or after an update, Kaata checks eligibility at
launch only if this phone has no saved preference. A phone with no eligible
biometrics stays unlocked. Kaata saves the default after the first successful
unlock. If this first save fails, the current session stays protected and
Kaata tries to save again on the next successful unlock. Removing biometric
enrollment later leaves a saved lock in force.

Change the setting under **Account → Privacy & data → App lock** in English,
Dari or Pashto. Turning it on requires eligible biometrics. The phone asks you
to verify your identity before saving either change. Turning it off keeps it
off across launches and updates, even if you enroll new biometrics.

The setting applies to all accounts and kaatas on this phone. SecureStore keeps
`kaata.app_lock.enabled.v1` outside ledger events, database backups and account
sync. Kaata does not collect biometric templates or store a separate app PIN.

## Locking and recovery

On launch, Kaata keeps private content hidden while it checks the setting.
If secure storage is temporarily inaccessible, Kaata waits for the app to be
active and retries a limited number of times. If the setting remains unreadable,
the cover stays in place and offers **Try again**. A failed read never counts
as a missing preference or a decision to turn the lock off. Only a confirmed
missing setting allows a biometric eligibility check to decide the default.
If the phone cannot report support, Kaata leaves that choice unset and checks
again on a future launch.

On a foreground launch, Kaata starts reading the saved setting before loading
the router. When App lock is on, the phone can prompt as soon as the active
app has mounted its privacy cover and hidden the ledger. The cover takes over
from the launch screen once it has layout. Fonts and ledger data load in parallel.
Returning from the background prompts again. A brief interruption from the
phone's authentication dialog keeps content private without starting a second
prompt, backup, or home screen reload. Canceling or failing authentication
leaves the lock in place with a manual retry. Backgrounding the app invalidates
a pending result.

On iOS, the lock uses the existing `react-native-screens` full-window overlay,
which covers native-stack modal screens without a competing UIKit presentation.
Existing native sheets retain their presentation underneath it with private
children removed. Newly requested sheets wait until unlock. Android hides native
sheet windows and consumes Back while the opaque root cover is shown. Navigation
and controlled drafts remain mounted.

- **Android API 30+ and iOS** allow the phone's PIN or passcode as a fallback,
  including when you remove biometric enrollment after enabling App lock.
- **Android below API 30 or with unknown API level** requires biometrics.
  The app provides a shortcut to the phone's security settings where you can
  add a fingerprint using the phone PIN.

On an updated installed iOS app, **Use phone passcode** is also available as a
separate action below Unlock. Expo's normal device-owner policy allows a passcode
but still starts with enrolled Face ID. The local `KaataDeviceAuth` module
provides the passcode-only action by reading a fresh,
random, device-only Keychain sentinel constrained by `.devicePasscode`. Only a
successful protected read matching that random value authenticates. Creation
alone never authenticates, and the sentinel is removed after the request.
Kaata never receives or stores the phone passcode or introduces an app PIN.

The explicit route shares the original single-flight, foreground and stale-result
guards. Backgrounding cancels the exact native request. Stale cancellations cannot
cancel a newer request. The button is absent from Expo Go and older native builds
that lack the module. They retain the existing native authentication route.

The gate protects the app interface. It does not add database encryption or
change financial calculations, membership, sync or notification-preview policy.
Names and amounts on OS notifications remain controlled separately in
notification settings.

## Lock screen presentation

The light frosted card uses the balance cards' decorative glass and soft colors,
inside the existing opaque privacy cover. It never blurs or previews ledger
content. The startup logo stays visible while Kaata reads the setting and
the phone authenticates automatically. Kaata mounts the card only if it needs
to offer manual unlock controls or retry a failed settings read.

Headings and body text occupy the available width, remain centered in every
language and use the font's natural line height. Text and action labels wrap for
narrow screens and larger system text. The page remains scrollable. Unlocking
keeps its label beside the spinner.

The lock-screen wordmark is always the literal LTR **kaata.** in all languages.
the remaining lock and recovery text stays localized.

The decorative glass drifts gently on a 20-second cycle, using native-driven
transforms with stationary text, controls and card border. It pauses without
resetting when inactive or backgrounded, and stops on unmount. OS Reduce Motion
and Reduce Transparency use a static surface. Older Android's opaque fallback
also avoids an unnecessary loop. The lock reads these OS preferences directly
because its privacy cover sits outside the normal sheet provider. Balance cards
elsewhere retain their existing static appearance.

## Screen privacy and native configuration

While enabled, Android's native secure-window flag blocks screenshots,
recordings and recent-app previews, including when the app is unlocked. The
App lock setting explains this behavior. iOS uses app-switcher privacy
protection while preserving normal screenshots of the unlocked app. These
protections do not request photo-library permissions.

SDK 58 uses `expo-local-authentication` and `expo-screen-capture`. The Expo config
includes the authentication plugin and localized `NSFaceIDUsageDescription`.
A fresh native build is required for the installed app to contain these changes.
[Face ID requires a native build](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/).
Android fingerprint authentication is available in Expo Go.
The explicit iOS passcode route requires the new local `kaata-device-auth` module
and therefore a fresh native iOS build. The lightweight Mac compiler workflow
checks its security helper against the real iOS SDK without signing or submitting
an app. The Expo adapter and actual system prompt still need the installed build.

## Verification

`selftest:app-lock` covers the core preference/authentication lifecycle, localized
settings, lock gate, protected modals and screen-privacy adapter. Coverage
includes default eligibility, saved preferences, authenticated changes, cancellation,
single-flight prompts, storage failures/timeouts, native lifecycle races,
foreground retries, stale settings callbacks, capability changes and legacy
Android recovery copy. Startup, email-auth, notification-routing and profile
settings suites check surrounding behavior.
Passcode tests additionally cover unavailable modules, strict native results,
scoped cancellation, foreground waiting, preserved preferences and independence
from Android's working biometric/credential path.

On a physical phone, check a fresh launch with enrolled biometrics, an upgrade
with the setting explicitly off, and a phone without enrolled biometrics. Verify
the first successful unlock, a canceled prompt, a return from the background
and a launch while secure storage is temporarily inaccessible. Confirm that
private content stays hidden until the preference and authentication resolve.
