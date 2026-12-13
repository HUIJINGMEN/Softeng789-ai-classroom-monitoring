// Phase 4C: minor face consent, guardian face-data links and the administrator withdrawal record.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { buildSync } = require('esbuild');

const SRC = path.join(__dirname, '../src');
function bundle(file, external = []) {
  return buildSync({ entryPoints: [path.join(SRC, file)], bundle: true, write: false, platform: 'node', format: 'cjs',
    jsx: 'automatic', loader: { '.css': 'empty' }, external }).outputFiles[0].text;
}
function load(code, deps = {}) {
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, Intl, Date,
    require: name => (name in deps ? deps[name] : require(name)) });
  return module.exports;
}
/** Walks an element tree; plain function components (the notices) are expanded so their text is visible. */
function nodes(element) {
  if (!element || typeof element !== 'object') return [];
  if (typeof element.type === 'function' && !element.type.prototype?.isReactComponent) return [element, ...nodes(element.type(element.props))];
  const children = [element.props?.children].flat(Infinity);
  return [element, ...children.flatMap(nodes)];
}
function text(element) {
  if (element === null || element === undefined || typeof element === 'boolean') return '';
  if (typeof element === 'string' || typeof element === 'number') return String(element);
  if (Array.isArray(element)) return element.map(text).join('');
  if (typeof element.type === 'function') return text(element.type(element.props));
  return text(element.props?.children);
}
const byText = (tree, type, pattern) => nodes(tree).find(node => node.type === type && pattern.test(text(node)));
const flush = () => new Promise(resolve => setImmediate(resolve));

/** A tiny hooks runtime: state persists by call order, effects run once after the first render. */
function hooks() {
  const state = []; const effects = []; let cursor = 0; let mounted = false;
  const react = { ...React,
    useState(initial) {
      const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }];
    },
    useRef(initial) { const i = cursor++; return state[i] ??= { current: initial }; },
    useEffect(fn) { if (!mounted) effects.push(fn); },
    useId() { return 'test-id'; },
  };
  return { react, mount(component, props) {
    return () => {
      cursor = 0; const tree = component(props);
      if (!mounted) { mounted = true; effects.splice(0).forEach(fn => fn()); }
      return tree;
    };
  } };
}
class ApiError extends Error { constructor(message, status) { super(message); this.status = status; } }
const apiClient = { ApiError, apiMessage: failure => failure.message };

// ---- Student consent model --------------------------------------------------------------------------------
const consent = load(bundle('features/photo-attendance/consentModel.ts'));
const adult = { enabled: true, consentActive: false, enrolled: false, expiresAt: null, noticeVersion: 'adult-local' };
const minor = { ...adult, minor: true, noticeVersion: 'minor-local', ownConsentActive: false, guardianConsentActive: false,
  guardianLinkReady: false };

test('consent stages follow the 4C profile and an older response keeps the adult path', () => {
  assert.equal(consent.consentStage(adult), 'OWN_CONSENT');
  assert.equal(consent.consentStage({ ...adult, enabled: false }), 'UNAVAILABLE');
  assert.equal(consent.consentStage({ ...adult, consentActive: true }), 'ACTIVE');
  assert.equal(consent.consentStage({ ...minor, enabled: false }), 'MINOR_UNAVAILABLE');
  assert.equal(consent.consentStage(minor), 'OWN_CONSENT');
  assert.equal(consent.consentStage({ ...minor, ownConsentActive: true }), 'GUARDIAN_PENDING');
  assert.equal(consent.consentStage({ ...minor, ownConsentActive: true, guardianConsentActive: true, consentActive: true }), 'ACTIVE');
});

test('a minor never asserts adulthood, and an adult must tick the adult statement', () => {
  // Spread copies the vm-realm object into this realm so strict deep equality compares fields only.
  assert.deepEqual({ ...consent.consentRequest(minor, true) }, { adultConfirmed: false, noticeVersion: 'minor-local' });
  assert.deepEqual({ ...consent.consentRequest(adult, true) }, { adultConfirmed: true, noticeVersion: 'adult-local' });
  assert.equal(consent.canGiveOwnConsent(minor, false, true), true);
  assert.equal(consent.canGiveOwnConsent(adult, false, true), false);
  assert.equal(consent.canGiveOwnConsent(adult, true, false), false);
});

test('active consent covers own consent (adults too), enrolment and a guardian grant alone', () => {
  assert.equal(consent.hasActiveConsent(adult), false);
  assert.equal(consent.hasActiveConsent(minor), false);
  // An adult's own consent can be active as well; only the guardian fields are always false for adults.
  assert.equal(consent.hasActiveConsent({ ...adult, ownConsentActive: true }), true);
  for (const field of ['consentActive', 'enrolled', 'ownConsentActive', 'guardianConsentActive']) {
    assert.equal(consent.hasActiveConsent({ ...minor, [field]: true }), true, field);
  }
});

test('the expiry line covers ClassLens data only, never CARES laboratory photos or the guardian grant', () => {
  assert.equal(consent.expiryMessage(adult, '1/2/2027'), 'Your consent and your ClassLens face templates expire on 1/2/2027.');
  const cares = consent.expiryMessage({ ...adult, provider: 'cares' }, 'D');
  assert.match(cares, /^Your consent and the ClassLens face reference expire on D\./);
  assert.match(cares, /laboratory server are not removed on that date/);
  assert.match(consent.expiryMessage({ ...adult, provider: 'cares', localBackup: true }, 'D'),
    /ClassLens face reference and the encrypted backup template expire on D/);
  const young = consent.expiryMessage(minor, 'D');
  assert.match(young, /^Your own consent and your ClassLens face templates expire on D\./);
  assert.match(young, /guardian’s face-data consent has no end date/);
  assert.doesNotMatch(consent.expiryMessage(adult, 'D'), /guardian|laboratory/);
});

test('CARES withdrawal text never claims laboratory photos were deleted', () => {
  const cares = { ...minor, provider: 'cares' };
  for (const profile of [cares, { ...cares, localBackup: true }]) {
    assert.match(consent.withdrawalConsequence(profile), /laboratory server are not deleted/);
    assert.match(consent.withdrawnMessage(profile), /were not deleted/);
  }
  assert.match(consent.withdrawalConsequence({ ...cares, localBackup: true }), /deletes any encrypted backup template/);
  assert.doesNotMatch(consent.withdrawalConsequence(minor), /laboratory/);
  assert.match(consent.withdrawalConsequence(minor), /deletes any face templates/);
  assert.match(consent.withdrawalConsequence(minor), /including your guardian’s/);
  assert.match(consent.withdrawalConsequence(minor), /you and your guardian/);
  assert.doesNotMatch(consent.withdrawalConsequence(adult), /guardian/);
  assert.equal(consent.noticeKind({}), 'local');
});

// ---- Student consent panel --------------------------------------------------------------------------------
function consentPanel(profile, overrides = {}) {
  const calls = { consent: [], guardian: 0, loads: 0 };
  const h = hooks();
  const api = {
    getProfile: async () => { calls.loads++; return profile; },
    setConsent: async (...args) => { calls.consent.push(args); return overrides.after ?? profile; },
    requestGuardianFaceConsent: overrides.request ?? (async () => { calls.guardian++; }),
  };
  const component = load(bundle('features/photo-attendance/ConsentPanel.tsx',
    ['react', 'react/jsx-runtime', './api', '../../lib/apiClient']), { react: h.react, './api': api, '../../lib/apiClient': apiClient }).default;
  return { render: h.mount(component, { studentId: 'student-1' }), calls };
}

test('a minor gives their own consent without the adult statement and sends the minor notice', async () => {
  const panel = consentPanel(minor, { after: { ...minor, ownConsentActive: true } });
  panel.render(); await flush();
  const view = panel.render();
  assert.match(text(view), /two separate consents/);
  assert.match(text(view), /signup permission your guardian gave does not cover this/);
  assert.doesNotMatch(text(view), /18 or older/);
  const give = byText(view, 'button', /Give my consent/);
  assert.equal(give.props.disabled, true);
  nodes(view).find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } });
  byText(panel.render(), 'button', /Give my consent/).props.onClick();
  await flush();
  assert.deepEqual(panel.calls.consent, [['student-1', true, false, 'minor-local']]);
  assert.match(text(panel.render()), /Your consent is recorded/);
});

test('the guardian request waits for a verified, school-confirmed main guardian and sends once', async () => {
  const pending = { ...minor, ownConsentActive: true };
  const blocked = consentPanel(pending);
  blocked.render(); await flush();
  assert.equal(byText(blocked.render(), 'button', /Email my guardian/).props.disabled, true);
  assert.match(text(blocked.render()), /email must be verified/);

  let release;
  const ready = consentPanel({ ...pending, guardianLinkReady: true },
    { request: () => new Promise(resolve => { ready.calls.guardian++; release = resolve; }) });
  ready.render(); await flush();
  const send = byText(ready.render(), 'button', /Email my guardian/);
  assert.equal(send.props.disabled, false);
  send.props.onClick(); send.props.onClick();
  assert.equal(ready.calls.guardian, 1);
  release(); await flush();
  assert.match(text(ready.render()), /emailed your main guardian/);
});

test('minor face attendance switched off still offers withdrawal of an earlier consent', async () => {
  const panel = consentPanel({ ...minor, enabled: false, ownConsentActive: true, provider: 'cares' },
    { after: { ...minor, enabled: false } });
  panel.render(); await flush();
  const view = panel.render();
  assert.match(text(view), /not available for students under 18/);
  assert.equal(byText(view, 'button', /Give my consent/), undefined);
  byText(view, 'button', /^Use manual attendance and withdraw face-data consent$/).props.onClick();
  assert.match(text(panel.render()), /laboratory server are not deleted/);
  byText(panel.render(), 'button', /Withdraw and use manual attendance/).props.onClick();
  await flush();
  assert.deepEqual(panel.calls.consent, [['student-1', false, false, 'minor-local']]);
  assert.match(text(panel.render()), /Photos stored on the laboratory server were not deleted/);
  assert.equal(byText(panel.render(), 'button', /withdraw face-data consent/), undefined);
});

test('withdrawal stays offered when no consent counts now, e.g. after turning 18 or a provider change', async () => {
  // All 4C flags false: an earlier consent, a grant for older guardian details or a stored reference may remain.
  const panel = consentPanel({ ...adult, provider: 'cares', expiresAt: '2026-11-01T00:00:00Z', noticeVersion: 'adult-cares' });
  panel.render(); await flush();
  const view = panel.render();
  assert.match(text(view), /if you gave face-data consent before/);
  byText(view, 'button', /^Use manual attendance and withdraw face-data consent$/).props.onClick();
  const confirm = panel.render();
  assert.match(text(confirm), /every face-data consent recorded for you/);
  assert.match(text(confirm), /laboratory server are not deleted/);
  assert.ok(byText(confirm, 'button', /^Cancel$/));
  assert.equal(byText(confirm, 'button', /Keep face attendance/), undefined);
  byText(confirm, 'button', /Withdraw and use manual attendance/).props.onClick();
  await flush();
  assert.deepEqual(panel.calls.consent, [['student-1', false, false, 'adult-cares']]);
});

test('an active CARES consent states its ClassLens expiry without promising laboratory deletion', async () => {
  const panel = consentPanel({ ...adult, provider: 'cares', consentActive: true, ownConsentActive: true,
    expiresAt: '2027-01-10T00:00:00Z' });
  panel.render(); await flush();
  const view = panel.render();
  assert.match(text(view), /Your consent and the ClassLens face reference expire on /);
  assert.match(text(view), /not removed on that date/);
  assert.doesNotMatch(text(view), /face data expire/);
  assert.doesNotMatch(text(view), /if you gave face-data consent before/);
  byText(view, 'button', /^Use manual attendance and withdraw face-data consent$/).props.onClick();
  assert.ok(byText(panel.render(), 'button', /Keep face attendance/));
});

test('an adult keeps the adult notice and statement', async () => {
  const panel = consentPanel({ ...adult, provider: 'cares' });
  panel.render(); await flush();
  const view = panel.render();
  assert.match(text(view), /18 or older/);
  assert.match(text(view), /laboratory staff must handle remote photo deletion/);
  assert.doesNotMatch(text(view), /two separate consents/);
});

// ---- Guardian face-data links -----------------------------------------------------------------------------
test('guardian face-data confirmations never send signup permission', async () => {
  const calls = [];
  const api = load(bundle('features/account-access/api.ts', ['../../lib/apiClient']), { '../../lib/apiClient': {
    request: async (route, options) => { calls.push({ route, body: JSON.parse(options.body) }); },
  } });
  await api.confirmGuardianFaceConsent('proof', 'guardian-notice');
  await api.confirmGuardianFaceWithdrawal('proof', 'withdrawal-notice');
  assert.deepEqual(calls, [
    { route: '/api/auth/account-links/confirm-contact', body: { token: 'proof', noticeVersion: 'guardian-notice', faceConsent: true } },
    { route: '/api/auth/account-links/confirm-contact', body: { token: 'proof', noticeVersion: 'withdrawal-notice', withdrawalConfirmed: true } },
  ]);
});

function guardianLink(details) {
  const sent = [];
  const h = hooks();
  const component = load(bundle('features/account-access/GuardianFaceLink.tsx', ['react', 'react/jsx-runtime', './api', '../../lib/apiClient']), {
    react: h.react, '../../lib/apiClient': apiClient, './api': {
      confirmGuardianFaceConsent: async (...args) => { sent.push(['consent', ...args]); },
      confirmGuardianFaceWithdrawal: async (...args) => { sent.push(['withdrawal', ...args]); },
    },
  }).default;
  return { render: h.mount(component, { token: 'proof', details }), sent };
}
const consentLink = { purpose: 'GUARDIAN_FACE_CONSENT', role: 'STUDENT', email: null, studentName: 'Sam Student',
  noticeVersion: 'guardian-face-local', provider: 'local' };

test('the consent page states the provider, records consent once confirmed and says what comes next', async () => {
  const local = guardianLink(consentLink);
  assert.doesNotMatch(text(local.render()), /laboratory/);
  const cares = guardianLink({ ...consentLink, provider: 'cares', localBackup: true });
  assert.match(text(cares.render()), /sent to the CARES laboratory server/);
  assert.match(text(cares.render()), /no way to delete those photos remotely/);
  assert.match(text(cares.render()), /encrypted backup template/);
  assert.match(text(cares.render()), /separate from the signup permission/);
  // The backend grant has no expiry; only the student's own consent and templates expire after 30 days.
  assert.match(text(cares.render()), /student’s own consent and face templates expire after 30 days/);
  assert.match(text(cares.render()), /Your consent stays in place until/);
  assert.equal(byText(cares.render(), 'button', /Give face-data consent/).props.disabled, true);
  nodes(cares.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  await cares.render().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(cares.sent, [['consent', 'proof', 'guardian-face-local']]);
  assert.match(text(cares.render()), /student’s own consent is also active/);
});

test('the withdrawal page lists every student and never says laboratory photos were deleted', async () => {
  const link = guardianLink({ purpose: 'GUARDIAN_FACE_WITHDRAWAL', role: 'STUDENT', email: null,
    studentNames: ['Sam Student', 'Alex Student'], noticeVersion: 'guardian-withdrawal' });
  const view = link.render();
  assert.deepEqual(nodes(view).filter(node => node.type === 'li').map(text), ['Sam Student', 'Alex Student']);
  assert.match(text(view), /are not deleted by this withdrawal/);
  nodes(view).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  await link.render().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(link.sent, [['withdrawal', 'proof', 'guardian-withdrawal']]);
  assert.match(text(link.render()), /were not deleted/);
});

test('a link without a notice version cannot be confirmed', async () => {
  const link = guardianLink({ ...consentLink, noticeVersion: null });
  nodes(link.render()).find(node => node.type === 'input').props.onChange({ target: { checked: true } });
  assert.equal(byText(link.render(), 'button', /Give face-data consent/).props.disabled, true);
  await link.render().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(link.sent, []);
  assert.ok(nodes(link.render()).some(node => node.props?.role === 'alert'));
});

// ---- Guardian withdrawal request on the sign-in page ------------------------------------------------------
function withdrawalRequest(send, capabilities = { accountEmail: true }) {
  const h = hooks();
  const component = load(bundle('features/account-access/AccountLinkRequestForm.tsx',
    ['react', 'react/jsx-runtime', './api', '../../lib/apiClient', '../../lib/workflowCapabilities']), {
    react: h.react, './api': { requestAccountLink: send }, '../../lib/apiClient': apiClient,
    '../../lib/workflowCapabilities': { useWorkflowCapabilities: () => ({ capabilities, error: '', retry() {} }) },
  }).default;
  const render = h.mount(component, { purpose: 'GUARDIAN_FACE_WITHDRAWAL', onBack() {}, onPurposeChange() {} });
  return { render, enter(value) {
    nodes(render()).find(node => node.type === 'input' && node.props.type === 'email').props.onChange({ target: { value } });
  } };
}

test('the withdrawal request shows no account type and explains that opening the link changes nothing', async () => {
  const sent = [];
  const form = withdrawalRequest(async (email, purpose) => { sent.push([email, purpose]); return { message: 'If this email is listed, check your inbox.' }; });
  assert.match(text(form.render()), /Guardian face-data withdrawal/);
  assert.equal(nodes(form.render()).some(node => node.type === 'fieldset'), false);
  form.enter(' parent@example.test ');
  await form.render().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(sent, [['parent@example.test', 'GUARDIAN_FACE_WITHDRAWAL']]);
  assert.match(text(form.render()), /does not change any data/);
});

test('too many withdrawal requests point the guardian to the school', async () => {
  const form = withdrawalRequest(async () => { throw new ApiError('Too many requests', 429); });
  form.enter('parent@example.test');
  await form.render().props.onSubmit({ preventDefault() {} });
  assert.match(text(nodes(form.render()).find(node => node.props?.role === 'alert')), /Contact the school now/);
  const offline = withdrawalRequest(() => assert.fail('No mail without account email'), { accountEmail: false });
  assert.match(text(offline.render()), /administrator can record your withdrawal/);
});

function loadModule(file) {
  const code = buildSync({ entryPoints: [path.join(SRC, file)], bundle: true, write: false, platform: 'node', format: 'cjs',
    jsx: 'automatic', loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime', 'react-dom'],
    define: { 'import.meta.env': '{}' } }).outputFiles[0].text;
  const compiled = new Module(__filename, module); compiled.paths = module.paths;
  compiled._compile(code, __filename); return compiled.exports.default;
}

test('the sign-in card offers the guardian withdrawal entry only when the page wires it', () => {
  const LoginForm = loadModule('components/auth/LoginForm.tsx');
  const noop = () => {};
  const base = { email: '', password: '', showPassword: false, onEmailChange: noop, onPasswordChange: noop,
    onToggleShowPassword: noop, onSubmit: noop, onSwitchToRegister: noop, onForgotPassword: noop, busy: false, errorMessage: '' };
  assert.match(renderToStaticMarkup(React.createElement(LoginForm, { ...base, onGuardianWithdrawal: noop })),
    /Parent or guardian\?.*Withdraw face-data consent/s);
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(LoginForm, base)), /Withdraw face-data consent/);
});

// ---- Auth page routing --------------------------------------------------------------------------------------
const signupModel = { ...load(bundle('features/student-signup/profileFormModel.ts')),
  ...load(bundle('features/student-signup/signupConsentModel.ts')) };
const registrationModel = load(bundle('components/auth/studentRegistrationModel.ts',
  ['../../features/student-signup', '../../features/legal-notices']), { '../../features/student-signup': signupModel,
  '../../features/legal-notices': load(bundle('features/legal-notices/policyContent.ts')) });
function authPage(props) {
  const h = hooks();
  const component = load(bundle('pages/AuthPage.tsx', [
    'react', 'react/jsx-runtime', '../components/auth/LoginForm', '../components/auth/RegisterForm',
    '../components/auth/StudentFaceRegistrationStep', '../components/auth/studentRegistrationModel', '../lib/apiClient',
    '../lib/faceEnrollment', '../features/account-access', '../features/student-signup',
  ]), {
    react: h.react, '../components/auth/LoginForm': 'LoginForm', '../components/auth/RegisterForm': 'RegisterForm',
    '../components/auth/StudentFaceRegistrationStep': 'FaceStep', '../components/auth/studentRegistrationModel': registrationModel,
    '../lib/apiClient': { request: async () => ({ faceEnabled: false, noticeVersion: '' }) },
    '../lib/faceEnrollment': { hasRequiredEnrollmentCaptures: () => false },
    '../features/account-access': { AccountLinkRequestForm: 'LinkRequest', ContactVerification: 'ContactVerification',
      GuardianFaceLink: 'GuardianFaceLink', passwordIssue: () => '' },
    '../features/student-signup': signupModel,
  }).default;
  return h.mount(component, { auth: { clearError() {}, error: '', busy: false }, ...props });
}

test('guardian face-data links open their own page and the sign-in entry opens the withdrawal request', () => {
  for (const purpose of ['GUARDIAN_FACE_CONSENT', 'GUARDIAN_FACE_WITHDRAWAL']) {
    const view = authPage({ initialMode: 'register', verification: { ...consentLink, purpose, token: 'proof' } })();
    assert.equal(view.type, 'GuardianFaceLink');
    assert.equal(view.props.token, 'proof');
  }
  const render = authPage({ initialMode: 'login' });
  assert.equal(render().type, 'LoginForm');
  render().props.onGuardianWithdrawal();
  const request = render();
  assert.equal(request.type, 'LinkRequest');
  assert.equal(request.props.purpose, 'GUARDIAN_FACE_WITHDRAWAL');
  request.props.onBack();
  assert.equal(render().type, 'LoginForm');
});

// ---- Administrator withdrawal record ------------------------------------------------------------------------
test('admin lookup and withdrawal send only the agreed fields', async () => {
  const calls = [];
  const api = load(bundle('features/student-signup/guardianFaceApi.ts', ['../../lib/apiClient']), { '../../lib/apiClient': {
    request: async (route, options) => { calls.push({ route, method: options.method, body: JSON.parse(options.body) }); },
  } });
  await api.findWithdrawalStudent('  student@example.test ');
  await api.recordGuardianWithdrawal('student-1', 'PHONE');
  assert.deepEqual(calls, [
    { route: '/api/admin/guardian-face/inspect', method: 'POST', body: { query: 'student@example.test' } },
    { route: '/api/admin/guardian-face/withdraw', method: 'POST', body: { studentId: 'student-1', method: 'PHONE', guardianRequested: true } },
  ]);
});

function adminPanel(found) {
  const calls = { find: [], record: [], recorded: 0 };
  const h = hooks();
  const component = load(bundle('features/student-signup/AdminGuardianWithdrawal.tsx',
    ['react', 'react/jsx-runtime', './guardianFaceApi', '../../lib/apiClient']), {
    react: h.react, '../../lib/apiClient': apiClient, './guardianFaceApi': {
      findWithdrawalStudent: async query => { calls.find.push(query); return found; },
      recordGuardianWithdrawal: async (...args) => { calls.record.push(args); },
    },
  }).default;
  return { render: h.mount(component, { onRecorded() { calls.recorded++; } }), calls };
}
const formOf = tree => nodes(tree).find(node => node.type === 'form');

test('an administrator finds a pending student by email and records a verified guardian request once', async () => {
  const panel = adminPanel({ id: 'student-1', name: 'Sam Student', studentNumber: null, approvalStatus: 'PENDING' });
  formOf(panel.render()).props.onSubmit({ preventDefault() {} });
  assert.deepEqual(panel.calls.find, []);
  assert.match(text(nodes(panel.render()).find(node => node.props?.role === 'alert')), /Student ID or the student’s login email/);
  nodes(panel.render()).find(node => node.type === 'input').props.onChange({ target: { value: 'sam@example.test' } });
  formOf(panel.render()).props.onSubmit({ preventDefault() {} });
  await flush();
  assert.deepEqual(panel.calls.find, ['sam@example.test']);
  const found = panel.render();
  assert.match(text(found), /Sam Student · Student ID: Issued on approval · Pending approval/);
  assert.match(text(found), /are not deleted by this/);
  assert.equal(byText(found, 'button', /Record withdrawal/).props.disabled, true);
  nodes(found).find(node => node.type === 'select').props.onChange({ target: { value: 'IN_PERSON' } });
  assert.equal(byText(panel.render(), 'button', /Record withdrawal/).props.disabled, true);
  nodes(panel.render()).find(node => node.type === 'input' && node.props.type === 'checkbox').props.onChange({ target: { checked: true } });
  assert.equal(byText(panel.render(), 'button', /Record withdrawal/).props.disabled, false);
  const submit = formOf(panel.render()).props.onSubmit;
  submit({ preventDefault() {} }); submit({ preventDefault() {} });
  await flush();
  assert.deepEqual(panel.calls.record, [['student-1', 'IN_PERSON']]);
  assert.equal(panel.calls.recorded, 1);
  assert.match(text(panel.render()), /Withdrawal recorded/);
  assert.equal(nodes(panel.render()).some(node => node.type === 'select'), false);
});
