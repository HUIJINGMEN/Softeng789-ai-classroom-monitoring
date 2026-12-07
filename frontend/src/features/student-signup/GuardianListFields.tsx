import { GUARDIAN_FIELDS, MAX_GUARDIANS, emptyGuardian, guardianLabel, type GuardianDraft, type GuardianField } from './profileFormModel';
import './self-profile.css';

interface Props {
  readonly guardians: readonly GuardianDraft[];
  readonly onChange: (guardians: GuardianDraft[]) => void;
  /** Pending students edit freely; approved students may only fill a missing name or relationship. */
  readonly canEdit: (guardian: GuardianDraft, field: GuardianField) => boolean;
  readonly canAddOrRemove: boolean;
  readonly needsCompletion: (guardian: GuardianDraft) => boolean;
}

/** Every guardian at once, main guardian first; only guardians 2 and 3 can be removed. */
export default function GuardianListFields({ guardians, onChange, canEdit, canAddOrRemove, needsCompletion }: Props) {
  const update = (id: string, field: GuardianField, value: string) =>
    onChange(guardians.map(guardian => guardian.id === id ? { ...guardian, [field]: value } : guardian));
  return <fieldset className="signup-guardians">
    <legend>Parents or guardians</legend>
    <ol className="signup-guardians__list">
      {guardians.map((guardian, index) => <li key={guardian.id} className="signup-guardian">
        <div className="signup-guardian__head">
          <strong>{guardianLabel(index)}</strong>
          {canAddOrRemove && index > 0 && <button type="button" className="btn btn--quiet btn--sm"
            aria-label={`Remove ${guardianLabel(index).toLowerCase()}`}
            onClick={() => onChange(guardians.filter(item => item.id !== guardian.id))}>Remove</button>}
        </div>
        {needsCompletion(guardian) && <p className="signup-guardian__prompt">Add this guardian’s name and relationship to the student.</p>}
        <div className="self-profile-grid">
          {GUARDIAN_FIELDS.map(field => <label key={field.key} className="field">
            {field.label}
            <input type={field.type} maxLength={field.maxLength} required value={guardian[field.key]}
              autoComplete={`section-guardian-${index + 1} ${field.autoComplete}`} readOnly={!canEdit(guardian, field.key)}
              onChange={event => update(guardian.id, field.key, event.target.value)} />
          </label>)}
        </div>
      </li>)}
    </ol>
    {canAddOrRemove && <button type="button" className="btn btn--sm" disabled={guardians.length >= MAX_GUARDIANS}
      onClick={() => onChange([...guardians, emptyGuardian()])}>Add guardian</button>}
  </fieldset>;
}
