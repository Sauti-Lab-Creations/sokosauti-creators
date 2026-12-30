import { createClient } from "@supabase/supabase-js";
import { stopUntilPorted } from "./blast-needs-porting.mjs";

// Switched off with the move off Lovable: this script sent through Lovable's Gmail connector.
// scripts/blast-needs-porting.mjs says why it was not ported and what a port has to settle.
// Nothing below this line runs.
stopUntilPorted(import.meta.url);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
const GOOGLE_MAIL_API_KEY = process.env.GOOGLE_MAIL_API_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !LOVABLE_API_KEY || !GOOGLE_MAIL_API_KEY) {
  console.error("Missing required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, LOVABLE_API_KEY, GOOGLE_MAIL_API_KEY");
  process.exit(1);
}

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
const DRY_RUN = process.argv.includes("--dry-run");
const DRAFT_ONLY = process.argv.includes("--draft"); // create drafts instead of sending

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Premium's benefits here use the app's words (src/components/billing/copy.ts, Creator Premium);
// keep them in step with that list before sending again.
const subject = "Get listed in the SokoSauti Creator Directory — first 50 creators are FREE";

function buildHtml(name) {
  const greeting = name ? `Hi ${name}` : "Hi creator";
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f4;">
  <tr><td align="center" style="padding:40px 20px;">
    <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border-radius:12px;max-width:600px;width:100%;">
      <tr><td style="padding:40px 30px;">
        <h1 style="font-size:22px;color:#0F172A;margin:0 0 16px 0;">You're invited to the Creator Directory</h1>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 16px 0;">${greeting},</p>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 8px 0;">
          We just shipped a big update on <strong>creators.sokosauti.com</strong>. Creator Premium gives you:
        </p>
        <ul style="font-size:16px;line-height:1.7;color:#333;margin:0 0 16px 20px;padding:0;">
          <li>A <strong>verification badge</strong> on your profile, posts, comments, chats and stories</li>
          <li>Your profile in the <strong>SokoSauti Creator Directory</strong>, where brands find and book creators (once your profile is complete)</li>
          <li>Booking requests from brands in <strong>Collabs</strong>: accept, deliver and track each one</li>
          <li>Your rate card, and payment to M-Pesa or bank when the brand approves your work</li>
        </ul>
        <h2 style="font-size:18px;color:#0F172A;margin:24px 0 8px 0;">🎉 First 50 creators get Premium FREE</h2>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 16px 0;">
          Use promo code <strong style="background:#EFF6FF;color:#1D4ED8;padding:4px 8px;border-radius:6px;font-family:monospace;">betacreator-50</strong> at checkout
          for 100% off. No card needed. Only <strong>48 spots left</strong> — first come, first served.
        </p>
        <h2 style="font-size:18px;color:#0F172A;margin:24px 0 8px 0;">How to claim in 3 steps</h2>
        <ol style="font-size:16px;line-height:1.7;color:#333;margin:0 0 16px 20px;padding:0;">
          <li>Sign in at <a href="https://creators.sokosauti.com" style="color:#1D4ED8;">creators.sokosauti.com</a></li>
          <li>Open <strong>Settings</strong> → fill in your niche, region, city, languages, bio, profile pic &amp; cover</li>
          <li>Tap <strong>Upgrade to Premium</strong> → enter <strong>betacreator-50</strong> → done. Once your profile is complete, you're listed in the SokoSauti Creator Directory.</li>
        </ol>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:24px 0 8px 0;">
          Brands across Kenya and East Africa will start discovering and booking you through our automated collab flow — no DMs, no chasing invoices.
        </p>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 8px 0;">
          Questions? Just reply — our founder <strong>wambani@sokosauti.com</strong> reads every email.
        </p>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:24px 0 0 0;">Let's build,<br><strong>The SokoSauti Team</strong></p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

function toBase64Url(str) {
  return Buffer.from(str).toString("base64url");
}

function buildRawEmail(to, name) {
  const html = buildHtml(name);
  const boundary = `b_${Math.random().toString(36).slice(2)}`;
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const msg = [
    `To: ${to}`,
    `Subject: ${subject}`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    ``,
    text,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    ``,
    html,
    ``,
    `--${boundary}--`,
  ].join("\r\n");
  return toBase64Url(msg);
}

async function gmailCall(path, body) {
  const res = await fetch(`${GATEWAY}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "X-Connection-Api-Key": GOOGLE_MAIL_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${t}`);
  }
  return res.json();
}

async function getRecipients() {
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("id,display_name,handle,disabled")
    .eq("disabled", false);
  if (error) throw error;

  const emailMap = new Map();
  let page = 1;
  while (true) {
    const { data, error: e } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (e) throw e;
    for (const u of data?.users ?? []) emailMap.set(u.id, u.email);
    if (!data?.users || data.users.length < 1000) break;
    page++;
  }

  // Creator Premium is for creator accounts: a brand account (brand sign-in, or the brand role) is
  // never listed in the Creator Directory, so it gets none of this email (src/lib/account-kind.ts).
  const brands = new Set();
  const [identities, roles] = await Promise.all([
    supabase.from("brand_identities").select("user_id"),
    supabase.from("user_roles").select("user_id").eq("role", "brand"),
  ]);
  if (identities.error) throw identities.error;
  if (roles.error) throw roles.error;
  for (const r of [...(identities.data ?? []), ...(roles.data ?? [])]) brands.add(r.user_id);

  return (profiles ?? [])
    .filter((p) => !brands.has(p.id))
    .map((p) => ({ ...p, email: emailMap.get(p.id) }))
    .filter((p) => !!p.email);
}

async function main() {
  const users = await getRecipients();
  console.log(`Found ${users.length} creators with email. mode=${DRAFT_ONLY ? "draft" : DRY_RUN ? "dry-run" : "send"}`);

  let ok = 0, fail = 0;
  const failures = [];
  for (const u of users) {
    if (DRY_RUN) { console.log(`(dry) ${u.email}`); ok++; continue; }
    try {
      const raw = buildRawEmail(u.email, u.display_name);
      if (DRAFT_ONLY) {
        await gmailCall(`/users/me/drafts`, { message: { raw } });
        console.log(`📝 draft → ${u.email}`);
      } else {
        await gmailCall(`/users/me/messages/send`, { raw });
        console.log(`✓ sent → ${u.email}`);
      }
      ok++;
    } catch (e) {
      fail++;
      failures.push({ email: u.email, error: e.message });
      console.error(`✗ ${u.email}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(`\nDone — ${ok} ok, ${fail} failed`);
  if (failures.length) console.log(JSON.stringify(failures, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
