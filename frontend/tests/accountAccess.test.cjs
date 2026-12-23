const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
function bundle(file, external = []) {
  return buildSync({ entryPoints: [path.join(__dirname, '../src/features/account-access', file)],
    bundle: true, write: false, platform: 'node', format: 'cjs', loader: { '.css': 'empty' }, external }).outputFiles[0].text;
}
function load(code, deps = {}) {
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, TextEncoder, crypto: require('node:crypto').webcrypto,
    require: name => deps[name] ?? require(name) });
  return module.exports;
}
const model = load(bundle('accountLinkModel.ts'));
test('proofs are accepted only from one exact fragment, not queries or redirect payloads', () => {
  const token = 'a'.repeat(43);
  assert.equal(model.parseAccountLinkHash('#account-link=' + token), token);
  assert.equal(model.parseAccountLinkHash('?account-link=' + token), null);
  for (const suffix of ['', token + '&redirect=https://evil.test', '../secret', token + '%00']) {
    assert.equal(model.parseAccountLinkHash('#account-link=' + suffix), '');
  }
});
test('reset and registration share UTF-8 password bounds and confirmation policy', () => {
  assert.equal(model.passwordIssue('好'.repeat(24), '好'.repeat(24)), '');
  assert.match(model.passwordIssue('好'.repeat(25), '好'.repeat(25)), /72 UTF-8 bytes/);
  assert.match(model.passwordIssue('short', 'short'), /8 characters/);
  assert.match(model.passwordIssue('valid-password', 'different'), /do not match/);
});
test('email screening bounds input first and uses unambiguous address/domain separators', () => {
  for (const value of ['person@example.test', 'first.last+tag@sub.example.test', 'a'.repeat(242) + '@example.test']) {
    assert.equal(model.isAccountEmail(value), true, value);
  }
  for (const value of ['', 'missing-domain@', '@example.test', 'a@@example.test', 'a@example',
    'a@.test', 'a@example.', 'a@sub..example.test', 'a b@example.test', 'a@example.test\n',
    'a'.repeat(243) + '@example.test', 'a'.repeat(100000) + '@']) {
    assert.equal(model.isAccountEmail(value), false);
  }
});
test('account access sends proof in same-origin POST body, never in route or authorization header', async () => {
  const calls = [];
  const api = load(bundle('api.ts', ['../../lib/apiClient']), { '../../lib/apiClient': {
    request: async (route, options) => { calls.push({ route, options }); return { message: 'Accepted' }; }
  } });
  await api.inspectAccountLink('secret-proof'); await api.resetAccountPassword('secret-proof', 'secret-password');
  await api.requestAccountLink('person@example.test', 'PASSWORD_RESET');
  assert.deepEqual(calls.map(call => call.route), ['/api/auth/account-links/inspect',
    '/api/auth/account-links/reset-password', '/api/auth/account-links']);
  for (const call of calls) {
    assert.equal(call.options.method, 'POST');
    assert.equal(call.options.headers.Authorization, undefined);
    assert.ok(!call.route.includes('secret'));
  }
  assert.equal(JSON.parse(calls[1].options.body).token, 'secret-proof');
});

function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  const children = [element.props?.children].flat(Infinity);
  return [element, ...children.flatMap(nodes)];
}
function formHarness(send, availability = { capabilities: { accountEmail: true, assistedActivation: true }, error: '', retry() {} }) {
  const state = []; let cursor = 0;
  const react = {
    ...require('react'),
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], value => { state[i] = value; }]; },
    useRef(initial) { const i = cursor++; return state[i] ??= { current: initial }; }
  };
  const component = load(bundle('AccountLinkRequestForm.tsx', ['react', 'react/jsx-runtime', './api', '../../lib/apiClient', '../../lib/workflowCapabilities']), {
    react, './api': { requestAccountLink: send }, '../../lib/apiClient': { apiMessage: failure => failure.message },
    '../../lib/workflowCapabilities': { useWorkflowCapabilities: () => availability },
  }).default;
  const props = { purpose: 'PASSWORD_RESET', onBack() {} };
  const render = () => { cursor = 0; return component(props); };
  return { render, props, enter(value) { nodes(render()).find(node => node.type === 'input' && node.props.type === 'email')
    .props.onChange({ target: { value } }); } };
}
test('request form prevents double submission and does not reveal whether an account exists', async () => {
  let resolve; let calls = 0;
  const h = formHarness(() => { calls++; return new Promise(done => { resolve = done; }); });
  h.enter('person@example.test');
  const first = h.render().props.onSubmit({ preventDefault() {} });
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(calls, 1);
  assert.ok(nodes(h.render()).find(node => node.type === 'button' && node.props.type === 'submit').props.disabled);
  resolve({ message: 'If this address is eligible, check your inbox.' }); await first;
  assert.ok(nodes(h.render()).some(node => node.type === 'output'));
});
test('disabled mail is an explicit failure, preserves the address and offers a retry', async () => {
  const h = formHarness(async () => { throw new Error('Account email is not configured yet; no email was sent.'); });
  h.enter('person@example.test'); await h.render().props.onSubmit({ preventDefault() {} });
  const view = nodes(h.render());
  assert.ok(view.some(node => node.props?.role === 'alert'));
  assert.ok(!view.some(node => node.type === 'output'));
  assert.equal(view.find(node => node.type === 'input').props.value, 'person@example.test');
  assert.equal(view.find(node => node.type === 'button' && node.props.type === 'submit').props.disabled, false);
});

test('unconfigured mail has no send action and cannot submit a recovery request', async () => {
  let calls = 0;
  const h = formHarness(async () => { calls++; }, { capabilities: { accountEmail: false, assistedActivation: true }, error: '' });
  const view = nodes(h.render());
  assert.equal(view.some(node => node.type === 'input' && node.props.type === 'email'), false);
  assert.equal(view.some(node => node.type === 'button' && node.props.type === 'submit'), false);
  assert(JSON.stringify(view).includes('Password recovery by email is not available'));
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(calls, 0);
});

test('local staff activation explains the administrator route without an unusable email form', () => {
  const h = formHarness(() => assert.fail('No mail should be requested'), {
    capabilities: { accountEmail: false, assistedActivation: true }, error: '',
  });
  h.props.purpose = 'STAFF_ACTIVATION';
  const view = nodes(h.render());
  assert(JSON.stringify(view).includes('single-use activation link'));
  assert.equal(view.some(node => node.props?.type === 'email'), false);
});

test('failed capability lookup offers retry without enabling an unverified mail workflow', () => {
  let retries = 0;
  const h = formHarness(() => assert.fail('No mail should be requested'), {
    capabilities: null, error: 'Server unavailable', retry() { retries++; },
  });
  const view = nodes(h.render());
  assert(view.some(node => node.props?.role === 'alert'));
  view.find(node => node.type === 'button' && node.props.children === 'Check again').props.onClick();
  assert.equal(retries, 1);
  assert.equal(view.some(node => node.props?.type === 'email'), false);
});

function capabilityHarness() {
  const state = [], effects = [], queued = [], calls = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }];
    },
    useEffect(effect, deps) {
      const i = cursor++, old = effects[i];
      if (!old || deps.some((value, n) => value !== old.deps[n])) queued.push(() => {
        old?.cleanup?.(); effects[i] = { deps, cleanup: effect() };
      });
    },
  };
  const { useWorkflowCapabilities } = load(bundle('../../lib/workflowCapabilities.ts', ['react', './apiClient']), {
    react, './apiClient': { apiMessage: error => error.message,
      request: route => new Promise((resolve, reject) => calls.push({ route, resolve, reject })) },
  });
  return { calls, render() { cursor = 0; const value = useWorkflowCapabilities(); queued.splice(0).forEach(fn => fn()); return value; },
    unmount() { effects.forEach(effect => effect?.cleanup?.()); } };
}

test('workflow availability is a read-only lookup with no assumed mail readiness', async () => {
  const h = capabilityHarness();
  assert.equal(h.render().capabilities, null);
  assert.deepEqual(h.calls.map(call => call.route), ['/api/auth/capabilities']);
  h.calls[0].resolve({ accountEmail: false, assistedActivation: true, invoiceEmail: false, reportEmail: false });
  await Promise.resolve();
  assert.equal(h.render().capabilities.accountEmail, false);
  assert.equal(h.calls.length, 1);
  h.unmount();
});

test('availability failures fail closed and retry only on request', async () => {
  const h = capabilityHarness(); h.render();
  h.calls[0].reject(new Error('Offline'));
  await Promise.resolve(); await Promise.resolve();
  assert.equal(h.render().capabilities, null);
  assert.equal(h.render().error, 'Offline');
  assert.equal(h.calls.length, 1);
  h.render().retry(); h.render();
  assert.equal(h.calls.length, 2);
  h.unmount();
  h.calls[1].resolve({ accountEmail: true }); await Promise.resolve();
  assert.equal(h.render().capabilities, null);
});

function accountPage({ details = null, loading = false, done = false } = {}) {
  let cursor = 0;
  const values = [details, loading, '', false, done, '', '', false];
  const react = {
    ...require('react'),
    useState: initial => [values[cursor++] ?? initial, () => {}],
    useRef: initial => ({ current: initial }),
    useEffect() {},
  };
  const component = load(bundle('../../pages/AccountAccessPage.tsx', [
    'react', 'react/jsx-runtime', './AuthPage', '../components/PasswordField',
    '../lib/apiClient', '../features/account-access/api',
  ]), {
    react, './AuthPage': () => null, '../components/PasswordField': () => null,
    '../lib/apiClient': { apiMessage: error => error.message }, '../features/account-access/api': {},
  }).default;
  return nodes(component({ token: 'test-proof', auth: {} }));
}

test('password reset uses an explicit submit button and navigation never submits the form', () => {
  const details = { purpose: 'PASSWORD_RESET', email: 'person@example.test' };
  const resetButtons = accountPage({ details }).filter(node => node.type === 'button');
  assert.equal(resetButtons.length, 2);
  assert.equal(resetButtons[0].props.type, 'submit');
  assert.equal(resetButtons[1].props.type, 'button');
  const doneButtons = accountPage({ details, done: true }).filter(node => node.type === 'button');
  assert.equal(doneButtons.length, 1);
  assert.equal(doneButtons[0].props.type, 'button');
});

test('link inspection and request confirmation use semantic status output with phrasing content', async () => {
  assert.equal(accountPage({ loading: true }).some(node => node.type === 'output'), true);
  const h = formHarness(async () => ({ message: 'If eligible, check your inbox.' }));
  h.enter('person@example.test');
  await h.render().props.onSubmit({ preventDefault() {} });
  const output = nodes(h.render()).find(node => node.type === 'output');
  assert.equal(output.props.children, 'If eligible, check your inbox.');
  assert.equal(nodes(output).some(node => ['h3', 'p', 'div', 'section'].includes(node.type)), false);
});

// Pure models only: the signup feature's public index also carries components and API hooks.
const signupModel = { ...load(bundle('../student-signup/profileFormModel.ts')),
  ...load(bundle('../student-signup/signupConsentModel.ts')) };
const policyContent = load(bundle('../legal-notices/policyContent.ts'));
const registrationModel = load(bundle('../../components/auth/studentRegistrationModel.ts',
  ['../../features/student-signup', '../../features/legal-notices']),
  { '../../features/student-signup': signupModel, '../../features/legal-notices': policyContent });

function registrationPage(initialMode = 'register', registrationOptions, props = {}) {
  const state = []; let cursor = 0; const submitted = [];
  const effects = []; let mounted = false;
  const react = { ...require('react'), useEffect(fn) { if (registrationOptions && !mounted) effects.push(fn); },
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; } };
  const component = load(bundle('../../pages/AuthPage.tsx', [
    'react', 'react/jsx-runtime', '../components/auth/LoginForm', '../components/auth/RegisterForm',
    '../components/auth/StudentFaceRegistrationStep', '../components/auth/studentRegistrationModel', '../lib/apiClient',
    '../lib/faceEnrollment', '../features/account-access', '../features/student-signup',
  ]), {
    react, '../components/auth/LoginForm': 'LoginForm', '../components/auth/RegisterForm': 'RegisterForm',
    '../components/auth/StudentFaceRegistrationStep': 'FaceStep',
    '../components/auth/studentRegistrationModel': registrationModel,
    '../lib/apiClient': { request: async () => registrationOptions },
    '../lib/faceEnrollment': { hasRequiredEnrollmentCaptures: captures => captures.length === 7 },
    '../features/account-access': { AccountLinkRequestForm: 'LinkRequest', ContactVerification: 'ContactVerification',
      passwordIssue: model.passwordIssue },
    '../features/student-signup': signupModel,
  }).default;
  const auth = { clearError() {}, error: '', busy: false,
    async registerStudent(payload, captures) { submitted.push({ payload, captures }); return true; } };
  return { auth, render() {
    cursor = 0; const element = component({ auth, initialMode, ...props });
    mounted = true; effects.splice(0).forEach(fn => fn());
    return element;
  }, submitted };
}

const mainGuardian = { id: 'guardian-1', name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test',
  phone: '+64 21 123 4567' };
const studentProfile = (dateOfBirth, guardians = [mainGuardian]) =>
  ({ dateOfBirth, schoolName: 'Auckland Grammar', phone: '', contactEmail: '', address: '', guardians });

const TERMS = { termsVersion: 'terms-v1', privacyVersion: 'privacy-v1' };
const FACE_OPTIONS = { faceEnabled: true, noticeVersion: 'test-notice', ...TERMS };

async function loadedPage(...args) {
  const h = registrationPage(...args);
  h.render();
  for (let i = 0; i < 3; i++) await Promise.resolve();
  return h;
}

function fillRegistration(h, dateOfBirth = '2000-01-01') {
  const details = h.render().props;
  details.onFullNameChange('New Student');
  details.onEmailChange('new@example.test'); details.onPasswordChange('strong-password');
  details.onConfirmPasswordChange('strong-password');
  details.onProfileChange(studentProfile(dateOfBirth));
  details.onContactPolicyChange(true);
  h.render().props.onTermsChange(true);
}

function fillFaceRegistration(h) {
  fillRegistration(h);
  h.render().props.onFaceConsentChange(true);
}

test('face registration stays blocked while the feature is unavailable', async () => {
  const h = await loadedPage('register', { faceEnabled: false, noticeVersion: '', ...TERMS });
  fillFaceRegistration(h);
  assert.deepEqual([...h.render().props.attendanceModes], ['FACE', 'MANUAL'], 'every adult signup may choose manual (S1)');
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted.length, 0);
  assert.equal(h.render().type, 'RegisterForm');
  assert.match(h.render().props.errorMessage, /AI face registration is currently unavailable/);
});

test('no signup is sent until the current terms and privacy versions are loaded and accepted', async () => {
  const h = registrationPage();
  fillFaceRegistration(h);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.match(h.render().props.errorMessage, /current terms could not be loaded/);
  const loaded = await loadedPage('register', FACE_OPTIONS);
  fillFaceRegistration(loaded);
  loaded.render().props.onTermsChange(false);
  await loaded.render().props.onSubmit({ preventDefault() {} });
  assert.match(loaded.render().props.errorMessage, /Terms of Use and the Privacy Statement/);
  assert.equal(h.submitted.length + loaded.submitted.length, 0);
});

test('face registration requires the capture step, current consent and all seven captures', async () => {
  const h = registrationPage('register', FACE_OPTIONS);
  assert.equal('studentNumber' in h.render().props, false, 'the form never shows a Student ID before approval');
  await Promise.resolve();
  fillFaceRegistration(h);
  assert.equal(h.render().props.minor, false);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().type, 'FaceStep');
  assert.equal(h.submitted.length, 0);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted.length, 0);
  assert.match(h.render().props.errorMessage, /Confirm consent/);
  assert.equal('onConsentChange' in h.render().props, false, 'the face step does not ask for consent a second time');
  h.render().props.onCapturesChange(Array(6).fill('capture'));
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted.length, 0);
  h.render().props.onCapturesChange(Array(7).fill('capture'));
  h.render().props.onBackToDetails();
  assert.equal(h.render().type, 'RegisterForm');
  assert.equal(h.render().props.initialSection, 'guardians', 'Back returns to the previous step, not the first one');
  assert.equal(h.render().props.faceConsent, true);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().type, 'FaceStep');
  assert.equal(h.render().props.captures.length, 7, 'the photos survive a visit to an earlier step');
  h.render().props.onBackToDetails();
  h.render().props.onFaceConsentChange(false);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted.length, 0);
  assert.match(h.render().props.errorMessage, /accept the face recognition policy/);
  h.render().props.onFaceConsentChange(true);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().props.captures.length, 0, 'withdrawing consent discards the photos');
  h.render().props.onCapturesChange(Array(7).fill('capture'));
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted.length, 1);
  const { payload, captures } = h.submitted[0];
  assert.equal(payload.attendanceMode, 'FACE');
  assert.equal(payload.consentGiven, true);
  assert.equal(payload.adultConfirmed, true);
  assert.equal(payload.noticeVersion, 'test-notice');
  assert.equal(payload.termsVersion, 'terms-v1');
  assert.equal(payload.privacyVersion, 'privacy-v1');
  assert.equal(payload.contactPolicyAccepted, true);
  assert.equal(payload.contactPolicyVersion, 'registration-guardian-contact-v1');
  assert.equal(payload.profile.dateOfBirth, '2000-01-01');
  assert.deepEqual(JSON.parse(JSON.stringify(payload.profile.guardians)), [{ name: 'Pat Parent', relationship: 'Mother',
    email: 'parent@example.test', phone: '+64 21 123 4567' }]);
  // The server issues the Student ID and the school sets Level and classes on approval.
  for (const key of ['studentNumber', 'studentNumberReservation', 'parentContacts', 'level', 'course', 'classOfferingIds'])
    assert.equal(key in payload, false, key);
  assert.equal(captures.length, 7);
});

test('an adult can choose manual attendance, even after taking photos, and nothing biometric is sent', async () => {
  // The first page has face registration unavailable: manual attendance must not depend on it.
  for (const options of [{ faceEnabled: false, noticeVersion: '', ...TERMS }, FACE_OPTIONS]) {
    const h = await loadedPage('register', options);
    fillFaceRegistration(h);
    if (options.faceEnabled) {
      await h.render().props.onSubmit({ preventDefault() {} });
      h.render().props.onCapturesChange(Array(3).fill('capture'));
      h.render().props.onUseManualAttendance();
      assert.equal(h.render().props.initialSection, 'guardians');
    } else h.render().props.onAttendanceChange('MANUAL');
    assert.equal(h.render().type, 'RegisterForm');
    assert.equal(h.render().props.attendance, 'MANUAL');
    assert.equal(h.render().props.faceConsent, false);
    await h.render().props.onSubmit({ preventDefault() {} });
    assert.equal(h.submitted.length, 1);
    const { payload, captures } = h.submitted[0];
    assert.equal(payload.attendanceMode, 'MANUAL');
    assert.equal(payload.consentGiven, false);
    assert.equal(payload.adultConfirmed, false);
    assert.equal('noticeVersion' in payload, false);
    assert.equal(captures.length, 0);
  }
});

test('an email problem found at submission is corrected without retaking the photos', async () => {
  const h = await loadedPage('register', FACE_OPTIONS);
  fillFaceRegistration(h);
  await h.render().props.onSubmit({ preventDefault() {} });
  h.render().props.onCapturesChange(Array(7).fill('capture'));
  h.auth.error = 'That email is already registered.';
  h.render().props.onChangeEmail();
  assert.equal(h.render().props.initialSection, 'account');
  assert.match(h.render().props.errorMessage, /already registered/, 'the reason stays visible beside the email');
  h.auth.error = ''; h.render().props.onEmailChange('other@example.test');
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().type, 'FaceStep');
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.submitted[0].payload.universityEmail, 'other@example.test');
  assert.equal(h.submitted[0].captures.length, 7);
});

test('changing the date of birth to under 18 discards any face consent and photos', async () => {
  const h = await loadedPage('register', FACE_OPTIONS);
  fillFaceRegistration(h);
  await h.render().props.onSubmit({ preventDefault() {} });
  h.render().props.onCapturesChange(Array(7).fill('capture'));
  h.render().props.onBackToDetails();
  h.render().props.onProfileChange(studentProfile('2015-06-01'));
  assert.equal(h.render().props.faceConsent, false);
  h.render().props.onProfileChange(studentProfile('2000-01-01'));
  h.render().props.onFaceConsentChange(true);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().props.captures.length, 0);
});

test('leaving registration asks first once details are typed, and leaves only when confirmed', () => {
  let left = 0;
  const h = registrationPage('register', undefined, { onBack() { left++; } });
  h.render().props.onBack(); assert.equal(left, 1, 'an untouched form closes straight away');
  h.render().props.onFullNameChange('New Student');
  h.render().props.onBack(); assert.equal(left, 1);
  h.render().props.leavePrompt.onStay(); assert.equal(h.render().props.leavePrompt, null);
  assert.equal(h.render().props.fullName, 'New Student');
  h.render().props.onBack(); h.render().props.leavePrompt.onLeave();
  assert.equal(left, 2); assert.equal(h.render().props.leavePrompt, null);
});

test('with the minor face flag off, a student under 18 submits manual attendance with no consent, camera or photos', async () => {
  // Face registration is unavailable here too: a minor's manual signup must not depend on it.
  const h = await loadedPage('register', { faceEnabled: false, noticeVersion: '', minorFaceEnabled: false, ...TERMS });
  fillRegistration(h, '2015-06-01');
  assert.equal(h.render().props.minor, true);
  assert.deepEqual([...h.render().props.attendanceModes], ['MANUAL']);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().type, 'RegisterForm', 'minors never reach the camera');
  assert.equal(h.render().props.errorMessage, '');
  assert.equal(h.submitted.length, 1);
  const { payload, captures } = h.submitted[0];
  assert.equal(payload.attendanceMode, 'MANUAL');
  assert.equal(payload.consentGiven, false);
  assert.equal(payload.adultConfirmed, false);
  assert.equal('noticeVersion' in payload, false);
  assert.equal(payload.termsVersion, 'terms-v1');
  assert.equal(payload.profile.guardians[0].email, 'parent@example.test');
  assert.equal(captures.length, 0);
});

test('with the minor face flag on, a student under 18 starts on manual, may consent under the minor notice and sends no photos', async () => {
  const h = await loadedPage('register', { ...FACE_OPTIONS, minorFaceEnabled: true, minorNoticeVersion: 'minor-face-local-v1' });
  fillRegistration(h, '2015-06-01');
  assert.deepEqual([...h.render().props.attendanceModes], ['MANUAL', 'FACE_LATER']);
  assert.equal(h.render().props.attendance, 'MANUAL', 'manual attendance is the default under 18');
  h.render().props.onAttendanceChange('FACE_LATER');
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.match(h.render().props.errorMessage, /face-data notice for students under 18/);
  assert.equal(h.submitted.length, 0);
  h.render().props.onFaceConsentChange(true);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.render().type, 'RegisterForm', 'photos come later, on the waiting page');
  const { payload, captures } = h.submitted[0];
  assert.equal(payload.attendanceMode, 'FACE_LATER');
  assert.equal(payload.consentGiven, true);
  assert.equal(payload.adultConfirmed, false);
  assert.equal(payload.noticeVersion, 'minor-face-local-v1');
  assert.equal(captures.length, 0);
});

test('face consent never carries over when the date of birth moves the student to another notice', async () => {
  const h = await loadedPage('register', { ...FACE_OPTIONS, minorFaceEnabled: true, minorNoticeVersion: 'minor-face-local-v1' });
  fillFaceRegistration(h);
  assert.equal(h.render().props.faceConsent, true);
  h.render().props.onProfileChange(studentProfile('2015-06-01'));
  assert.equal(h.render().props.attendance, 'MANUAL');
  h.render().props.onAttendanceChange('FACE_LATER');
  assert.equal(h.render().props.faceConsent, false, 'the adult tick does not carry over to the minor notice');
  h.render().props.onFaceConsentChange(true);
  // Changing the date of birth back does not restore the earlier tick, nor carry the minor one to the adult notice.
  h.render().props.onProfileChange(studentProfile('2000-01-01'));
  assert.equal(h.render().props.attendance, 'FACE');
  assert.equal(h.render().props.faceConsent, false);
});

test('switching to manual attendance and back means giving face consent again', async () => {
  const h = await loadedPage('register', FACE_OPTIONS);
  fillFaceRegistration(h);
  assert.equal(h.render().props.faceConsent, true);
  h.render().props.onAttendanceChange('MANUAL');
  assert.equal(h.render().props.faceConsent, false);
  h.render().props.onAttendanceChange('FACE');
  assert.equal(h.render().props.faceConsent, false);
});

test('a link that claims a school-created account offers the same modes as a new signup and keeps the email proof', async () => {
  const link = existingAccount => ({ verification: { purpose: 'STUDENT_REGISTRATION', role: 'STUDENT',
    email: 'new@example.test', token: 'proof', ...(existingAccount ? { existingAccount } : {}) } });
  const claim = await loadedPage('register', FACE_OPTIONS, link(true));
  fillRegistration(claim);
  assert.deepEqual([...claim.render().props.attendanceModes], ['FACE', 'MANUAL']);
  claim.render().props.onAttendanceChange('MANUAL');
  await claim.render().props.onSubmit({ preventDefault() {} });
  assert.equal(claim.submitted.length, 1);
  assert.equal(claim.submitted[0].payload.attendanceMode, 'MANUAL');
  assert.equal(claim.submitted[0].payload.emailProof, 'proof');
  assert.equal(claim.submitted[0].captures.length, 0);
  const signup = await loadedPage('register', FACE_OPTIONS, link(false));
  fillRegistration(signup);
  assert.deepEqual([...signup.render().props.attendanceModes], ['FACE', 'MANUAL']);
});

test('student registration opens the original form directly while staff activation still verifies email', () => {
  const h = registrationPage();
  assert.equal(h.render().type, 'RegisterForm');
  assert.equal(h.render().props.verifiedEmail, false);
  h.render().props.onSwitchRole('teacher');
  assert.equal(h.render().type, 'LinkRequest');
  assert.equal(h.render().props.purpose, 'STAFF_ACTIVATION');
  h.render().props.onPurposeChange('STUDENT_REGISTRATION');
  assert.equal(h.render().type, 'RegisterForm');
});

test('password recovery still requests a verified email link', () => {
  const h = registrationPage('login');
  h.render().props.onForgotPassword();
  assert.equal(h.render().type, 'LinkRequest');
  assert.equal(h.render().props.purpose, 'PASSWORD_RESET');
});

test('registration requires a date of birth, a valid main guardian and both policies before opening the camera', async () => {
  const h = await loadedPage('register', FACE_OPTIONS);
  fillFaceRegistration(h);
  const submitWith = async profile => {
    h.render().props.onProfileChange(profile);
    await h.render().props.onSubmit({ preventDefault() {} });
    assert.equal(h.render().type, 'RegisterForm');
    return h.render().props.errorMessage;
  };
  assert.match(await submitWith(studentProfile('')), /date of birth/);
  assert.match(await submitWith(studentProfile('2000-01-01', [])), /main parent or guardian/);
  assert.match(await submitWith(studentProfile('2000-01-01', [{ ...mainGuardian, phone: '' }])),
    /valid phone number for the main guardian/);
  assert.match(await submitWith(studentProfile('2000-01-01', [{ ...mainGuardian, email: 'NEW@example.test' }])),
    /must differ from the student’s login/);
  h.render().props.onProfileChange(studentProfile('2000-01-01'));
  h.render().props.onContactPolicyChange(false);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.match(h.render().props.errorMessage, /contact information policy/);
  h.render().props.onContactPolicyChange(true);
  h.render().props.onFaceConsentChange(false);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.match(h.render().props.errorMessage, /face recognition policy/);
  assert.equal(h.submitted.length, 0);
});

test('notices describe the real guardian emails and the guardian consent ending rules', () => {
  const words = document => document.sections.flatMap(section => section.body).join(' ');
  const privacy = words(policyContent.policyDocument('privacy'));
  assert.doesNotMatch(privacy, /we email that person/, 'guardian details alone never trigger an email');
  assert.match(privacy, /does not send them an email by itself/);
  assert.match(privacy, /main parent or guardian/);
  assert.match(privacy, /does not email the other parents or guardians/);
  for (const provider of ['local', 'cares', 'cares-backup']) {
    const guardian = words(policyContent.policyDocument('guardian-face', provider));
    // Same ending rules as the Phase 4C guardian consent link, which uses the same notice version.
    assert.match(guardian, /until you, the student or the school withdraws it/, provider);
    assert.match(guardian, /record of the main parent or guardian changes/, provider);
  }
  const panel = require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../src/features/photo-attendance/SessionPhotoPanel.tsx'), 'utf8');
  assert.doesNotMatch(panel, /consenting adult students/, 'teachers can enroll minors with both consents');
});
