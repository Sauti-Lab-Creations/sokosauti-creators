import * as React from "react";
import { Body, Button, Container, Head, Heading, Html, Preview, Text } from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface Props {
  kind?: "changed" | "removed";
  account?: string;
}

const PayoutChangedEmail = ({ kind = "changed", account }: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{kind === "removed" ? "Your payout account was removed" : "Your payout account was changed"}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>SokoSauti Creators</Text>
        <Heading style={h1}>{kind === "removed" ? "Payout account removed" : "Payout account changed"}</Heading>
        {kind === "removed" ? (
          <Text style={text}>Your payout account was removed. You won't be paid until you add a new one.</Text>
        ) : (
          <Text style={text}>
            Your payouts now go to {account ?? "a new account"}. To keep you safe, payouts to it start 24 hours after this change.
          </Text>
        )}
        <Text style={text}>
          Wasn't you? Change your password now and contact support@sokosauti.com, so we can stop any payout.
        </Text>
        <Button href="https://creators.sokosauti.com/settings" style={button}>Review payout settings</Button>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: PayoutChangedEmail,
  subject: (d: Record<string, any>) =>
    d.kind === "removed" ? "Your payout account was removed" : "Your payout account was changed",
  displayName: "Payout account changed",
  previewData: { kind: "changed", account: "M-PESA •••• 5678" },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, Helvetica, sans-serif" };
const container = { padding: "32px 24px", maxWidth: "520px" };
const brand = { fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#6b7280", margin: "0 0 16px" };
const h1 = { fontSize: "24px", color: "#111827", margin: "0 0 16px" };
const text = { fontSize: "15px", lineHeight: "24px", color: "#374151", margin: "0 0 12px" };
const button = { backgroundColor: "#111827", color: "#ffffff", borderRadius: "10px", padding: "12px 20px", fontSize: "15px", fontWeight: 600, textDecoration: "none" };
