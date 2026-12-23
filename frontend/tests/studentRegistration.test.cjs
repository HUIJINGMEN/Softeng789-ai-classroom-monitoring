const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
function load(file) {
  const code = buildSync({entryPoints:[path.join(__dirname, '../src', file)],bundle:true,write:false,
    platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},
    external:['react','react/jsx-runtime','react-dom']}).outputFiles[0].text;
  const compiled = new Module(__filename, module); compiled.paths = module.paths; compiled._compile(code, __filename);
  return compiled.exports;
}
function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...React.Children.toArray(node.props?.children).flatMap(nodes)]; }
const visibleText = html => html.replace(/<[^>]+>/g, '');
const model = load('components/auth/studentRegistrationModel.ts');
const mainGuardian = {id:'g1',name:' Pat Parent ',relationship:'Mother',email:'parent@example.test',phone:'+64 21 123 4567'};
const profile = (dateOfBirth, guardians = [mainGuardian]) =>
  ({dateOfBirth,schoolName:' Auckland Grammar ',phone:'',contactEmail:'',address:'',guardians});
const OPTIONS = {faceEnabled:true,noticeVersion:'face-notice-v3',termsVersion:'terms-v1',privacyVersion:'privacy-v1',
  minorFaceEnabled:false,minorNoticeVersion:'minor-face-local-v1'};
const input = (dateOfBirth, overrides = {}) => ({email:' sam@example.test ',fullName:' Sam Student ',password:'pw',
  profile:profile(dateOfBirth),faceConsent:true,options:OPTIONS,contactPolicyAccepted:true,
  emailProof:'proof',today:'2026-12-08',...overrides});

test('the registration payload sends the profile and guardians under the guardian contact policy, never a Student ID', () => {
  const payload = model.studentRegistrationPayload(input('2000-01-01'));
  assert.equal(payload.universityEmail, 'sam@example.test');
  assert.equal(payload.fullName, 'Sam Student');
  assert.equal(payload.attendanceMode, 'FACE');
  assert.equal(payload.consentGiven, true);
  assert.equal(payload.adultConfirmed, true);
  assert.equal(payload.noticeVersion, 'face-notice-v3');
  assert.equal(payload.termsVersion, 'terms-v1');
  assert.equal(payload.privacyVersion, 'privacy-v1');
  assert.equal(payload.contactPolicyVersion, 'registration-guardian-contact-v1');
  assert.equal(model.CONTACT_POLICY_VERSION, 'registration-guardian-contact-v1');
  assert.deepEqual(payload.profile, {dateOfBirth:'2000-01-01',schoolName:'Auckland Grammar',address:null,phone:null,
    contactEmail:null,guardians:[{name:'Pat Parent',relationship:'Mother',email:'parent@example.test',phone:'+64 21 123 4567'}]});
  for (const removed of ['studentNumber','studentNumberReservation','parentContacts','level','classOfferingIds'])
    assert.equal(removed in payload, false);
  assert.equal(model.STUDENT_NUMBER_PATTERN, undefined);
  assert.equal(model.parentContactIssue, undefined);
});

test('with the minor flag off, students under 18 on the Auckland date submit manual attendance with no consent', () => {
  const minor = model.studentRegistrationPayload(input('2010-01-01'));
  assert.equal(minor.attendanceMode, 'MANUAL');
  assert.equal(minor.consentGiven, false);
  assert.equal(minor.adultConfirmed, false);
  assert.equal('noticeVersion' in minor, false);
  assert.equal(model.studentRegistrationPayload(input('2008-12-08')).attendanceMode, 'FACE');
  assert.equal(model.studentRegistrationPayload(input('2008-12-09')).attendanceMode, 'MANUAL');
  assert.equal(model.studentRegistrationPayload(input('2000-01-01', {faceConsent:false})).consentGiven, false);
});

test('with the minor flag on, a minor defaults to manual and may choose FACE_LATER under the minor notice', () => {
  const options = {...OPTIONS, minorFaceEnabled:true};
  assert.equal(model.studentRegistrationPayload(input('2010-01-01', {options})).attendanceMode, 'MANUAL');
  const minor = model.studentRegistrationPayload(input('2010-01-01', {options, attendance:'FACE_LATER'}));
  assert.deepEqual([minor.attendanceMode, minor.consentGiven, minor.adultConfirmed, minor.noticeVersion],
    ['FACE_LATER', true, false, 'minor-face-local-v1']);
  // A student under 18 never sends the adult path, whatever was chosen before the date of birth changed.
  assert.equal(model.studentRegistrationPayload(input('2010-01-01', {options, attendance:'FACE'})).attendanceMode, 'MANUAL');
  assert.deepEqual([...model.studentAttendanceModes({profile:profile('2010-01-01'),options,today:'2026-12-08'})],
    ['MANUAL','FACE_LATER']);
});

test('every adult signup may choose manual attendance, which sends no face consent (S1)', () => {
  const manual = model.studentRegistrationPayload(input('2000-01-01', {attendance:'MANUAL'}));
  assert.deepEqual([manual.attendanceMode, manual.consentGiven, manual.adultConfirmed, 'noticeVersion' in manual],
    ['MANUAL', false, false, false]);
  assert.deepEqual([...model.studentAttendanceModes({profile:profile('2000-01-01'),options:OPTIONS,today:'2026-12-08'})],
    ['FACE','MANUAL']);
  // An adult cannot send FACE_LATER: an unknown choice falls back to the default.
  assert.equal(model.studentRegistrationPayload(input('2000-01-01', {attendance:'FACE_LATER'})).attendanceMode, 'FACE');
});

test('the minor face path needs the flag, face registration and a provider other than OpenVINO (S4)', () => {
  const modes = options => [...model.studentAttendanceModes({profile:profile('2010-01-01'),options,today:'2026-12-08'})];
  const on = {...OPTIONS, minorFaceEnabled:true};
  assert.deepEqual(modes(on), ['MANUAL','FACE_LATER']);
  assert.deepEqual(modes({...on, provider:'openvino'}), ['MANUAL']);
  assert.deepEqual(modes({...on, faceEnabled:false}), ['MANUAL']);
  assert.deepEqual(modes({...on, minorFaceEnabled:undefined}), ['MANUAL']);
  assert.equal(model.studentRegistrationPayload(input('2010-01-01', {options:{...on, provider:'openvino'}, attendance:'FACE_LATER'}))
    .attendanceMode, 'MANUAL');
});

test('inline guardian errors mark only the invalid control, including a guardian email that repeats the student’s', () => {
  const Fields = load('components/auth/GuardianFields.tsx').default;
  const render = (guardian, studentEmails = []) => nodes(Fields({guardians:[guardian],disabled:false,showErrors:true,
    studentEmails,onChange() {},onActiveGuardianChange() {}})).filter(node => node.props?.error);
  for (const [field, label] of [['name','Full name'],['relationship','Relationship to you'],['email','Email'],['phone','Phone number']]) {
    const errors = render({...mainGuardian,[field]:''});
    assert.equal(errors.length, 1);
    assert.equal(errors[0].props.label, label);
  }
  assert.deepEqual(render({...mainGuardian,name:'',relationship:'',email:'',phone:''}).map(node => node.props.label),
    ['Full name','Relationship to you','Email','Phone number'], 'one attempt reports every missing field');
  const repeated = render(mainGuardian, ['PARENT@example.test']);
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].props.label, 'Email');
  assert.match(repeated[0].props.error, /must differ/);
  assert.equal(nodes(Fields({guardians:[{...mainGuardian,name:''}],disabled:false,onChange() {},onActiveGuardianChange() {}}))
    .filter(node => node.props?.error).length, 0, 'errors wait for a submit attempt');
});

function renderForm(minor, attendance = minor ? 'MANUAL' : 'FACE', options = OPTIONS) {
  const Form = load('components/auth/RegisterForm.tsx').default;
  const attendanceModes = model.studentAttendanceModes({profile:profile(minor ? '2010-01-01' : '2000-01-01'),options,
    today:'2026-12-08'});
  return renderToStaticMarkup(React.createElement(Form, {role:'student',fullName:'',email:'',password:'',confirmPassword:'',
    options,attendanceModes,attendance,minor,profile:profile(''),faceConsent:false,
    contactPolicyAccepted:false,termsAccepted:false,busy:false}));
}

test('adult registration has About you and guardian steps, all three agreements and the face step, but no Student ID', () => {
  const html = renderForm(false);
  const text = visibleText(html);
  for (const expected of ['About you','Date of birth','School (optional)','Other contact email (optional)','Address (optional)',
    'Main guardian','Relationship to you','Use manual attendance','Add guardian','face recognition policy',
    'contact information policy','Terms of Use and the Privacy Statement','Continue to face photos','Step 1 of 4','Face photos'])
    assert.ok(text.includes(expected), expected);
  for (const removed of ['Student ID','Assigned by the school','Attendance method','Add courses','18 or older','ask the school'])
    assert.ok(!text.includes(removed), removed);
  assert.ok(text.includes('Prefer not to use face photos?'), 'manual attendance is one link away (S1)');
  assert.ok(!html.includes('<select'));
  assert.ok(html.indexOf('Date of birth') < html.indexOf('School (optional)'), 'date of birth comes first');
  assert.equal((html.match(/type="checkbox"/g)||[]).length, 3);
  assert.equal((html.match(/aria-haspopup="dialog"/g)||[]).length, 4);
  assert.ok(!html.includes('laboratory staff must handle')); // Detailed policy is disclosed on demand.
});

test('with the minor flag off, a student under 18 sees three steps, no face consent and submits without the camera', () => {
  const html = renderForm(true);
  const text = visibleText(html);
  for (const expected of ['Step 1 of 3','Submit application','Students under 18 use manual attendance',
    'contact information policy','Terms of Use and the Privacy Statement']) assert.ok(text.includes(expected), expected);
  for (const removed of ['Face photos','face recognition policy','Continue to face photos','Choose face attendance instead'])
    assert.ok(!text.includes(removed), removed);
  assert.equal((html.match(/type="checkbox"/g)||[]).length, 2);
});

test('with the minor flag on, a student under 18 starts on manual and can choose the guardian face path', () => {
  const options = {...OPTIONS, minorFaceEnabled:true};
  const manual = visibleText(renderForm(true, 'MANUAL', options));
  for (const expected of ['Step 1 of 3','Submit application','Choose face attendance instead'])
    assert.ok(manual.includes(expected), expected);
  assert.ok(!manual.includes('face recognition policy'));
  const later = renderForm(true, 'FACE_LATER', options);
  const text = visibleText(later);
  for (const expected of ['Step 1 of 3','Submit application','Use manual attendance','guardian'])
    assert.ok(text.includes(expected), expected);
  assert.ok(!text.includes('Continue to face photos'), 'no photos at signup for a student under 18');
  assert.equal((later.match(/type="checkbox"/g)||[]).length, 3);
});

test('an adult who chooses manual attendance submits without the face policy or camera step, and can change back', () => {
  const html = renderForm(false, 'MANUAL');
  const text = visibleText(html);
  for (const expected of ['Step 1 of 3','Submit application','Use face photos instead']) assert.ok(text.includes(expected), expected);
  for (const removed of ['face recognition policy','Continue to face photos']) assert.ok(!text.includes(removed), removed);
  assert.equal((html.match(/type="checkbox"/g)||[]).length, 2);
});

test('a missing agreement is marked on its own checkbox', () => {
  const Policy = load('components/auth/RegistrationPolicy.tsx').default;
  const html = renderToStaticMarkup(React.createElement(Policy, {kind:'contacts',checked:false,disabled:false,onChange() {},error:'Agree to this policy to continue.'}));
  assert.match(html, /<input[^>]*aria-invalid="true"/);
  assert.match(html, new RegExp(`aria-describedby="[^"]*${html.match(/registration-policy__error" id="([^"]+)"/)[1]}`));
});

test('guardian switching keeps every guardian, shows one editable set and stops at three', () => {
  const Fields = load('components/auth/GuardianFields.tsx').default;
  let guardians = [{...mainGuardian}];
  let activeGuardianId = 'g1';
  const render = () => nodes(Fields({guardians,disabled:false,activeGuardianId,
    onActiveGuardianChange:value => {activeGuardianId = value;},onChange:value => {guardians = value;}}));
  const add = () => render().find(node => node.props?.className === 'registration-parents__add');
  assert.equal(render().filter(node => node.props?.['aria-label']?.startsWith('Remove')).length, 0, 'the main guardian cannot be removed');
  add().props.onPress();
  assert.equal(guardians.length, 2);
  assert.equal(guardians[0].id, 'g1');
  assert.equal(activeGuardianId, guardians[1].id);
  assert.equal(render().filter(node => ['Full name','Relationship to you','Email','Phone number'].includes(node.props?.label)).length, 4);
  const selector = render().find(node => node.type === 'select');
  assert.equal(selector.props.children.length, 2);
  selector.props.onChange({target:{value:'g1'}});
  assert.equal(render().find(node => node.props?.label === 'Email').props.value, mainGuardian.email);
  activeGuardianId = guardians[1].id;
  add().props.onPress();
  assert.equal(guardians.length, 3);
  assert.equal(add().props.isDisabled, true);
  render().find(node => node.props?.['aria-label'] === 'Remove guardian 3').props.onPress();
  assert.equal(guardians.length, 2);
  assert.equal(guardians[0].email, mainGuardian.email);
});

test('unset levels remain distinct from assigned level ranges', () => {
  const levels = load('lib/studentLevels.ts');
  assert.equal(levels.studentLevelLabel('UNSET'), 'Not set');
  assert.equal(levels.summarizeLevels(['UNSET']), 'Not set');
  assert.equal(levels.summarizeLevels(['UNSET','LEVEL_2','LEVEL_4']), 'Level 2–4');
});
