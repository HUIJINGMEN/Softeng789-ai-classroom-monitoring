const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const postcss = require('postcss');
const vm = require('node:vm');

function load(file, exportName = 'default') {
  const code = buildSync({ entryPoints: [path.join(__dirname, '../src', file)], bundle: true,
    write: false, platform: 'node', format: 'cjs', jsx: 'automatic', loader: { '.css': 'empty' },
    external: ['react', 'react/jsx-runtime', 'react-dom'], define: { 'import.meta.env': '{}' } }).outputFiles[0].text;
  const compiled = new Module(__filename, module); compiled.paths = module.paths;
  compiled._compile(code, __filename); return compiled.exports[exportName];
}
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const noop = () => {};

test('the school-assigned student ID is a labelled output, never an editable field', () => {
  const Card = load('components/auth/RegistrationStudentId.tsx');
  const html = render(Card, { value: '261129007' });
  // Shown as date + sequence, but the output's text is still exactly the nine digits.
  const output = html.match(/<output[^>]+aria-labelledby=[^>]+aria-describedby=[^>]*>(.*?)<\/output>/);
  assert(output);
  assert.equal(output[1].replace(/<[^>]+>/g, ''), '261129007');
  assert.match(output[1], /<span>261129<\/span><span class="registration-id__sequence">007<\/span>/);
  assert.doesNotMatch(html, /Provisional|not a school-issued/);
  assert.match(html, /Assigned by the school/);
  assert.match(html, /sign in with your email/);
  assert.doesNotMatch(html, /<input|<select|<textarea/);
  // While the server reserves the number, and when it could not.
  const loading = render(Card, { value: '', status: 'loading' });
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /Assigning…/);
  const failed = render(Card, { value: '', status: 'error', onRetry: noop });
  assert.match(failed, /<button type="button" class="registration-id__retry">Try again<\/button>/);
  assert.match(failed, /could not be assigned/);
});

test('sign-in states cover all roles and keep email sign-in distinct from student ID', () => {
  const html = render(load('components/auth/LoginForm.tsx'), { email: '', password: '', showPassword: false,
    onEmailChange: noop, onPasswordChange: noop, onToggleShowPassword: noop,
    onSubmit: noop, onSwitchToRegister: noop, onForgotPassword: noop, onBack: noop,
    busy: true, errorMessage: 'Unable to sign in. Please try again.' });
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /role="alert"/);
  assert.match(html, /autoComplete="username"/i);
  assert.match(html, /inputMode="email"/i);
  assert.match(html, /Sign in with your email address, not your student ID/);
  assert.match(html, /Signing in…/);
  // React Aria switches a pending submit button to type=button to suppress native resubmission.
  assert.equal((html.match(/data-loading="true"/g) || []).length, 1);
  assert.equal((html.match(/<input[^>]*disabled=""/g) || []).length, 2);
  for (const button of html.match(/<button\b[^>]*>/g) || []) assert.match(button, /disabled=""/);
  const ready = render(load('components/auth/LoginForm.tsx'), { email: '', password: '', showPassword: false,
    onEmailChange: noop, onPasswordChange: noop, onToggleShowPassword: noop, onSubmit: noop,
    onSwitchToRegister: noop, onForgotPassword: noop, busy: false, errorMessage: '' });
  assert.equal((ready.match(/type="submit"/g) || []).length, 1);
});

test('registration progress is visible, sequential and marks only the current step', () => {
  const Progress = load('components/auth/StudentRegistrationProgress.tsx');
  for (let currentStep = 1; currentStep <= 3; currentStep++) {
    const html = render(Progress, { currentStep });
    assert.equal((html.match(/aria-current="step"/g) || []).length, 1);
    assert.equal((html.match(/data-state="complete"/g) || []).length, currentStep - 1);
    for (const name of ['Account', 'Parent or guardian', 'Face photos'])
      assert(html.includes(`class="registration-steps__label">${name}</span>`));
  }
});

test('registration visibly distinguishes checking, disabled service and a retriable lookup failure', () => {
  const Form = load('components/auth/RegisterForm.tsx');
  const props = { role: 'student', fullName: '', studentNumber: '261129007', email: '', password: '',
    confirmPassword: '', faceEnabled: false, parentContacts: [{ id: 'first', phone: '', email: '' }],
    faceConsent: false, contactPolicyAccepted: false, busy: false };
  const checking = render(Form, { ...props, faceOptionsLoading: true });
  assert.match(checking, /Checking face registration availability/);
  assert.doesNotMatch(checking, /currently unavailable/);
  assert.match(checking, /type="submit"[^>]*disabled=""/);
  const failed = render(Form, { ...props, faceOptionsError: 'Could not check availability.', onRetryFaceOptions: noop });
  assert.match(failed, /role="alert"/); assert.match(failed, /Try again/);
  assert.doesNotMatch(failed, /currently unavailable/);
  const disabled = render(Form, props);
  assert.match(disabled, /currently unavailable/);
  assert.doesNotMatch(disabled, /Try again<\/button>/);
});

test('the landing page keeps only brand, headline and entry actions over decorative media', () => {
  const html = render(load('pages/Landing.tsx'), { auth: {} });
  assert.match(html, /See the classroom/);
  assert.match(html, /Support every student/);
  assert.doesNotMatch(html, /landing__(?:context|copy|access-note|footer)/);
  assert.doesNotMatch(html, /landing__motion|(?:Play|Pause) background/);
  assert.equal((html.match(/<button\b/g) || []).length, 2);
  assert.match(html, /<video[^>]*preload="metadata"[^>]*aria-hidden="true"/);
  assert.match(html, />Sign in<\/button>/);
  assert.match(html, />Create account<\/button>/);
});

test('account entry has one scroll owner rather than nested clipped form scrolling', () => {
  const auth = postcss.parse(fs.readFileSync(path.join(__dirname, '../src/styles/auth.css'), 'utf8'));
  const landing = postcss.parse(fs.readFileSync(path.join(__dirname, '../src/styles/landing.css'), 'utf8'));
  let clipsForm = false;
  auth.walkRules(rule => {
    if (rule.selector !== '.auth-card') return;
    rule.walkDecls(decl => {
      if ((decl.prop === 'overflow-y' && decl.value === 'auto') || decl.prop === 'max-height') clipsForm = true;
    });
  });
  assert.equal(clipsForm, false);
  const slot = landing.nodes.find(rule => rule.selector === '.landing__auth-slot');
  assert(slot.nodes.some(decl => decl.prop === 'overflow-y' && decl.value === 'auto'));
});

test('Untitled UI input keeps labels, native autofill metadata, errors and password control semantics', () => {
  const Input = load('components/auth/untitled-ui/Input.tsx', 'Input');
  const html = render(Input, { label: 'Email', name: 'email', value: 'invalid', type: 'email',
    autoComplete: 'username', autoCapitalize: 'none', spellCheck: false, error: 'Enter a valid email address.',
    onChange: noop, isRequired: true });
  assert.match(html, /<label[^>]*for="[^"]+"/);
  assert.match(html, /<input[^>]*name="email"/);
  assert.match(html, /autoComplete="username"/i);
  assert.match(html, /autoCapitalize="none"/i);
  assert.match(html, /spellCheck="false"/i);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /aria-describedby="[^"]+"/);
  assert.match(html, /Enter a valid email address/);
  const password = render(load('components/auth/AuthPasswordField.tsx'), { label: 'Password', value: 'existing',
    show: true, onChange: noop, onToggleShow: noop, autoComplete: 'current-password' });
  assert.match(password, /type="text"/);
  assert.match(password, /aria-label="Hide password"/);
  assert.match(password, /aria-pressed="true"/);
  assert.match(password, /type="button"/);
  assert.doesNotMatch(password, /72 UTF-8/); // Login must not apply registration password bounds.
});

test('live password feedback uses the existing UTF-8 and non-blank policy without new complexity rules', () => {
  const Password = load('components/auth/AuthPasswordField.tsx');
  const props = { label: 'Password', show: false, onChange: noop, onToggleShow: noop, autoComplete: 'new-password' };
  for (const value of ['abcdefgh', '好'.repeat(24)])
    assert.match(render(Password, { ...props, value }), /Password meets the requirements/);
  // The same rules, each failure explained in plain words (72 UTF-8 bytes is the bcrypt limit).
  for (const [value, message] of [['', /At least 8 characters/], ['short', /At least 8 characters/],
    [' '.repeat(8), /can’t be only spaces/], ['好'.repeat(25), /too long/]]) {
    const html = render(Password, { ...props, value });
    assert.doesNotMatch(html, /Password meets the requirements/);
    assert.match(html, message);
    assert.doesNotMatch(html, /UTF-8/);
  }
});

test('Free checkbox is controlled, labelled and disabled, with its policy action outside the label', () => {
  const Policy = load('components/auth/RegistrationPolicy.tsx');
  const html = render(Policy, { kind: 'face', checked: true, onChange: noop, disabled: true });
  assert.match(html, /type="checkbox"[^>]*checked=""|checked=""[^>]*type="checkbox"/);
  assert.match(html, /data-selected="true"/);
  assert.match(html, /data-disabled="true"/);
  assert.match(html, /Read face recognition policy/);
  const label = html.match(/<label\b[\s\S]*?<\/label>/)[0];
  assert.doesNotMatch(label, /<button/);
  assert.match(html, /aria-haspopup="dialog"/);
});

function interactionHarness(send, externalBusy = false) {
  const state = []; let cursor = 0; const frames = [];
  const react = { useState(initial) {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  }, useRef(initial) { const index = cursor++; return state[index] ??= { current: initial }; } };
  const code = buildSync({ entryPoints: [path.join(__dirname, '../src/components/auth/authFormInteraction.ts')],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: () => react,
    window: { requestAnimationFrame(callback) { frames.push(callback); } } });
  return { render() { cursor = 0; return module.exports.useAuthFormInteraction(externalBusy, send); },
    flushFrames() { frames.splice(0).forEach(callback => callback()); } };
}

test('auth submit guard blocks same-tick and pending duplicates and unlocks after success or failure', async () => {
  let calls = 0; let resolve;
  const harness = interactionHarness(() => { calls++; return new Promise(done => { resolve = done; }); });
  let focused = 0;
  const event = { preventDefault() {}, currentTarget: { isConnected: true,
    querySelector: () => ({ focus() { focused++; } }) } };
  const view = harness.render();
  const first = view.submit(event);
  await view.submit(event); // Same render, before React has painted disabled controls.
  assert.equal(calls, 1);
  assert.equal(harness.render().busy, true);
  await harness.render().submit(event);
  assert.equal(calls, 1);
  resolve(); await first;
  assert.equal(harness.render().busy, false);
  assert.equal(harness.render().submitted, true);
  harness.flushFrames(); assert.equal(focused, 1);
  harness.render().touch('email'); assert.equal(harness.render().showIssue('email'), true);
  const failing = interactionHarness(async () => { throw new Error('network'); });
  await assert.rejects(failing.render().submit(event), /network/);
  assert.equal(failing.render().busy, false);
  const blocked = interactionHarness(() => assert.fail('Busy form submitted'), true);
  await blocked.render().submit(event);
});

test('auth-only styles are opt-in, monochrome and stable across validation and loading states', () => {
  const css = postcss.parse(fs.readFileSync(path.join(__dirname, '../src/components/auth/authControls.css'), 'utf8'));
  css.walkRules(rule => {
    if (rule.parent.type === 'atrule' && rule.parent.name === 'keyframes') return;
    for (const selector of rule.selectors)
      assert.match(selector, /^\.auth-(?:card\.auth-controls|controls)\b/);
  });
  const source = css.toString();
  assert.doesNotMatch(source, /linear-gradient|radial-gradient|scale\(|translate|box-shadow:\s*0 0 [1-9]/);
  assert.match(source, /transition:[^;]+160ms/);
  assert.match(source, /prefers-reduced-motion/);
  assert.match(source, /autofill/);
  assert.match(source, /\.auth-feedback[^}]+min-height: 40px/);
  assert.match(source, /uui-input--password[^}]+min-height: 40px/);
  const ratio = (front, back) => {
    const luminance = hex => hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
    return (luminance(front) + .05) / (luminance(back) + .05);
  };
  for (const text of ['#f5f5f5', '#b7b7b7', '#dedede', '#a6a6a6', '#f2b8b5'])
    assert(ratio(text, '#151515') >= 4.5);
  assert(ratio('#666666', '#151515') >= 3);
});

test('login places recovery with the password label without changing logical keyboard order', () => {
  const html = render(load('components/auth/LoginForm.tsx'), { email: '', password: '', showPassword: false,
    onEmailChange: noop, onPasswordChange: noop, onToggleShowPassword: noop, onSubmit: noop,
    onSwitchToRegister: noop, onForgotPassword: noop, onBack: noop, busy: false, errorMessage: '' });
  assert.match(html, /login-navigation/);
  assert.match(html, /uui-button--secondary login-back/);
  assert.doesNotMatch(html, /auth-form__recovery/);
  assert.match(html, /uui-input--with-action/);
  assert(html.indexOf('name="password"') < html.indexOf('Forgot password?'));
  assert(html.indexOf('Show password') < html.indexOf('Forgot password?'));
  assert(html.indexOf('Forgot password?') < html.indexOf('type="submit"'));
  // The sign-in error row sits below the button, so a failed attempt never moves the button.
  assert(html.indexOf('type="submit"') < html.indexOf('auth-feedback'));
  assert.equal((html.match(/Forgot password\?/g) || []).length, 1);
});

test('login compact spacing is isolated and keeps usable controls and feedback space', () => {
  const css = postcss.parse(fs.readFileSync(path.join(__dirname, '../src/components/auth/loginLayout.css'), 'utf8'));
  css.walkRules(rule => {
    for (const selector of rule.selectors) assert(selector.startsWith('.auth-card--login.auth-controls '));
  });
  const source = css.toString();
  assert.match(source, /\.login-back[^}]+min-height: 40px/);
  assert.match(source, /\.auth-form[^}]+gap: 0;/);
  assert.match(source, /\.login-submit \.auth-feedback[^}]+min-height: 20px/);
  assert.match(source, /max-width: 520px/);
  assert.match(source, /min-height: 44px/);
});
