import * as React from "react";
import { Body, Container, Head, Heading, Html, Preview, Section, Text } from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface Props {
  code?: string;
}

const PayoutCodeEmail = ({ code }: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{`Your code to change your payout account: ${code ?? ""}`}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>SokoSauti Creators</Text>
        <Heading style={h1}>Confirm it's you</Heading>
        <Text style={text}>Enter this code to change or remove the account your payouts go to. It works once, for 10 minutes.</Text>
        <Section style={card}>
          <Text style={codeS}>{code}</Text>
        </Section>
        <Text style={text}>
          Didn't ask for this? Someone may be signed in to your account. Don't share the code: change your password and contact support@sokosauti.com.
        </Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: PayoutCodeEmail,
  subject: "Your SokoSauti payout code",
  displayName: "Payout change code",
  previewData: { code: "482913" },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, Helvetica, sans-serif" };
const container = { padding: "32px 24px", maxWidth: "520px" };
const brand = { fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#6b7280", margin: "0 0 16px" };
const h1 = { fontSize: "24px", color: "#111827", margin: "0 0 16px" };
const text = { fontSize: "15px", lineHeight: "24px", color: "#374151", margin: "0 0 12px" };
const card = { backgroundColor: "#f3f4f6", borderRadius: "10px", padding: "12px 16px", margin: "8px 0 20px" };
const codeS = { fontSize: "32px", fontWeight: 700, letterSpacing: "0.3em", color: "#111827", margin: 0, textAlign: "center" as const };
