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
  console.error("Missing required env vars");
  process.exit(1);
}

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
const DRY_RUN = process.argv.includes("--dry-run");
const DRAFT_ONLY = process.argv.includes("--draft");

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const subject = "Set your rate card on SokoSauti Creators — let's get you booked";

function buildHtml(name) {
  const greeting = name ? `Hello ${name}` : "Hello creator";
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f4;">
  <tr><td align="center" style="padding:40px 20px;">
    <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border-radius:12px;max-width:600px;width:100%;">
      <tr><td style="padding:40px 30px;">
        <p style="font-size:16px;line-height:1.7;color:#333;margin:0 0 18px 0;">${greeting},</p>
        <p style="font-size:16px;line-height:1.7;color:#333;margin:0 0 18px 0;">
          You can now <strong>set your rate</strong> in the <strong>Collabs</strong> section — and we're genuinely happy to see this platform evolving with you.
          Log in to <a href="https://creators.sokosauti.com" style="color:#1D4ED8;">creators.sokosauti.com</a> and set your rate card now.
        </p>
        <p style="font-size:16px;line-height:1.7;color:#333;margin:0 0 18px 0;">
          Since we are building this together, we want every creator to start <strong>posting and building an audience</strong> on our platform.
          If you haven't uploaded any content yet, now is the time — head over to
          <a href="https://creators.sokosauti.com" style="color:#1D4ED8;">creators.sokosauti.com</a> and share your first post.
        </p>
        <p style="font-size:16px;line-height:1.7;color:#333;margin:0 0 18px 0;">
          Once your rates are set, visit <a href="https://www.sokosauti.com" style="color:#1D4ED8;">www.sokosauti.com</a>,
          create your brand account (if you have a brand), open <strong>Growth Tools → Influencers</strong>,
          search for your own profile and try booking yourself — you'll see exactly how brand collaboration happens effortlessly on our platform.
        </p>
        <p style="font-size:16px;line-height:1.7;color:#333;margin:0 0 18px 0;">Can't wait to see where this takes us.</p>
        <p style="font-size:16px;line-height:1.7;color:#333;margin:24px 0 0 0;">
          Regards,<br><br>
          <strong>Ianoh Wambani</strong><br>
          Founder &amp; Chief Executive Officer, SokoSauti
        </p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

const toB64 = (s) => Buffer.from(s).toString("base64url");

function buildRaw(to, name) {
  const html = buildHtml(name);
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const b = `b_${Math.random().toString(36).slice(2)}`;
  return toB64([
    `To: ${to}`,
    `From: Ianoh Wambani <ianwambanii@gmail.com>`,
    `Reply-To: wambani@sokosauti.com`,
    `Subject: ${subject}`,
    `Content-Type: multipart/alternative; boundary="${b}"`,
    ``,
    `--${b}`, `Content-Type: text/plain; charset="UTF-8"`, ``, text, ``,
    `--${b}`, `Content-Type: text/html; charset="UTF-8"`, ``, html, ``,
    `--${b}--`,
  ].join("\r\n"));
}

async function gmail(path, body) {
  const res = await fetch(`${GATEWAY}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "X-Connection-Api-Key": GOOGLE_MAIL_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => "")}`);
  return res.json();
}

async function recipients() {
  const { data: profiles, error } = await supabase
    .from("profiles").select("id,display_name,handle,disabled").eq("disabled", false);
  if (error) throw error;
  const emails = new Map();
  let page = 1;
  while (true) {
    const { data, error: e } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (e) throw e;
    for (const u of data?.users ?? []) emails.set(u.id, u.email);
    if (!data?.users || data.users.length < 1000) break;
    page++;
  }
  return (profiles ?? []).map((p) => ({ ...p, email: emails.get(p.id) })).filter((p) => p.email);
}

async function main() {
  const users = await recipients();
  console.log(`Recipients: ${users.length} | mode=${DRAFT_ONLY ? "draft" : DRY_RUN ? "dry" : "send"}`);
  let ok = 0, fail = 0; const failures = [];
  for (const u of users) {
    if (DRY_RUN) { console.log(`(dry) ${u.email}`); ok++; continue; }
    try {
      const raw = buildRaw(u.email, u.display_name);
      if (DRAFT_ONLY) await gmail(`/users/me/drafts`, { message: { raw } });
      else await gmail(`/users/me/messages/send`, { raw });
      console.log(`✓ ${u.email}`); ok++;
    } catch (e) {
      fail++; failures.push({ email: u.email, error: e.message });
      console.error(`✗ ${u.email}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(`\nDone — ${ok} ok, ${fail} failed`);
  if (failures.length) console.log(JSON.stringify(failures, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
