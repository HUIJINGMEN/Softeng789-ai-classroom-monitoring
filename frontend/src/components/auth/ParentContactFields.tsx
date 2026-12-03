import { IconChevronDown, IconPlus } from '../icons';
import { MAX_PARENT_CONTACTS, validateParentContacts, type ParentContactDraft } from './studentRegistrationModel';
import { Input } from './untitled-ui/Input';
import { Button } from './untitled-ui/Button';

interface Props {
  readonly contacts: readonly ParentContactDraft[];
  readonly onChange: (contacts: ParentContactDraft[]) => void;
  readonly disabled: boolean;
  readonly showErrors?: boolean;
  /** The contact to draw attention to: newly added (focused) or the first invalid one. */
  readonly activeContactId?: string;
  readonly onActiveContactChange: (id: string) => void;
}

/** One editable contact at a time keeps every registration step within a stable page height. */
export default function ParentContactFields({ contacts, onChange, disabled, activeContactId, onActiveContactChange, showErrors = false }: Props) {
  const activeIndex = Math.max(0, contacts.findIndex(contact => contact.id === activeContactId));
  const activeContact = contacts[activeIndex];
  const issue = showErrors && activeContact ? validateParentContacts([activeContact]) : null;
  function update(id: string, field: 'phone' | 'email', value: string) {
    onChange(contacts.map(contact => contact.id === id ? { ...contact, [field]: value } : contact));
  }
  function addContact() {
    if (contacts.length >= MAX_PARENT_CONTACTS) return;
    const added = { id: crypto.randomUUID(), phone: '', email: '' };
    onChange([...contacts, added]);
    onActiveContactChange(added.id);
  }
  function removeContact(id: string) {
    if (contacts.length <= 1) return;
    const index = contacts.findIndex(contact => contact.id === id);
    const remaining = contacts.filter(contact => contact.id !== id);
    onChange(remaining);
    onActiveContactChange(remaining[Math.min(index, remaining.length - 1)].id);
  }
  return <fieldset className="registration-parents" disabled={disabled}>
    <legend className="sr-only">Parent or guardian contacts</legend>
    {contacts.length > 1 && <div className="registration-parents__toolbar">
      <div className="registration-parents__picker">
        <select value={activeContact?.id} onChange={event => onActiveContactChange(event.target.value)}
          disabled={disabled}
          aria-label="Select parent or guardian">
          {contacts.map((contact, index) => <option value={contact.id} key={contact.id}>Parent or guardian {index + 1}</option>)}
        </select>
        <IconChevronDown />
      </div>
      {activeContact && <Button color="link-gray" className="registration-parent__remove" isDisabled={disabled}
        aria-label={`Remove parent or guardian ${activeIndex + 1}`}
        onPress={() => removeContact(activeContact.id)}>Remove</Button>}
    </div>}
    <ol className="registration-parents__list">
      {activeContact && <li className="registration-parent" key={activeContact.id}>
        <div className="registration-pair">
          <Input label="Phone number" name={`parent-${activeContact.id}-phone`} type="tel" inputMode="tel" autoComplete={`section-parent-${activeContact.id} tel`}
              autoFocus={contacts.length > 1 && activeContact.id === activeContactId && !activeContact.phone && !activeContact.email}
              value={activeContact.phone} onChange={value => update(activeContact.id, 'phone', value)}
              placeholder="+64 21 123 4567" maxLength={32} isRequired isDisabled={disabled}
              error={issue?.field === 'phone' ? 'Enter a phone number with 7–15 digits.' : undefined} />
          <Input label="Email" name={`parent-${activeContact.id}-email`} type="email" autoComplete={`section-parent-${activeContact.id} email`}
              value={activeContact.email} onChange={value => update(activeContact.id, 'email', value)}
              placeholder="parent@example.com" maxLength={254} isRequired isDisabled={disabled}
              error={issue?.field === 'email' ? 'Enter a valid email address.' : undefined} />
        </div>
      </li>}
    </ol>
    <Button color="link-gray" className="registration-parents__add" isDisabled={disabled || contacts.length >= MAX_PARENT_CONTACTS}
      onPress={addContact}>
      <IconPlus /><span>Add another parent or guardian</span>
    </Button>
  </fieldset>;
}
