import {Service} from '../enums/service.enum';
import {BillingCycle} from '../enums/billing-cycle.enum';
import {UserGroup} from '../enums/user-group.enum';
import {AvailabilityBlock} from './availability-block.model';

export class Contact {
  id?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
  /** Mailing address — admin-only; the service never returns it to non-admins. */
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  zip?: string;
  /**
   * Set only on an extra parent or guardian: the main parent's contact id and
   * how they relate to the family. Changed through the guardian routes alone.
   */
  family_id?: string;
  relationship?: string;
  service?: Service;
  /** StaffStatus values for Hiring contacts; ParentStatus values for Tutoring. */
  status?: string;
  billing_cycle?: BillingCycle;
  /** Weekly families: 'SUNDAY' … 'SATURDAY', the day each due falls on. */
  billing_weekday?: string;
  /** Percent (0–100) off the family's recurring billing when 2+ students are enrolled. */
  sibling_discount?: number;
  cc_authorization_received?: boolean;
  twenty_five_deducted?: boolean;
  special_circumstance?: string;
  scholarship_state?: string;
  invoice_Month?: string;
  date_funds_requested_by_btc?: Date;
  date_funds_requested_by_family?: Date;
  invoice_number?: string;
  invoice_paid_date?: Date;
  inquiry_received?: Date;
  inquiry_note_from_parent?: string;
  consult_date?: Date;
  twenty_five_received?: boolean;
  /** 'Pending' | 'Received' | 'N/A' — supersedes twenty_five_received. */
  twenty_five_status?: string;
  scholarship_student?: boolean;
  scholarship_name?: string;
  trial_date?: Date;
  registration_sent?: Date;
  registration_received?: Date;
  title?: string;
  currently_accepting_students?: boolean;
  /** Staff role: tutors appear in tutoring dropdowns; undefined = true (legacy staff). */
  is_tutor?: boolean;
  /** Excluded from the contacts table's "copy all emails" bulk-email list. */
  exclude_bulk_email?: boolean;
  availability?: AvailabilityBlock[];
  zoom_link?: string;
  hourly_rate?: number;
  /** Staff hire classification for payroll/tax purposes: 'W2' | '1099' (HireType). */
  hire_type?: string;
  hiring_inquiry_received?: Date;
  interview_offer_sent?: Date;
  interview_scheduled?: Date;
  offer_sent?: Date;
  onboarding_paperwork_received?: Date;
  training_completed?: Date;
  user_profile_created?: boolean;
  user_group?: UserGroup;
}
