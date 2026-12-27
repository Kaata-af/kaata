// What the line on Home asks of the Backups page. It stays in memory for one
// use: in the address, a link from outside could start connecting a drive.
import type { PersonalCloudProviderId } from "./personal-cloud-backup";

export type BackupRequest = { drive: PersonalCloudProviderId; connect: boolean };

let request: BackupRequest | null = null;

export function askBackups(next: BackupRequest): void {
  request = next;
}

/** Empty after the first read. */
export function takeBackupRequest(): BackupRequest | null {
  const taken = request;
  request = null;
  return taken;
}
