import type { Hub } from './sync/hub';

export interface Env {
  DB: D1Database;
  HUB: DurableObjectNamespace<Hub>;
  ASSETS: Fetcher;
  /** Optional R2 bucket for attachments and backups. */
  FILES?: R2Bucket;

  INSTANCE_NAME?: string;
  /** Secret that lets the first account be created. */
  SETUP_TOKEN?: string;
  /** Passkey identity domain. Defaults to the host the instance is first set up on. */
  RP_ID?: string;
  /** Comma-separated extra origins that may use the instance's passkeys. */
  ORIGINS?: string;
  /** Comma-separated SHA-256 fingerprints of the Android app's signing certificates. Defaults to ANDROID_CERT_DEFAULT. */
  ANDROID_CERT_SHA256?: string;
  ANDROID_PACKAGE?: string;
  /** Days between automatic backups to R2; 0 turns them off. Default 1. */
  BACKUP_EVERY_DAYS?: string;
  /** How many automatic backups to keep. Default 14. */
  BACKUP_KEEP?: string;
}

export const ANDROID_PACKAGE_DEFAULT = 'zone.ave.todont';
/**
 * The certificate the project owner's builds of the Android app are signed
 * with. Used when ANDROID_CERT_SHA256 is not set; set that variable to trust
 * your own builds instead.
 */
export const ANDROID_CERT_DEFAULT = '0E:2F:BB:68:CE:89:44:63:98:72:AF:E2:D1:9B:B0:EC:6E:F4:41:99:7E:8E:9B:7E:30:7C:57:19:AB:79:CD:23';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export function bad(message: string, status = 400, code?: string): never {
  throw new HttpError(status, message, code);
}
