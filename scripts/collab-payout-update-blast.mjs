import { createClient } from "@supabase/supabase-js";
import { stopUntilPorted } from "./blast-needs-porting.mjs";

// Switched off with the move off Lovable: this script sent through Lovable's Gmail connector.
// scripts/blast-needs-porting.mjs says why it was not ported and what a port has to settle.
// Nothing below this line runs.
stopUntilPorted(import.meta.url);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
const GOOGLE_MAIL_API_KEY = process.env.GOOGLE_MAIL_API_KEY_1 || process.env.GOOGLE_MAIL_API_KEY;

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
const LIMIT = parseInt(process.env.LIMIT || "80", 10);
const DRY_RUN = process.argv.includes("--dry-run");
const TEST_TO = process.env.TEST_TO || "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const subject = "New on SokoSauti Creators: collaborations + M-Pesa payouts";

const FROM = process.env.FROM_HEADER || "SokoSauti <sokosauti@gmail.com>";

function buildHtml(name) {
  const greeting = name ? `Hi ${name}` : "Hi there";
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f4;">
  <tr><td align="center" style="padding:32px 16px;">
    <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border-radius:12px;max-width:600px;width:100%;">
      <tr><td style="padding:36px 30px;">
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 18px;">${greeting},</p>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 22px;">
          Two big updates just landed in the SokoSauti Creators Hub.
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">1. Collaborations, end to end</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 12px;">
          Your Collabs section is now organised in three simple tabs:
        </p>
        <ul style="font-size:15px;line-height:1.7;color:#333;margin:0 0 16px;padding-left:20px;">
          <li><strong>New invites</strong> — brand offers waiting for you to accept.</li>
          <li><strong>Ongoing</strong> — accepted work. Funded campaigns sit on top so you can upload deliverables first.</li>
          <li><strong>Processed</strong> — completed, paid or closed collaborations.</li>
        </ul>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          You can see live when a brand funds a campaign budget, upload your deliverables the moment funding lands,
          and follow every step — under review, revision requested, approved, paid.
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">2. Add your M-Pesa wallet for local payouts</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          Open <strong>Collabs → your rate card</strong>, set your rates and add your <strong>M-Pesa / Pochi la Biashara number</strong>.
          That is where your collaboration earnings are sent once a brand approves your work. Brands cannot fund a
          campaign with you until a payout number is on file, so add yours today and don't miss bookings.
        </p>

        <p style="margin:24px 0;">
          <a href="https://creators.sokosauti.com" style="display:inline-block;background-color:#e0651a;color:#ffffff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:bold;font-size:15px;">Set up my payouts</a>
        </p>

        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          Keep posting — the feed now rotates content so newer work gets its turn at the top.
        </p>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          Questions or partnerships: <a href="mailto:wambani@sokosauti.com" style="color:#e0651a;">wambani@sokosauti.com</a>.
        </p>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0;">Regards,<br><strong>The SokoSauti Team</strong></p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

function buildRaw(to, name) {
  const html = buildHtml(name);
  const text = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const b = `b_${Math.random().toString(36).slice(2)}`;
  const msg = [
    `To: ${to}`,
    `From: ${FROM}`,
    `Reply-To: wambani@sokosauti.com`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${b}"`,
    ``,
    `--${b}`, `Content-Type: text/plain; charset="UTF-8"`, ``, text, ``,
    `--${b}`, `Content-Type: text/html; charset="UTF-8"`, ``, html, ``,
    `--${b}--`,
  ].join("\r\n");
  return Buffer.from(msg).toString("base64url");
}

async function send(raw) {
  const res = await fetch(`${GATEWAY}/users/me/messages/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "X-Connection-Api-Key": GOOGLE_MAIL_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text().catch(() => "")}`);
  return res.json();
}

const isPlaceholderAddress = (email) => /@brand\.sokosauti\.com$|\.(local|internal)$/i.test(email);

async function recipients() {
  const all = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    all.push(...(data?.users ?? []));
    if (!data?.users || data.users.length < 1000) break;
    page++;
  }
  const users = all
    .filter((u) => !!u.email && !isPlaceholderAddress(u.email))
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, LIMIT);

  const ids = users.map((u) => u.id);
  const { data: profiles } = await supabase.from("profiles").select("id,display_name").in("id", ids);
  const pmap = new Map((profiles ?? []).map((p) => [p.id, p.display_name]));
  return users.map((u) => ({ email: u.email, name: pmap.get(u.id) ?? null }));
}

async function main() {
  if (TEST_TO) {
    await send(buildRaw(TEST_TO, "Ian"));
    console.log(`Test sent to ${TEST_TO}`);
    return;
  }
  const users = await recipients();
  console.log(`Recipients: ${users.length} (placeholder addresses excluded) | mode=${DRY_RUN ? "dry" : "send"}`);
  let ok = 0, fail = 0;
  for (const u of users) {
    if (DRY_RUN) { console.log(`(dry) ${u.email}`); ok++; continue; }
    try {
      await send(buildRaw(u.email, u.name));
      ok++;
      console.log(`✓ ${ok} ${u.email}`);
    } catch (e) {
      fail++;
      console.error(`✗ ${u.email}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(`Done — ${ok} sent, ${fail} failed`);
}

main().catch((e) => { console.error(e); process.exit(1); });
