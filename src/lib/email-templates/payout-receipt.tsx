import * as React from "react";
import { Body, Button, Container, Head, Heading, Html, Preview, Section, Text } from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface Props {
  name?: string;
  campaignCode?: string;
  brandName?: string;
  amount?: string;
  reference?: string;
  account?: string;
  paidDate?: string;
}

const Row = ({ label, value }: { label: string; value?: string }) =>
  value ? (
    <Section style={row}>
      <Text style={labelS}>{label}</Text>
      <Text style={valueS}>{value}</Text>
    </Section>
  ) : null;

const PayoutReceiptEmail = ({ name, campaignCode, brandName, amount, reference, account, paidDate }: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{`You've been paid${amount ? ` ${amount}` : ""} for campaign ${campaignCode ?? ""}`}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>SokoSauti Creators</Text>
        <Heading style={h1}>You've been paid ✓</Heading>
        <Text style={text}>{name ? `Hi ${name},` : "Hi there,"}</Text>
        <Text style={text}>Your payout has been sent. Here is your receipt.</Text>
        <Section style={card}>
          <Row label="Campaign" value={campaignCode} />
          <Row label="Brand" value={brandName} />
          <Row label="Amount" value={amount} />
          <Row label="Reference" value={reference} />
          <Row label="Paid to" value={account} />
          <Row label="Date paid" value={paidDate} />
        </Section>
        <Button href="https://creators.sokosauti.com/collaborations" style={button}>View campaign</Button>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: PayoutReceiptEmail,
  subject: (d: Record<string, any>) => `You've been paid for campaign ${d.campaignCode ?? ""}`.trim(),
  displayName: "Payout receipt",
  previewData: {
    name: "Amina", campaignCode: "SS-3CE3C8FC", brandName: "Safaricom", amount: "KES 25,000",
    reference: "ss-payout-SS-3CE3C8FC", account: "M-PESA •••• 5678", paidDate: "3 Oct 2026",
  },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, Helvetica, sans-serif" };
const container = { padding: "32px 24px", maxWidth: "520px" };
const brand = { fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#6b7280", margin: "0 0 16px" };
const h1 = { fontSize: "24px", color: "#111827", margin: "0 0 16px" };
const text = { fontSize: "15px", lineHeight: "24px", color: "#374151", margin: "0 0 12px" };
const card = { backgroundColor: "#f3f4f6", borderRadius: "10px", padding: "8px 16px", margin: "8px 0 20px" };
const row = { padding: "6px 0" };
const labelS = { fontSize: "12px", color: "#6b7280", margin: 0 };
const valueS = { fontSize: "15px", fontWeight: 700, color: "#111827", margin: "2px 0 0" };
const button = { backgroundColor: "#111827", color: "#ffffff", borderRadius: "10px", padding: "12px 20px", fontSize: "15px", fontWeight: 600, textDecoration: "none" };
