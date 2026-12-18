# Tally photos and voice notes

Only adding photos and voice notes requires [Kaata Gold](web-pro.md). Anyone with access to the tally can still open existing attachments after the uploader’s subscription ends. Text notes and the ledger stay free.

Use the attachment controls under the note on a new amount, or open a saved tally in history. On mobile, a clerk using the restricted view saves the tally first and then opens the saved row to attach a file. Check the sharing notice before saving. Both sides of a shared tally can open its files if their roles allow them to view the tally.

Each tally can have four photos and one voice note. Recording stops at two minutes. The server allows 4 MiB per file and 512 MiB of active attachments per book.

## Saving and recovery

- On mobile, saving a new tally also saves pending files on that phone. After sign-in and sync, the app checks that the server accepted the tally and that the account can attach files. A failed upload can be retried from the tally without recording the amount again.
- Finish uploading before changing phones or clearing local data. Kaata's portable backups omit pending files. Uploaded files are fetched separately from the server. Opening uploaded files or attaching files to an existing tally requires a connection.
- On the web, keep the editor open until uploads finish. If an upload fails after the amount was saved, retry it in the editor. Closing the editor discards unsent files.
- Ledger exports omit attachment files. Opening a file in the app requires access to its tally. Deleting a private tally or voiding a shared entry removes its active files, including when the action comes from an older client.

## WhatsApp bills

In **Kaata settings → Bills → Language by customer**, owners and managers can choose English, Dari, Pashto or **Ask every time** for a customer. Choose **Kaata default** to follow the book’s language again. The preference follows that customer across currencies and devices within this Kaata.

New bills and WhatsApp reminders use the chosen language and its saved message template. Names, notes and attached media stay as entered. Changing the setting leaves earlier bill links, the app interface and the language of invitations unchanged.

When bill links are on, the sender can review how many photos and voice notes will be shared. Uploaded files on the bill’s tallies are included by default. Turn off attachments in that review to leave them out of just this bill. If files are waiting to upload or cannot be checked, retry or explicitly choose to continue without files.

**Anyone with the link can see and keep the files.** Creating a bill makes a permanent copy of each included file. Removing the original from the Kaata later leaves issued bills unchanged. Forwarding the link also shares access. Recipients can open photos and play voice notes without an account or a Gold subscription.

Each file sits beside its tally, including inside settled history. Only tallies in the bill are eligible. A balance-only message, a link made without files, or a previously issued link cannot acquire attachments later.

## Rollout

The API needs migrations 111, 117, 122 and 123 and [private object storage](media-object-store.md) in production. Check that `GET /v1/shared/capabilities` advertises `bill_attachments` before releasing the updated clients. Only the authenticated vault endpoint can publish files. The public endpoint remains available for ordinary bills. Each link has independent file IDs, and repeated sends reuse a single immutable object for each upload.

Before release, verify camera and microphone permission denial and recovery, offline save and retry after restart, shared access from both sides, role changes, and deletion from an older client. Check playback on iPhone and Android for both AAC in M4A and the WebM/Opus fallback used by some browsers.
