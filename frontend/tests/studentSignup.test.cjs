const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const vm = require('node:vm');
const path = require('node:path');
const fs = require('node:fs');

function load(file, mocks = {}) {
  const code = buildSync({ entryPoints: [path.join(__dirname, '../src/features/student-signup', file)], bundle: true,
    platform: 'node', format: 'cjs', write: false, external: Object.keys(mocks), loader: { '.css': 'empty' } }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: name => mocks[name] ?? require(name), Intl, Date });
  return module.exports;
}
// Values built inside the VM context have their own prototypes; compare them as plain JSON.
const plain = value => JSON.parse(JSON.stringify(value));
function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  return [element, ...[element.props?.children].flat(Infinity).flatMap(nodes)];
}
const text = view => JSON.stringify(view);
const jsx = require('react/jsx-runtime');

const model = load('profileFormModel.ts');
const api = load('profileApi.ts', { '../../lib/apiClient': { request() { throw Error('Unexpected API call'); } } });
const consent = load('signupConsentModel.ts');
const TODAY = '2026-12-08';

const guardian = (overrides = {}) => ({
  id: 'g1', name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567', ...overrides,
});
const draft = (overrides = {}) => ({
  dateOfBirth: '2000-01-01', schoolName: '', phone: '', contactEmail: '', address: '', guardians: [guardian()], ...overrides,
});
const verifiedMain = {
  position: 1, name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567',
  needsCompletion: false, emailVerifiedAt: 'now', signupConsentedAt: 'now', relationshipConfirmedAt: 'now', revision: 'rev-1',
};
const migrated = {
  position: 2, name: null, relationship: 'Aunt', email: 'aunt@example.test', phone: '021 222 3333',
  needsCompletion: true, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null, revision: null,
};
const selfProfile = (overrides = {}) => ({
  id: 'student-1', studentNumber: null, name: 'Sam Student', loginEmail: 'sam@example.test', dateOfBirth: '2012-05-01',
  schoolName: null, address: null, phone: null, contactEmail: null, version: 3, signupChecksRequired: true,
  emailVerifiedAt: null, guardians: [verifiedMain], ...overrides,
});

test('age policy uses Auckland dates and handles exact birthdays and leap-day anniversaries', () => {
  assert.equal(model.schoolDate(new Date('2026-11-18T12:00:00Z')), '2026-11-19');
  assert.equal(model.isMinor('2008-11-19', '2026-11-18'), true);
  assert.equal(model.isMinor('2008-11-19', '2026-11-19'), false);
  assert.equal(model.isMinor('2008-02-29', '2026-02-27'), true);
  assert.equal(model.isMinor('2008-02-29', '2026-02-28'), false);
  assert.equal(model.isMinor('', TODAY), false);
});

test('signup requires a past date of birth while legacy profiles may keep it blank', () => {
  const missing = model.profileDetailsIssue(draft({ dateOfBirth: '' }), true, TODAY);
  assert.equal(missing.field, 'dateOfBirth');
  assert.match(missing.message, /date of birth/);
  assert.equal(model.profileDetailsIssue(draft({ dateOfBirth: '' }), false, TODAY), null);
  for (const birth of ['2020-02-30', 'not-a-date', '2999-01-01', TODAY])
    assert.match(model.profileDetailsIssue(draft({ dateOfBirth: birth }), true, TODAY).message, /valid date of birth/);
  assert.equal(model.profileDetailsIssue(draft({ contactEmail: 'not-an-email' }), true, TODAY).field, 'contactEmail');
  assert.equal(model.profileDetailsIssue(draft(), true, TODAY), null);
});

test('a main guardian is required, at most three are allowed and the issue names the exact guardian and field', () => {
  assert.equal(model.guardiansIssue([]).field, 'guardians');
  assert.match(model.guardiansIssue(Array.from({ length: 4 }, () => guardian())).message, /up to three/);
  assert.equal(model.guardiansIssue([guardian(), guardian({ email: 'b@example.test' }), guardian({ email: 'c@example.test' })]), null);
  for (const field of ['name', 'relationship', 'email', 'phone']) {
    const issue = model.guardiansIssue([guardian({ [field]: ' ' })]);
    assert.equal(issue.field, field);
    assert.equal(issue.guardianIndex, 0);
    assert.match(issue.message, /the main guardian/);
  }
  const second = model.guardiansIssue([guardian(), guardian({ phone: '12345' })]);
  assert.deepEqual([second.field, second.guardianIndex], ['phone', 1]);
  assert.match(second.message, /guardian 2/);
  assert.equal(model.isPhoneNumber('+64 (21) 123-4567'), true);
  assert.equal(model.isPhoneNumber('1234567890123456'), false);
  assert.equal(model.guardianLabel(0), 'Main guardian');
  assert.equal(model.guardianLabel(2), 'Guardian 3');
});

test('a guardian email must differ from the student login and contact emails, ignoring case and spaces', () => {
  const issue = model.guardianIssue(guardian(), 0, [' PARENT@EXAMPLE.TEST ']);
  assert.equal(issue.field, 'email');
  assert.match(issue.message, /must differ/);
  assert.deepEqual(plain(model.studentEmails('sam@example.test', { contactEmail: ' ' })), ['sam@example.test']);
  assert.match(model.profileIssue(draft({ contactEmail: 'parent@example.test' }), { loginEmail: 'sam@example.test', today: TODAY }), /must differ/);
  assert.equal(model.profileIssue(draft(), { loginEmail: 'sam@example.test', today: TODAY }), '');
});

test('the profile payload trims values, sends blanks as null and never sends editor keys', () => {
  const payload = plain(model.profilePayload(draft({
    schoolName: '  ', address: ' 1 Queen St ', guardians: [guardian({ name: ' Pat ' }), guardian({ id: 'g2', email: ' two@example.test ' })],
  })));
  assert.deepEqual(payload, {
    dateOfBirth: '2000-01-01', schoolName: null, address: '1 Queen St', phone: null, contactEmail: null,
    guardians: [
      { name: 'Pat', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567' },
      { name: 'Pat Parent', relationship: 'Mother', email: 'two@example.test', phone: '021 123 4567' },
    ],
  });
  assert.equal(model.studentIdLabel(null), 'Issued on approval');
  assert.equal(model.studentIdLabel('261208001'), '261208001');
});

test('saved profiles become drafts in position order without verification state, and position 1 is the main guardian', () => {
  const profile = selfProfile({ guardians: [migrated, verifiedMain] });
  const value = plain(api.profileDraft(profile));
  assert.deepEqual(value.guardians.map(item => [item.id, item.name, item.relationship]),
    [['saved-1', 'Pat Parent', 'Mother'], ['saved-2', '', 'Aunt']]);
  assert.deepEqual(Object.keys(value.guardians[0]).sort(), ['email', 'id', 'name', 'phone', 'relationship']);
  assert.equal(api.mainGuardian(profile).position, 1);
  assert.equal(api.mainGuardian(selfProfile({ guardians: [] })), null);
});

test('profile, verification and guardian-confirmation requests use the contract shapes', async () => {
  const calls = [];
  const client = load('profileApi.ts', { '../../lib/apiClient': { request: async (url, options) => calls.push({ url, options }) } });
  await client.saveSelfProfile(7, draft());
  await client.requestContactVerification('GUARDIAN_VERIFICATION');
  await client.getSignupReview('student/1');
  await client.confirmGuardianRelationship('student/1', 'rev-1', 'IN_PERSON');
  assert.equal(calls[0].url, '/api/auth/signup/profile');
  assert.equal(calls[0].options.method, 'PUT');
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(Object.keys(body).sort(), ['profile', 'version']);
  assert.equal(body.version, 7);
  assert.deepEqual(Object.keys(body.profile.guardians[0]).sort(), ['email', 'name', 'phone', 'relationship']);
  assert.equal(calls[1].url, '/api/auth/signup/verification');
  assert.deepEqual(JSON.parse(calls[1].options.body), { purpose: 'GUARDIAN_VERIFICATION' });
  assert.equal(calls[2].url, '/api/students/student%2F1/signup-profile');
  assert.equal(calls[3].url, '/api/students/student%2F1/guardian-confirmation');
  assert.deepEqual(JSON.parse(calls[3].options.body), { revision: 'rev-1', method: 'IN_PERSON', relationshipConfirmed: true });
});

function guardianVisit(details, options = { termsVersion: 'terms-v1', privacyVersion: 'privacy-v1' }) {
  const state = []; let cursor = 0; const sent = []; let finish;
  const react = { ...require('react'),
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = initial;
      return [state[index], next => { state[index] = next; }]; },
    useRef(initial) { const index = cursor++; return state[index] ??= { current: initial }; },
  };
  const component = load('../account-access/ContactVerification.tsx', {
    react, 'react/jsx-runtime': jsx,
    '../../lib/apiClient': { apiMessage: error => error.message },
    '../legal-notices': { PolicyDialog: 'PolicyDialog', faceProvider: () => 'local', faceProviderFromNotice: () => 'local' },
    '../student-signup': { policyVersions: consent.policyVersions },
    './api': { confirmContact: async (...args) => { sent.push(args); return new Promise(resolve => { finish = resolve; }); } },
  }).default;
  const render = () => { cursor = 0; return component({ token: 'private-proof', details, options }); };
  const tick = (index, view = render()) => nodes(view).filter(node => node.type === 'input')[index].props.onChange({ target: { checked: true } });
  return { render, sent, tick, finish: () => finish() };
}
const guardianLink = { purpose: 'GUARDIAN_VERIFICATION', role: 'STUDENT', email: null, studentName: 'Sample Student' };
const submitButton = view => nodes(view).find(node => node.type === 'button' && node.props.type === 'submit');

test('the guardian visit never confirms on inspection and needs attestation, permission and both policies', async () => {
  const visit = guardianVisit(guardianLink);
  let view = visit.render();
  assert.equal(visit.sent.length, 0);
  assert.equal(text(view).includes('private-proof'), false);
  assert.ok(text(view).includes('main parent or legal guardian'));
  assert.equal(submitButton(view).props.disabled, true);
  for (const index of [0, 1]) visit.tick(index);
  await visit.render().props.onSubmit({ preventDefault() {} });
  assert.equal(visit.sent.length, 0, 'policies are still unaccepted');
  visit.tick(2);
  assert.equal(submitButton(visit.render()).props.disabled, false);
  const submitted = visit.render().props.onSubmit({ preventDefault() {} });
  await visit.render().props.onSubmit({ preventDefault() {} });
  assert.equal(visit.sent.length, 1, 'a second submit while the first is pending sends nothing');
  assert.deepEqual(plain(visit.sent[0]), ['private-proof', true, 'guardian-signup-v1',
    { guardianAttested: true, termsVersion: 'terms-v1', privacyVersion: 'privacy-v1' }]);
  visit.finish(); await submitted;
  assert.ok(nodes(visit.render()).some(node => node.props?.role === 'status'));
});

test('without the current terms versions the guardian cannot accept or confirm', () => {
  const visit = guardianVisit(guardianLink, null);
  const view = visit.render();
  assert.equal(nodes(view).filter(node => node.type === 'input')[2].props.disabled, true);
  assert.equal(nodes(view).find(node => 'missing' in (node.props ?? {})).props.missing, true, 'the page says the terms are missing');
  assert.equal(submitButton(view).props.disabled, true);
});

test('a face offer needs an explicit choice; declining still confirms the signup, consenting names the notice', async () => {
  const offered = { ...guardianLink, faceConsentOffered: true, guardianFaceNoticeVersion: 'guardian-face-local-v1' };
  for (const [choice, expected] of [[3, { faceConsent: true, faceNoticeVersion: 'guardian-face-local-v1' }], [4, { faceConsent: false }]]) {
    const visit = guardianVisit(offered);
    for (const index of [0, 1, 2]) visit.tick(index);
    assert.equal(submitButton(visit.render()).props.disabled, true, 'no face choice yet');
    nodes(visit.render()).filter(node => node.type === 'input')[choice].props.onChange();
    const submitted = visit.render().props.onSubmit({ preventDefault() {} });
    assert.deepEqual(plain(visit.sent[0][3]), { guardianAttested: true, termsVersion: 'terms-v1', privacyVersion: 'privacy-v1', ...expected });
    visit.finish(); await submitted;
    assert.ok(text(visit.render()).includes(choice === 3 ? 'face-data consent were recorded' : 'Your confirmation was recorded'));
  }
});

test('the queue trusts only the server guardian summary; missing or unknown steps fail closed', () => {
  assert.equal(consent.guardianCheckStatus(undefined).ready, false);
  assert.match(consent.guardianCheckStatus(undefined).label, /unavailable/);
  assert.equal(consent.guardianCheckStatus({ required: false, currentStep: 'READY' }).ready, true);
  for (const [step, label] of [['DETAILS_REQUIRED', /details required/], ['EMAIL_PENDING', /email verification pending/],
    ['SIGNUP_PERMISSION_PENDING', /signup permission pending/]]) {
    const status = consent.guardianCheckStatus({ required: true, currentStep: step });
    assert.equal(status.ready, false);
    assert.match(status.label, label);
  }
  assert.equal(consent.guardianCheckStatus({ required: true, currentStep: 'READY' }).ready, true);
  assert.equal(consent.guardianCheckStatus({ required: true, currentStep: 'SOMETHING_NEW' }).ready, false);
});

test('guardian status fails closed unless required is a boolean and the step is a known contract value', () => {
  const inconsistent = [
    { required: false, currentStep: 'DETAILS_REQUIRED' }, { required: false, currentStep: 'EMAIL_PENDING' },
    { required: false, currentStep: 'SOMETHING_NEW' }, { required: false }, { currentStep: 'READY' },
    { required: 'false', currentStep: 'READY' }, { required: null, currentStep: 'READY' }, { required: 0, currentStep: 'READY' },
    { required: true, currentStep: 'toString' }, { required: false, currentStep: 'constructor' }, { required: true, currentStep: 7 },
  ];
  for (const check of inconsistent) {
    const status = consent.guardianCheckStatus(check);
    assert.equal(status.ready, false, JSON.stringify(check));
    assert.match(status.label, /unavailable/, JSON.stringify(check));
    const readiness = consent.approvalReadiness({ attendanceMode: 'MANUAL', faceSetup: 'NONE', guardianCheck: check });
    assert.equal(readiness.ready, false, 'approval stays blocked for ' + JSON.stringify(check));
  }
});

test('photos never block approval, but an unknown face setup or guardian step does', () => {
  const guardianReady = { required: true, currentStep: 'READY' };
  for (const faceSetup of ['NONE', 'AWAITING_GUARDIAN', 'READY_TO_CAPTURE', 'PHOTOS_PENDING', 'PHOTOS_EXPIRED'])
    assert.equal(consent.approvalReadiness({ guardianCheck: guardianReady, faceSetup }).ready, true, faceSetup);
  assert.equal(consent.approvalReadiness({ guardianCheck: guardianReady, faceSetup: 'NEW_STATE' }).ready, false);
  assert.equal(consent.approvalReadiness({ guardianCheck: { required: true, currentStep: 'EMAIL_PENDING' }, faceSetup: 'NONE' }).ready, false);
  assert.equal(consent.approvalReadiness({ faceSetup: 'NONE' }).ready, false, 'a missing guardian summary is not ready');
  // An older response without faceSetup falls back to the registration mode.
  assert.equal(consent.pendingFaceSetup({ attendanceMode: 'MANUAL' }), 'NONE');
  assert.equal(consent.pendingFaceSetup({ attendanceMode: 'FACE', faceReviewState: 'PENDING' }), 'PHOTOS_PENDING');
  assert.equal(consent.pendingFaceSetup({ attendanceMode: 'FACE', faceReviewState: 'APPROVED' }), 'UNKNOWN');
  assert.equal(consent.pendingFaceSetup(null), 'UNKNOWN');
});

test('one-step approval needs a level, a class, the guardian method and an explicit photo decision', () => {
  const base = { identityConfirmed: true, level: 'LEVEL_2', classOfferingIds: ['c1'], guardianRequired: true,
    guardianConfirmation: 'EMAIL_ATTESTATION', faceSetup: 'PHOTOS_PENDING', photoCount: 7, photoDecision: 'APPROVE', photoRevision: 'rev-7' };
  assert.equal(consent.approvalIssue(base), '');
  assert.match(consent.approvalIssue({ ...base, level: 'UNSET' }), /level/);
  assert.match(consent.approvalIssue({ ...base, classOfferingIds: [] }), /class/);
  assert.match(consent.approvalIssue({ ...base, guardianConfirmation: '' }), /guardian was confirmed/);
  assert.equal(consent.approvalIssue({ ...base, guardianRequired: false, guardianConfirmation: '' }), '');
  assert.match(consent.approvalIssue({ ...base, photoDecision: null }), /face photos/);
  assert.match(consent.approvalIssue({ ...base, photoRevision: null }), /Reload/);
  assert.match(consent.approvalIssue({ ...base, identityConfirmed: false }), /identity/);
  assert.match(consent.approvalIssue({ ...base, faceSetup: 'UNKNOWN' }), /Reload the photos or refresh the queue/);
  // An incomplete set needs a reload, not a decision: approving without one would delete photos nobody checked.
  assert.match(consent.approvalIssue({ ...base, photoCount: 3 }), /incomplete/);
  assert.match(consent.approvalIssue({ ...base, photoCount: 3, photoDecision: null }), /incomplete/);
  assert.deepEqual(plain(consent.approvalRequest({ ...base, classOfferingIds: ['c1', 'c1', 'c2'] })), { identityConfirmed: true,
    level: 'LEVEL_2', classOfferingIds: ['c1', 'c2'], guardianConfirmation: 'EMAIL_ATTESTATION', facePhotosApproved: true, photoRevision: 'rev-7' });
  // Six photos, a manual decision or expired photos never approve photos, and no revision is sent.
  for (const draft of [{ ...base, photoCount: 6 }, { ...base, photoDecision: 'MANUAL' }, { ...base, faceSetup: 'PHOTOS_EXPIRED' }]) {
    const body = plain(consent.approvalRequest(draft));
    assert.equal(body.facePhotosApproved, false);
    assert.equal('photoRevision' in body, false);
  }
  assert.equal('guardianConfirmation' in plain(consent.approvalRequest({ ...base, guardianRequired: false })), false);
});

test('a pending student captures only when the server allows it, under the notice for their age', () => {
  const options = { faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-face-local-v1' };
  const ready = { captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  assert.equal(consent.pendingCaptureNotice(options, ready, true), 'minor-face-local-v1');
  assert.equal(consent.pendingCaptureNotice(options, { captureAllowed: true, faceSetup: 'PHOTOS_EXPIRED' }, false), 'adult-v1');
  assert.equal(consent.pendingCaptureNotice(options, { ...ready, captureAllowed: false }, true), '');
  assert.equal(consent.pendingCaptureNotice(options, { captureAllowed: true, faceSetup: 'AWAITING_GUARDIAN' }, true), '');
  assert.equal(consent.pendingCaptureNotice({ ...options, minorFaceEnabled: false }, ready, true), '');
  assert.equal(consent.pendingCaptureNotice({ ...options, faceEnabled: false }, ready, false), '');
  assert.equal(consent.pendingCaptureNotice(null, ready, false), '');
});

/** Renders the editor with fixed state; `sets` records every state update as [state index, value]. */
function editorHarness({ request } = {}) {
  const values = []; const sets = []; let cursor = 0;
  const react = { ...require('react'),
    useState: initial => { const index = cursor++; return [index < values.length ? values[index] : initial, next => sets.push([index, next])]; },
    useRef: initial => ({ current: initial }), useEffect() {} };
  const editor = load('SelfProfileEditor.tsx', { react, 'react/jsx-runtime': jsx,
    '../../lib/apiClient': { apiMessage: String, request: request ?? (() => { throw Error('Unexpected API call'); }) },
    '../../lib/workflowCapabilities': { useWorkflowCapabilities: () => ({ capabilities: { accountEmail: true } }) },
    '../../lib/studentApi': { getRegistrationAttendance() { throw Error('Unexpected API call'); } },
  });
  // State order: saved, draft, error, message, busy, reload, policyAccepted, faceSetup, faceLossAckFor, action, outcomeFor.
  const render = (saved, pending, draftValue = api.profileDraft(saved), policyAccepted = false, extra = {}) => {
    values.splice(0, values.length, saved, draftValue, extra.error ?? '', extra.message ?? '', !!extra.action, 0, policyAccepted,
      'faceSetup' in extra ? extra.faceSetup : (pending ? 'UNKNOWN' : null), extra.faceLossAckFor ?? null, extra.action ?? null,
      extra.outcomeFor ?? null);
    cursor = 0; sets.length = 0;
    return editor.default({ pending, onSaved: extra.onSaved });
  };
  return Object.assign(render, { sets, notice: editor.mainGuardianNotice, faceImpact: editor.mainGuardianFaceImpact });
}
const ERROR_STATE = 2;
const FACE_ACK_STATE = 8;
const submit = view => nodes(view).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
const policyBox = view => nodes(view).find(node => node.type === 'input' && node.props.type === 'checkbox');
const withGuardians = (profile, guardians) => ({ ...api.profileDraft(profile), guardians });

test('an approved student edits, adds and removes guardians like a pending one, and migrated rows still ask for completion', () => {
  const render = editorHarness();
  const view = render(selfProfile({ studentNumber: '261208001', guardians: [verifiedMain, migrated] }), false);
  const list = nodes(view).find(node => typeof node.props?.needsCompletion === 'function');
  const [main, second] = list.props.guardians;
  assert.equal('canEdit' in list.props, false);
  assert.equal('canAddOrRemove' in list.props, false);
  assert.equal(list.props.needsCompletion(second), true);
  assert.equal(list.props.needsCompletion({ ...second, name: 'Alex Aunt' }), false);
  assert.equal(list.props.needsCompletion(main), false);
  assert.ok(text(view).includes('Some guardian details are incomplete'));
  assert.ok(text(view).includes('261208001'));
  assert.doesNotMatch(text(view), /Contact an administrator/);
  assert.equal(policyBox(view), undefined, 'an unchanged profile needs no policy');
});

test('a pending student sees "Issued on approval" and can send the minor main-guardian check', () => {
  const render = editorHarness();
  const unverified = { ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null };
  const view = render(selfProfile({ guardians: [unverified] }), true);
  assert.ok(nodes(view).some(node => typeof node.props?.needsCompletion === 'function'));
  assert.ok(text(view).includes('Issued on approval'));
  assert.ok(nodes(view).some(node => node.type === 'button' && node.props.children === 'Send main guardian verification'));
  const adult = render(selfProfile({ dateOfBirth: '2000-01-01', guardians: [unverified] }), true);
  assert.equal(nodes(adult).some(node => node.type === 'button' && node.props.children === 'Send main guardian verification'), false);
});

test('the guardian list edits every field, offers Remove only after the main guardian and stops adding at three', () => {
  const Fields = load('GuardianListFields.tsx', { 'react/jsx-runtime': jsx }).default;
  const three = [guardian(), guardian({ id: 'g2' }), guardian({ id: 'g3' })];
  let changed;
  const view = Fields({ guardians: three, onChange: next => { changed = next; }, needsCompletion: item => item.id === 'g2' });
  const removes = nodes(view).filter(node => node.type === 'button' && node.props.children === 'Remove');
  assert.deepEqual(removes.map(node => node.props['aria-label']), ['Remove guardian 2', 'Remove guardian 3']);
  assert.equal(nodes(view).find(node => node.props?.children === 'Add guardian').props.disabled, true);
  assert.ok(nodes(view).filter(node => node.type === 'input').every(node => !node.props.readOnly));
  assert.equal(nodes(view).filter(node => node.props?.className === 'signup-guardian__prompt').length, 1);
  removes[0].props.onClick();
  assert.deepEqual(changed.map(item => item.id), ['g1', 'g3']);
  const one = Fields({ guardians: [guardian()], onChange: next => { changed = next; } });
  assert.equal(nodes(one).some(node => node.props?.className === 'signup-guardian__prompt'), false);
  nodes(one).find(node => node.props?.children === 'Add guardian').props.onClick();
  assert.equal(changed.length, 2);
});

test('main guardian resets: a new email clears all checks, a changed recorded name or relationship only the confirmation', () => {
  const saved = { name: 'Pat Parent', relationship: 'Mother', email: 'Parent@Example.test' };
  const next = (overrides = {}) => ({ name: ' Pat Parent ', relationship: 'Mother', email: ' parent@example.test', phone: '021 999 0000', ...overrides });
  assert.equal(model.mainGuardianReset(saved, next()), 'none', 'case, spaces and a phone change clear nothing');
  assert.equal(model.mainGuardianReset(saved, next({ name: 'Pat Smith' })), 'relationship');
  assert.equal(model.mainGuardianReset(saved, next({ relationship: 'Aunt' })), 'relationship');
  assert.equal(model.mainGuardianReset(saved, next({ email: 'other@example.test', name: 'Pat Smith' })), 'all');
  assert.equal(model.mainGuardianReset({ name: null, relationship: ' ', email: 'parent@example.test' }, next()), 'none', 'filling blanks');
  assert.equal(model.mainGuardianReset(undefined, next()), 'none');
});

test('the contact policy is needed for a new main email or a new other guardian email, not for removing or moving', () => {
  const saved = ['a', 'b', 'c'].map(name => ({ name, relationship: 'Aunt', email: `${name}@example.test` }));
  const input = (email, overrides = {}) => ({ name: 'New name', relationship: 'Uncle', email, phone: '021 123 4567', ...overrides });
  const emails = list => list.map(email => input(email));
  const needed = (before, after) => model.contactPolicyNeeded(before, emails(after));
  assert.equal(needed(saved, [' A@Example.test ', 'b@example.test', 'c@example.test']), false,
    'names, relationships, case and spaces do not need it');
  assert.equal(needed(saved, ['a@example.test', 'b@example.test']), false, 'removing the last guardian');
  assert.equal(needed(saved, ['a@example.test', 'c@example.test']), false, 'removing guardian 2 moves 3 up');
  assert.equal(needed(saved, ['a@example.test', 'c@example.test', 'b@example.test']), false, 'swapping guardians 2 and 3');
  assert.equal(needed(saved, ['a@example.test']), false, 'removing every other guardian');
  assert.equal(needed(saved, ['a@example.test', 'b2@example.test', 'c@example.test']), true, 'a changed other email');
  assert.equal(needed(saved, ['b@example.test', 'a@example.test']), true, 'a different main guardian email');
  assert.equal(needed(saved.slice(0, 1), ['a@example.test', 'new@example.test']), true, 'adding');
  assert.equal(needed([], ['first@example.test']), true, 'a first guardian for an account with none');
  assert.equal(needed([], []), false, 'nothing to accept');
  const shared = ['a', 'x', 'x'].map(name => ({ name, relationship: 'Aunt', email: `${name}@example.test` }));
  assert.equal(needed(shared, ['a@example.test', 'x@example.test']), false, 'removing one of two guardians who share an email');
  assert.equal(needed(shared.slice(0, 2), ['a@example.test', 'x@example.test', 'x@example.test']), true,
    'a second guardian with a shared email is still an added guardian');
});

test('the editor names only the checks a save would clear, and the verification hint is for minors', () => {
  const { notice } = editorHarness();
  const profile = selfProfile();
  const draftWith = overrides => withGuardians(profile, [{ ...api.profileDraft(profile).guardians[0], ...overrides }]);
  assert.match(notice(verifiedMain, draftWith({ email: 'new@example.test' }), true),
    /^Saving a new email for the main guardian clears their email check, signup permission and the school’s relationship confirmation\. Send the main guardian verification again after saving\.$/);
  assert.doesNotMatch(notice(verifiedMain, draftWith({ email: 'new@example.test' }), false), /Send the main guardian/);
  assert.equal(notice(verifiedMain, draftWith({ name: 'Pat Smith' }), true),
    'Saving a new name or relationship for the main guardian clears the school’s relationship confirmation.');
  assert.equal(notice({ ...verifiedMain, relationshipConfirmedAt: null }, draftWith({ name: 'Pat Smith' }), true), '');
  const unverified = { ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null };
  const staleLink = 'A verification email already sent to the main guardian stops working after this change.'
    + ' Send the main guardian verification again after saving.';
  assert.equal(notice(unverified, draftWith({ email: 'new@example.test' }), true), staleLink, 'a new email replaces the revision');
  assert.equal(notice(unverified, draftWith({ relationship: 'Aunt' }), true), staleLink, 'so does a changed relationship');
  assert.equal(notice(unverified, draftWith({ email: 'new@example.test' }), false), '', 'adults are not offered verification');
  assert.equal(notice(unverified, draftWith({ phone: '021 999 0000' }), true), '', 'a phone change keeps the revision');
  assert.equal(notice(verifiedMain, draftWith({ phone: '021 999 0000' }), true), '');
  assert.equal(notice(null, draftWith({}), true), '');
});

test('contract 10: a pending minor keeps face consent for a guardian correction only until the guardian acts', () => {
  const { faceImpact } = editorHarness();
  const profile = selfProfile();
  const draftWith = overrides => withGuardians(profile, [{ ...api.profileDraft(profile).guardians[0], ...overrides }]);
  const unverified = { ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null };
  const email = draftWith({ email: 'new@example.test' });
  const name = draftWith({ name: 'Pat Smith' });
  assert.equal(faceImpact(unverified, email, true, 'AWAITING_GUARDIAN'), 'KEEPS', 'a typo fixed before the guardian acts');
  assert.equal(faceImpact(unverified, draftWith({ relationship: 'Aunt' }), true, 'AWAITING_GUARDIAN'), 'KEEPS');
  assert.equal(faceImpact(verifiedMain, email, true, 'AWAITING_GUARDIAN'), 'ENDS', 'a claim that kept a verified guardian');
  assert.equal(faceImpact(verifiedMain, name, true, 'READY_TO_CAPTURE'), 'ENDS', 'a name change after the guardian agreed');
  assert.equal(faceImpact({ ...unverified, signupConsentedAt: 'now' }, name, true, 'AWAITING_GUARDIAN'), 'ENDS');
  assert.equal(faceImpact(unverified, email, true, 'PHOTOS_PENDING'), 'ENDS', 'waiting photos mean the guardian agreed');
  assert.equal(faceImpact(verifiedMain, email, true, 'UNKNOWN'), 'MAY_END', 'an unread status still warns');
  assert.equal(faceImpact(unverified, email, true, 'UNKNOWN'), 'MAY_END',
    'saved guardian fields cannot show terms, grants or photos, so an unread status always warns');
  assert.equal(faceImpact(verifiedMain, draftWith({ phone: '021 999 0000' }), true, 'READY_TO_CAPTURE'), 'NONE',
    'a phone change keeps the revision');
  assert.equal(faceImpact(verifiedMain, email, true, 'NONE'), 'NONE', 'manual attendance has no face consent to lose');
  assert.equal(faceImpact(verifiedMain, email, true, null), 'NONE', 'not a pending registration');
  assert.equal(faceImpact(verifiedMain, email, false, 'READY_TO_CAPTURE'), 'NONE', 'adults');
  assert.equal(faceImpact(null, email, true, 'READY_TO_CAPTURE'), 'NONE');
});

test('the editor warns before a save ends face attendance and saves only after the student acknowledges it', async () => {
  const flush = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };
  const calls = []; const saves = [];
  // The server gives the renamed main guardian a new revision.
  const renamed = selfProfile({ guardians: [{ ...verifiedMain, name: 'Pat Smith', revision: 'rev-2',
    emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null }] });
  const render = editorHarness({ request: async route => { calls.push(route); return renamed; } });
  const saved = selfProfile();
  const changed = withGuardians(saved, [{ ...api.profileDraft(saved).guardians[0], name: 'Pat Smith' }]);
  const onSaved = change => saves.push(plain(change));
  let view = render(saved, true, changed, false, { faceSetup: 'READY_TO_CAPTURE', onSaved });
  const ack = () => nodes(view).find(node => node.type === 'input' && node.props.name === 'faceLossAcknowledged');
  assert.match(text(view), /permanently ends your face consent for this signup, deletes any face photos waiting for the school/);
  assert.ok(ack(), 'the acknowledgement checkbox appears');
  submit(view);
  assert.deepEqual(render.sets.find(([index]) => index === ERROR_STATE),
    [ERROR_STATE, 'Confirm that you understand this change ends face attendance for this signup.']);
  assert.equal(calls.length, 0);
  ack().props.onChange({ target: { checked: true } });
  const ackKey = render.sets.find(([index]) => index === FACE_ACK_STATE)[1];
  const other = withGuardians(saved, [{ ...api.profileDraft(saved).guardians[0], name: 'Pat Jones' }]);
  view = render(saved, true, other, false, { faceSetup: 'READY_TO_CAPTURE', faceLossAckFor: ackKey });
  assert.equal(ack().props.checked, false, 'a different main guardian draft needs a new acknowledgement');
  view = render(saved, true, changed, false, { faceSetup: 'READY_TO_CAPTURE', faceLossAckFor: ackKey, onSaved });
  assert.equal(ack().props.checked, true);
  submit(view);
  await flush();
  assert.deepEqual(calls, ['/api/auth/signup/profile']);
  assert.deepEqual(saves, [{ mainGuardianChanged: true }], 'the page closes the camera and reads the status again');
  // An unread status warns conditionally and still asks for the acknowledgement.
  view = render(saved, true, changed, false, { faceSetup: 'UNKNOWN' });
  assert.match(text(view), /could not be read\. If your signup uses face attendance/);
  assert.ok(ack());
  // The same holds for a guardian who has not verified yet: only a read status can show the guardian has not acted.
  const notVerified = selfProfile({ guardians: [{ ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null }] });
  view = render(notVerified, true, withGuardians(notVerified, [{ ...api.profileDraft(notVerified).guardians[0], email: 'new@example.test' }]),
    false, { faceSetup: 'UNKNOWN' });
  assert.match(text(view), /could not be read/);
  assert.ok(ack());
  // A correction before the guardian acts keeps face consent, so there is nothing to acknowledge.
  const unverified = { ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null, relationshipConfirmedAt: null };
  const waiting = selfProfile({ guardians: [unverified] });
  const fixed = withGuardians(waiting, [{ ...api.profileDraft(waiting).guardians[0], email: 'fixed@example.test' }]);
  view = render(waiting, true, fixed, false, { faceSetup: 'AWAITING_GUARDIAN' });
  assert.match(text(view), /Your own face consent for this signup stays, because your main guardian has not responded yet/);
  assert.match(text(view), /A verification email already sent to the main guardian stops working/);
  assert.equal(ack(), undefined);
  view = render(saved, true, changed, false, { faceSetup: 'NONE' });
  assert.doesNotMatch(text(view), /face consent for this signup/, 'manual attendance has nothing to lose');
  assert.equal(ack(), undefined);
  view = render(saved, false, changed);
  assert.doesNotMatch(text(view), /face consent for this signup/, 'an approved profile is not a pending registration');
});

test('a new main guardian email needs the contact policy before the approved profile is saved', async () => {
  const calls = [];
  const render = editorHarness({ request: async (route, init) => { calls.push({ route, init, body: JSON.parse(init.body) }); return selfProfile(); } });
  const saved = selfProfile({ studentNumber: '261208001' });
  const changed = withGuardians(saved, [{ ...api.profileDraft(saved).guardians[0], email: 'new.parent@example.test' }]);
  const view = render(saved, false, changed);
  assert.match(text(view), /clears their email check, signup permission and the school’s relationship confirmation/);
  assert.ok(policyBox(view), 'the policy checkbox appears');
  assert.match(text(view), /Read the contact information policy/);
  submit(view);
  assert.deepEqual(render.sets.find(([index]) => index === ERROR_STATE),
    [ERROR_STATE, 'Accept the contact information policy to save new guardian details.']);
  assert.equal(calls.length, 0);
  submit(render(saved, false, changed, true));
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, '/api/auth/signup/profile');
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(calls[0].body.version, 3);
  assert.equal(calls[0].body.contactPolicyAccepted, true);
  assert.equal(calls[0].body.contactPolicyVersion, 'registration-guardian-contact-v1');
  assert.equal(calls[0].body.profile.guardians[0].email, 'new.parent@example.test');
});

test('an approved student without a date of birth or guardians must add a main guardian and then saves with no DOB', async () => {
  const calls = [];
  const render = editorHarness({ request: async (route, init) => { calls.push(JSON.parse(init.body)); return selfProfile(); } });
  const saved = selfProfile({ studentNumber: '261208001', dateOfBirth: null, guardians: [] });
  const empty = api.profileDraft(saved);
  assert.deepEqual(plain(empty.guardians), []);
  submit(render(saved, false, empty));
  assert.deepEqual(render.sets.find(([index]) => index === ERROR_STATE), [ERROR_STATE, 'Add a main parent or guardian.']);
  const added = withGuardians(saved, [guardian({ id: 'guardian-new' })]);
  const view = render(saved, false, added, true);
  assert.ok(policyBox(view), 'a first guardian needs the policy');
  submit(view);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].profile.dateOfBirth, null);
  assert.deepEqual(calls[0].profile.guardians, [{ name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567' }]);
  assert.equal(calls[0].contactPolicyAccepted, true);
});

test('a phone-only edit saves without the contact policy fields', async () => {
  const calls = [];
  const render = editorHarness({ request: async (route, init) => { calls.push(JSON.parse(init.body)); return selfProfile(); } });
  const saved = selfProfile({ studentNumber: '261208001' });
  const view = render(saved, false, withGuardians(saved, [{ ...api.profileDraft(saved).guardians[0], phone: '021 999 0000' }]));
  assert.equal(policyBox(view), undefined);
  assert.doesNotMatch(text(view), /clears/);
  submit(view);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal('contactPolicyAccepted' in calls[0], false);
  assert.equal('contactPolicyVersion' in calls[0], false);
});

test('removing guardian 2 of 3 saves without the contact policy, and guardian 3 moves up', async () => {
  const calls = [];
  const render = editorHarness({ request: async (route, init) => { calls.push(JSON.parse(init.body)); return selfProfile(); } });
  const third = { ...migrated, position: 3, name: 'Chris Cousin', relationship: 'Cousin', email: 'cousin@example.test',
    needsCompletion: false };
  const saved = selfProfile({ studentNumber: '261208001', guardians: [verifiedMain, { ...migrated, name: 'Alex Aunt' }, third] });
  const [main, , last] = api.profileDraft(saved).guardians;
  const view = render(saved, false, withGuardians(saved, [main, last]));
  assert.equal(policyBox(view), undefined);
  submit(view);
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].profile.guardians.map(guardian => guardian.email), ['parent@example.test', 'cousin@example.test']);
  assert.equal('contactPolicyAccepted' in calls[0], false);
});

function guardianReviewHarness(profile, confirmed, notice = '') {
  const calls = []; const sets = [];
  const values = [profile, '', confirmed, 'ENROLMENT_RECORD', false, 0, notice]; let cursor = 0;
  const react = { ...require('react'), useState: initial => { const index = cursor++;
    return [index < values.length ? values[index] : initial, next => sets.push([index, next])]; },
    useRef: initial => ({ current: initial }), useEffect() {} };
  const profileApi = { ...api, confirmGuardianRelationship: async (...args) => { calls.push(args); return profile; },
    getSignupReview() { throw Error('Unexpected load'); } };
  const Review = load('GuardianReview.tsx', { react, 'react/jsx-runtime': jsx, './profileApi': profileApi,
    '../../components/Modal': 'Modal', '../../lib/apiClient': { apiMessage: String } }).default;
  return { view: Review({ studentId: 'student-1', onClose() {} }), calls, sets };
}

test('the admin confirms a minor’s main guardian only after the guardian verified and gave permission', async () => {
  const waiting = guardianReviewHarness(selfProfile({ guardians: [{ ...verifiedMain, emailVerifiedAt: null, relationshipConfirmedAt: null }, migrated] }), true);
  const blocked = nodes(waiting.view).find(node => node.props?.children === 'Confirm guardian relationship');
  assert.equal(blocked.props.disabled, true);
  const summaries = nodes(waiting.view).filter(node => node.props?.guardian);
  assert.deepEqual(summaries.map(node => node.props.guardian.position), [1, 2]);
  assert.ok(text(summaries[1].type(summaries[1].props)).includes('Not recorded'));
  assert.ok(text(waiting.view).includes('Under 18'));
  const ready = guardianReviewHarness(selfProfile({ guardians: [{ ...verifiedMain, relationshipConfirmedAt: null }] }), true);
  const button = nodes(ready.view).find(node => node.props?.children === 'Confirm guardian relationship');
  assert.equal(button.props.disabled, false);
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ready.calls, [['student-1', 'rev-1', 'ENROLMENT_RECORD']]);
  assert.deepEqual(ready.sets.filter(([index]) => index === 6).map(([, value]) => value), ['', 'Relationship check recorded.'],
    'the result is announced only after the request ends');
  const recorded = guardianReviewHarness(selfProfile({ guardians: [verifiedMain] }), false, 'Relationship check recorded.');
  assert.ok(nodes(recorded.view).some(node => node.props?.role === 'status' && node.props.children === 'Relationship check recorded.'));
  const adult = guardianReviewHarness(selfProfile({ dateOfBirth: '2000-01-01', studentNumber: '261208001' }), false);
  assert.ok(text(adult.view).includes('Adult: guardian checks are not required for approval.'));
});

function reviewHarness(student, faceReview, studentLookup = async () => ({ level: 'UNSET', courseOfferingIds: [] }), extra = {}) {
  const state = []; let cursor = 0; const effects = new Map(); const approvals = [];
  const react = { ...require('react'),
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }]; },
    useEffect(callback, deps) { const index = cursor++; const key = JSON.stringify(deps);
      if (effects.get(index) !== key) { effects.set(index, key); callback(); } },
  };
  const Review = load('../../components/auth/RegistrationReview.tsx', {
    react, 'react/jsx-runtime': jsx, '../Modal': () => null,
    '../../features/student-signup': { ...consent, studentIdLabel: model.studentIdLabel },
    '../../lib/apiClient': { apiMessage: String },
    '../../lib/classAdminApi': { listActiveClasses: async () => [{ id: 'c1', courseCode: 'ENG101', offeringCode: 'A', academicTerm: '2027 T1' }] },
    '../../lib/studentApi': { getRegistrationFaceReview: async () => faceReview, getStudent: (...args) => studentLookup(...args) },
  }).default;
  const render = () => { cursor = 0; return Review({ student, busy: false, error: '', onClose() {}, onApprove: value => approvals.push(value), ...extra }); };
  return { render, approvals };
}
const footerIssue = view => nodes(view.props.footer).find(node => node.props?.className === 'registration-approval__issue');
const approveButton = view => nodes(view.props.footer).find(node => node.type === 'button' && node.props.className === 'btn btn--primary');

test('the approval dialog waits for photos and classes, then sends one request with the chosen values', async () => {
  const student = { id: 'student', fullName: 'Minor', studentNumber: null, universityEmail: 'minor@example.test',
    attendanceMode: 'FACE_LATER', faceSetup: 'PHOTOS_PENDING', guardianCheck: { required: true, currentStep: 'READY' } };
  const h = reviewHarness(student, { attendanceMode: 'FACE', state: 'PENDING', expiresAt: null,
    photos: Array(7).fill('data:image/jpeg;base64,AA=='), photoRevision: 'rev-7' });
  let view = h.render();
  assert.equal(approveButton(view).props.disabled, true);
  assert.match(text(footerIssue(view)), /Loading the face photos/);
  await new Promise(resolve => setImmediate(resolve));
  view = h.render();
  assert.ok(text(view).includes('Issued on approval'));
  assert.match(text(footerIssue(view)), /Choose a level/);
  nodes(view).find(node => node.type === 'select').props.onChange({ target: { value: 'LEVEL_2' } });
  nodes(h.render()).find(node => node.props?.onToggle).props.onToggle('c1', true);
  assert.match(text(footerIssue(h.render())), /Approve the face photos or approve with manual attendance/);
  nodes(h.render()).find(node => node.props?.onDecision).props.onDecision('APPROVE');
  const confirm = nodes(h.render()).find(node => node.props?.className === 'registration-approval__confirm');
  nodes(confirm).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  view = h.render();
  assert.equal(footerIssue(view), undefined);
  approveButton(view).props.onClick();
  assert.deepEqual(plain(h.approvals), [{ identityConfirmed: true, level: 'LEVEL_2', classOfferingIds: ['c1'],
    guardianConfirmation: 'EMAIL_ATTESTATION', facePhotosApproved: true, photoRevision: 'rev-7' }]);
});

test('the approval dialog shows the course codes the student requested, or says there were none', async () => {
  const student = { id: 'student', fullName: 'Adult', studentNumber: null, universityEmail: 'adult@example.test',
    attendanceMode: 'MANUAL', faceSetup: 'NONE', guardianCheck: { required: false, currentStep: 'READY' } };
  const empty = { attendanceMode: 'MANUAL', state: 'NONE', expiresAt: null, photos: [] };
  const requested = reviewHarness({ ...student, requestedClasses: ['ENG101', 'MATH120'] }, empty);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(text(requested.render()).includes('Requested classes: ENG101, MATH120'));
  const none = reviewHarness(student, empty);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(text(none.render()).includes('Requested classes: none'));
});

test('a guardian step still pending keeps the dialog closed to approval whatever is chosen', async () => {
  const student = { id: 'student', fullName: 'Minor', studentNumber: null, universityEmail: 'minor@example.test',
    attendanceMode: 'MANUAL', faceSetup: 'NONE', guardianCheck: { required: true, currentStep: 'SIGNUP_PERMISSION_PENDING' } };
  const h = reviewHarness(student, { attendanceMode: 'MANUAL', state: 'NONE', expiresAt: null, photos: [] });
  await new Promise(resolve => setImmediate(resolve));
  const view = h.render();
  assert.ok(text(view).includes('Main guardian signup permission pending'));
  assert.equal(approveButton(view).props.disabled, true);
});

const settleOnce = () => new Promise(resolve => setImmediate(resolve));
const confirmBox = view => nodes(nodes(view).find(node => node.props?.className === 'registration-approval__confirm'))
  .find(node => node.type === 'input');

test('changing an approval choice clears the confirmation, even when it is changed back', async () => {
  const student = { id: 'student', fullName: 'Adult', studentNumber: null, universityEmail: 'adult@example.test',
    attendanceMode: 'MANUAL', faceSetup: 'NONE', guardianCheck: { required: false, currentStep: 'READY' } };
  const h = reviewHarness(student, { attendanceMode: 'MANUAL', state: 'NONE', expiresAt: null, photos: [] });
  h.render(); await settleOnce(); h.render();
  const level = value => nodes(h.render()).find(node => node.type === 'select').props.onChange({ target: { value } });
  const toggle = (id, on) => nodes(h.render()).find(node => node.props?.onToggle).props.onToggle(id, on);
  const tick = () => confirmBox(h.render()).props.onChange({ target: { checked: true } });
  level('LEVEL_2'); toggle('c1', true); tick();
  assert.equal(approveButton(h.render()).props.disabled, false);
  level('LEVEL_3'); level('LEVEL_2');
  assert.equal(confirmBox(h.render()).props.checked, false, 'a level changed back needs a new tick');
  assert.equal(approveButton(h.render()).props.disabled, true);
  tick(); toggle('c1', false); toggle('c1', true);
  assert.equal(confirmBox(h.render()).props.checked, false, 'a class removed and added again needs a new tick');
});

test('the approval dialog says a closed face path is approved with manual attendance', async () => {
  const student = { id: 'student', fullName: 'Minor', studentNumber: null, universityEmail: 'minor@example.test',
    attendanceMode: 'FACE_LATER', faceSetup: 'AWAITING_GUARDIAN', guardianCheck: { required: true, currentStep: 'READY' } };
  const review = { attendanceMode: 'FACE_LATER', state: 'PENDING', expiresAt: null, photos: [] };
  const closed = reviewHarness(student, review, undefined, { faceOptions: { ...QUEUE_OPTIONS, minorFaceEnabled: false } });
  // The photo section is a child component; render it from the props the dialog gives it.
  const photoSection = tree => { const node = nodes(tree).find(item => item.props?.onDecision); return text(node.type(node.props)); };
  closed.render(); await settleOnce();
  let view = closed.render();
  assert.ok(text(view).includes('Face attendance unavailable'));
  assert.ok(photoSection(view).includes('no photos can be taken for this registration now'));
  assert.ok(!photoSection(view).includes('or wait for the student'));
  const unknown = reviewHarness(student, review);
  unknown.render(); await settleOnce();
  view = unknown.render();
  assert.ok(photoSection(view).includes('or wait for the student'), 'unknown settings keep the ordinary wording');
});

test('a failed student lookup blocks approval until a reload succeeds, instead of approving with no classes', async () => {
  const student = { id: 'student', fullName: 'Claimed', studentNumber: '261208001', universityEmail: 'claimed@example.test',
    attendanceMode: 'MANUAL', faceSetup: 'NONE', guardianCheck: { required: false, currentStep: 'READY' } };
  let lookups = 0;
  const h = reviewHarness(student, { attendanceMode: 'MANUAL', state: 'NONE', expiresAt: null, photos: [] }, async () => {
    lookups += 1;
    if (lookups === 1) throw new Error('Network unavailable.');
    return { level: 'LEVEL_2', courseOfferingIds: ['c1'] };
  });
  h.render(); await settleOnce();
  let view = h.render();
  assert.match(text(footerIssue(view)), /Could not load the student’s current level and classes/);
  assert.equal(approveButton(view).props.disabled, true);
  confirmBox(view).props.onChange({ target: { checked: true } });
  view = h.render();
  assert.equal(approveButton(view).props.disabled, true, 'ticking the confirmation cannot approve without the record');
  assert.equal(nodes(view).find(node => node.type === 'select').props.disabled, true);
  nodes(view).find(node => node.type === 'button' && node.props.children === 'Reload level and classes').props.onClick();
  h.render(); await settleOnce(); view = h.render();
  assert.equal(lookups, 2);
  assert.equal(nodes(view).find(node => node.type === 'select').props.value, 'LEVEL_2');
  assert.equal(confirmBox(view).props.checked, false, 'the reloaded values need a fresh confirmation');
  confirmBox(view).props.onChange({ target: { checked: true } });
  view = h.render();
  assert.equal(footerIssue(view), undefined);
  approveButton(view).props.onClick();
  assert.deepEqual(plain(h.approvals)[0].classOfferingIds, ['c1'], 'the existing active class is kept');
});

test('changing level, classes, guardian check or photo decision after confirming clears the confirmation', async () => {
  const student = { id: 'student', fullName: 'Minor', studentNumber: null, universityEmail: 'minor@example.test',
    attendanceMode: 'FACE_LATER', faceSetup: 'PHOTOS_PENDING', guardianCheck: { required: true, currentStep: 'READY' } };
  const h = reviewHarness(student, { attendanceMode: 'FACE', state: 'PENDING', expiresAt: null,
    photos: Array(7).fill('data:image/jpeg;base64,AA=='), photoRevision: 'rev-7' });
  h.render(); await settleOnce();
  const ready = () => {
    nodes(h.render()).find(node => node.type === 'select').props.onChange({ target: { value: 'LEVEL_2' } });
    const classes = nodes(h.render()).find(node => node.props?.onToggle);
    if (!classes.props.chosen.includes('c1')) classes.props.onToggle('c1', true);
    nodes(h.render()).find(node => node.props?.onDecision).props.onDecision('APPROVE');
    const guardian = nodes(h.render()).filter(node => node.type === 'select')[1];
    guardian.props.onChange({ target: { value: 'EMAIL_ATTESTATION' } });
    confirmBox(h.render()).props.onChange({ target: { checked: true } });
    const view = h.render();
    assert.equal(confirmBox(view).props.checked, true);
    assert.equal(approveButton(view).props.disabled, false);
  };
  const changes = {
    level: () => nodes(h.render()).find(node => node.type === 'select').props.onChange({ target: { value: 'LEVEL_3' } }),
    classes: () => nodes(h.render()).find(node => node.props?.onToggle).props.onToggle('c1', false),
    guardian: () => nodes(h.render()).filter(node => node.type === 'select')[1].props.onChange({ target: { value: 'PHONE' } }),
    photos: () => nodes(h.render()).find(node => node.props?.onDecision).props.onDecision('MANUAL'),
  };
  for (const [name, change] of Object.entries(changes)) {
    ready();
    change();
    const view = h.render();
    assert.equal(confirmBox(view).props.checked, false, name + ' change keeps an old confirmation');
    assert.equal(approveButton(view).props.disabled, true, name + ' change still allows approval');
  }
});

const QUEUE_OPTIONS = { faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-v1', provider: 'local' };
function queueHarness(responses, actions = {}) {
  const state = [], effects = new Map(); let cursor = 0, tree; const list = []; const toasts = [];
  const react = { ...require('react'),
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }]; },
    useRef(initial) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
    useEffect(callback) { const index = cursor++; if (!effects.has(index)) { effects.set(index, true); callback(); } },
    useCallback(callback) { const index = cursor++; if (!(index in state)) state[index] = callback; return state[index]; },
    useMemo: compute => { cursor++; return compute(); } };
  const mocks = { react, 'react/jsx-runtime': jsx,
    '../features/student-signup': { GuardianReview: 'GuardianReview', AdminGuardianWithdrawal: 'AdminGuardianWithdrawal',
      studentIdLabel: model.studentIdLabel, ...consent },
    '../lib/apiClient': { apiMessage: String, request: async () => actions.options ?? QUEUE_OPTIONS },
    '../lib/format': { avatarTone: () => '', formatDateTime: () => '' },
    '../lib/studentApi': { listPendingStudents: () => { const next = responses[list.length]; list.push(next); return next; },
      approveStudent: actions.approve ?? (async () => {}), rejectStudent: actions.reject ?? (async () => {}) },
    '../lib/table': { sortRows: rows => rows, useSort: () => ({ sort: {}, toggle() {} }),
      usePagination: rows => ({ rows, pageCount: 1 }) },
    '../components/icons': { IconUserPlus: 'Icon' },
    '../hooks/useToast': { useToast: () => ({ toast: toasts.at(-1) ?? '', showToast: message => toasts.push(message) }) },
  };
  for (const name of ['Modal', 'Pager', 'PersonAvatar', 'SearchField', 'SelectMenu', 'SortableHeader', 'Toast', 'auth/RegistrationReview'])
    mocks['../components/' + name] = name;
  const Page = load('../../pages/AdminRegistrations.tsx', mocks).default;
  const render = () => { cursor = 0; tree = Page(); return tree; };
  const rows = () => nodes(tree).filter(node => node.type === 'tr' && node.props.className).map(node => node.key);
  const button = label => nodes(tree).find(node => node.type === 'button' && [node.props.children].flat().join('') === label);
  return { render, rows, button, requests: () => list.length, toasts };
}
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
const queueRow = id => ({ id, fullName: id, studentNumber: null, universityEmail: id + '@example.test', attendanceMode: 'MANUAL',
  faceSetup: 'NONE', guardianCheck: { required: false, currentStep: 'READY' }, createdAt: '' });

test('a queue load that started before an approval cannot bring the approved student back', async () => {
  const stale = deferred();
  const h = queueHarness([Promise.resolve([queueRow('a'), queueRow('b')]), stale.promise]);
  h.render(); await settleOnce(); h.render();
  assert.deepEqual(h.rows(), ['a', 'b']);
  h.button('Refresh queue').props.onClick(); h.render();
  assert.equal(h.requests(), 2);
  nodes(h.render()).find(node => node.props?.['aria-label'] === "Approve a's registration").props.onClick();
  const review = nodes(h.render()).find(node => node.type === 'auth/RegistrationReview');
  review.props.onApprove({ identityConfirmed: true }); await settleOnce(); h.render();
  assert.deepEqual(h.rows(), ['b']);
  stale.resolve([queueRow('a'), queueRow('b')]); await settleOnce(); h.render();
  assert.deepEqual(h.rows(), ['b'], 'the older response is dropped');
  assert.equal(h.button('Refresh queue').props.disabled, false, 'the dropped load does not leave the queue loading');
});

test('a queue load that started before a rejection cannot bring the rejected student back', async () => {
  const stale = deferred();
  const h = queueHarness([Promise.resolve([queueRow('a'), queueRow('b')]), stale.promise]);
  h.render(); await settleOnce(); h.render();
  h.button('Refresh queue').props.onClick(); h.render();
  nodes(h.render()).find(node => node.props?.['aria-label'] === "Reject a's registration").props.onClick();
  const modal = nodes(h.render()).find(node => node.type === 'Modal');
  nodes(modal.props.footer).find(node => node.type === 'button' && node.props.className === 'btn btn--danger').props.onClick();
  await settleOnce(); h.render();
  assert.deepEqual(h.rows(), ['b']);
  stale.resolve([queueRow('a'), queueRow('b')]); await settleOnce(); h.render();
  assert.deepEqual(h.rows(), ['b']);
});

test('a failed rejection shows its reason inside the dialog, and closing it or choosing another student clears it', async () => {
  const h = queueHarness([Promise.resolve([queueRow('a'), queueRow('b')])], { reject: async () => { throw new Error('Rejection failed.'); } });
  h.render(); await settleOnce(); h.render();
  const open = id => nodes(h.render()).find(node => node.props?.['aria-label'] === `Reject ${id}'s registration`).props.onClick();
  const modal = () => nodes(h.render()).find(node => node.type === 'Modal');
  const alerts = () => nodes(modal()).filter(node => node.props?.role === 'alert').map(node => text(node));
  const reject = async () => { nodes(modal().props.footer).find(node => node.props.className === 'btn btn--danger').props.onClick(); await settleOnce(); };
  open('a'); await reject();
  assert.ok(alerts().some(value => value.includes('Rejection failed.')), 'the reason is in the open dialog');
  assert.equal(nodes(h.render()).some(node => node.props?.className === 'notice notice--warn'), false, 'not only behind it');
  assert.deepEqual(h.toasts, [], 'no success toast');
  nodes(modal().props.footer).find(node => node.type === 'button' && node.props.children === 'Cancel').props.onClick();
  open('a'); assert.deepEqual(alerts(), [], 'Cancel clears it');
  await reject(); modal().props.onClose();
  open('b'); assert.deepEqual(alerts(), [], 'another student starts clean');
});

test('the queue reads the face settings once and shows a closed face path as manual approval', async () => {
  const minor = { ...queueRow('minor'), attendanceMode: 'FACE_LATER', faceSetup: 'AWAITING_GUARDIAN',
    guardianCheck: { required: true, currentStep: 'READY' } };
  const h = queueHarness([Promise.resolve([minor])], { options: { ...QUEUE_OPTIONS, minorFaceEnabled: false } });
  h.render(); await settleOnce();
  const view = h.render();
  const row = nodes(view).find(node => node.type === 'tr' && node.props.className);
  assert.ok(text(row).includes('Face attendance unavailable'));
  assert.ok(text(row).includes('approve with manual attendance'));
  assert.ok(!text(row).includes('or wait'));
  nodes(view).find(node => node.props?.['aria-label'] === "Approve minor's registration").props.onClick();
  const review = nodes(h.render()).find(node => node.type === 'auth/RegistrationReview');
  assert.equal(review.props.faceOptions.minorFaceEnabled, false, 'the dialog gets the same settings');
});

function renderQueue(pending, query = '') {
  let stateIndex = 0;
  const react = { ...require('react'), useState(initial) {
    const index = stateIndex++;
    if (index === 1) return [pending, () => {}];
    if (index === 2) return [false, () => {}];
    if (index === 8) return [query, () => {}];
    return [typeof initial === 'function' ? initial() : initial, () => {}];
  }, useEffect() {}, useCallback: callback => callback, useMemo: compute => compute(), useRef: initial => ({ current: initial }) };
  const mocks = { react, 'react/jsx-runtime': jsx,
    '../features/student-signup': { GuardianReview: 'GuardianReview', AdminGuardianWithdrawal: 'AdminGuardianWithdrawal',
      studentIdLabel: model.studentIdLabel, ...consent },
    '../lib/apiClient': { apiMessage: String },
    '../lib/format': { avatarTone: () => '', formatDateTime: () => '' },
    '../lib/studentApi': { listPendingStudents() {}, approveStudent() {}, rejectStudent() {} },
    '../lib/table': { sortRows: rows => rows, useSort: () => ({ sort: {}, toggle() {} }),
      usePagination: rows => ({ rows, pageCount: 1 }) },
    '../components/icons': { IconUserPlus: 'Icon' },
    '../hooks/useToast': { useToast: () => ({ toast: '', showToast() {} }) },
  };
  for (const name of ['Modal', 'Pager', 'PersonAvatar', 'SearchField', 'SelectMenu', 'SortableHeader', 'Toast', 'auth/RegistrationReview'])
    mocks['../components/' + name] = name;
  return load('../../pages/AdminRegistrations.tsx', mocks).default();
}

test('admin queue counts ready rows from the server summary and shows "Issued on approval" for a null Student ID', () => {
  const pending = [
    { id: 'minor', fullName: 'Minor', studentNumber: null, universityEmail: 'minor@example.test', attendanceMode: 'MANUAL',
      faceSetup: 'NONE', guardianCheck: { required: true, currentStep: 'EMAIL_PENDING' }, createdAt: '' },
    { id: 'adult', fullName: 'Adult', studentNumber: null, universityEmail: 'adult@example.test', attendanceMode: 'FACE',
      faceSetup: 'PHOTOS_PENDING', guardianCheck: { required: false, currentStep: 'READY' }, createdAt: '' },
  ];
  const view = renderQueue(pending);
  const ready = nodes(view).find(node => node.props?.className === 'registration-review-summary__ready');
  assert.equal(nodes(ready).find(node => node.type === 'strong').props.children, 1);
  const rows = nodes(view).filter(node => node.type === 'tr' && node.props.className);
  assert.equal(rows[0].props.className, 'registration-row');
  assert.ok(text(rows[0]).includes('Main guardian email verification pending'));
  assert.ok(text(rows[0]).includes('Issued on approval'));
  assert.equal(rows[1].props.className, 'registration-row registration-row--ready');
  assert.ok(text(rows[1]).includes('7 photos to review'));
  // A row lists the course codes the student requested, and says nothing when there are none or the field is missing.
  assert.equal(text(view).includes('Requested classes'), false);
  const byCourse = renderQueue([{ ...pending[0], requestedClasses: ['LEGACY999', 'ENG101'] }, { ...pending[1], requestedClasses: [] }], 'eng101');
  const courseRows = nodes(byCourse).filter(node => node.type === 'tr' && node.props.className);
  assert.equal(courseRows.length, 1, 'the search matches a requested code');
  assert.ok(text(courseRows[0]).includes('Requested classes: LEGACY999, ENG101'));
  const empty = nodes(renderQueue([{ ...pending[1], requestedClasses: [] }])).filter(node => node.type === 'tr' && node.props.className);
  assert.equal(text(empty[0]).includes('Requested classes'), false);
  // Searching must not fail on a null Student ID.
  const searched = renderQueue(pending, 'adult@');
  assert.equal(nodes(searched).filter(node => node.type === 'tr' && node.props.className).length, 1);
});

function pendingCapture(minor, responses, { submit, statuses } = {}) {
  const state = []; let cursor = 0; const effects = new Map(); const sent = []; let statusReads = 0;
  const react = { ...require('react'),
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = initial;
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(callback, deps) { const index = cursor++; const key = JSON.stringify(deps);
      if (effects.get(index) !== key) { effects.set(index, key); callback(); } },
  };
  const statusQueue = statuses ?? [{ captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' }];
  const options = { faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-v1', provider: 'local' };
  // Each options request takes the next queued answer (a value or a promise); the last one repeats.
  const queue = responses ?? [options];
  let calls = 0;
  const nextOptions = () => queue[Math.min(calls++, queue.length - 1)];
  const Capture = load('PendingFaceCapture.tsx', {
    react, 'react/jsx-runtime': jsx, '../../components/auth/RegistrationCamera': 'Camera',
    '../../lib/faceEnrollment': { hasRequiredEnrollmentCaptures: captures => captures.length === 7 },
    // Like the real apiMessage: the server's message, without an "Error:" prefix.
    '../../lib/apiClient': { apiMessage: failure => failure?.message ?? String(failure), request: async () => nextOptions() },
    '../../lib/studentApi': { getRegistrationAttendance: async () => {
        const value = statusQueue[Math.min(statusReads++, statusQueue.length - 1)];
        if (value instanceof Error) throw value;
        return value;
      },
      registrationCaptureCheckPath: id => '/check/' + id,
      submitRegistrationCaptures: async (...args) => { sent.push(args); if (submit) await submit(sent.length); } },
    '../legal-notices': { PolicyDialog: 'PolicyDialog', faceProvider: () => 'local' },
  }).default;
  const render = () => { cursor = 0; return Capture({ studentId: 'student-1', minor, onSubmitted() {}, onCancel() {} }); };
  return { render, sent, statusReads: () => statusReads };
}
// The submit action sits in the camera's completion card, as it does at signup.
const submitPhotos = view => nodes(view).find(node => node.type === 'button' && node.props.className?.includes('uui-button--primary'));
async function consentedCapture(h) {
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  h.render(); await settle();
  const camera = nodes(h.render()).find(node => node.type === 'Camera');
  camera.props.onChange(Array.from({ length: 7 }, (_, i) => ({ photo: 'synthetic-' + i })));
  return h.render();
}
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve)); };

test('pending recapture uses the signup consent wording and sends adultConfirmed only from an adult tick', async () => {
  for (const [minor, label, notice] of [[false, 'I agree to the face recognition policy.', 'adult-v1'],
    [true, 'I have read the notice and agree to use face attendance.', 'minor-v1']]) {
    const h = pendingCapture(minor);
    h.render(); await settle();
    let view = h.render();
    assert.ok(text(view).includes(label));
    assert.equal(nodes(view).some(node => node.type === 'Camera'), false, 'the camera stays off until the box is ticked');
    nodes(view).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
    h.render(); await settle(); view = h.render();
    const camera = nodes(view).find(node => node.type === 'Camera');
    assert.equal(camera.props.validationPath, '/check/student-1');
    camera.props.onChange(Array.from({ length: 7 }, (_, i) => ({ photo: 'synthetic-' + i })));
    view = h.render();
    assert.equal(nodes(view).filter(node => node.type === 'button' && /Submit/.test(text(node))).length, 1, 'one submit action');
    await submitPhotos(view).props.onClick();
    assert.equal(h.sent.length, 1);
    assert.deepEqual([h.sent[0][0], h.sent[0][2], h.sent[0][3]], ['student-1', notice, !minor]);
  }
});

test('pending capture keeps the notice and consent closed until the notice, provider and backup are loaded', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const h = pendingCapture(true, [slow]);
  h.render(); await settle();
  let view = h.render();
  const box = () => nodes(h.render()).find(node => node.type === 'input');
  const link = () => nodes(h.render()).find(node => node.type === 'button' && node.props.className === 'policy-link');
  assert.equal(box().props.disabled, true, 'no consent before the notice is known');
  assert.equal(link().props.disabled, true, 'no default notice text before the provider is known');
  assert.ok(text(view).includes('Loading the face-data notice'));
  box().props.onChange({ target: { checked: true } });
  assert.equal(box().props.checked, false, 'a tick before loading is ignored');
  release({ faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-v1', provider: 'cares' });
  await settle(); view = h.render();
  assert.equal(box().props.disabled, false);
  assert.equal(link().props.disabled, false);
});

test('under OpenVINO the pending camera captures automatically and checks each pose on the pending path', async () => {
  const h = pendingCapture(false, [{ faceEnabled: true, noticeVersion: 'adult-v1', provider: 'openvino' }]);
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  h.render(); await settle();
  const view = h.render();
  const camera = nodes(view).find(node => node.type === 'Camera');
  assert.deepEqual([camera.props.visionProvider, camera.props.validationPath, camera.props.noticeVersion],
    ['openvino', '/check/student-1', undefined], 'the pending check never carries the public signup consent fields');
  assert.ok(text(view).includes('Photos are taken automatically.'));
});

test('a double click sends the photos once, and a failed send can be retried', async () => {
  const h = pendingCapture(false, undefined, { submit: count => { if (count === 1) throw Object.assign(new Error('Service unavailable.'), { status: 503 }); } });
  const view = await consentedCapture(h);
  const first = submitPhotos(view).props.onClick(); const second = submitPhotos(view).props.onClick();
  await Promise.all([first, second]); await settle();
  assert.equal(h.sent.length, 1, 'the second click arrived before the busy state rendered');
  const failed = h.render();
  assert.ok(text(failed).includes('Service unavailable.'));
  assert.equal(submitPhotos(failed).props.disabled, false, 'a failure is not shown as done, and the send can be retried');
  submitPhotos(failed).props.onClick(); await settle();
  assert.equal(h.sent.length, 2);
});

for (const [status, message] of [[413, 'The photos are too large. Retake them and try again.'],
  [429, 'Too many photo requests. Wait and try again.']]) {
  test(`a ${status} on the pending send keeps the photos and waits for the student to try again`, async () => {
    const h = pendingCapture(false, undefined, { submit: count => {
      if (count === 1) throw Object.assign(new Error(message), { status }); } });
    submitPhotos(await consentedCapture(h)).props.onClick(); await settle();
    const failed = h.render();
    assert.ok(nodes(failed).some(node => node.props?.role === 'alert' && text(node).includes(message)));
    assert.equal(nodes(failed).find(node => node.type === 'Camera').props.captures.length, 7, 'the photos stay for a retry');
    await settle();
    assert.equal(h.sent.length, 1, 'nothing is sent again on its own');
    submitPhotos(h.render()).props.onClick(); await settle();
    assert.equal(h.sent.length, 2);
  });
}

test('a per-photo rejection keeps its "Capture N of 7" detail and reopens only that photo', async () => {
  const detail = 'Capture 3 of 7: Face not centred. Retake this photo.';
  const h = pendingCapture(false, undefined, { submit: () => { throw Object.assign(new Error(detail), { status: 422 }); } });
  submitPhotos(await consentedCapture(h)).props.onClick(); await settle();
  let camera = nodes(h.render()).find(node => node.type === 'Camera');
  assert.deepEqual(plain(camera.props.rejection), { index: 2, message: detail });
  assert.equal(nodes(h.render()).some(node => node.props?.role === 'alert'), false, 'the camera card shows the reason once');
  camera.props.onChange(Array.from({ length: 7 }, (_, i) => ({ photo: 'retaken-' + i })));
  camera = nodes(h.render()).find(node => node.type === 'Camera');
  assert.equal(camera.props.rejection, null, 'the retaken photo clears the rejection');
});

test('a "Capture N of 7" reason stays visible when the camera is not showing its result card', async () => {
  const detail = 'Capture 3 of 7: Face not centred. Retake this photo.';
  const alertText = view => nodes(view).filter(node => node.props?.role === 'alert').map(node => text(node));
  let h = pendingCapture(false, undefined, { submit: () => { throw Object.assign(new Error(detail), { status: 422 }); } });
  submitPhotos(await consentedCapture(h)).props.onClick(); await settle();
  nodes(h.render()).find(node => node.type === 'Camera').props.onRetakeChange(2);
  assert.ok(alertText(h.render()).some(value => value.includes(detail)), 'while photo 3 is retaken the reason stays on the page');
  h = pendingCapture(false, undefined, { submit: () => { throw Object.assign(new Error(detail), { status: 422 }); } });
  submitPhotos(await consentedCapture(h)).props.onClick(); await settle();
  nodes(h.render()).find(node => node.type === 'input').props.onChange({ target: { checked: false } });
  assert.ok(alertText(h.render()).some(value => value.includes(detail)), 'withdrawing the tick hides the camera, not the reason');
});

test('a conflict on submission reads the latest permission and closes the camera when capture is no longer allowed', async () => {
  const conflict = Object.assign(new Error('Your registration changed. Refresh and try again.'), { status: 409 });
  for (const [after, open] of [[{ captureAllowed: false, faceSetup: 'NONE' }, false],
    [{ captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' }, true]]) {
    const h = pendingCapture(true, undefined, { submit: () => { throw conflict; },
      statuses: [{ captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' }, { captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' }, after] });
    submitPhotos(await consentedCapture(h)).props.onClick(); await settle();
    const reads = h.statusReads();
    h.render(); await settle(); h.render(); await settle();
    const view = h.render();
    assert.equal(h.statusReads(), reads + 1, 'the latest status is read again');
    assert.equal(nodes(view).some(node => node.type === 'Camera'), open, JSON.stringify(after));
    assert.ok(text(view).includes('Your registration changed'));
    if (open) assert.ok(submitPhotos(view), 'a still-allowed capture keeps the seven photos for another try');
  }
});

test('a one-photo check that lost its permission closes the camera at once and reads the permission again', async () => {
  const allowed = { captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  for (const [after, open] of [[{ captureAllowed: false, faceSetup: 'NONE' }, false], [allowed, true],
    [new Error('Status unavailable.'), false]]) {
    const label = after instanceof Error ? 'read failure' : JSON.stringify(after);
    const h = pendingCapture(true, undefined, { statuses: [allowed, allowed, after] });
    h.render(); await settle();
    nodes(h.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
    h.render(); await settle();
    nodes(h.render()).find(node => node.type === 'Camera').props.onChange([{ photo: 'kept-0' }]);
    const reads = h.statusReads();
    nodes(h.render()).find(node => node.type === 'Camera').props.onAccessLost('Consent changed.');
    assert.equal(nodes(h.render()).some(node => node.type === 'Camera'), false, 'the camera closes before the answer: ' + label);
    h.render(); await settle(); h.render(); await settle();
    const view = h.render();
    assert.equal(h.statusReads(), reads + 1, label);
    const camera = nodes(view).find(node => node.type === 'Camera');
    assert.equal(!!camera, open, label);
    if (open) assert.equal(camera.props.captures.length, 1, 'a still-allowed capture keeps its photo');
    else {
      assert.equal(nodes(view).find(node => node.type === 'input').props.checked, false, 'a refusal clears the consent: ' + label);
      assert.ok(nodes(view).some(node => node.props?.role === 'alert'), label);
    }
  }
});

test('a provider or backup change on the recheck drops the consent and stops the camera', async () => {
  const local = { faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-v1', provider: 'local', localBackup: false };
  for (const changed of [{ ...local, provider: 'cares' }, { ...local, localBackup: true }, { ...local, minorNoticeVersion: 'minor-v2' }]) {
    const h = pendingCapture(true, [local, changed]);
    h.render(); await settle();
    nodes(h.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
    h.render(); await settle();
    // React renders again at once after a state update during render; the harness needs the extra render.
    assert.equal(nodes(h.render()).some(node => node.type === 'Camera'), false, JSON.stringify(changed));
    const view = h.render();
    assert.equal(nodes(view).find(node => node.type === 'input').props.checked, false);
    assert.ok(text(view).includes('The face-data notice changed. Read it again and agree before taking photos.'));
    assert.equal(h.sent.length, 0);
  }
});

test('the approval photo state follows the latest review: removed, expired or new photos replace the queue row', () => {
  const pending = { attendanceMode: 'FACE', state: 'PENDING', photos: Array(7).fill('p') };
  assert.equal(consent.reviewedFaceSetup('NONE', pending), 'PHOTOS_PENDING');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'MANUAL', state: 'NOT_REQUESTED', photos: [] }), 'NONE');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'EXPIRED', photos: [] }), 'PHOTOS_EXPIRED');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'PENDING', photos: [] }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'REJECTED', photos: [] }), 'NONE');
  assert.equal(consent.reviewedFaceSetup('READY_TO_CAPTURE', { attendanceMode: 'FACE_LATER', state: 'PENDING', photos: [] }), 'READY_TO_CAPTURE');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE_LATER', state: 'PENDING', photos: [] }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('NONE', { attendanceMode: 'SOMETHING_NEW', state: 'PENDING', photos: [] }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('AWAITING_GUARDIAN', null), 'AWAITING_GUARDIAN');
  // An incomplete set or a state this client does not know never reads as "no photo decision needed".
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'PENDING', photos: Array(3).fill('p') }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'FUTURE', photos: [] }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('NONE', { attendanceMode: 'FACE', photos: [] }), 'UNKNOWN');
  assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'APPROVED', photos: [] }), 'NONE');
  assert.equal(consent.reviewedFaceSetup('READY_TO_CAPTURE', { attendanceMode: 'FACE_LATER', state: 'FUTURE', photos: [] }), 'UNKNOWN');
  // A malformed photo list is never a reviewable set.
  for (const photos of [null, undefined, 'abcdefg', { length: 7 }, [1, 2, 3, 4, 5, 6, 7]])
    assert.equal(consent.reviewedFaceSetup('PHOTOS_PENDING', { attendanceMode: 'FACE', state: 'PENDING', photos }), 'UNKNOWN', String(photos));
});

test('an incomplete photo set or an unknown photo state blocks approval and offers a reload', async () => {
  const student = { id: 'student', fullName: 'Adult', studentNumber: null, universityEmail: 'adult@example.test',
    attendanceMode: 'FACE', faceSetup: 'PHOTOS_PENDING', guardianCheck: { required: false, currentStep: 'READY' } };
  for (const faceReview of [
    { attendanceMode: 'FACE', state: 'PENDING', expiresAt: null, photos: Array(3).fill('data:image/jpeg;base64,AA=='), photoRevision: 'rev-3' },
    { attendanceMode: 'FACE', state: 'PENDING', expiresAt: null, photos: null, photoRevision: 'rev-0' },
    { attendanceMode: 'FACE', state: 'FUTURE', expiresAt: null, photos: [], photoRevision: null },
  ]) {
    const h = reviewHarness(student, faceReview);
    h.render(); await settle();
    const view = h.render();
    assert.equal(approveButton(view).props.disabled, true, faceReview.state);
    assert.match(text(footerIssue(view)), /Face setup needs checking\. Reload the photos/);
    assert.ok(nodes(view).some(node => node.type === 'button' && node.props.children === 'Reload photos'));
    // The photo panel gets the unknown state, so it shows the reload notice and no decision on a partial set.
    const panel = nodes(view).find(node => node.props && 'reviewable' in node.props && 'review' in node.props);
    assert.equal(panel.props.faceSetup, 'UNKNOWN');
    assert.equal(panel.props.reviewable, false);
  }
});

test('a save that keeps the main guardian revision, such as a phone number or a secondary guardian, keeps the camera', async () => {
  const saves = [];
  const render = editorHarness({ request: async () => selfProfile() });
  const saved = selfProfile();
  const phone = withGuardians(saved, [{ ...api.profileDraft(saved).guardians[0], phone: '021 999 0000' }]);
  const view = render(saved, true, phone, false, { faceSetup: 'READY_TO_CAPTURE', onSaved: change => saves.push(plain(change)) });
  assert.equal(nodes(view).some(node => node.props?.name === 'faceLossAcknowledged'), false);
  submit(view);
  await settle();
  assert.deepEqual(saves, [{ mainGuardianChanged: false }]);
});

const MINOR_FACE_ON = { faceEnabled: true, noticeVersion: 'adult-v1', minorFaceEnabled: true, minorNoticeVersion: 'minor-v1', provider: 'local' };
function pendingRegistration(summary, guardianVerified, accountEmail = true, manualCalls = [], profileOverrides = {},
  options = MINOR_FACE_ON) {
  const state = []; let cursor = 0; const effects = new Map(); const requests = [];
  const react = { ...require('react'),
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = initial;
      return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(callback, deps) { const index = cursor++; const key = JSON.stringify(deps);
      if (effects.get(index) !== key) { effects.set(index, key); callback(); } },
  };
  const read = value => (typeof value === 'function' ? value() : value);
  // profileOverrides may be an object, or a function that returns one, a promise of one, or throws.
  const profile = async () => selfProfile({ guardians: [{ ...verifiedMain, emailVerifiedAt: read(guardianVerified) ? 'now' : null }],
    ...(await read(profileOverrides)) });
  const Pending = load('PendingRegistration.tsx', {
    react, 'react/jsx-runtime': jsx, './PendingFaceCapture': 'PendingFaceCapture', './ManualSwitchDialog': 'ManualSwitchDialog',
    '../../lib/apiClient': { apiMessage: error => error.message, request: async () => read(options) },
    '../../lib/workflowCapabilities': { useWorkflowCapabilities: () => ({ capabilities: { accountEmail }, error: '' }) },
    '../../lib/studentApi': { getRegistrationAttendance: async () => read(summary),
      chooseManualAttendance: async id => { manualCalls.push(id); if (manualCalls.fail) throw new Error('Could not switch.'); } },
    './profileApi': { getSelfProfile: async () => profile(), mainGuardian: api.mainGuardian,
      requestContactVerification: async purpose => {
        requests.push(purpose); if (requests.wait) await requests.wait; if (requests.fail) throw new Error('Email unavailable.');
      } },
  }).default;
  const render = (props = {}) => { cursor = 0; return Pending({ studentId: 'student-1', ...props }); };
  return { render, requests };
}

test('a face path that cannot complete never asks the student to wait for a face consent or photos', async () => {
  const waiting = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: false, faceSetup: 'AWAITING_GUARDIAN' };
  const ready = { ...waiting, captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  for (const [summary, options] of [[waiting, { ...MINOR_FACE_ON, provider: 'openvino' }], [waiting, { ...MINOR_FACE_ON, minorFaceEnabled: false }],
    [ready, { ...MINOR_FACE_ON, faceEnabled: false }]]) {
    const h = pendingRegistration(summary, true, true, [], {}, options);
    h.render(); await settle();
    const view = h.render();
    const label = JSON.stringify(options);
    assert.ok(!text(view).includes('decide on face attendance'), label);
    assert.ok(!text(view).includes('Your guardian agreed to face attendance'), label);
    assert.ok(text(view).includes('Face attendance is not available for students under 18 right now'), label);
    // This guardian verified the email and gave signup permission, so nothing is left to ask them by email.
    assert.ok(text(view).includes('has already given permission for the signup'), label);
    assert.ok(!text(view).includes('still needs to give permission'), label);
    assert.equal(nodes(view).some(node => node.type === 'button' && /face photos/.test(text(node))), false, label);
    assert.ok(nodes(view).some(node => node.type === 'button' && node.props.children === 'Use manual attendance'), label);
    assert.equal(nodes(view).some(node => node.type === 'button' && /Email my main guardian/.test(text(node))), false,
      'the server refuses a new email to a verified guardian on a closed face path');
  }
  // A guardian who has not verified yet still gives signup permission through the verification email.
  const unverified = pendingRegistration(waiting, false, true, [],
    { guardians: [{ ...verifiedMain, emailVerifiedAt: null, signupConsentedAt: null }] }, { ...MINOR_FACE_ON, minorFaceEnabled: false });
  unverified.render(); await settle();
  const pendingView = unverified.render();
  assert.ok(text(pendingView).includes('still needs to give permission for the signup itself'));
  assert.ok(text(pendingView).includes('Send main guardian verification'));
  // An adult's face path closes only when face registration itself is off; OpenVINO serves adults.
  const adult = { dateOfBirth: '2000-01-01' };
  const expired = { attendanceMode: 'FACE', faceReviewState: 'EXPIRED', captureAllowed: true, faceSetup: 'PHOTOS_EXPIRED' };
  const off = pendingRegistration(expired, true, true, [], adult, { ...MINOR_FACE_ON, faceEnabled: false });
  off.render(); await settle();
  assert.ok(text(off.render()).includes('AI face registration is currently unavailable'));
  const openvino = pendingRegistration(expired, true, true, [], adult, { ...MINOR_FACE_ON, provider: 'openvino', minorFaceEnabled: false });
  openvino.render(); await settle();
  assert.ok(nodes(openvino.render()).some(node => node.type === 'button' && node.props.children === 'Take face photos again'));
});

test('a pending status read that cannot be applied shows its error and keeps capture closed', async () => {
  const ready = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  const broken = { guardians: [{ ...verifiedMain, get emailVerifiedAt() { throw new Error('Guardian details could not be read.'); } }] };
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const h = pendingRegistration(ready, true, true, [], broken);
    h.render(); await settle();
    const view = h.render();
    assert.ok(text(view).includes('Guardian details could not be read.'));
    assert.equal(nodes(view).some(node => node.type === 'button' && /face photos/.test(text(node))), false,
      'capture is not offered until both reads are applied');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.deepEqual(unhandled, [], 'the failure is handled, not left as an unhandled rejection');
});

test('only the pressed profile button shows its progress (U2)', () => {
  const render = editorHarness();
  const minorProfile = selfProfile({ guardians: [{ ...verifiedMain, emailVerifiedAt: null }] });
  const label = (view, pattern) => nodes(view).filter(node => node.type === 'button').map(node => text(node.props.children))
    .find(value => pattern.test(value));
  const saving = render(minorProfile, true, api.profileDraft(minorProfile), false, { action: 'save' });
  assert.equal(label(saving, /Sav/), '"Saving…"');
  assert.equal(label(saving, /guardian verification|Requesting/), '"Send main guardian verification"');
  const emailing = render(minorProfile, true, api.profileDraft(minorProfile), false, { action: 'GUARDIAN_VERIFICATION' });
  assert.equal(label(emailing, /Requesting/), '"Requesting email…"');
  assert.equal(label(emailing, /Verify login email/), '"Verify login email"', 'the other email button keeps its label');
  assert.equal(label(emailing, /Save/), '"Save profile"');
});

test('the guardian email button shows progress and sends one request however fast it is pressed (U2)', async () => {
  const waiting = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: false, faceSetup: 'AWAITING_GUARDIAN' };
  const h = pendingRegistration(waiting, true);
  h.render(); await settle();
  const button = () => nodes(h.render()).find(node => node.type === 'button' && /main guardian|Requesting email/.test(text(node.props.children)));
  let release; h.requests.wait = new Promise(resolve => { release = resolve; }); h.requests.fail = true;
  const click = button().props.onClick; click(); click();
  assert.equal(h.requests.length, 1, 'a double click sends one request');
  assert.deepEqual([button().props.children, button().props.disabled], ['Requesting email…', true]);
  assert.ok(nodes(h.render()).some(node => node.type === 'button' && node.props.children === 'Use manual attendance'
    && !node.props.disabled), 'the manual switch does not conflict with the email');
  release(); await settle();
  assert.ok(text(h.render()).includes('Email unavailable.'));
  h.requests.wait = null; h.requests.fail = false;
  button().props.onClick(); await settle();
  assert.equal(h.requests.length, 2, 'a failed request can be tried again');
});

test('profile results appear beside the control that produced them, after the request ends (U1)', async () => {
  const minorProfile = selfProfile({ guardians: [{ ...verifiedMain, emailVerifiedAt: null }] });
  const draft = api.profileDraft(minorProfile);
  const form = view => nodes(view).find(node => node.type === 'form');
  const status = view => nodes(view).find(node => node.props?.['aria-label'] === 'Verification status');
  const has = (view, role, words) => nodes(view).some(node => node.props?.role === role && node.props.children === words);
  let render = editorHarness();
  const saved = render(minorProfile, true, draft, false, { outcomeFor: 'save', message: 'Profile saved.' });
  assert.ok(has(form(saved), 'status', 'Profile saved.'));
  assert.ok(!has(status(saved), 'status', 'Profile saved.'));
  const failed = render(minorProfile, true, draft, false, { outcomeFor: 'email', error: 'Too many requests.' });
  assert.ok(has(status(failed), 'alert', 'Too many requests.'), 'a failed email shows its reason beside the email buttons');
  assert.ok(!has(form(failed), 'alert', 'Too many requests.'));
  const loadError = render(minorProfile, true, draft, false, { error: 'Profile could not be read.' });
  assert.ok(has(loadError, 'alert', 'Profile could not be read.'));
  assert.ok(!has(form(loadError), 'alert', 'Profile could not be read.') && !has(status(loadError), 'alert', 'Profile could not be read.'));
  // The guardian email notice says the request was accepted, never that it was delivered.
  render = editorHarness({ request: async () => undefined });
  const view = render(minorProfile, true, draft);
  nodes(view).find(node => node.type === 'button' && text(node.props.children) === '"Send main guardian verification"').props.onClick();
  await settle();
  assert.deepEqual(render.sets.filter(([index]) => index === 3).map(([, value]) => value),
    ['', 'Verification email requested. Ask your guardian to check their inbox and spam folder.']);
  assert.deepEqual(render.sets.filter(([index]) => index === 10).map(([, value]) => value), ['email']);
});

test('admin decisions are confirmed in the page toast only after they succeed (U1)', async () => {
  let fail = true;
  const h = queueHarness([Promise.resolve([queueRow('a'), queueRow('b')])], {
    reject: async () => { if (fail) throw new Error('Registration changed.'); } });
  h.render(); await settleOnce(); h.render();
  nodes(h.render()).find(node => node.props?.['aria-label'] === "Approve a's registration").props.onClick();
  nodes(h.render()).find(node => node.type === 'auth/RegistrationReview').props.onApprove({ identityConfirmed: true });
  assert.deepEqual(h.toasts, [], 'nothing is announced while the request runs');
  await settleOnce(); h.render();
  assert.deepEqual(h.toasts, ["Approved a's registration."]);
  assert.ok(nodes(h.render()).some(node => node.type === 'Toast' && node.props.message === "Approved a's registration."));
  nodes(h.render()).find(node => node.props?.['aria-label'] === "Reject b's registration").props.onClick();
  const confirmReject = () => nodes(nodes(h.render()).find(node => node.type === 'Modal').props.footer)
    .find(node => node.type === 'button' && text(node.props.children).includes('Reject registration')).props.onClick();
  confirmReject(); await settleOnce(); h.render();
  assert.deepEqual(h.toasts, ["Approved a's registration."], 'a failed rejection is not announced as done');
  fail = false;
  confirmReject(); await settleOnce(); h.render();
  assert.deepEqual(h.toasts.at(-1), "Rejected b's registration.");
});

test('approve and reject send one decision however fast they are pressed (U2)', async () => {
  const calls = []; let release;
  const h = queueHarness([Promise.resolve([queueRow('a')])], { approve: async id => { calls.push(id); await new Promise(resolve => { release = resolve; }); } });
  h.render(); await settleOnce(); h.render();
  nodes(h.render()).find(node => node.props?.['aria-label'] === "Approve a's registration").props.onClick();
  const review = nodes(h.render()).find(node => node.type === 'auth/RegistrationReview');
  review.props.onApprove({ identityConfirmed: true }); review.props.onApprove({ identityConfirmed: true });
  assert.deepEqual(calls, ['a']);
  release(); await settleOnce();
  // The guard is per student: a decision on someone else is never dropped silently.
  const rejected = []; let releaseA;
  const two = queueHarness([Promise.resolve([queueRow('a'), queueRow('b')])], {
    approve: () => new Promise(resolve => { releaseA = resolve; }), reject: async id => { rejected.push(id); } });
  two.render(); await settleOnce(); two.render();
  nodes(two.render()).find(node => node.props?.['aria-label'] === "Approve a's registration").props.onClick();
  nodes(two.render()).find(node => node.type === 'auth/RegistrationReview').props.onApprove({ identityConfirmed: true });
  nodes(two.render()).find(node => node.props?.['aria-label'] === "Reject b's registration").props.onClick();
  const confirmReject = nodes(nodes(two.render()).find(node => node.type === 'Modal').props.footer)
    .find(node => node.type === 'button' && text(node.props.children).includes('Reject registration')).props.onClick;
  confirmReject(); confirmReject();
  assert.deepEqual(rejected, ['b']);
  releaseA(); await settleOnce();
});

// The pending panel renders the camera inside a fragment so that the switch dialog can sit beside it.
function cameraOf(view) { return nodes(view).find(node => node.type === 'PendingFaceCapture'); }

test('opening and cancelling the switch dialog from the camera keeps the camera where it is (U3)', async () => {
  const ready = { attendanceMode: 'FACE', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  const manualCalls = [];
  const h = pendingRegistration(ready, true, true, manualCalls, { dateOfBirth: '2000-01-01' });
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  // React keeps a component's state only while its element type stays at the same place in the tree.
  const shape = view => [String(view.type), [view.props.children].flat().map(child => child ? child.type : null)];
  const closed = shape(h.render());
  cameraOf(h.render()).props.onUseManualAttendance();
  const open = shape(h.render());
  nodes(h.render()).find(node => node.type === 'ManualSwitchDialog').props.onCancel();
  const cancelled = shape(h.render());
  assert.deepEqual(closed, [open[0], ['PendingFaceCapture', null]]);
  assert.deepEqual(open[1], ['PendingFaceCapture', 'ManualSwitchDialog']);
  assert.deepEqual(cancelled, closed);
  assert.equal(manualCalls.length, 0);
});

test('the pending switch to manual attendance asks first: cancel sends nothing, confirm sends one request (U3)', async () => {
  const pending = { attendanceMode: 'FACE', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'PHOTOS_PENDING' };
  const manualCalls = [];
  const h = pendingRegistration(pending, true, true, manualCalls, { dateOfBirth: '2000-01-01' });
  h.render(); await settle();
  const dialog = () => nodes(h.render()).find(node => node.type === 'ManualSwitchDialog');
  const open = () => nodes(h.render()).find(node => node.type === 'button'
    && node.props.children === 'Remove photos and use manual attendance').props.onClick();
  open();
  assert.deepEqual(plain([dialog().props.photosPending, dialog().props.externalCopies]), [true, false]);
  dialog().props.onCancel();
  assert.equal(dialog(), undefined, 'Cancel, Esc and close all end in onCancel');
  await settle();
  assert.equal(manualCalls.length, 0);
  open();
  const confirm = dialog().props.onConfirm; confirm(); confirm();
  await settle();
  assert.equal(manualCalls.length, 1, 'a double click on confirm sends one request');
  assert.equal(dialog(), undefined);
  assert.ok(text(h.render()).includes('Manual attendance selected.'));
});

test('a failed switch keeps the dialog open with the reason and never reports it as done (U3)', async () => {
  const ready = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  const manualCalls = []; manualCalls.fail = true;
  const h = pendingRegistration(ready, true, true, manualCalls);
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Use manual attendance').props.onClick();
  let dialog = nodes(h.render()).find(node => node.type === 'ManualSwitchDialog');
  assert.equal(dialog.props.photosPending, false, 'no photos are waiting, so none are said to be deleted');
  dialog.props.onConfirm(); await settle();
  const view = h.render();
  dialog = nodes(view).find(node => node.type === 'ManualSwitchDialog');
  assert.equal(dialog.props.error, 'Could not switch.');
  assert.equal(dialog.props.busy, false, 'the switch can be tried again');
  assert.ok(!text(view).includes('Manual attendance selected.'));
  // The camera's own "Use manual attendance" link opens the same dialog.
  manualCalls.fail = false; dialog.props.onCancel();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  cameraOf(h.render()).props.onUseManualAttendance();
  assert.ok(nodes(h.render()).some(node => node.type === 'ManualSwitchDialog'));
  assert.equal(manualCalls.length, 1);
});

test('an email answer that arrives after the switch or a guardian change never replaces what is shown now', async () => {
  const waiting = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: false, faceSetup: 'AWAITING_GUARDIAN' };
  const emailButton = view => nodes(view).find(node => node.type === 'button' && /Email my main guardian/.test(text(node)));
  for (const fail of [false, true]) {
    const h = pendingRegistration(waiting, true, true, []);
    h.render(); await settle();
    const gate = deferred(); h.requests.wait = gate.promise; h.requests.fail = fail;
    emailButton(h.render()).props.onClick();
    nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Use manual attendance').props.onClick();
    nodes(h.render()).find(node => node.type === 'ManualSwitchDialog').props.onConfirm(); await settle();
    assert.ok(text(h.render()).includes('Manual attendance selected.'));
    gate.resolve(); await settle();
    const view = text(h.render());
    assert.ok(view.includes('Manual attendance selected.'), 'fail=' + fail);
    assert.ok(!view.includes('take your photos') && !view.includes('Email unavailable.'), 'fail=' + fail);
  }
  const changed = pendingRegistration(waiting, true, true, []);
  changed.render(); await settle();
  const gate = deferred(); changed.requests.wait = gate.promise;
  emailButton(changed.render()).props.onClick();
  changed.render({ guardianChangeKey: 1 });
  gate.resolve(); await settle();
  assert.ok(!text(changed.render({ guardianChangeKey: 1 })).includes('Verification email requested'), 'a new main guardian makes the answer stale');
});

test('the switch dialog names only what really happens to the photos (U3)', () => {
  const Dialog = load('ManualSwitchDialog.tsx', { '../../components/Modal': 'Modal', 'react/jsx-runtime': jsx }).default;
  const cancel = () => {};
  const render = props => Dialog({ busy: false, error: '', onConfirm() {}, onCancel: cancel, ...props });
  const footer = view => nodes(view.props.footer).filter(node => node.type === 'button').map(node => text(node.props.children));
  const withPhotos = render({ photosPending: true, externalCopies: false });
  assert.equal(withPhotos.props.title, 'Switch to manual attendance?');
  assert.equal(withPhotos.props.role, 'alertdialog');
  assert.equal(withPhotos.props.onClose, cancel, 'Esc and the close button cancel');
  assert.match(withPhotos.props.subtitle, /photos waiting in ClassLens are deleted/);
  assert.doesNotMatch(withPhotos.props.subtitle, /CARES/);
  assert.deepEqual(footer(withPhotos), ['"Cancel"', '"Remove photos and switch"']);
  const cares = render({ photosPending: true, externalCopies: true });
  assert.match(cares.props.subtitle, /CARES laboratory service may keep copies/);
  const none = render({ photosPending: false, externalCopies: true });
  assert.doesNotMatch(none.props.subtitle, /deleted|CARES/);
  assert.deepEqual(footer(none), ['"Cancel"', '"Switch to manual attendance"']);
  const busy = render({ photosPending: true, externalCopies: false, busy: true });
  assert.equal(busy.props.closeDisabled, true);
  assert.ok(text(render({ photosPending: false, externalCopies: false, error: 'Could not switch.' })).includes('Could not switch.'));
});

test('a saved main guardian change makes the pending panel read the registration again and close an open camera', async () => {
  let current = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  let verified = true;
  const manualCalls = []; const changes = [];
  const onChanged = () => changes.push('changed');
  const h = pendingRegistration(() => current, () => verified, true, manualCalls);
  h.render({ onChanged }); await settle();
  nodes(h.render({ onChanged })).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  assert.ok(cameraOf(h.render({ onChanged })));
  // The guardian had acted, so the server ended face consent when the profile was saved (contract 10).
  current = { attendanceMode: 'MANUAL', faceReviewState: 'NOT_REQUESTED', captureAllowed: false, faceSetup: 'NONE' };
  verified = false;
  h.render({ statusKey: 1, onChanged }); await settle();
  let view = h.render({ statusKey: 1, onChanged });
  assert.equal(cameraOf(view), undefined, 'the camera closes once capture is no longer allowed');
  assert.ok(text(view).includes('Your registration uses manual attendance and does not need face photos.'));
  // A correction before the guardian acted keeps the face path, waiting for the new guardian.
  current = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: false, faceSetup: 'AWAITING_GUARDIAN' };
  h.render({ statusKey: 2, onChanged }); await settle();
  view = h.render({ statusKey: 2, onChanged });
  assert.ok(text(view).includes('Waiting for your main guardian.'));
  assert.ok(text(view).includes('Send main guardian verification'), 'the new guardian is emailed from the profile');
  // A change made here asks the page to refresh every reader of the registration.
  nodes(view).find(node => node.type === 'button' && node.props.children === 'Use manual attendance').props.onClick();
  nodes(h.render({ statusKey: 2, onChanged })).find(node => node.type === 'ManualSwitchDialog').props.onConfirm();
  await settle();
  assert.deepEqual(manualCalls, ['student-1']);
  assert.deepEqual(changes, ['changed']);
  const page = fs.readFileSync(path.join(__dirname, '../src/pages/PendingApproval.tsx'), 'utf8').replace(/\s+/g, ' ');
  assert.match(page, /<SelfProfileEditor pending statusKey=\{statusKey\} onSaved=\{profileSaved\} \/>/);
  assert.match(page, /<PendingRegistration studentId=\{user\.id\} statusKey=\{statusKey\} onChanged=\{refreshStatus\} guardianChangeKey=\{guardianChangeKey\} \/>/);
  assert.match(page, /if \(mainGuardianChanged\) setGuardianChangeKey\(key => key \+ 1\); refreshStatus\(\);/);
});

test('a new main guardian revision closes a minor\'s open camera at once, before the status is read again', async () => {
  const ready = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  const h = pendingRegistration(ready, true);
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  assert.ok(cameraOf(h.render()));
  // The status read has not answered yet, so the old summary still allows capture; the new revision alone closes it.
  h.render({ guardianChangeKey: 1 });
  assert.equal(cameraOf(h.render({ guardianChangeKey: 1 })), undefined);
  // An adult's capture does not depend on the guardian, so the camera stays open.
  const expired = { attendanceMode: 'FACE', faceReviewState: 'EXPIRED', captureAllowed: true, faceSetup: 'PHOTOS_EXPIRED' };
  const adult = pendingRegistration(expired, true, true, [], { dateOfBirth: '1990-01-01' });
  adult.render(); await settle();
  nodes(adult.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos again').props.onClick();
  adult.render({ guardianChangeKey: 1 });
  assert.ok(cameraOf(adult.render({ guardianChangeKey: 1 })));
});

test('after a new main guardian, capture stays off until a fresh read succeeds; a failed read shows the error and a retry', async () => {
  const ready = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  let status = () => ready; let profileFails = false;
  const h = pendingRegistration(() => status(), true, true, [], () => { if (profileFails) throw new Error('profile down'); return {}; });
  const button = (view, label) => nodes(view).find(node => node.type === 'button' && node.props.children === label);
  const props = { statusKey: 1, guardianChangeKey: 1 };
  h.render(); await settle();
  button(h.render(), 'Take face photos').props.onClick();
  assert.ok(cameraOf(h.render()));
  // A slow answer: the camera closes at once and the old permission cannot reopen it.
  let fail;
  status = () => new Promise((resolve, reject) => { fail = reject; });
  h.render(props);
  let view = h.render(props);
  assert.equal(cameraOf(view), undefined);
  assert.ok(text(view).includes('Checking your registration'));
  assert.equal(button(view, 'Take face photos'), undefined);
  // The status read fails: the error and a retry show, and capture stays off.
  fail(new Error('status down')); await settle();
  view = h.render(props);
  assert.ok(text(view).includes('could not be read, so face photos stay off until it loads.'));
  assert.ok(text(view).includes('status down'));
  assert.equal(button(view, 'Take face photos'), undefined);
  // The retry reads the status but not the profile: still off.
  status = () => ready; profileFails = true;
  button(view, 'Try again').props.onClick();
  h.render(props); await settle();
  view = h.render(props);
  assert.ok(text(view).includes('profile down'));
  assert.equal(button(view, 'Take face photos'), undefined);
  // A retry that reads both shows what the server allows now.
  profileFails = false;
  button(view, 'Try again').props.onClick();
  h.render(props); await settle();
  view = h.render(props);
  assert.doesNotMatch(text(view), /could not be read/);
  assert.ok(button(view, 'Take face photos'));
});

test('a status refusal closes the camera even when the profile read fails', async () => {
  let status = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  let profileFails = false;
  const h = pendingRegistration(() => status, true, true, [], () => { if (profileFails) throw new Error('profile down'); return {}; });
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  status = { attendanceMode: 'MANUAL', faceReviewState: 'NOT_REQUESTED', captureAllowed: false, faceSetup: 'NONE' };
  profileFails = true;
  h.render({ statusKey: 1 }); await settle();
  const view = h.render({ statusKey: 1 });
  assert.equal(cameraOf(view), undefined);
  assert.ok(text(view).includes('profile down'));
});

test('a status refusal closes the camera before a slow profile read answers', async () => {
  let status = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: true, faceSetup: 'READY_TO_CAPTURE' };
  let slowProfile = false; let finishProfile;
  const h = pendingRegistration(() => status, true, true, [],
    () => (slowProfile ? new Promise(resolve => { finishProfile = () => resolve({}); }) : {}));
  h.render(); await settle();
  nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Take face photos').props.onClick();
  status = { attendanceMode: 'MANUAL', faceReviewState: 'NOT_REQUESTED', captureAllowed: false, faceSetup: 'NONE' };
  slowProfile = true;
  h.render({ statusKey: 1 }); await settle();
  let view = h.render({ statusKey: 1 });
  assert.equal(cameraOf(view), undefined, 'closed while the profile read is still pending');
  assert.ok(text(view).includes('Checking your registration'));
  finishProfile(); await settle();
  view = h.render({ statusKey: 1 });
  assert.ok(text(view).includes('Your registration uses manual attendance and does not need face photos.'));
});

test('a minor waiting for a verified guardian can ask for the face consent email; nothing is sent automatically', async () => {
  const waiting = { attendanceMode: 'FACE_LATER', faceReviewState: 'PENDING', captureAllowed: false, faceSetup: 'AWAITING_GUARDIAN' };
  const h = pendingRegistration(waiting, true);
  h.render(); await settle();
  let view = h.render();
  assert.ok(text(view).includes('No email is sent until you ask for it.'));
  const button = () => nodes(h.render()).find(node => node.type === 'button' && node.props.children === 'Email my main guardian about face attendance');
  assert.equal(h.requests.length, 0);
  await button().props.onClick();
  await settle();
  assert.deepEqual(h.requests, ['GUARDIAN_VERIFICATION']);
  // The API only accepts the request (202), so the page does not claim the email was delivered.
  assert.ok(text(h.render()).includes('Verification email requested. Ask your guardian to check their inbox and spam folder.'
    + ' After they agree, refresh this page to take your photos.'));
  assert.doesNotMatch(text(h.render()), /Email sent/);
  // An unverified guardian is emailed from the profile editor, so the page points there instead of a second button.
  const unverified = pendingRegistration(waiting, false);
  unverified.render(); await settle(); view = unverified.render();
  assert.equal(nodes(view).some(node => node.type === 'button' && /Email my main guardian/.test(String(node.props.children))), false);
  assert.ok(text(view).includes('Send main guardian verification'));
  // Without account email the button stays disabled and says so.
  const offline = pendingRegistration(waiting, true, false);
  offline.render(); await settle(); view = offline.render();
  assert.equal(nodes(view).find(node => node.type === 'button' && node.props.children === 'Email my main guardian about face attendance').props.disabled, true);
  assert.ok(text(view).includes('No email has been sent.'));
});
