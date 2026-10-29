import type { ComponentType } from 'react'
import { template as bookingRequestTemplate } from './booking-request'
import { template as payoutReceiptTemplate } from './payout-receipt'
import { template as safetyReportTemplate } from './safety-report'

export interface TemplateEntry {
  component: ComponentType<any>
  subject: string | ((data: Record<string, any>) => string)
  displayName?: string
  previewData?: Record<string, any>
  /** Fixed recipient — overrides caller-provided recipientEmail when set. */
  to?: string
}

/**
 * Template registry — maps template names to their React Email components.
 * Import and register new templates here after creating them in this directory.
 *
 * Example:
 *   import { template as welcomeTemplate } from './welcome'
 *   // then add to TEMPLATES: 'welcome': welcomeTemplate
 */
export const TEMPLATES: Record<string, TemplateEntry> = {
  'booking-request': bookingRequestTemplate,
  'payout-receipt': payoutReceiptTemplate,
  'safety-report': safetyReportTemplate,
}
