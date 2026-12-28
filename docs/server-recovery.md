# Kaata server recovery

This covers the Kaata PostgreSQL service and the backend signing identity. For a lost phone see [account recovery](recovery-runbook.md). Object files have [their own recovery requirements](media-object-store.md).

## Check the latest successful backup

On the production host run the following as root.

```sh
systemctl list-timers kaata-pgdump.timer
systemctl show kaata-pgdump.service -p Result -p ExecMainStatus
journalctl -u kaata-pgdump.service --no-pager -n 12
ls -lh /var/backups/kaata-pg/
```

The timer runs at 22:00 UTC (02:30 the next day in Kabul). A successful local run creates a matched `.dump.gpg` and `.sha256` pair. File names use UTC. A failed remote upload can leave a valid local pair. Verify the off-site copy separately. The server retains at least seven successful backups once available and only prunes older ones after publishing a new dump.

On the operator's Windows account check the task and the dates in Ubuntu 24.04.

```powershell
Get-ScheduledTaskInfo -TaskName 'Kaata Encrypted Backup Pull'
wsl.exe -d Ubuntu-24.04 --exec bash -c 'cd ~/.local/share/kaata-recovery && cat last-pull last-restore'
```

The task checks at login and at 03:00, 09:00, 15:00 and 21:00 local time while signed in. It downloads the newest completed dump over SSH, verifies the checksum and decryption, and keeps three recent copies, clearing any download that was cut off. A failed task, source age over 36 hours, or an old `last-pull` needs attention. The laptop can miss days when asleep or offline. The task refuses files over 1 GiB or downloads leaving under 3 GiB free on C. A drill runs on the next successful pull when the last one is over 30 days old. These checks record failures locally. They do not send external alerts.

## Protect the recovery key

In Ubuntu the recovery directory is `~/.local/share/kaata-recovery`. Its private GnuPG directory is `keys/`. Protect the Windows session and the Linux account since unattended checks can decrypt backups. Only the public certificate `recipient.asc` belongs on the VPS. The Windows user-bound spare at `%LOCALAPPDATA%\Kaata-Recovery\recovery-key.asc.dpapi` depends on the same Windows account and machine.

**Keep a separate offline copy.** With an encrypted removable drive mounted in Ubuntu and the destination verified, run the following in a trusted terminal. Store the drive separately from the laptop. Keep old private keys while any matching archives exist.

```bash
set -euo pipefail
umask 077
cd ~/.local/share/kaata-recovery
mountpoint -q "${ENCRYPTED_DRIVE:?Set this to the encrypted drive mount}"
gpg --homedir "$PWD/keys" --armor --output "$ENCRYPTED_DRIVE/kaata-recovery.asc" --export-secret-keys
cp --no-clobber identity-*.json.gpg recipient.asc "$ENCRYPTED_DRIVE/"
```

Verify an import and decryption in a separate trusted environment before relying on the spare. Never paste key material into chat, tickets or shell history. Refresh the sealed identity after signing-key rotation. Stream `scripts/recovery/seal-identity` to root via SSH and redirect its encrypted stdout to a new private local file. It contains the mesh key pair and backend device ID only. Recover other service credentials from their own secret stores. Reissue sessions if the old session key is unavailable.

## Verify or restore a database

In Ubuntu, put the encrypted dump and its matching marker in `~/.local/share/kaata-recovery/backups/`. Import the private key into the private `keys/` directory if recovering on a new machine. Use the marker basename as the optional argument to `verify-restore`. By default it selects the newest local file.

```bash
cd ~/.local/share/kaata-recovery
./verify-restore
```

The drill checks the encrypted file, decrypts into a fresh PostgreSQL 18 cluster on tmpfs, counts core records, runs `pg_amcheck` and destroys that temporary cluster. It uses a private Unix socket without a TCP listener. It never starts application workers. If the archive outgrows tmpfs, provision a larger isolated machine before the next drill.

For actual recovery, stop writes and isolate the old primary first. Preserve its storage. Choose a completed snapshot before the incident. Prepare an **empty** PostgreSQL 18 database named `kaata` owned by the restore role on a new isolated host. Allow required extensions, including pgcrypto. Use an authenticated private connection and verify the host independently.

```bash
set -euo pipefail
cd ~/.local/share/kaata-recovery/backups
export GNUPGHOME="$HOME/.local/share/kaata-recovery/keys"
: "${RECOVERY_HOST:?Set the isolated destination}" "${DUMP:?Set the encrypted dump basename}"
[[ "$DUMP" =~ ^kaata-[0-9]{8}T[0-9]{6}Z\.dump\.gpg$ ]]
printf '%s  %s\n' "$(cut -c 1-64 "$DUMP.sha256")" "$DUMP" | sha256sum -c -
gpg --batch --decrypt "$DUMP" | pg_restore --host="$RECOVERY_HOST" --username=kaata --dbname=kaata --no-owner --no-acl --exit-on-error --single-transaction
```

Discard a failed restore target. Compare account, vault, event and snapshot counts with the drill. Test ledger balances, membership permissions and private and published attachment reads before directing production traffic to the replacement. Restore the signing identity through a private secret manager. Ensure only one primary accepts writes. Re-enable backups on the replacement and verify a fresh restore. Logical dumps omit PostgreSQL roles, Dokploy, other applications and external objects. A nightly snapshot can lose changes since the last surviving copy. There is no point-in-time replay or automatic failover from these scripts.

## Install or rebuild the jobs

Use the files in `scripts/recovery/`. Check the Docker Swarm service labels and database name against the intended deployment before installing. Create root-only (0700) directories `/etc/kaata-recovery`, `/var/lib/kaata-recovery/gpg` and `/var/backups/kaata-pg`. Verify the recipient fingerprint on both hosts. Install the public certificate at `/etc/kaata-recovery/recipient.asc` (0600), the dump script under `/usr/local/sbin/kaata-pgdump` (0700) and both units under `/etc/systemd/system` (0644). Run `systemctl daemon-reload`, `systemctl enable --now kaata-pgdump.timer` and `systemctl start kaata-pgdump.service`. The script checks free space and uses the PostgreSQL container's own dump binary.

For the Ubuntu client, create the private recovery directory and its `backups` and `keys` subdirectories with mode 0700. Install `pull-backup` and `verify-restore` there with mode 0700. Write only the trusted SSH host name to `server` (0600). Verify its host key against an independent source. The task uses the operator's existing Ubuntu SSH config in batch mode. Install PostgreSQL 18 client and server tools, amcheck and GnuPG. Run `protect-recovery-key.ps1` and `install-pull.ps1` once from the Windows user account. Neither script replaces an existing spare or task.

## Optional private recovery bucket

Keep the backup bucket separate from media. Disable public endpoints. Set a 48-hour bucket lock for both `daily/` and `monthly/`. Disable any age-based expiration rules for these prefixes. The first UTC day of each month routes to `monthly/`, but rotation counts both prefixes together. After verifying three completed backup pairs, the uploader removes older archive files and their checksum markers. It retries locked objects on later runs, so the bucket can briefly hold more than three copies. If uploads stop, the last copies stay in R2. Keep a separate recovery login independent of the VPS.

Install boto3 and `kaata-archive-upload` at `/usr/local/sbin/kaata-archive-upload` with mode 0600 until configured. Provide `/etc/kaata-recovery/r2.json` owned by root with mode 0600, containing `account_id`, `bucket`, `access_key_id` and `secret_access_key`. Use Object Read & Write scoped only to that bucket. Test with `python3 /usr/local/sbin/kaata-archive-upload` and independently restore a downloaded pair. Then set mode 0700 to enable the nightly hook. The hook uses create-only requests, checks uploaded bytes before publishing the marker, and retries the three newest completed local archives from the past seven days. Plan multipart uploads before any dump reaches 5 GiB. Run offline tests with `python3 -B scripts/recovery/test_archive_upload.py`.
