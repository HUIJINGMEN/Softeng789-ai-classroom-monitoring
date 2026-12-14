import { IconChevronDown, IconPlus } from '../icons';
import {
  GUARDIAN_FIELDS, MAX_GUARDIANS, emptyGuardian, guardianIssues, guardianLabel, type GuardianDraft, type GuardianField,
} from '../../features/student-signup';
import { Input } from './untitled-ui/Input';
import { Button } from './untitled-ui/Button';

interface Props {
  readonly guardians: readonly GuardianDraft[];
  readonly onChange: (guardians: GuardianDraft[]) => void;
  readonly disabled: boolean;
  readonly showErrors?: boolean;
  /** The student's login and contact emails; a guardian email must differ from both. */
  readonly studentEmails?: readonly string[];
  /** The guardian to draw attention to: newly added (focused) or the first invalid one. */
  readonly activeGuardianId?: string;
  readonly onActiveGuardianChange: (id: string) => void;
}

const PLACEHOLDERS: Partial<Record<GuardianField, string>> = {
  relationship: 'Mother, father, carer…', email: 'parent@example.com', phone: '+64 21 123 4567',
};
/** The student fills this form in, so it speaks to them; the shared wording is for staff. */
const LABELS: Partial<Record<GuardianField, string>> = { relationship: 'Relationship to you' };
const FIELD_ERRORS: Partial<Record<GuardianField, string>> = {
  name: 'Enter their full name.', relationship: 'Enter their relationship to you.', phone: 'Enter a valid phone number (7–15 digits).',
};
const FIELD_ROWS = [GUARDIAN_FIELDS.slice(0, 2), GUARDIAN_FIELDS.slice(2)];

/**
 * One guardian at a time keeps every registration step within a stable page height.
 * The main guardian is always present; "Add guardian" adds up to two more, which can be removed.
 */
export default function GuardianFields({
  guardians, onChange, disabled, studentEmails = [], activeGuardianId, onActiveGuardianChange, showErrors = false,
}: Props) {
  const activeIndex = Math.max(0, guardians.findIndex(guardian => guardian.id === activeGuardianId));
  const active = guardians[activeIndex];
  const issues = showErrors && active ? guardianIssues(active, activeIndex, studentEmails) : [];
  const errorFor = (field: GuardianField) => {
    const issue = issues.find(item => item.field === field);
    return issue && (FIELD_ERRORS[field] ?? issue.message);
  };
  const justAdded = activeIndex > 0 && !!active && !active.name && !active.email;
  function update(field: GuardianField, value: string) {
    onChange(guardians.map(guardian => guardian.id === active?.id ? { ...guardian, [field]: value } : guardian));
  }
  function addGuardian() {
    if (guardians.length >= MAX_GUARDIANS) return;
    const added = emptyGuardian();
    onChange([...guardians, added]);
    onActiveGuardianChange(added.id);
  }
  function removeActive() {
    if (activeIndex === 0 || !active) return;
    const remaining = guardians.filter(guardian => guardian.id !== active.id);
    onChange(remaining);
    onActiveGuardianChange(remaining[Math.min(activeIndex, remaining.length - 1)].id);
  }
  return <fieldset className="registration-parents" disabled={disabled}>
    <legend className="sr-only">Parents or guardians</legend>
    <div className="registration-parents__toolbar">
      {guardians.length > 1 ? <div className="registration-parents__picker">
        <select value={active?.id} onChange={event => onActiveGuardianChange(event.target.value)} disabled={disabled}
          aria-label="Select parent or guardian">
          {guardians.map((guardian, index) => <option value={guardian.id} key={guardian.id}>{guardianLabel(index)}</option>)}
        </select>
        <IconChevronDown />
      </div> : <span className="registration-parents__current">{guardianLabel(0)}</span>}
      {activeIndex > 0 && <Button color="link-gray" className="registration-parent__remove" isDisabled={disabled}
        aria-label={`Remove ${guardianLabel(activeIndex).toLowerCase()}`} onPress={removeActive}>Remove</Button>}
    </div>
    <ol className="registration-parents__list">
      {active && <li className="registration-parent" key={active.id}>
        {FIELD_ROWS.map(row => <div className="registration-pair" key={row[0].key}>
          {row.map(field => <Input key={field.key} label={LABELS[field.key] ?? field.label} name={`guardian-${active.id}-${field.key}`}
            type={field.type} inputMode={field.type === 'tel' ? 'tel' : undefined}
            autoComplete={`section-guardian-${active.id} ${field.autoComplete}`}
            autoFocus={justAdded && field.key === 'name'} value={active[field.key]} onChange={value => update(field.key, value)}
            placeholder={PLACEHOLDERS[field.key]} maxLength={field.maxLength} isRequired isDisabled={disabled}
            error={errorFor(field.key)} />)}
        </div>)}
      </li>}
    </ol>
    <Button color="link-gray" className="registration-parents__add" isDisabled={disabled || guardians.length >= MAX_GUARDIANS}
      onPress={addGuardian}>
      <IconPlus /><span>Add guardian</span>
    </Button>
  </fieldset>;
}
