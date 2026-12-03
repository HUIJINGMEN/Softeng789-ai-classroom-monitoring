import { isEmailAddress } from '../../lib/emailAddress';
import type { ParentContact } from '../../types';

/**
 * Student IDs are 9 digits: the Auckland sign-up date (YYMMDD) followed by the school's daily number.
 * The server assigns them (see useStudentNumberReservation); the browser never generates one.
 */
export const STUDENT_NUMBER_PATTERN = /^\d{9}$/;

export const CONTACT_POLICY_VERSION = 'registration-parent-contact-v1';
export const MAX_PARENT_CONTACTS = 10;
export interface ParentContactDraft extends ParentContact { id: string }

export interface ParentContactValidationIssue {
  readonly field: 'contacts' | 'phone' | 'email';
  readonly contactIndex?: number;
  readonly message: string;
}

/** Field identity is independent of the wording displayed to the user. */
export function validateParentContacts(contacts: readonly ParentContact[]): ParentContactValidationIssue | null {
  if (contacts.length === 0) return { field: 'contacts', message: 'Add at least one parent or guardian with a phone number and email address.' };
  if (contacts.length > MAX_PARENT_CONTACTS) return { field: 'contacts', message: `Add up to ${MAX_PARENT_CONTACTS} parent or guardian contacts.` };
  for (const [index, contact] of contacts.entries()) {
    const phone = contact.phone.trim();
    const digits = phone.replace(/\D/g, '');
    if (!/^\+?[0-9 () .-]+$/.test(phone) || phone.length > 32 || digits.length < 7 || digits.length > 15) {
      return { field: 'phone', contactIndex: index, message: `Enter a valid phone number for parent or guardian ${index + 1} (7–15 digits).` };
    }
    if (contact.email.trim().length > 254 || !isEmailAddress(contact.email.trim())) {
      return { field: 'email', contactIndex: index, message: `Enter a valid email address for parent or guardian ${index + 1}.` };
    }
  }
  return null;
}

/** Message-only adapter for the existing form submission API. */
export function parentContactIssue(contacts: readonly ParentContact[]): string | null {
  return validateParentContacts(contacts)?.message ?? null;
}

export function cleanParentContacts(contacts: readonly ParentContact[]): ParentContact[] {
  return contacts.map(({ phone, email }) => ({ phone: phone.trim(), email: email.trim() }));
}
