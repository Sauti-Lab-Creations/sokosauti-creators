// Contract checks on migration 0016 and the code it depends on. The SQL itself is run on PostgreSQL 17
// (see the migration header). These tests keep the lists that the app and the database share from
// drifting apart, and pin the owner's rules for chats, Paystack notifications and files.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { STORAGE_CLEANUP_BUCKETS } from "../../src/lib/storage-cleanup.server";

const MIGRATION = readFileSync(
  new URL("../../drizzle/migrations/0016_creator_account_deletion.sql", import.meta.url),
  "utf8",
);
const DIRECTORY_COLLAB = readFileSync(
  new URL("../../src/lib/directory-collab.server.ts", import.meta.url),
  "utf8",
);

/** The source of one function in the migration, from its CREATE to its closing $$;. */
function functionSource(name: string): string {
  const start = MIGRATION.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  if (start < 0) throw new Error(`${name} is not in the migration`);
  const end = MIGRATION.indexOf("\n$$;", start);
  return MIGRATION.slice(start, end);
}

/** Quoted names in an SQL or TS list, in order. */
function quotedList(text: string): string[] {
  return [...text.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? "");
}

describe("bucket list: the CHECK, the function and the worker agree", () => {
  it("lists exactly the buckets the worker empties", () => {
    const check =
      /storage_cleanup_queue_bucket_id_check\s+CHECK\s*\(bucket_id IN \(([^)]*)\)\)/.exec(
        MIGRATION,
      );
    expect(check).not.toBeNull();
    expect(quotedList(check![1]!)).toEqual([...STORAGE_CLEANUP_BUCKETS]);
  });

  it("names the same buckets in delete_creator_account_data", () => {
    const fn = /o\.bucket_id IN \(([^)]*)\)/.exec(functionSource("delete_creator_account_data"));
    expect(fn).not.toBeNull();
    expect(quotedList(fn![1]!)).toEqual([...STORAGE_CLEANUP_BUCKETS]);
  });

  it("keeps the queue unique on bucket and path, and out of reach of the app roles", () => {
    expect(MIGRATION).toContain("UNIQUE (bucket_id, path)");
    expect(MIGRATION).toContain(
      "REVOKE ALL ON public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;",
    );
  });

  it("queues the creator's two path shapes, and never deletes storage objects itself", () => {
    const fn = functionSource("delete_creator_account_data");
    expect(fn).toContain("starts_with(o.name, _user_id::text || '/')");
    expect(fn).toContain("starts_with(o.name, 'avatars/' || _user_id::text || '/')");
    expect(MIGRATION).not.toMatch(/DELETE FROM storage\.objects/);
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
