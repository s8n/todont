// localStorage keys that belong to the signed-in account rather than the
// browser. They live in this leaf module so session.ts can clear them without
// importing the modules that use them.

/** The zone this device last wrote to the account's settings (see timezone.ts). */
export const TZ_SENT_KEY = 'todont.tzSent';
