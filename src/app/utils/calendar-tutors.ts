import {Contact} from '../models/contact.model';
import {contactDisplayName} from './contact-name';

/** One choice in the calendar's tutor picker. */
export interface TutorOption {
  id: string;
  label: string;
}

/**
 * The calendar's tutor picker choices, in name order. `seen` holds every
 * tutor found on the loaded sessions: contact id -> the name their sessions
 * carry. A tutor whose contact is in `contacts` is listed by full name
 * (admins); otherwise by the name on their sessions (lead tutors, who do not
 * load the contacts).
 */
export function calendarTutorOptions(
  seen: Map<string, string>,
  contacts: Pick<Contact, 'id' | 'first_name' | 'last_name'>[],
): TutorOption[] {
  const fullNames = new Map<string, string>();
  for (const contact of contacts) {
    const name = contactDisplayName(contact);
    if (contact.id && seen.has(contact.id) && name) {
      fullNames.set(contact.id, name);
    }
  }
  return [...seen.entries()]
    .map(([id, sessionName]) => ({id, label: fullNames.get(id) || sessionName || 'Unnamed tutor'}))
    .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}
