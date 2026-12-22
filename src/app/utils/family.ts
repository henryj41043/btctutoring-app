import {Contact} from '../models/contact.model';
import {contactDisplayName} from './contact-name';

/** A contact in a list; an extra parent carries the family they belong to. */
export type ContactRow = Contact & {family_name?: string};

/**
 * An extra parent's status is the family's: it is read from the main parent
 * and never stored twice, so the two cannot disagree. Everyone else (and a
 * link whose main parent is not in the list) is returned untouched.
 */
export function withFamily(contacts: Contact[]): ContactRow[] {
  const byId = new Map(contacts.map(contact => [contact.id, contact]));
  return contacts.map(contact => {
    const main = contact.family_id ? byId.get(contact.family_id) : undefined;
    return main ? {...contact, status: main.status, family_name: contactDisplayName(main)} : contact;
  });
}
