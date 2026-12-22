/** An extra parent or guardian of a family, as the main parent's page lists them. */
export interface Guardian {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone_number: string;
  relationship: string;
}

/** Links `contact_id` to a family, or creates a new person in it. */
export interface AddGuardianRequest {
  contact_id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
  relationship?: string;
}
