import * as React from "react";
import { Body, Button, Container, Head, Heading, Html, Preview, Section, Text } from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface Props {
  name?: string;
  brandName?: string;
  campaignTitle?: string;
  amount?: string;
  link?: string;
}

const BookingRequestEmail = ({ name, brandName, campaignTitle, amount, link }: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{`${brandName || "A brand"} has booked you — awaiting your acceptance`}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>SokoSauti Creators</Text>
        <Heading style={h1}>You've been booked!</Heading>
        <Text style={text}>{name ? `Hi ${name},` : "Hi there,"}</Text>
        <Text style={text}>
          {brandName || "A brand"} has sent you a booking request
          {campaignTitle ? ` for "${campaignTitle}"` : ""}. It's awaiting your acceptance.
        </Text>
        {amount ? (
          <Section style={card}>
            <Text style={label}>Offer</Text>
            <Text style={value}>{amount}</Text>
          </Section>
        ) : null}
        <Button href={link || "https://creators.sokosauti.com/collaborations"} style={button}>
          Review booking request
        </Button>
        <Text style={muted}>Accept or decline from your Collaborations page.</Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: BookingRequestEmail,
  subject: (d: Record<string, any>) => `New booking request from ${d.brandName || "a brand"} — awaiting your acceptance`,
  displayName: "Booking request",
  previewData: { name: "Amina", brandName: "Safaricom", campaignTitle: "Holiday launch", amount: "KES 25,000" },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, Helvetica, sans-serif" };
const container = { padding: "32px 24px", maxWidth: "520px" };
const brand = { fontSize: "13px", letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#6b7280", margin: "0 0 16px" };
const h1 = { fontSize: "24px", color: "#111827", margin: "0 0 16px" };
const text = { fontSize: "15px", lineHeight: "24px", color: "#374151", margin: "0 0 12px" };
const card = { backgroundColor: "#f3f4f6", borderRadius: "10px", padding: "12px 16px", margin: "8px 0 20px" };
const label = { fontSize: "12px", color: "#6b7280", margin: 0 };
const value = { fontSize: "18px", fontWeight: 700, color: "#111827", margin: "4px 0 0" };
const button = { backgroundColor: "#111827", color: "#ffffff", borderRadius: "10px", padding: "12px 20px", fontSize: "15px", fontWeight: 600, textDecoration: "none" };
const muted = { fontSize: "13px", color: "#6b7280", marginTop: "20px" };
