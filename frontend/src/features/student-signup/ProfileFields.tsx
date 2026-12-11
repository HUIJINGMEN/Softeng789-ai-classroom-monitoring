import { PROFILE_FIELDS, type ProfileDraft, type ProfileField } from './profileFormModel';
import './self-profile.css';

interface Props {
  readonly value: ProfileDraft;
  readonly onChange: (value: ProfileDraft) => void;
  /** A date of birth already on record is corrected by the school, not by the student. */
  readonly birthLocked?: boolean;
  readonly requireBirth?: boolean;
}

/** The student's own details in the light workspace; signup uses the same field list in the auth card. */
export default function ProfileFields({ value, onChange, birthLocked = false, requireBirth = true }: Props) {
  const change = (key: ProfileField, text: string) => onChange({ ...value, [key]: text });
  return <fieldset className="signup-profile-fields">
    <legend>Your details</legend>
    <div className="self-profile-grid">
      {PROFILE_FIELDS.map(field => {
        const birth = field.key === 'dateOfBirth';
        return <label key={field.key} className={`field${field.key === 'address' ? ' self-profile-grid__wide' : ''}`}>
          {field.label}
          <input type={field.type} maxLength={field.maxLength} autoComplete={field.autoComplete} value={value[field.key]}
            required={birth && requireBirth} readOnly={birth && birthLocked}
            onChange={event => change(field.key, event.target.value)} />
        </label>;
      })}
    </div>
    {birthLocked && <p className="self-profile-note">Contact the school to correct your name or date of birth.</p>}
  </fieldset>;
}
