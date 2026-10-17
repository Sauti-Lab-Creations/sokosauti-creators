import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const LOVABLE_API_KEY = process.env.LOVABLE_API_KEY;
const GOOGLE_MAIL_API_KEY = process.env.GOOGLE_MAIL_API_KEY;

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function sendRawEmail(to, subject, htmlBody) {
  const boundary = `boundary_${Math.random().toString(36).slice(2)}`;
  const emailText = [
    `From: SokoSauti <me>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    ``,
    htmlBody.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    ``,
    htmlBody,
    ``,
    `--${boundary}--`,
  ].join("\r\n");

  const raw = Buffer.from(emailText).toString("base64url");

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
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

async function getUsers() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id,display_name,handle")
    .eq("disabled", false)
    .order("created_at", { ascending: false });
  if (error) throw error;

  const profiles = data ?? [];
  const { data: usersData } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });

  const emailMap = new Map();
  for (const u of usersData?.users ?? []) {
    emailMap.set(u.id, u.email);
  }

  return profiles
    .map((p) => ({ ...p, email: emailMap.get(p.id) }))
    .filter((p) => !!p.email && !p.email.endsWith(".internal") && !p.email.includes("@sokosauti.local") && !p.email.includes("@brand.sokosauti.com"));
}

const subject = "Join the SokoSauti WhatsApp Creator Community";

function buildHtml(name) {
  const greeting = name ? `Hi ${name}` : "Hi there";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f4f4f4;font-family:Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f4f4;">
  <tr>
    <td align="center" style="padding:40px 20px;">
      <table width="600" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border-radius:12px;max-width:600px;width:100%;">
        <tr>
          <td style="padding:40px 30px 20px 30px;">
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">${greeting},</p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">
              We're inviting you to join the <strong>SokoSauti WhatsApp Creator Community</strong> — the place where creators, brands, and the SokoSauti team connect, share updates, and support each other.
            </p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">
              <a href="https://chat.whatsapp.com/LnJKcgVxPrw7fvnIUcKicr" style="display:inline-block;background-color:#25D366;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;font-size:16px;">Join the WhatsApp Community</a>
            </p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">
              <strong>Big news:</strong> our app is ready to be listed on the Play Store and App Store! Now is the time to get active — if you haven't started yet, begin publishing content, creating content, and sharing your content links with friends today on our beta web application:
            </p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">
              <a href="https://creators.sokosauti.com" style="display:inline-block;background-color:#000000;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold;font-size:16px;">Open creators.sokosauti.com</a>
            </p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0 0 20px 0;">
              For any enquiries, reach us at <strong>support@sokosauti.com</strong> or <strong>wambani@sokosauti.com</strong>.
            </p>
            <p style="font-size:16px;line-height:1.6;color:#333333;margin:0;">
              Let's build the future of Africa's creator economy together.<br>
              <strong>The SokoSauti Team</strong>
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

async function main() {
  const users = await getUsers();
  console.log(`Found ${users.length} users`);

  let sent = 0;
  let failed = 0;
  const failures = [];

  for (const u of users) {
    try {
      await sendRawEmail(u.email, subject, buildHtml(u.display_name));
      sent++;
      console.log(`✓ ${u.email}`);
    } catch (e) {
      failed++;
      failures.push({ email: u.email, error: e.message });
      console.error(`✗ ${u.email}: ${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  console.log(`\nDone — ${sent} sent, ${failed} failed`);
  if (failures.length) console.log("Failures:", JSON.stringify(failures));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
