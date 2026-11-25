import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; ops: Array<[string, ...unknown[]]> };
const calls: Call[] = [];
let response: { data?: unknown; error?: unknown };

function client() {
  return {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      for (const op of ["select", "eq"]) {
        chain[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return chain;
        };
      }
      chain.maybeSingle = () => Promise.resolve(response);
      return chain;
    },
  };
}

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (value: unknown) => value;
    const builder = {
      inputValidator: (validator: (value: unknown) => unknown) => {
        validate = validator;
        return builder;
      },
      handler:
        (fn: (arg: { data: unknown }) => unknown) =>
        (arg: { data?: unknown }) =>
          fn({ data: validate(arg.data) }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: () => undefined }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: client() }));

const { getPostMetrics } = await import("../../src/lib/postViews.functions");
type Fn = (arg: { data?: unknown }) => Promise<{ likes: number; comments: number; views: number }>;
const callMetrics = (postId: string) => (getPostMetrics as unknown as Fn)({ data: { postId } });
const POST_ID = "00000000-0000-4000-8000-000000000101";

beforeEach(() => {
  calls.length = 0;
  response = { data: { views: 12, likes: [{ count: 4 }], comments: [{ count: 3 }] }, error: null };
});

describe("getPostMetrics", () => {
  it("returns exact counters from one posts query instead of three table requests", async () => {
    await expect(callMetrics(POST_ID)).resolves.toEqual({ likes: 4, comments: 3, views: 12 });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.table).toBe("posts");
    expect(calls[0]!.ops).toEqual([
      ["select", "views, likes(count), comments(count)"],
      ["eq", "id", POST_ID],
    ]);
  });

  it("keeps zero counters for a missing post", async () => {
    response = { data: null, error: null };
    await expect(callMetrics(POST_ID)).resolves.toEqual({ likes: 0, comments: 0, views: 0 });
    expect(calls).toHaveLength(1);
  });

  it("propagates a failed combined read", async () => {
    const failure = new Error("read failed");
    response = { data: null, error: failure };
    await expect(callMetrics(POST_ID)).rejects.toBe(failure);
  });
});
