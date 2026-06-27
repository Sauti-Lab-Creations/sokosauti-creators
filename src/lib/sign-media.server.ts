// Server-only helper: turn storage paths into public CDN URLs.
// The `creator-media` bucket is public, so we skip per-request signing —
// public URLs are stable, cacheable, and free of token round-trips.
// Legacy values that are already absolute http(s) URLs are returned as-is.
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const BUCKET = "creator-media";

const isUrl = (v: string) => /^https?:\/\//i.test(v);

function toPublic(path: string): string {
  return supabaseAdmin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function signMaybe(value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  if (isUrl(value)) return value;
  return toPublic(value);
}

export async function signMany(values: (string | null | undefined)[]): Promise<Map<string, string>> {
  const paths = Array.from(new Set(values.filter((v): v is string => !!v && !isUrl(v))));
  const out = new Map<string, string>();
  for (const p of paths) out.set(p, toPublic(p));
  return out;
}

export function resolveMedia(value: string | null | undefined, signed: Map<string, string>): string | null {
  if (!value) return null;
  if (isUrl(value)) return value;
  return signed.get(value) ?? toPublic(value);
}
