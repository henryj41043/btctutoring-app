import {Contact} from '../models/contact.model';

/**
 * A contact's display name, falling back to their email when both name
 * fields are blank — names are optional (newsletter signups arrive with
 * only an address).
 */
export function contactDisplayName(
  contact: Pick<Contact, 'first_name' | 'last_name' | 'email'>,
): string {
  return `${contact.first_name ?? ''} ${contact.last_name ?? ''}`.trim() || (contact.email ?? '');
}

type NamedContact = Pick<Contact, 'first_name' | 'last_name'>;

/** A staff member's "First Last", each part trimmed; a missing part is left out. */
export function staffFullName(contact: NamedContact): string {
  return [contact.first_name, contact.last_name]
    .map(part => (part ?? '').trim())
    .filter(part => !!part)
    .join(' ');
}

/**
 * The key a staff list is alphabetized by: last name, then first name,
 * lower-cased (client 2026-12-06: payroll by last name). Someone without a
 * last name sorts by their first name. The space between the parts sorts
 * before every letter, so "Barto Melissa" comes before "Barton Al".
 */
export function lastNameSortKey(contact: NamedContact): string {
  return [contact.last_name, contact.first_name]
    .map(part => (part ?? '').trim())
    .filter(part => !!part)
    .join(' ')
    .toLowerCase();
}
