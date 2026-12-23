import { PROFILE_FIELDS, type ProfileDraft, type ProfileField, type ProfileIssue } from '../../features/student-signup';
import { Input } from './untitled-ui/Input';

interface Props {
  readonly profile: ProfileDraft;
  readonly onChange: (profile: ProfileDraft) => void;
  readonly disabled: boolean;
  /** The first problem in these fields, shown only where `showIssue` allows it. */
  readonly issue: ProfileIssue | null;
  readonly showIssue: (field: ProfileField) => boolean;
  readonly onBlur: (field: ProfileField) => void;
}

const HINTS: Partial<Record<ProfileField, string>> = {
  dateOfBirth: 'Students under 18 need a parent or guardian’s permission. Face attendance also needs the guardian’s separate consent.',
  contactEmail: 'Only if it’s different from your sign-in email.',
};
const LABELS: Partial<Record<ProfileField, string>> = { contactEmail: 'Other contact email (optional)' };
const PLACEHOLDERS: Partial<Record<ProfileField, string>> = {
  phone: '+64 21 123 4567', contactEmail: 'you@example.com',
};

/** The "About you" step: date of birth first, then the optional school, phone, contact email and address. */
export default function RegistrationAboutYou({ profile, onChange, disabled, issue, showIssue, onBlur }: Props) {
  return <div className="registration-about">
    {PROFILE_FIELDS.map(field => <Input key={field.key} label={LABELS[field.key] ?? field.label} name={field.key} type={field.type}
      className={field.key === 'address' ? 'registration-about__wide' : undefined}
      inputMode={field.type === 'tel' ? 'tel' : undefined} autoComplete={field.autoComplete} maxLength={field.maxLength}
      value={profile[field.key]} onChange={value => onChange({ ...profile, [field.key]: value })}
      isRequired={field.key === 'dateOfBirth'} isDisabled={disabled} placeholder={PLACEHOLDERS[field.key]}
      hint={HINTS[field.key]} onBlur={() => onBlur(field.key)}
      error={issue?.field === field.key && showIssue(field.key) ? issue.message : undefined} />)}
  </div>;
}
