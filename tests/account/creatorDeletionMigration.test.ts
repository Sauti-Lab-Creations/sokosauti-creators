// Contract checks on migration 0016 and the code it depends on. The SQL itself is run on PostgreSQL 17
// (see the migration header). These tests keep the lists that the app and the database share from
// drifting apart, and pin the owner's rules for chats, Paystack notifications and files.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  ACCOUNT_STORAGE_BUCKETS,
  STORAGE_CLEANUP_BUCKETS,
} from "../../src/lib/storage-cleanup.server";

const MIGRATION = readFileSync(
  new URL("../../drizzle/migrations/0016_creator_account_deletion.sql", import.meta.url),
  "utf8",
);
// 0023 widens the queue's bucket CHECK for the brands' ad copies (brand-ads).
const MIGRATION_0023 = readFileSync(
  new URL("../../drizzle/migrations/0023_brand_ad_copies.sql", import.meta.url),
  "utf8",
);
const DIRECTORY_COLLAB = readFileSync(
  new URL("../../src/lib/directory-collab.server.ts", import.meta.url),
  "utf8",
);
const VIDEO_NORMALIZER = readFileSync(
  new URL("../../src/components/VideoNormalizerWorker.tsx", import.meta.url),
  "utf8",
);

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}
const JOURNAL = JSON.parse(
  readFileSync(new URL("../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8"),
) as { entries: JournalEntry[] };
const readSnapshot = (n: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../drizzle/migrations/meta/${n}_snapshot.json`, import.meta.url),
      "utf8",
    ),
  ) as { id: string; prevId: string } & Record<string, unknown>;

/** The source of one function in the migration, from its CREATE to its closing $$;. */
function functionSource(name: string): string {
  const start = MIGRATION.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (start < 0) throw new Error(`${name} is not in the migration`);
  const end = MIGRATION.indexOf("\n$$;", start);
  return MIGRATION.slice(start, end);
}

/** The comment block at the top of the migration, before its first statement. */
const HEADER = MIGRATION.slice(0, MIGRATION.indexOf("\nSET LOCAL lock_timeout"));

/** The scheduling DO block at the end of the migration. */
const SCHEDULE = MIGRATION.slice(MIGRATION.lastIndexOf("\nDO $$"));

/** Quoted names in an SQL or TS list, in order. */
function quotedList(text: string): string[] {
  return [...text.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? "");
}

describe("bucket list: the CHECK, the function and the worker agree", () => {
  const checkOf = (sql: string) =>
    /storage_cleanup_queue_bucket_id_check\s+CHECK\s*\(bucket_id IN \(([^)]*)\)\)/.exec(sql);

  it("lists exactly the buckets the worker empties (the CHECK as 0023 leaves it)", () => {
    const check = checkOf(MIGRATION_0023);
    expect(check).not.toBeNull();
    expect(quotedList(check![1]!)).toEqual([...STORAGE_CLEANUP_BUCKETS]);
  });

  it("0016's CHECK held the account buckets, the ones queue_account_storage names", () => {
    const check = checkOf(MIGRATION);
    expect(check).not.toBeNull();
    expect(quotedList(check![1]!)).toEqual([...ACCOUNT_STORAGE_BUCKETS]);
    const fn = /o\.bucket_id IN \(([^)]*)\)/.exec(functionSource("queue_account_storage"));
    expect(fn).not.toBeNull();
    expect(quotedList(fn![1]!)).toEqual([...ACCOUNT_STORAGE_BUCKETS]);
  });

  it("never queues brand-ads for an account: a brand's copy outlives its creator (O2)", () => {
    expect(ACCOUNT_STORAGE_BUCKETS).not.toContain("brand-ads");
    expect(STORAGE_CLEANUP_BUCKETS).toEqual([...ACCOUNT_STORAGE_BUCKETS, "brand-ads"]);
  });

  it("keeps the queue unique on bucket and path, and out of reach of the app roles", () => {
    expect(MIGRATION).toContain("UNIQUE (bucket_id, path)");
    expect(MIGRATION).toContain(
      "REVOKE ALL ON public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;",
    );
  });

  it("queues the account's two path shapes, and never deletes storage objects itself", () => {
    const fn = functionSource("queue_account_storage");
    expect(fn).toContain("starts_with(o.name, _user_id::text || '/')");
    expect(fn).toContain("starts_with(o.name, 'avatars/' || _user_id::text || '/')");
    expect(MIGRATION).not.toMatch(/DELETE FROM storage\.objects/);
  });
});

describe("files (owner decision C, product rule 4)", () => {
  it("queues through one helper, called by both the creator's and the brand copy's deletion", () => {
    expect(MIGRATION.match(/INSERT INTO public\.storage_cleanup_queue/g)).toHaveLength(1);
    expect(functionSource("queue_account_storage")).toContain(
      "INSERT INTO public.storage_cleanup_queue (bucket_id, path)",
    );
    expect(functionSource("delete_creator_account_data")).toContain(
      "v_counts := v_counts || public.queue_account_storage(_user_id);",
    );
    expect(functionSource("delete_brand_copy")).toContain(
      "v_counts := v_counts || public.queue_account_storage(_user_id);",
    );
    expect(functionSource("queue_account_storage")).toContain(
      "jsonb_build_object('storage_objects_queued', v_n)",
    );
  });

  it("the helper is SECURITY DEFINER with a fixed search_path, and executable by no role", () => {
    const fn = functionSource("queue_account_storage");
    expect(fn).toContain("SECURITY DEFINER");
    expect(fn).toContain("SET search_path = public, pg_temp");
    expect(MIGRATION).toContain(
      "REVOKE ALL ON FUNCTION public.queue_account_storage(uuid) FROM PUBLIC, anon, authenticated, service_role;",
    );
    expect(MIGRATION).not.toMatch(/GRANT [^;]*queue_account_storage/);
  });

  it("skips a file that a post of another account still uses (cover, media, trailer, slides)", () => {
    const fn = functionSource("queue_account_storage");
    const guard = fn.slice(fn.indexOf("AND NOT EXISTS ("), fn.indexOf("ON CONFLICT"));
    expect(guard).toContain("FROM public.posts p");
    expect(guard).toContain("unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides)");
    expect(guard).toContain("p.creator_id <> _user_id");
    expect(guard).toContain("u.path = o.name");
  });

  it("clears other creators' trailers in the deleted creator's folder before it queues the files", () => {
    const fn = functionSource("delete_creator_account_data");
    const clear = fn.indexOf("UPDATE public.posts p");
    expect(clear).toBeGreaterThan(-1);
    const update = fn.slice(clear, fn.indexOf(";", clear));
    expect(update).toContain("SET trailer_url = NULL, video_normalized = false");
    expect(update).toContain("p.creator_id <> _user_id");
    expect(update).toContain("starts_with(p.trailer_url, _user_id::text || '/')");
    expect(clear).toBeLessThan(fn.indexOf("public.queue_account_storage(_user_id)"));
  });

  it("queues the copy a community helper normalised for the account's post, in the normaliser's shape only", () => {
    const fn = functionSource("queue_account_storage");
    const where = fn.slice(fn.indexOf("WHERE o.bucket_id"), fn.indexOf("AND NOT EXISTS ("));
    expect(where).toContain("OR o.name IN (SELECT t.trailer_url");
    expect(where).toContain("WHERE t.creator_id = _user_id");
    expect(where).toContain("AND t.video_normalized");
    const shape = /t\.trailer_url ~ '([^']+)'/.exec(where);
    expect(shape).not.toBeNull();
    const re = new RegExp(shape![1]!);
    // The shape VideoNormalizerWorker gives its own encodes. Since migration 0027 (security week 1,
    // CR-S3) a community copy is made by the server in the post OWNER's folder, in the same shape
    // (src/lib/community-normalize.server.ts); this rule still finds the copies made before it, which
    // sit in the helpers' folders.
    expect(VIDEO_NORMALIZER).toContain("path: `${user!.id}/${Date.now()}-norm.mp4`");
    expect(
      readFileSync(new URL("../../src/lib/community-normalize.server.ts", import.meta.url), "utf8"),
    ).toContain("const dest = `${post.creator_id}/${now}-norm.mp4`;");
    const helper = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    expect(re.test(`${helper}/${Date.now()}-norm.mp4`)).toBe(true);
    // createPost accepts any path, so nothing else in another account's folder matches.
    for (const other of [
      `${helper}/1761700000000-ab1cd-media.mp4`,
      `${helper}/stories/1761700000000-norm.mp4`,
      `avatars/${helper}/1761700000000-norm.mp4`,
      `${helper}/1761700000000-norm.mp4.jpg`,
      `x/${helper}/1761700000000-norm.mp4`,
    ]) {
      expect(re.test(other), other).toBe(false);
    }
    // Queued while the account's posts still point at the copy; the posts go afterwards.
    const del = functionSource("delete_creator_account_data");
    expect(del.indexOf("public.queue_account_storage(_user_id)")).toBeLessThan(
      del.indexOf("DELETE FROM public.posts WHERE creator_id = _user_id;"),
    );
  });

  it("the brand copy changes no creator's post (product rule 5)", () => {
    expect(functionSource("delete_brand_copy")).not.toMatch(/public\.posts/);
    expect(functionSource("queue_account_storage")).not.toMatch(/UPDATE|DELETE/);
  });
});

describe("the storage queue's retry schedule (shared with the worker)", () => {
  it("has next_attempt_at, due now by default, with an index", () => {
    expect(MIGRATION).toContain("next_attempt_at timestamptz NOT NULL DEFAULT now(),");
    expect(MIGRATION).toMatch(
      /CREATE INDEX IF NOT EXISTS \w+\s+ON public\.storage_cleanup_queue \(next_attempt_at\);/,
    );
  });

  it("adds next_attempt_at to a queue an earlier revision of the file created, before the index", () => {
    const add = MIGRATION.indexOf(
      "ALTER TABLE public.storage_cleanup_queue\n  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();",
    );
    expect(add).toBeGreaterThan(
      MIGRATION.indexOf("CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue ("),
    );
    expect(add).toBeLessThan(
      MIGRATION.indexOf("CREATE INDEX IF NOT EXISTS storage_cleanup_queue_next_attempt_at_idx"),
    );
  });
});

describe("the manual verification recipe", () => {
  it("runs as one script with a lock timeout, never statement by statement on the live database", () => {
    const recipe = HEADER.slice(HEADER.indexOf("-- Manual verification"));
    expect(recipe).toContain("never statement by statement");
    expect(recipe).toContain("psql -v ON_ERROR_STOP=1 -f verify.sql");
    const begin = recipe.indexOf("--   BEGIN;\n");
    expect(begin).toBeGreaterThan(-1);
    expect(recipe.indexOf("--   SET LOCAL lock_timeout = '5s';")).toBe(
      begin + "--   BEGIN;\n".length,
    );
    expect(recipe.indexOf("--   ROLLBACK;")).toBeGreaterThan(
      recipe.indexOf("SELECT public.delete_creator_account_data('<creator uuid>');"),
    );
  });
});

describe("other people's notifications about a deleted account", () => {
  it("lose the link and the copied text, in both deletion functions", () => {
    const update =
      "UPDATE public.notifications SET actor_id = NULL, body = NULL WHERE actor_id = _user_id;";
    expect(functionSource("delete_creator_account_data")).toContain(update);
    expect(functionSource("delete_brand_copy")).toContain(update);
    expect(MIGRATION).not.toMatch(/SET actor_id = NULL WHERE/);
  });
});

describe("the escrow lock (product rule 1)", () => {
  it("locks the whole escrow table against writes before the blocker is read", () => {
    const fn = functionSource("delete_creator_account_data");
    const lock = fn.indexOf("LOCK TABLE public.collab_escrow_state IN SHARE ROW EXCLUSIVE MODE;");
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(fn.indexOf("public.creator_deletion_blocker(_user_id)"));
    expect(fn).not.toMatch(/FOR UPDATE/);
    expect(MIGRATION).not.toMatch(/\brow lock/i);
  });
});

describe("the worker's schedule and the Vault secret", () => {
  it("the preflight checks the secret and the manual verification checks the job", () => {
    expect(HEADER).toMatch(
      /SELECT count\(\*\) FROM vault\.secrets WHERE name = 'storage_cleanup_secret';/,
    );
    expect(HEADER).toMatch(/FROM cron\.job WHERE jobname = 'storage-cleanup';/);
  });

  it("creates a random secret when the extensions exist but the secret does not; a NOTICE without them", () => {
    const noExtensions = SCHEDULE.indexOf(
      "RAISE NOTICE 'storage-cleanup: not scheduled (pg_cron, pg_net and supabase_vault are needed)';",
    );
    const noSecret = SCHEDULE.indexOf("IF NOT v_has_secret THEN");
    expect(noExtensions).toBeGreaterThan(-1);
    expect(noSecret).toBeGreaterThan(noExtensions);
    const branch = SCHEDULE.slice(noSecret, SCHEDULE.indexOf("END IF;", noSecret));
    expect(branch).toContain("vault.create_secret($1, 'storage_cleanup_secret'");
    expect(branch).toContain(
      "USING replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')",
    );
    expect(branch).not.toMatch(/RAISE EXCEPTION|RETURN;/);
    // An existing secret is kept: the job is scheduled after the branch, whatever it did.
    expect(SCHEDULE.indexOf("cron.schedule(")).toBeGreaterThan(noSecret);
  });

  it("checks the worker's token against Vault, for service_role only, as digests", () => {
    const start = MIGRATION.indexOf(
      "CREATE OR REPLACE FUNCTION public.storage_cleanup_token_valid(_token text)",
    );
    expect(start).toBeGreaterThan(-1);
    const fn = MIGRATION.slice(start, MIGRATION.indexOf("$$;", start));
    expect(fn).toContain("SECURITY DEFINER");
    expect(fn).toContain("SET search_path = public, pg_temp");
    expect(fn).toContain("to_regclass('vault.decrypted_secrets') IS NULL");
    expect(fn).toContain("WHERE name = 'storage_cleanup_secret'");
    expect(fn).toContain(
      "sha256(convert_to(_token, 'UTF8')) = sha256(convert_to(v_secret, 'UTF8'))",
    );
    expect(MIGRATION).toContain(
      "REVOKE ALL ON FUNCTION public.storage_cleanup_token_valid(text) FROM PUBLIC, anon, authenticated;",
    );
    expect(MIGRATION).toContain(
      "GRANT EXECUTE ON FUNCTION public.storage_cleanup_token_valid(text) TO service_role;",
    );
    // No person handles the token, so the app's environment holds no copy of it.
    expect(MIGRATION).not.toContain("STORAGE_CLEANUP_SECRET");
  });
});

describe("drizzle bookkeeping for 0016", () => {
  const entry = JOURNAL.entries.find((e) => e.idx === 16);
  const previous = JOURNAL.entries.find((e) => e.idx === 15);

  it("has a journal entry after 0015", () => {
    expect(entry).toEqual({
      idx: 16,
      version: "7",
      when: 1792417075287,
      tag: "0016_creator_account_deletion",
      breakpoints: true,
    });
    expect(entry!.when).toBeGreaterThan(previous!.when);
    expect(JOURNAL.entries.map((e) => e.idx)).toEqual(JOURNAL.entries.map((_, i) => i));
  });

  it("has a snapshot chained to 0015's", () => {
    const s15 = readSnapshot("0015");
    const s16 = readSnapshot("0016");
    expect(s16.prevId).toBe(s15.id);
    expect(s16.id).not.toBe(s15.id);
    expect(s16.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect({ ...s16, id: "", prevId: "" }).toEqual({ ...s15, id: "", prevId: "" });
  });

  it("the header names the journal's created_at and how to compute the hash, never a fixed hash", () => {
    expect(HEADER).toContain(`created_at = ${entry!.when}`);
    expect(HEADER).toContain("sha256sum drizzle/migrations/0016_creator_account_deletion.sql");
    expect(HEADER).not.toMatch(/\b[0-9a-f]{64}\b/);
  });
});

describe("Paystack notifications (owner decision B)", () => {
  it("keeps only the fields the owner listed", () => {
    const src = functionSource("paystack_event_keep_payload");
    const dataKeys = [...src.matchAll(/'(\w+)', _payload #> '\{data,(\w+)\}'/g)].map((m) => {
      expect(m[1]).toBe(m[2]);
      return m[1];
    });
    expect(dataKeys.sort()).toEqual(
      ["amount", "currency", "paid_at", "reference", "status", "transaction_reference"].sort(),
    );
    expect(src).toContain("'event', _payload -> 'event'");
  });

  it("never matches a Paystack event by email", () => {
    const fn = functionSource("delete_creator_account_data");
    const update = fn.slice(
      fn.indexOf("UPDATE public.paystack_events"),
      fn.indexOf("GET DIAGNOSTICS", fn.indexOf("UPDATE public.paystack_events")),
    );
    expect(update).toContain("UPDATE public.paystack_events");
    expect(update).not.toMatch(/email|billing/i);
    expect(update).toContain("customer_code = NULL");
  });

  it("only takes references and codes that no other account holds", () => {
    const fn = functionSource("delete_creator_account_data");
    expect(fn.match(/NOT EXISTS/g)?.length).toBeGreaterThanOrEqual(5);
    expect(fn).toContain("o.user_id IS NOT NULL AND o.user_id <> _user_id");
    expect(fn).toContain("o.paystack_customer_code = s.paystack_customer_code");
    expect(fn).toContain("o.paystack_subscription_code = s.paystack_subscription_code");
  });
});

describe("chats (owner decision A)", () => {
  it("removes only the account's own messages and participation; no conversation goes by creator alone", () => {
    const helper = functionSource("detach_account_from_chats");
    expect(helper).toContain("DELETE FROM public.messages WHERE sender_id = _user_id;");
    expect(helper).toContain(
      "DELETE FROM public.conversation_participants WHERE user_id = _user_id;",
    );
    expect(helper).toMatch(/SET created_by = \(/);
    expect(MIGRATION).not.toMatch(/DELETE FROM public\.conversations[^;]*created_by\s*=/);
  });

  it("the creator and the brand copy both use the same chat rule", () => {
    expect(functionSource("delete_creator_account_data")).toContain(
      "detach_account_from_chats(_user_id)",
    );
    expect(functionSource("delete_brand_copy")).toContain("detach_account_from_chats(_user_id)");
  });
});

describe("the blocker's status values", () => {
  it("blocks on funded and release_pending escrow", () => {
    expect(functionSource("creator_deletion_blocker")).toContain(
      "e.escrow_status IN ('funded', 'release_pending')",
    );
  });

  it("classifies every payout status the app accepts, as blocking or not (owner decision, 29 Oct 2026)", () => {
    const BLOCKING = ["awaiting_payout_account", "processing", "otp_required", "failed"];
    const NOT_BLOCKING = ["paid", "reversed"];

    const accepted = /const allowed = \[([\s\S]*?)\]/.exec(DIRECTORY_COLLAB);
    expect(accepted).not.toBeNull();
    const acceptedStatuses = quotedList(accepted![1]!);
    // Every status the app accepts is classified exactly once.
    expect([...BLOCKING, ...NOT_BLOCKING].sort()).toEqual([...acceptedStatuses].sort());

    // Both places in the blocker name the blocking statuses, and only those.
    const lists = [
      ...functionSource("creator_deletion_blocker").matchAll(/e\.payout_status IN \(([^)]*)\)/g),
    ];
    expect(lists).toHaveLength(2);
    for (const m of lists) {
      expect(quotedList(m[1]!).sort()).toEqual([...BLOCKING].sort());
    }
  });

  it("a reversed payout does not block, and the blocker's header says so", () => {
    expect(functionSource("creator_deletion_blocker")).not.toContain("'reversed'");
    expect(MIGRATION).toContain("'paid' and 'reversed' do not block");
  });
});

describe("what is kept", () => {
  it("never deletes the opt-outs or the payment records", () => {
    expect(MIGRATION).not.toMatch(
      /DELETE FROM public\.(email_unsubscribe_tokens|suppressed_emails|payment_fulfillments)/,
    );
    expect(functionSource("delete_creator_account_data")).toContain(
      "UPDATE public.payment_fulfillments SET user_id = NULL WHERE user_id = _user_id;",
    );
  });
});
