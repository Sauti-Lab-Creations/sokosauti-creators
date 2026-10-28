import * as React from "react";
import { render } from "@react-email/render";
import type { TemplateEntry } from "./registry";

/** Subject, HTML and plain text for a registered template, shared by every sender. */
export async function renderTemplateEmail(
  template: TemplateEntry,
  templateData: Record<string, unknown>,
): Promise<{ subject: string; html: string; text: string }> {
  const element = React.createElement(template.component, templateData);
  const html = await render(element);
  const text = await render(element, { plainText: true });
  const subject =
    typeof template.subject === "function" ? template.subject(templateData) : template.subject;
  return { subject, html, text };
}
