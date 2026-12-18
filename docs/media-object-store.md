# Private attachment storage on Cloudflare R2

Kaata can store new attachment bytes in a private R2 bucket. PostgreSQL continues to hold access rules, attachment IDs, object references, sizes and SHA-256 digests. Migration `122_media_objects.sql` preserves existing files and bill copies in PostgreSQL. Enabling R2 does not move those files or shrink the database.

## Configure the backend

Create a dedicated [R2 bucket](https://developers.cloudflare.com/r2/buckets/create-buckets/) per environment using the default jurisdiction. Keep [public access](https://developers.cloudflare.com/r2/buckets/public-buckets/) disabled for both `r2.dev` and custom domains. Do not expose this bucket through a public Worker or configure automatic object expiry. A previously shared bill can still reference a file after the original tally attachment is removed.

Create an [R2 API token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** scoped to that bucket alone. Configure the three identifiers and one secret source on the backend. Keep them out of Git, client builds, tickets and logs.

| Backend environment variable | Value |
| --- | --- |
| `KAATA_MEDIA_R2_ACCOUNT_ID` | Cloudflare account ID, 32 hexadecimal characters |
| `KAATA_MEDIA_R2_BUCKET` | Bucket name, 3–63 lowercase letters, digits or hyphens, starting and ending with a letter or digit |
| `KAATA_MEDIA_R2_ACCESS_KEY_ID` | Static R2 S3 access key ID, 32 hexadecimal characters |
| `KAATA_MEDIA_R2_SECRET_ACCESS_KEY_FILE` | Path to a mounted secret such as `/run/secrets/kaata_r2`. The file must contain only the 64 hexadecimal characters of the S3 secret access key, optionally followed by one LF or CRLF. |
| `KAATA_MEDIA_R2_SECRET_ACCESS_KEY` | Inline alternative if the file variable is unset. Supply the same 64-character S3 secret access key. |

Use **one** secret source. For Docker secrets, mount the file read-only for the backend, set the file path variable and leave the inline key unset. The service reads it at startup. Restart the service after rotating a secret.

When all variables are absent or empty, new uploads use PostgreSQL. A partial configuration, two secret sources, an unreadable file or malformed values fail startup. Startup only checks the format. It cannot verify the bucket's privacy settings, account identity or credentials. Verify them in staging before sending any private files.

The backend signs requests to `https://<account-id>.r2.cloudflarestorage.com/<bucket>/` using AWS Signature Version 4 and region `auto`. It requires direct outbound HTTPS and an accurate system clock. It ignores proxy settings, refuses redirects and limits each request to 20 seconds or the caller's shorter deadline. Jurisdiction-specific endpoints require separate support.

## Roll out safely

1. Back up PostgreSQL. Apply migration 122 and deploy object-aware readers on **every** serving replica with all storage variables unset. Confirm existing attachments and older bill links still open.
2. In staging, configure a fresh private bucket and restart the backend. Use synthetic files to verify upload, authorized download, rejection for an unauthorized reader, a bill shared with an explicitly selected file, and removal of that file from the source tally. Confirm the issued bill still serves the selected file. Confirm the bucket has no public endpoints.
3. Verify that a storage failure prevents publication of an unavailable file. Check that logs contain no object keys, provider response bodies, signed headers or bill tokens. The offline provider tests run from `apps/backend` with `go test ./internal/mediastore`. They use a simulated HTTP transport and require no secrets.
4. Configure all production replicas with the same bucket and credentials together. Keep replicas without R2 access out of rotation once object writes begin. Monitor storage errors, upload latency, expired reservations and successful cleanup of unreferenced files.

## Failure and recovery

The backend creates opaque `v1/<UUIDv4>` object keys and uses [conditional uploads](https://developers.cloudflare.com/r2/api/s3/api/) with `If-None-Match: *`. Treat a key conflict as an existing object. Never overwrite it or delete it to retry. A timeout can occur after R2 accepted a write. Let the backend reconcile reservations and clean up unreferenced objects. Avoid manual deletion or bucket lifecycle rules based on object age.

The provider accepts JPEG, PDF, MP4 audio and WebM audio up to 4 MiB per file. A metadata check compares the stored length and upload digest before sharing. Kaata checks the full file against the database digest before serving it. Clients fetch media through Kaata's access checks or the issued bill link. They receive no R2 credentials or signed object URLs.

**After the first object-backed upload, keep R2 readable.** Clearing the variables or deploying an older database-only binary makes these files unavailable. To recover, restore the original account and bucket configuration on an object-aware release. Rotate credentials by switching every replica to a replacement scoped token, verifying a read and a test upload, then revoking the old token.

Plan backups and recovery for both PostgreSQL and the bucket. A database dump alone cannot restore R2 bytes. Preserve object keys and custom SHA-256 metadata in any copies. Test a restore in an isolated environment and verify older bills as well as active attachments before switching traffic.
