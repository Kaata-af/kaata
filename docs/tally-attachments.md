# Tally photos and voice notes

Only adding photos and voice notes requires [Kaata Pro](web-pro.md). Anyone with access to the tally can still open existing attachments after the uploader’s subscription ends. Text notes and the ledger stay free.

Use the attachment controls under the note on a new amount, or open a saved tally in history. On mobile, a clerk using the restricted view saves the tally first and then opens the saved row to attach a file. Check the sharing notice before saving. Both sides of a shared tally can open its files if their roles allow them to view the tally.

Each tally can have four photos and one voice note. Recording stops at two minutes. The server allows 4 MiB per file and 512 MiB of active attachments per book.

## Saving and recovery

- On mobile, saving a new tally also saves pending files on that phone. After sign-in and sync, the app checks that the server accepted the tally and that the account can attach files. A failed upload can be retried from the tally without recording the amount again.
- Finish uploading before changing phones or clearing local data. Kaata's portable backups omit pending files. Uploaded files are fetched separately from the server. Opening uploaded files or attaching files to an existing tally requires a connection.
- On the web, keep the editor open until uploads finish. If an upload fails after the amount was saved, retry it in the editor. Closing the editor discards unsent files.
- Attachments are excluded from public bill links and ledger exports. The server checks access on each request. Deleting a private tally or voiding a shared entry removes its stored file contents, including when the action comes from an older client.

## Rollout

Deploy the API with database migration `111_tally_attachments.sql` first. Deploy the workspace with its updated Caddy policy for local photo and audio previews. Ship new iOS and Android builds for the native photo modules and camera and microphone permissions. Older clients can continue syncing amounts without media support.

Before release, verify camera and microphone permission denial and recovery, offline save and retry after restart, shared access from both sides, role changes, and deletion from an older client. Check playback on iPhone and Android for both AAC in M4A and the WebM/Opus fallback used by some browsers.
