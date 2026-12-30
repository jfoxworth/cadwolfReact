// What the app tried to send, recorded instead of sent.
export interface SentMail { kind: "verify" | "invite" | "email-change" | "reset"; to: string; url: string; teamName?: string; role?: string }
export const mail: SentMail[] = [];
export const s3Calls: unknown[] = [];
/** What is "in the bucket": uploaded objects by key (the fake S3 stores PutObject and answers GetObject). */
export const s3Objects = new Map<string, Uint8Array>();

/** Set `fail` to make the next mails fail to send, as if the mail service were down. */
export const mailControl = { fail: false };
