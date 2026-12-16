import { isEmailAddress } from '../../lib/emailAddress';
import { formatIsoDateInAuckland } from '../../lib/sessionTime';
import type { GuardianInput, StudentProfileInput } from '../../types';

/** One main guardian plus up to two more. */
export const MAX_GUARDIANS = 3;

/**
 * The contact notice covers the guardians' names, relationships and the main guardian's verification.
 * Students accept it at signup and again when they add a guardian or change a guardian's email.
 */
export const CONTACT_POLICY_VERSION = 'registration-guardian-contact-v1';

export interface GuardianDraft extends GuardianInput {
  /** Local key for the editor only; never sent to the server. */
  readonly id: string;
}

/** Editable profile text. Empty strings stand for "not given". */
export interface ProfileDraft {
  readonly dateOfBirth: string;
  readonly schoolName: string;
  readonly phone: string;
  readonly contactEmail: string;
  readonly address: string;
  readonly guardians: readonly GuardianDraft[];
}

export type ProfileField = 'dateOfBirth' | 'schoolName' | 'phone' | 'contactEmail' | 'address';
export type GuardianField = keyof GuardianInput;

export interface FieldSpec<Key extends string> {
  readonly key: Key;
  readonly label: string;
  readonly type: 'text' | 'email' | 'tel' | 'date';
  readonly maxLength?: number;
  readonly autoComplete: string;
}

/** Date of birth comes first: it decides whether guardian checks apply and whether face photos are offered. */
export const PROFILE_FIELDS: readonly FieldSpec<ProfileField>[] = [
  { key: 'dateOfBirth', label: 'Date of birth', type: 'date', autoComplete: 'bday' },
  { key: 'schoolName', label: 'School (optional)', type: 'text', maxLength: 160, autoComplete: 'organization' },
  { key: 'phone', label: 'Phone (optional)', type: 'tel', maxLength: 40, autoComplete: 'tel' },
  { key: 'contactEmail', label: 'Contact email (optional)', type: 'email', maxLength: 255, autoComplete: 'email' },
  { key: 'address', label: 'Address (optional)', type: 'text', maxLength: 500, autoComplete: 'street-address' },
];

export const GUARDIAN_FIELDS: readonly FieldSpec<GuardianField>[] = [
  { key: 'name', label: 'Full name', type: 'text', maxLength: 160, autoComplete: 'name' },
  { key: 'relationship', label: 'Relationship to student', type: 'text', maxLength: 80, autoComplete: 'off' },
  { key: 'email', label: 'Email', type: 'email', maxLength: 254, autoComplete: 'email' },
  { key: 'phone', label: 'Phone number', type: 'tel', maxLength: 32, autoComplete: 'tel' },
];

let guardianKey = 0;
export function emptyGuardian(): GuardianDraft {
  guardianKey += 1;
  return { id: `guardian-${guardianKey}`, name: '', relationship: '', email: '', phone: '' };
}

export function emptyProfileDraft(): ProfileDraft {
  return { dateOfBirth: '', schoolName: '', phone: '', contactEmail: '', address: '', guardians: [emptyGuardian()] };
}

export const ISSUED_ON_APPROVAL = 'Issued on approval';

/** A self-registered student has no Student ID until an administrator approves the account. */
export function studentIdLabel(studentNumber: string | null | undefined): string {
  return studentNumber?.trim() || ISSUED_ON_APPROVAL;
}

export function guardianLabel(index: number): string {
  return index === 0 ? 'Main guardian' : `Guardian ${index + 1}`;
}

/** Today's date in Auckland, the date the server uses for age checks. */
export function schoolDate(now = new Date()): string {
  return formatIsoDateInAuckland(now);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Under 18 on `today`. Matches LocalDate.plusYears: a leap-day birthday turns 18 on February 28. */
export function isMinor(dateOfBirth: string | null | undefined, today = schoolDate()): boolean {
  if (!dateOfBirth || !validDate(dateOfBirth)) return false;
  const [year, month, day] = dateOfBirth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year + 18, month, 0)).getUTCDate();
  const anniversary = `${year + 18}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
  return today < anniversary;
}

/** The upstream registration phone rule: digits with common separators, 7 to 15 digits. */
export function isPhoneNumber(value: string): boolean {
  const digits = value.replace(/\D/g, '').length;
  return /^\+?[0-9 ().-]+$/.test(value) && value.length <= 32 && digits >= 7 && digits <= 15;
}

export interface ProfileIssue {
  readonly field: ProfileField | GuardianField | 'guardians';
  readonly guardianIndex?: number;
  readonly message: string;
}

/** Field identity is independent of the wording, so forms can mark the exact control. */
export function profileDetailsIssue(profile: ProfileDraft, requireBirth = true, today = schoolDate()): ProfileIssue | null {
  const birth = profile.dateOfBirth.trim();
  if (!birth && requireBirth) return { field: 'dateOfBirth', message: 'Enter your date of birth.' };
  if (birth && (!validDate(birth) || birth >= today)) return { field: 'dateOfBirth', message: 'Enter a valid date of birth in the past.' };
  const contactEmail = profile.contactEmail.trim();
  if (contactEmail && !isEmailAddress(contactEmail)) return { field: 'contactEmail', message: 'Enter a valid contact email address.' };
  return null;
}

/** Every problem with one guardian, in field order. `studentEmails` are the login and contact emails a guardian email must differ from. */
export function guardianIssues(guardian: GuardianInput, index: number, studentEmails: readonly string[] = []): ProfileIssue[] {
  const who = index === 0 ? 'the main guardian' : `guardian ${index + 1}`;
  const email = guardian.email.trim().toLowerCase();
  const issues: ProfileIssue[] = [];
  const add = (field: GuardianField, message: string) => issues.push({ field, guardianIndex: index, message });
  if (!guardian.name.trim()) add('name', `Enter a name for ${who}.`);
  if (!guardian.relationship.trim()) add('relationship', `Enter the relationship to the student for ${who}.`);
  if (!isEmailAddress(email)) add('email', `Enter a valid email address for ${who}.`);
  else if (studentEmails.some(value => value.trim().toLowerCase() === email))
    add('email', `Use a different email for ${who}. It must differ from the student’s login and contact emails.`);
  if (!isPhoneNumber(guardian.phone.trim())) add('phone', `Enter a valid phone number for ${who} (7–15 digits).`);
  return issues;
}

export function guardianIssue(guardian: GuardianInput, index: number, studentEmails: readonly string[] = []): ProfileIssue | null {
  return guardianIssues(guardian, index, studentEmails)[0] ?? null;
}

export function guardiansIssue(guardians: readonly GuardianInput[], studentEmails: readonly string[] = []): ProfileIssue | null {
  if (guardians.length === 0) return { field: 'guardians', message: 'Add a main parent or guardian.' };
  if (guardians.length > MAX_GUARDIANS) return { field: 'guardians', message: 'Add up to three parents or guardians.' };
  for (const [index, guardian] of guardians.entries()) {
    const issue = guardianIssue(guardian, index, studentEmails);
    if (issue) return issue;
  }
  return null;
}

/** The emails a guardian email must differ from: the login email and any contact email. */
export function studentEmails(loginEmail: string, profile: Pick<ProfileDraft, 'contactEmail'>): string[] {
  return [loginEmail, profile.contactEmail].filter(value => value.trim());
}

export function profileIssue(profile: ProfileDraft, { requireBirth = true, loginEmail = '', today = schoolDate() } = {}): string {
  const issue = profileDetailsIssue(profile, requireBirth, today) ?? guardiansIssue(profile.guardians, studentEmails(loginEmail, profile));
  return issue?.message ?? '';
}

const optional = (value: string) => value.trim() || null;

/** Guardians as the server receives them: trimmed, in position order, without editor keys. */
export function guardianPayload(guardians: readonly GuardianInput[]): GuardianInput[] {
  return guardians.map(({ name, relationship, email, phone }) => ({
    name: name.trim(), relationship: relationship.trim(), email: email.trim(), phone: phone.trim(),
  }));
}

/** The only shape sent to the server: trimmed text, blanks as null, guardians in position order without local keys. */
export function profilePayload(profile: ProfileDraft): StudentProfileInput {
  return {
    dateOfBirth: optional(profile.dateOfBirth),
    schoolName: optional(profile.schoolName),
    address: optional(profile.address),
    phone: optional(profile.phone),
    contactEmail: optional(profile.contactEmail),
    guardians: guardianPayload(profile.guardians),
  };
}

/** A saved guardian in position order (the main guardian first); emails compare ignoring case and spaces. */
export interface SavedGuardian {
  readonly name: string | null;
  readonly relationship: string | null;
  readonly email: string;
}

const emailKey = (email: string) => email.trim().toLowerCase();
const sameEmail = (left: string, right: string) => emailKey(left) === emailKey(right);

/**
 * Mirrors the server: the contact policy is needed again for a new main guardian or a new main email, and for any
 * other guardian whose email is not one of the saved other emails. Removing or moving guardians 2-3 needs nothing.
 * Each saved email matches once, so guardians who share an email are counted separately.
 */
export function contactPolicyNeeded(saved: readonly SavedGuardian[], guardians: readonly GuardianInput[]): boolean {
  const [main, ...others] = saved;
  const [nextMain, ...nextOthers] = guardians;
  if (!nextMain) return false;
  if (!main || !sameEmail(main.email, nextMain.email)) return true;
  const unmatched = others.map(guardian => emailKey(guardian.email));
  return nextOthers.some(guardian => {
    const index = unmatched.indexOf(emailKey(guardian.email));
    if (index < 0) return true;
    unmatched.splice(index, 1);
    return false;
  });
}

/** What saving clears for the main guardian. */
export type MainGuardianReset = 'none' | 'relationship' | 'all';

/**
 * A new email clears the email check, signup permission and relationship confirmation. A changed recorded name or
 * relationship clears only the school's relationship confirmation. A phone change or a filled blank clears nothing.
 */
export function mainGuardianReset(saved: SavedGuardian | undefined, next: GuardianInput | undefined): MainGuardianReset {
  if (!saved || !next) return 'none';
  if (!sameEmail(saved.email, next.email)) return 'all';
  const changed = (recorded: string | null, value: string) => !!recorded?.trim() && recorded.trim() !== value.trim();
  return changed(saved.name, next.name) || changed(saved.relationship, next.relationship) ? 'relationship' : 'none';
}
