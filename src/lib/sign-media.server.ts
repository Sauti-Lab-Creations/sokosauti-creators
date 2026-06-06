// Server-only helper: turn storage paths into short-lived signed URLs.
// Legacy values that are already absolute http(s) URLs are returned as-is
// (back-compat for older posts created before we stored paths).
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const BUCKET = "creator-media";
const TTL_SECONDS = 60 * 60; // 1 hour

const isUrl = (v: string) => /^https?:\/\//i.test(v);

export async function signMaybe(value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  if (isUrl(value)) return value;
  const { data } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(value, TTL_SECONDS);
  return data?.signedUrl ?? null;
}

export async function signMany(values: (string | null | undefined)[]): Promise<Map<string, string>> {
  const paths = Array.from(new Set(values.filter((v): v is string => !!v && !isUrl(v))));
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const { data } = await supabaseAdmin.storage.from(BUCKET).createSignedUrls(paths, TTL_SECONDS);
  (data ?? []).forEach((r) => {
    if (r.path && r.signedUrl) out.set(r.path, r.signedUrl);
  });
  return out;
}

export function resolveMedia(value: string | null | undefined, signed: Map<string, string>): string | null {
  if (!value) return null;
  if (isUrl(value)) return value;
  return signed.get(value) ?? null;
}
