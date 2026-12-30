import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { stopUntilPorted } from "./blast-needs-porting.mjs";

// Switched off with the move off Lovable: this script sent through Lovable's Gmail connector.
// scripts/blast-needs-porting.mjs says why it was not ported and what a port has to settle.
// Nothing below this line runs.
stopUntilPorted(import.meta.url);

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
const GOOGLE_MAIL_API_KEY = process.env.GOOGLE_MAIL_API_KEY;

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
const LIMIT = parseInt(process.env.LIMIT || "62", 10);

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const screenshotB64 = readFileSync("/tmp/blast-screenshot.png").toString("base64");

async function sendEmail(to, subject, htmlBody) {
  const altBoundary = `alt_${Math.random().toString(36).slice(2)}`;
  const relBoundary = `rel_${Math.random().toString(36).slice(2)}`;
  const plain = htmlBody.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  const msg = [
    `To: ${to}`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/related; boundary="${relBoundary}"`,
    ``,
    `--${relBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    ``,
    `--${altBoundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    ``,
    plain,
    ``,
    `--${altBoundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    ``,
    htmlBody,
    ``,
    `--${altBoundary}--`,
    ``,
    `--${relBoundary}`,
    `Content-Type: image/png`,
    `Content-Transfer-Encoding: base64`,
    `Content-ID: <booking-screenshot>`,
    `Content-Disposition: inline; filename="booking-link.png"`,
    ``,
    screenshotB64,
    ``,
    `--${relBoundary}--`,
  ].join("\r\n");

  const raw = Buffer.from(msg).toString("base64url");

  const res = await fetch(`${GATEWAY}/users/me/messages/send`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${LOVABLE_API_KEY}`,
      "X-Connection-Api-Key": GOOGLE_MAIL_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${t}`);
  }
  return res.json();
}

async function getUsers() {
  const { data: usersData, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw error;
  const users = (usersData?.users ?? [])
    .filter(u => !!u.email)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, LIMIT);

  const ids = users.map(u => u.id);
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id,display_name,handle")
    .in("id", ids);
  const pmap = new Map((profiles ?? []).map(p => [p.id, p]));

  return users.map(u => ({
    id: u.id,
    email: u.email,
    display_name: pmap.get(u.id)?.display_name ?? null,
    handle: pmap.get(u.id)?.handle ?? null,
  }));
}

const subject = "Latest updates from SokoSauti — booking links, search & premium spots";

function buildHtml(name, handle) {
  const greeting = name ? `Hi ${name}` : "Hi there";
  const sampleLink = handle
    ? `https://www.sokosauti.com/dashboard/digital-creators/@${handle}`
    : `https://www.sokosauti.com/dashboard/digital-creators/@iam_ian`;

  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f4;">
  <tr><td align="center" style="padding:32px 16px;">
    <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border-radius:12px;max-width:600px;width:100%;">
      <tr><td style="padding:36px 30px 8px 30px;">
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 16px;">${greeting},</p>
        <p style="font-size:16px;line-height:1.6;color:#333;margin:0 0 20px;">
          Here are the latest updates from the SokoSauti Creators Hub.
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">1. Search creators & content</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          You can now search creators and content directly from the search engine in the app. Discover collaborators, find inspiration and get seen faster.
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">2. Booking links for verified premium creators</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 12px;">
          Creators with beta premium accounts can now share a personal <strong>booking link</strong>. Go to <em>Account</em>, copy your link, and share it with brands or add it to your bio — so brands and collaborators know exactly how to book you.
        </p>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 12px;">Your link will look like this:</p>
        <p style="margin:0 0 16px;">
          <a href="${sampleLink}" style="color:#e0651a;font-weight:bold;text-decoration:none;word-break:break-all;">${sampleLink}</a>
        </p>
        <p style="text-align:center;margin:16px 0;">
          <img src="cid:booking-screenshot" alt="Share your booking link — screenshot from the Creators app" style="max-width:100%;height:auto;border-radius:12px;border:1px solid #eee;" />
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">3. Payouts &amp; using your booking link now</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          We're still building automated payouts and will ship them as soon as possible. In the meantime, start sharing your booking link with brands — so as you own your craft and value, you already have a structure that lets you collaborate with brands and be guaranteed value for your content.
        </p>

        <h2 style="font-size:18px;color:#111;margin:24px 0 8px;">4. A few premium promo spots left</h2>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          For creators who haven't upgraded to premium using the promo code — we still have a few spots left. Take advantage of this offer before our public launch.
        </p>
        <p style="margin:0 0 24px;">
          <a href="https://creators.sokosauti.com" style="display:inline-block;background-color:#e0651a;color:#ffffff;text-decoration:none;padding:14px 24px;border-radius:8px;font-weight:bold;font-size:15px;">Visit creators.sokosauti.com</a>
        </p>

        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          Once everything is ready, we'll launch on the Play Store and Apple App Store. Thank you for being part of our journey.
        </p>

        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 16px;">
          Our vision is simple: build a platform where creators get paid for the value they give — without the friction of chasing invoices or drowning in bureaucratic paperwork in a world that's embracing the digital revolution.
        </p>

        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 24px;">
          We're also looking for partners. Reach out at <a href="mailto:wambani@sokosauti.com" style="color:#e0651a;">wambani@sokosauti.com</a>.
        </p>

        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 4px;">Thank you, creators.</p>
        <p style="font-size:15px;line-height:1.6;color:#333;margin:0 0 24px;">
          Regards,<br><strong>The SokoSauti Team</strong>
        </p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

async function main() {
  const users = await getUsers();
  console.log(`Sending to ${users.length} latest users`);

  let sent = 0, failed = 0;
  const failures = [];
  for (const u of users) {
    try {
      await sendEmail(u.email, subject, buildHtml(u.display_name, u.handle));
      sent++;
      console.log(`✓ ${sent}/${users.length} ${u.email}`);
    } catch (e) {
      failed++;
      failures.push({ email: u.email, error: e.message });
      console.error(`✗ ${u.email}: ${e.message}`);
    }
    await new Promise(r => setTimeout(r, 400));
  }
  console.log(`\nDone — ${sent} sent, ${failed} failed`);
  if (failures.length) console.log("Failures:", JSON.stringify(failures, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
