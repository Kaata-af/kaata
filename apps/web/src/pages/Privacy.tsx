import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { WHATSAPP_CONTACT_URL } from "../env";
import { openWhatsAppContact } from "../lib/whatsapp";
import { SiteFooter, SiteHeader } from "../components/SiteChrome";

// Privacy policy. Kept as plain prose (not i18n keys) so it can be maintained as
// a single legal document; a Dari translation is tracked separately. Both stores
// require a reachable, truthful privacy policy URL once any personal data is
// collected — this page is that URL (kaata.af/privacy) and must stay accurate to
// what the app actually does. When you change a data flow, change this page.
const UPDATED = "26 December 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="text-lg font-bold tracking-tight text-neutral-900">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-neutral-600">{children}</div>
    </section>
  );
}

export function Privacy() {
  return (
    <main>
      <SiteHeader />

      <article lang="en" dir="ltr" className="px-6 py-16 md:py-20 max-w-2xl mx-auto">
        <p className="text-[11px] font-semibold tracking-wider uppercase text-neutral-500">
          Privacy
        </p>
        <h1 className="mt-3 text-3xl md:text-4xl font-bold tracking-tight text-neutral-900">
          Kaata Privacy Policy
        </h1>
        <p className="mt-4 text-sm text-neutral-500">Last updated: {UPDATED}</p>

        <p className="mt-8 text-[15px] leading-relaxed text-neutral-600">
          Kaata is a digital khata (ledger) for tracking what people owe you and what you owe them.
          It is built to be local-first: your customer ledger lives on your phone. This policy
          explains exactly what leaves your device, when, and why — and how to get your data
          deleted.
        </p>

        <Section title="What stays on your phone">
          <p>
            Your ledger — the people you add, their phone numbers, the amounts, notes, and running
            balances — is stored in a database on your device. In Ninja mode, the ledger stays on
            your phone unless you choose to share a bill or use a personal backup. A WhatsApp
            reminder uploads a snapshot of that one customer’s balance and entries to create the
            shareable link (see below). Shared accounts require sign-in in the app and are stored on
            our server as described below. Deleting the app removes the on-device ledger from the
            phone. If your phone backs up app data to Google or iCloud, that backup can include a
            copy of the ledger.
          </p>
        </Section>

        <Section title="What the app sends on every launch">
          <p>
            When the app starts, it makes a short check-in to our server. This is used to record an
            installation, tell you about updates, and understand overall usage. The check-in
            includes:
          </p>
          <ul className="list-disc ps-5 space-y-1.5">
            <li>
              An <strong>installation ID</strong> — a random identifier generated on your phone the
              first time you open the app. It is not tied to your name unless you provide one
              (below).
            </li>
            <li>
              In updated versions, a <strong>hashed device identifier</strong>, when available —
              derived on your phone from Android ID or the iPhone vendor ID. We receive the hash,
              not the original identifier, and use it to estimate how many devices installations
              represent, including repeat installations. This identifier can change after a reset or
              reinstall and may be associated with your account when you sign in, where it lets us
              show a reinstalled phone once in your list of devices. It is not an advertising
              identifier and is not used to sign you in or restore your ledger.
            </li>
            <li>
              <strong>App version, platform, and usage counters</strong> (e.g. how many entries you
              have made) — never the entries themselves.
            </li>
            <li>
              On a recent Google Play installation, <strong>the Kaata link you came through</strong>{" "}
              may be reported if Play provides one: whether it was an ad, a post or a shared bill,
              and the name we gave that link. We use it to count installs. The app sends nothing
              else about it, and keeps the full referrer, click identifiers, and private bill links
              out of the report.
            </li>
            <li>
              Your <strong>own profile</strong> — the name, phone number, and shop name you enter
              for yourself during setup — so we can understand who is using Kaata and reach out for
              feedback. This is your identity as the shopkeeper only. It never includes your
              customers or suppliers.
            </li>
            <li>
              Your <strong>IP address</strong>, taken from the network request, used to match a
              marketing/QR link you may have scanned to your install.
            </li>
          </ul>
        </Section>

        <Section title="When you sign in">
          <p>
            Signing in is optional and enables cloud backup and sync across your devices. You can
            sign in with Google, with Apple, or with a Kaata account made from your email address
            and a password. If you sign in:
          </p>
          <ul className="list-disc ps-5 space-y-1.5">
            <li>
              With Google, we use your <strong>Google account identifier and verified email</strong>{" "}
              to create and authenticate your Kaata account. We receive your name and profile
              picture to set up your Kaata profile. We keep these details with your Kaata account.
              The discovery, sharing and deletion sections below explain who can see your profile
              and how long the information is kept.
            </li>
            <li>
              With Apple, we receive the identity information Apple provides to create or recognize
              your Kaata account. Sign in with Apple’s private-relay email is supported.
            </li>
            <li>
              With a Kaata account, we keep your <strong>email address</strong> and your password
              only as a <strong>one-way hash</strong> (argon2id): we never store your password in
              plaintext. To prove the address is yours, and when you reset or change your password,
              we email you a 6-digit code or a short security notice through Resend, our email
              delivery provider, which receives your address and the message to send it. You can add
              an optional <strong>username</strong> to sign in with. It is also searchable while
              people discovery is enabled; you can turn this off in Account settings. The name you
              enter in the app is used as your account name.
            </li>
            <li>
              If you turn on <strong>two-step verification</strong>, we keep the key that your
              authenticator app uses, encrypted, and your recovery codes only as one-way hashes.
              Turning it off or deleting your account removes both.
            </li>
            <li>
              Every account has an <strong>account ID</strong>, a random number of eight digits that
              you can give to other people or to us when you ask for help. It says nothing about you
              and opens nothing.
            </li>
            <li>
              We keep a <strong>list of the devices signed in to your account</strong> so that you
              can check it and sign any of them out: the kind of device, a phone’s model and app
              version, or a browser’s name and system, how you signed in, and when the device was
              last used. To recognize the same browser at its next sign-in, the web app stores a
              random number in it. We keep only a keyed hash of that number. Account deletion
              removes this list.
            </li>
            <li>
              Your <strong>ledger is backed up to our server</strong> so you can restore it on a new
              phone. This backup includes customer and supplier{" "}
              <strong>names, phone numbers, debt amounts, and notes</strong>, stored in transit over
              HTTPS and at rest on our database. It is not additionally encrypted with a key only
              you hold.
            </li>
            <li>
              If you use <strong>Inventory</strong>, Kaata syncs product names, codes, categories,
              units, selling prices, purchase costs, stock levels and adjustment notes across your
              devices. We store the product photos you upload, and your phone can cache copies for
              offline viewing. The owner and members of your kaata with Inventory access can view
              the catalog, stock levels and product photos. Access to individual sales and purchases
              depends on separate permissions.
            </li>
          </ul>
          <p>
            To protect accounts, we record sign-in attempts and code requests, and the network they
            came from, for up to 2 days, keyed so that the record holds neither what you typed nor
            your IP address.
          </p>
          <p>
            If you share a kaata with members, other active, accepted members of that same kaata can
            see your <strong>current profile name and verified account email address</strong>
            in its members list, so they can identify who has access. The members list is not
            published through public bill links.
          </p>
          <p>
            People discovery is on by default for existing and new Kaata accounts. With{" "}
            <strong>Let people find me</strong> enabled in Account settings, signed-in Kaata users
            can search for your account name and username and send you an invitation inside Kaata.
            Someone who already knows your full phone number or your account ID can also use it to
            find you. Search results and people profiles do not reveal your phone number, email
            address or ledger. A people profile can show your Kaata name, username and profile
            picture. You can turn discovery off at any time to hide from people who are not your
            friends. Existing friends can still find you by name or username. Ninja mode uses no
            account and does not make your local profile searchable. If you later sign in, your
            account's discovery setting applies.
          </p>
          <p>
            Anyone with your profile link or profile QR code can open your public profile in a
            browser while discovery is enabled. Turning discovery off also hides that web profile.
          </p>
          <p>
            When profile discovery and activity sharing are on, people who can find your profile can
            see up to a year of dates and daily activity levels. Activity sharing is on by default
            for new accounts. You can turn it off in your profile settings.
          </p>
          <p>
            We keep your subscription status and payment details out of the directory. Your
            membership does not affect who can find you or the order of search results.
          </p>
          <p>
            Kaata stores friend requests and accepted friendships so you can manage them across
            devices. A friendship is visible to the two people involved and requires both to agree.
            Friends can see each other's Kaata name, username and profile picture. A friend request
            does not share a tally or give access to a kaata. Those invitations are separate, and
            removing a friend does not remove a shared tally or revoke a kaata membership.
          </p>
        </Section>

        <Section title="Personal backups in Google Drive">
          <p>
            In Backups, you can connect Google Drive separately from signing in to Kaata. This is
            optional and works with a Kaata account or in Ninja mode. Kaata uses Google’s per-file
            Drive permission (<code>drive.file</code>) to create and update ZIP files in your{" "}
            <strong>Kaata Backups</strong> folder and to find and download Kaata backups when you
            restore. A copy can include customer and supplier names, phone numbers, tallies,
            balances and notes from the ledger records eligible for backup.
          </p>
          <p>
            Your phone transfers those files directly to and from Google Drive over HTTPS. Kaata
            reads your Google account email and a Drive account identifier to display and confirm
            which Drive is connected. Kaata keeps the connection details on your device and uses its
            secure storage for saved Drive authorization credentials. The ZIP files stay in your
            Google Drive until you delete them. They are readable backup files, so keep them
            private.
          </p>
          <p>
            Use <strong>Turn off automatic backup</strong> in Backups to remove the saved Drive
            connection on that device. You can revoke Kaata’s Drive access in your Google Account
            settings. Delete the ZIP files in Google Drive to remove existing copies, including
            copies you kept after deleting your Kaata account.
          </p>
          <p>
            Kaata limits its use and transfer of information received from Google APIs to the
            user-facing features described in this policy and follows the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className="font-semibold text-neutral-900 underline underline-offset-2"
            >
              Google API Services User Data Policy
            </a>
            , including its Limited Use requirements.
          </p>
        </Section>

        <Section title="Sharing a bill over WhatsApp">
          <p>
            When you create a bill link, Kaata saves a dated copy of the customer’s name, balance,
            entries and entry notes, along with your shop name. You can leave photos and voice notes
            out before creating the link. Kaata excludes PDF attachments and files attached directly
            to sales from these links. Anyone with the link can see the bill and open any included
            files without signing in. Share the link only with the intended person.
          </p>
          <p>
            <strong>The bill and any included files are permanent.</strong> Removing an attachment
            from the tally, changing your settings or deleting your account leaves the copy in a
            previously created bill unchanged.
          </p>
        </Section>

        <Section title="Shared accounts with another person">
          <p>
            A contact’s account can be turned into a <strong>shared account</strong>, where the
            other person opens an invitation (kaata.af/t/…) in the Kaata app, signs in, and keeps
            the same running account with you. Because both of you must see the same figures, a
            shared account is
            <strong> stored on our server</strong>, not only on your phone: the name each of you
            chooses to show the other, every tally’s amount, date and note, who added, accepted,
            rejected or cancelled it, and who cleared a settled balance and when. The{" "}
            <strong>phone number on your account</strong> is also shown to the other party, and to
            the members of their kaata, so they can match the invitation to a contact on their
            phone; it is a display detail, not verified identity. The browser only opens the app; it
            does not display your ledger. Send the invitation only to its intended recipient. Once
            claimed, the link alone cannot access the account. Access requires a signed-in party or
            an authorized member of their kaata.
          </p>
          <p>
            A shared account belongs to <strong>both</strong> of you, so it outlives either side
            alone: it is not deleted when one of you deletes their Kaata account, because that would
            erase the other person’s record of the same debt. When either of you closes it —
            “Unlink” in the app — it stops accepting new tallies for both of you, and both of you
            keep the closed account as a read-only record of what was owed.
          </p>
          <p>
            Deleting a login does not accept a pending tally, settle a balance, or erase the other
            participant’s shared history. We retain the shared entries and their recorded status,
            author and reviewer names, who cleared a settled balance, account references, roles
            where recorded, and action times so authorized participants can read and export that
            history. These records contain personal data; they are not anonymous. Older entries may
            have incomplete attribution, and a name or account sign-in is not proof of legal
            identity.
          </p>
          <p>
            If account deletion leaves one side with nobody authorized to review its tallies, the
            shared account closes and unused invitations stop working. Deleting a staff member’s
            login does not close a shared account that still has authorized participants.
          </p>
        </Section>

        <Section title="Shared-account notifications">
          <p>
            If you allow notifications, we register your device’s notification token with the shared
            accounts you can access. Expo’s push service and Apple or Google deliver the alerts.
            Alerts include the other party’s display name, the tally amount and currency, its
            outcome, and shared-account identifiers — never notes, balances or invitation links. You
            can turn notifications off in your phone’s settings; the shared account continues to
            work without them.
          </p>
          <p>
            Delivery jobs expire after 24 hours and unrenewed device registrations stop receiving
            alerts after 30 days. We check current access before sending. Your in-app notification
            history and read status are stored with your shared accounts independently of push
            delivery. You can hide notification previews using your phone’s settings.
          </p>
        </Section>

        <Section title="Contacts">
          <p>
            With your permission, Kaata can read your phone’s contacts so you can add a customer by
            picking them instead of typing, and can save a customer you add back into your phone
            book. Contact access is only used for these features; your contact list is not uploaded
            to our servers.
          </p>
        </Section>

        <Section title="Kaata Gold">
          <p>
            A Gold ring appears while your membership is active in places where others can already
            see your Kaata identity. Your payment details and membership expiry stay private.
          </p>
          <p>
            When you pay for Gold with HesabPay, Kaata sends HesabPay the order reference, the plan,
            the price in Afghanis and the address to return to. Kaata does not send your name, email
            address or anything from your ledger. What you enter on HesabPay’s page goes to HesabPay
            and never to Kaata. We retain payment confirmations and transaction references to
            reconcile payments and keep your Gold status accurate.
          </p>
          <p>
            You can also write to us on WhatsApp. When you open the chat, WhatsApp receives a
            prepared message with your selected period, the price and your account ID. If you ask
            about a payment, the message has its order reference too. You can edit the message and
            choose whether to send it. We use the payment details you share to verify your payment
            and activate Gold on your account.
          </p>
          <p>
            Some versions of the phone app check your store account’s country for checkout
            availability. That information stays on your device. When you pay from the phone app,
            the browser tab saves the order reference, language and time in its session storage.
            Kaata uses that information for up to 20 minutes to show you a link back to the app and
            clears it on a matching return.
          </p>
          <p>
            Kaata Gold lets you attach photos, voice notes and PDFs to tallies and sales bills.
            Kaata keeps uploaded files in private cloud storage. Anyone with permission to view the
            tally or sale can open its attachments for free, including the other person on a shared
            tally. That access continues when your membership ends. Bill links can also contain
            permanent copies of photos and voice notes as described above.
          </p>
        </Section>

        <Section title="Asking us for help">
          <p>
            The Help button in Kaata web opens our WhatsApp chat with a prepared message. If you
            tell us that something doesn’t work, the message has the address of the page you are on
            and your account ID. If you ask about Gold, it has your account ID. Nothing from your
            ledger is in it. When you open the chat, WhatsApp receives the message. You can edit it
            and choose whether to send it.
          </p>
        </Section>

        <Section title="Home banner ads">
          <p>
            In updated versions, Kaata’s server decides which Home ads to show. The app sends your
            language and uses your sign-in session or, for local-only use, your installation ID. We
            use the age of the installation, tally counts and days with activity from check-ins. We
            can limit a banner to selected accounts, choose banners for your account or turn ads
            off. Gold accounts see no ads. We do not use ledger contents, balances or customer
            details to choose ads.
          </p>
          <p>
            We measure how many installations see a banner, start a video, reach its end or open an
            advertiser’s link. The app sends Kaata the banner ID, the type and time of each event, a
            random event ID to avoid counting retries twice, and a random ID used only for banner
            reporting on this installation. Reports can arrive up to seven days later when the phone
            has been offline.
          </p>
          <p>
            We store a one-way hash of the banner reporting ID and remove events older than 90 days
            during daily cleanup. These reports contain no account details, customer information or
            ledger entries. Full videos stream from Kaata when you tap to watch. When you follow the
            advertiser’s link, the destination receives a visit under its own privacy policy. Kaata
            does not pass your banner reporting ID to the site.
          </p>
        </Section>

        <Section title="Promotion proposals">
          <p>
            Sending a proposal to promote your business is optional. When you submit one, the app
            sends us your proposal text, price offer, requested duration and app language, together
            with the name, shop name and phone number already saved in your app profile. We use
            these details to review your proposal and contact you about it, and keep its review
            status and our internal follow-up notes.
          </p>
        </Section>

        <Section title="Connection recovery">
          <p>
            If an Android phone cannot resolve our API server’s address, Kaata may ask Google Public
            DNS or Cloudflare’s public DNS service over an encrypted HTTPS connection. These
            services receive the server hostname and your connection’s IP address, but no Kaata
            password, sign-in token, customer records, or ledger content. This fallback respects a
            configured Private DNS provider and VPN connections. It does not change your phone’s
            network settings.
          </p>
        </Section>

        <Section title="Crash and diagnostic reports">
          <p>
            To fix bugs, the app may send diagnostic reports containing the installation ID, a short
            error message, app version, and basic device memory figures, alongside the IP address of
            the request. Error messages are length-limited; we do not intentionally collect your
            ledger content in them.
          </p>
        </Section>

        <Section title="Website analytics">
          <p>
            When you visit kaata.af or open one of our links or QR codes, we record the visit (page,
            the site you came from, the link, your country, phone or computer type, IP address and
            browser) to understand how people find Kaata. Your browser remembers the last Kaata link
            it opened for 30 days, so an account or an install can be counted for that link. We do
            not use third-party advertising trackers.
          </p>
        </Section>

        <Section title="How long we keep data">
          <p>
            Installation and usage records are retained separately from account profiles for
            operational reporting. They are not necessarily anonymous. Diagnostic reports and
            unclaimed website-visit records are deleted on a rolling basis. When you delete your
            account (below), we revoke access immediately and keep the account and its cloud data
            for a 30-day recovery window. Signing back in within those 30 days cancels deletion. At
            the end of the window, an automatic purge removes your account profile, sign-in
            credentials, the self-identity fields of installations still linked to your account, and
            cloud copies of kaatas you own. Those installations are retired so they cannot upload
            the deleted profile again. Email codes are deleted within 7 days of being sent, used or
            not.
          </p>
          <p>
            Shared tally history remains available to authorized participants after account
            deletion. Retaining it does not give us permission to use it for marketing. Contact us
            to request review of personal information in a retained shared record; we assess the
            request alongside the other participant’s recordkeeping needs and applicable law.
          </p>
          <p>
            Promotion proposals, their review status and our internal follow-up notes are kept
            separately from accounts so we can manage submissions. To request removal of your
            proposal and its contact details, contact us on{" "}
            <a
              href={WHATSAPP_CONTACT_URL}
              onClick={openWhatsAppContact}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-neutral-900 underline underline-offset-2 hover:text-neutral-700"
            >
              WhatsApp
            </a>
            .
          </p>
          {/* The admin outreach log (outreach_contacts/outreach_touches,
              migration 044) is keyed by phone with no FK; account deletion
              never touches it. Keep in step with the delete-account page. */}
          <p>
            If we have contacted you about Kaata, for example on WhatsApp, or tried to, we keep your
            phone number with the dates and outcome of those messages and our notes, so we don’t
            message you twice. We keep this record apart from accounts, so deleting your account
            does not remove it, and we don’t delete it automatically; contact us if you want it
            removed.
          </p>
        </Section>

        {/* What deletion removes and keeps mirrors auth/delete_account.go and
            docs/mutual-tab-design.md "Account deletion and shared evidence";
            the path mirrors app/index.tsx -> ProfileSettingsSheet ->
            app/account.tsx, as on the delete-account page. */}
        <Section title="Deleting your data">
          <p>
            If you are signed in, you can delete your account at any time inside the app: tap your
            profile picture or initials on the home screen, then{" "}
            <strong>Account settings → Privacy &amp; data → Delete account</strong>. This schedules
            permanent deletion after 30 days and immediately ends your signed-in sessions. Signing
            back in within the window cancels deletion and lets you restore your cloud kaatas. The
            final purge removes your account profile and sign-in credentials, your memberships in
            kaatas other people own, the cloud copies of kaatas you own, and the name, phone number,
            shop name and crash reports recorded from each installation still linked to your
            account.
          </p>
          <p>
            Other participants keep shared tally history and recorded acknowledgements, including
            the names recorded with them. A kaata someone else owns keeps the entries you added to
            it and its record of any invitation sent to your email. Deleting your account does not
            settle any balance. Installation and usage records, and any record of our messages to
            you, are kept as described above. You can also request deletion here from the web, for
            example if you never signed in or cannot open the app:
          </p>
          <p>
            <a
              href={WHATSAPP_CONTACT_URL}
              onClick={openWhatsAppContact}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-neutral-900 underline underline-offset-2 hover:text-neutral-700"
            >
              Request account &amp; data deletion →
            </a>
          </p>
          <p>
            The app clears the ledger on the phone where you delete your account once our server
            confirms the deletion request. The current app first checks that saved tallies have
            reached the cloud; an unsuccessful backup keeps this phone intact. Private reminders and
            Not sent drafts are not cloud-backed, so export anything you need before deletion. Other
            devices lose access to the account, but may still hold local copies or files you
            exported, and your phone’s own Google or iCloud backup may still include the ledger. If
            you never signed in, unshared records have no copy on our servers. Bills and shared
            accounts already sent to another person remain available as described above. After the
            30-day recovery window, signing in or opening an invitation cannot recover permanently
            purged account data.
          </p>
        </Section>

        <Section title="Children">
          <p>Kaata is intended for shopkeepers and is not directed at children.</p>
        </Section>

        <Section title="Changes and contact">
          <p>
            If this policy changes, we will update the date at the top of this page. For any privacy
            question or request, contact us on{" "}
            <a
              href={WHATSAPP_CONTACT_URL}
              onClick={openWhatsAppContact}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-neutral-900 underline underline-offset-2 hover:text-neutral-700"
            >
              WhatsApp
            </a>
            .
          </p>
        </Section>

        <div className="mt-14">
          <Link
            to="/"
            className="inline-block bg-brand-primary text-white font-semibold px-7 py-3 rounded-lg hover:bg-brand-hover transition-colors text-sm"
          >
            ← Back to home
          </Link>
        </div>
      </article>

      <SiteFooter />
    </main>
  );
}
