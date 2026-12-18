# Private attachment storage on Cloudflare R2

Production stores attachment bytes, sponsor artwork, posters and video chunks in a private R2 bucket. PostgreSQL holds access rules, IDs, references, sizes and SHA-256 digests. Migrations 122 and 123 preserve legacy data for the transition. Enabling R2 alone does not move existing files.

## Configure the backend

Create a dedicated [R2 bucket](https://developers.cloudflare.com/r2/buckets/create-buckets/) per environment using the default jurisdiction. Keep [public access](https://developers.cloudflare.com/r2/buckets/public-buckets/) disabled for both `r2.dev` and custom domains. Do not expose this bucket through a public Worker or configure automatic object expiry. A previously shared bill can still reference a file after the original tally attachment is removed.

Create an [R2 API token](https://developers.cloudflare.com/r2/api/tokens/) with **Object Read & Write** scoped to that bucket alone. Keep credentials out of Git, builds, tickets and logs. Never give the API the recovery bucket credential.

For the Dokploy backend use a single-file bind mount from `/etc/kaata-media/r2.json` into `/run/secrets/kaata-media-r2.json`. The JSON object has exactly four strings named `account_id`, `bucket`, `access_key_id`, and `secret_access_key`. Use a root-owned 0700 parent on the host, and 0440 for the file with the container's Kaata group ID. Verify the GID after changing base images. Recreate the backend tasks after rotating the file. Never mount the directory of backup secrets.

Alternatively leave the JSON mount absent and supply the following environment configuration.

| Backend environment variable | Value |
| --- | --- |
| `KAATA_MEDIA_R2_ACCOUNT_ID` | Cloudflare account ID, 32 hexadecimal characters |
| `KAATA_MEDIA_R2_BUCKET` | Bucket name, 3–63 lowercase letters, digits or hyphens, starting and ending with a letter or digit |
| `KAATA_MEDIA_R2_ACCESS_KEY_ID` | Static R2 S3 access key ID, 32 hexadecimal characters |
| `KAATA_MEDIA_R2_SECRET_ACCESS_KEY_FILE` | Path to a mounted secret such as `/run/secrets/kaata_r2`. The file must contain only the 64 hexadecimal characters of the S3 secret access key, optionally followed by one LF or CRLF. |
| `KAATA_MEDIA_R2_SECRET_ACCESS_KEY` | Inline alternative if the file variable is unset. Supply the same 64-character S3 secret access key. |

Use **one** secret source. For Docker secrets, mount the file read-only for the backend, set the file path variable and leave the inline key unset. The service reads it at startup. Restart the service after rotating a secret.

With `KAATA_ENV=production` or an HTTPS public API URL, a missing store blocks uploads with 503. If R2 is unavailable, there is no local write fallback. Existing object reads fail closed and legacy reads remain available during cutover. Only local development without either production signal can write inline when no store is configured. Partial configuration, conflicting sources and malformed values fail startup. Validate access separately.

The backend signs requests to `https://<account-id>.r2.cloudflarestorage.com/<bucket>/` using AWS Signature Version 4 and region `auto`. It requires direct outbound HTTPS and an accurate system clock. It ignores proxy settings, refuses redirects and limits each request to 20 seconds or the caller's shorter deadline. Jurisdiction-specific endpoints require separate support.

## Roll out safely

1. Back up PostgreSQL. Provision the bucket and apply migrations 122 and 123 on an object-aware release. Confirm existing attachments and older bill links still open.
2. In staging, configure a fresh private bucket and restart the backend. Use synthetic files to verify upload, authorized download, rejection for an unauthorized reader, a bill shared with an explicitly selected file, and removal of that file from the source tally. Confirm the issued bill still serves the selected file. Confirm the bucket has no public endpoints.
3. Verify that a storage failure prevents publication of an unavailable file. Check that logs contain no object keys, provider response bodies, signed headers or bill tokens. The offline provider tests run from `apps/backend` with `go test ./internal/mediastore`. They use a simulated HTTP transport and require no secrets.
4. Configure all production replicas with the same bucket and credentials together. Keep replicas without R2 access out of rotation once object writes begin. Monitor storage errors, upload latency, expired reservations and successful cleanup of unreferenced files.
5. Move any remaining legacy bytes, verify a complete read against the original SHA-256, then switch each reference atomically. After there are no inline files, apply `scripts/recovery/require-bucket.sql` once in production with `psql -v ON_ERROR_STOP=1`. These database constraints also reject inline writes from an accidentally rolled-back binary. Keep them in any future restore.

Run `KAATA_R2_SMOKE=1 go test -count=1 -run '^TestR2Smoke$' ./internal/mediastore` only with the intended bucket configured. This opt-in test writes and removes synthetic objects. For Linux video processing, use a container with memfd and FFmpeg support. The API uses anonymous memory files for the input and remux, then stores 512 KiB chunks in R2. Keep swap disabled or encrypted on hosts processing private files.

## Failure and recovery

The backend creates opaque `v1/<UUIDv4>` object keys and uses [conditional uploads](https://developers.cloudflare.com/r2/api/s3/api/) with `If-None-Match: *`. Treat a key conflict as an existing object. Never overwrite it or delete it to retry. A timeout can occur after R2 accepted a write. Let the backend reconcile reservations and clean up unreferenced objects. Avoid manual deletion or bucket lifecycle rules based on object age.

The provider accepts JPEG, PDF, MP4 audio and WebM audio up to 4 MiB per file. A metadata check compares the stored length and upload digest before sharing. Kaata checks the full file against the database digest before serving it. Clients fetch media through Kaata's access checks or the issued bill link. They receive no R2 credentials or signed object URLs.

**After the first object-backed upload, keep R2 readable.** Clearing the variables or deploying an older database-only binary makes these files unavailable. To recover, restore the original account and bucket configuration on an object-aware release. Rotate credentials by switching every replica to a replacement scoped token, verifying a read and a test upload, then revoking the old token.

The hourly cleanup considers up to 100 objects retired for more than 35 days and excludes files referenced by live attachments, bills or sponsors. Monthly database snapshots can outlive retired files. A database dump alone cannot restore deleted R2 bytes. Preserve object keys and custom SHA-256 metadata in any independent media backups. Test a restore in an isolated environment and verify older bills as well as active attachments before switching traffic.
