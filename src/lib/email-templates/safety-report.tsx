import * as React from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import { SAFETY_EMAIL } from "@/lib/reports";
import type { TemplateEntry } from "./registry";

// Sent to SokoSauti's safety inbox for every in-app report (src/lib/reports.functions.ts). It
// carries no reported content: the moderator opens the report on /admin/reports.

/** Where reports go: the same inbox the child safety page publishes (owner decision, 29 Oct 2026). */
export const SAFETY_REPORTS_INBOX = SAFETY_EMAIL;

interface Props {
  urgent?: boolean;
  reason?: string;
  target?: string;
  reporter?: string;
  details?: string;
  reportedAt?: string;
  reviewUrl?: string;
}

const Row = ({ label, value }: { label: string; value?: string }) =>
  value ? (
    <Section style={row}>
      <Text style={labelS}>{label}</Text>
      <Text style={valueS}>{value}</Text>
    </Section>
  ) : null;

const SafetyReportEmail = ({
  urgent,
  reason,
  target,
  reporter,
  details,
  reportedAt,
  reviewUrl,
}: Props) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>{`${urgent ? "URGENT child safety report" : "New report"}: ${reason ?? ""}`}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>SokoSauti Creators · Safety</Text>
        <Heading style={h1}>
          {urgent ? "Urgent: child safety report" : "New report to review"}
        </Heading>
        {urgent ? (
          <Text style={alert}>
            Review within 24 hours. Remove the content and suspend the account if it shows child
            sexual abuse or exploitation, and report it to the authorities. Do not download or
            forward the material.
          </Text>
        ) : null}
        <Section style={card}>
          <Row label="Reason" value={reason} />
          <Row label="Reported" value={target} />
          <Row label="Reported by" value={reporter} />
          <Row label="Their note" value={details} />
          <Row label="Received" value={reportedAt} />
        </Section>
        <Button href={reviewUrl || "https://creators.sokosauti.com/admin/reports"} style={button}>
          Review the report
        </Button>
        <Text style={muted}>Sign in with a moderator account to open the review page.</Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: SafetyReportEmail,
  subject: (d: Record<string, unknown>) =>
    d.urgent
      ? `URGENT child safety report: ${String(d.target ?? "SokoSauti Creators")}`
      : `New report: ${String(d.reason ?? "SokoSauti Creators")}`,
  displayName: "Safety report",
  to: SAFETY_REPORTS_INBOX,
  previewData: {
    urgent: true,
    reason: "Child sexual abuse or exploitation",
    target: "Post",
    reporter: "@amina",
    details: "This account keeps asking young followers to message privately.",
    reportedAt: "29 Oct 2026, 14:05 UTC",
    reviewUrl:
      "https://creators.sokosauti.com/admin/reports?report=00000000-0000-0000-0000-000000000000",
  },
} satisfies TemplateEntry;

const main = { backgroundColor: "#ffffff", fontFamily: "Arial, Helvetica, sans-serif" };
const container = { padding: "32px 24px", maxWidth: "520px" };
const brand = {
  fontSize: "13px",
  letterSpacing: "0.08em",
  textTransform: "uppercase" as const,
  color: "#6b7280",
  margin: "0 0 16px",
};
const h1 = { fontSize: "24px", color: "#111827", margin: "0 0 16px" };
const alert = {
  fontSize: "15px",
  lineHeight: "24px",
  color: "#7f1d1d",
  backgroundColor: "#fef2f2",
  borderRadius: "10px",
  padding: "12px 16px",
  margin: "0 0 16px",
};
const card = {
  backgroundColor: "#f3f4f6",
  borderRadius: "10px",
  padding: "8px 16px",
  margin: "8px 0 20px",
};
const row = { padding: "6px 0" };
const labelS = { fontSize: "12px", color: "#6b7280", margin: 0 };
const valueS = {
  fontSize: "15px",
  fontWeight: 700,
  color: "#111827",
  margin: "2px 0 0",
  whiteSpace: "pre-wrap" as const,
};
const button = {
  backgroundColor: "#111827",
  color: "#ffffff",
  borderRadius: "10px",
  padding: "12px 20px",
  fontSize: "15px",
  fontWeight: 600,
  textDecoration: "none",
};
const muted = { fontSize: "13px", color: "#6b7280", margin: "16px 0 0" };
