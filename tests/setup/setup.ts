// Runs before every API test file. Starts an empty in-memory Postgres for this file, points the app's
// database module at it, and replaces everything that would reach the outside world (Stripe, email, S3,
// the embedding service) with recorders.
import { afterAll, beforeEach, vi } from "vitest";
import { readFileSync } from "fs";
import net from "net";
import path from "path";
import { pathToFileURL } from "url";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-123456";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.STRIPE_PRO_MONTHLY = "price_pro_monthly";
process.env.STRIPE_PRO_YEARLY = "price_pro_yearly";
process.env.STRIPE_BIZ_MONTHLY = "price_biz_monthly";
process.env.STRIPE_BIZ_YEARLY = "price_biz_yearly";
process.env.STRIPE_SECRET_KEY = "sk_test_fake";

const support = path.resolve(__dirname, "../../test-support/node_modules/@electric-sql");
const load = (pkg: string, file: string) => import(pathToFileURL(path.join(support, pkg, "dist", file)).href);

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

const { PGlite } = await load("pglite", "index.js");
const { vector } = await load("pglite", "vector/index.js");
const { PGLiteSocketServer } = await load("pglite-socket", "index.js");

const pglite = await PGlite.create({ extensions: { vector } });
await pglite.exec("CREATE EXTENSION IF NOT EXISTS vector;");
await pglite.exec(readFileSync(process.env.TEST_SCHEMA_SQL!, "utf8"));
const port = await freePort();
const server = new PGLiteSocketServer({ db: pglite, port, host: "127.0.0.1" });
await server.start();

const adapter = new PrismaPg({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`, max: 1 });
export const testDb = new PrismaClient({ adapter });
(globalThis as unknown as { __testDb: PrismaClient }).__testDb = testDb;

afterAll(async () => {
  await testDb.$disconnect();
  await server.stop();
  await pglite.close();
});

// --- replacements for outside services ---------------------------------------------------------

vi.mock("@/utils/db", () => ({ db: (globalThis as unknown as { __testDb: PrismaClient }).__testDb }));

// next/headers: a cookie jar the tests control (see tests/helpers/session.ts).
vi.mock("next/headers", async () => {
  const { jar } = await import("../helpers/cookieJar");
  return { cookies: async () => jar, headers: async () => new Headers() };
});

vi.mock("@/utils/email", async () => {
  const { mail, mailControl } = await import("../helpers/mail");
  const record = (m: Parameters<typeof mail.push>[0]) => { if (mailControl.fail) throw new Error("mail service is down"); mail.push(m); };
  return {
    sendVerificationEmail: async (to: string, url: string) => record({ kind: "verify", to, url }),
    sendTeamInviteEmail: async (to: string, url: string, teamName: string, role: string) => record({ kind: "invite", to, url, teamName, role }),
    sendEmailChangeEmail: async (to: string, url: string) => record({ kind: "email-change", to, url }),
    sendPasswordResetEmail: async (to: string, url: string) => record({ kind: "reset", to, url }),
  };
});

vi.mock("@/utils/stripe", async () => {
  const { fakeStripe, PRICE_IDS, priceIdToTier, STORAGE_QUOTAS, CREDIT_PACKS } = await import("../helpers/fakeStripe");
  return { stripe: fakeStripe, PRICE_IDS, priceIdToTier, STORAGE_QUOTAS, CREDIT_PACKS };
});

vi.mock("@/utils/s3", async () => {
  const { s3Calls, s3Objects } = await import("../helpers/mail");
  return {
    s3: {
      send: async (cmd: { constructor: { name: string }; input?: { Key?: string; Body?: Uint8Array } }) => {
        s3Calls.push(cmd);
        const key = cmd.input?.Key ?? "";
        if (cmd.constructor.name === "PutObjectCommand" && cmd.input?.Body) s3Objects.set(key, cmd.input.Body);
        if (cmd.constructor.name === "DeleteObjectsCommand") {
          for (const o of (cmd as unknown as { input: { Delete: { Objects: { Key: string }[] } } }).input.Delete.Objects) s3Objects.delete(o.Key);
        }
        if (cmd.constructor.name === "GetObjectCommand") {
          const bytes = s3Objects.get(key);
          if (!bytes) throw new Error("NoSuchKey");
          return { Body: { transformToByteArray: async () => bytes } };
        }
        return {};
      },
    },
    S3_BUCKET: "test-bucket",
    S3_BASE_URL: "https://test-bucket.s3.us-west-2.amazonaws.com",
  };
});

vi.mock("@/utils/voyageEmbed", () => ({
  VOYAGE_MODEL: "test", VOYAGE_DIMENSIONS: 1024,
  voyageEmbed: async (texts: string[]) => ({ embeddings: texts.map(() => new Array(1024).fill(0)), totalTokens: 0 }),
}));

// Every test starts with empty tables, so tests cannot affect each other.
let tables: string[] | null = null;
async function emptyDatabase() {
  // Goes through the same connection the app uses: the in-memory server allows only one.
  if (!tables) {
    const rows = await testDb.$queryRawUnsafe<{ tablename: string }[]>("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
    tables = rows.map((r) => `"${r.tablename}"`);
  }
  await testDb.$executeRawUnsafe(`TRUNCATE ${tables.join(", ")} RESTART IDENTITY CASCADE;`);
}

beforeEach(async () => {
  await emptyDatabase();
  const { jar } = await import("../helpers/cookieJar");
  const { mail, s3Calls, mailControl } = await import("../helpers/mail");
  const { resetFakeStripe } = await import("../helpers/fakeStripe");
  jar.clear();
  mail.length = 0;
  mailControl.fail = false;
  s3Calls.length = 0;
  (await import("../helpers/mail")).s3Objects.clear();
  resetFakeStripe();
  // Every test starts with a fresh database, so user ids repeat: the rate limit counts must not carry over either.
  (await import("@/utils/rateLimit")).resetRateLimits();
});

// getSessionUser stops signed-out requests with `unauthorized()`, which Next only allows when this is on (next.config.mjs sets it).
process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = "true";
