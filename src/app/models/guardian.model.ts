/**
 * What an extra parent pays of the family's bill from a month on: a percentage
 * of it, or a fixed amount a month. The latest one not after a month is in
 * force; a value of 0 ends it.
 */
export interface BillingShare {
  /** 'YYYY-MM' */
  from_month: string;
  kind: 'percent' | 'fixed';
  value: number;
}

/** An extra parent or guardian of a family, as the main parent's page lists them. */
export interface Guardian {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string;
  relationship: string;
  /** Oldest first; empty or absent when they pay no part of the bill. */
  billing_shares?: BillingShare[];
  /** Also gets the family's session notes (the main parent always does). */
  family_emails?: boolean;
}

/** Links `contact_id` to a family, or creates a new person in it. */
export interface AddGuardianRequest {
  contact_id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
  relationship?: string;
  family_emails?: boolean;
}
