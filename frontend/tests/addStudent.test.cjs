const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { buildSync } = require('esbuild');

function bundle(file, external = []) {
  return buildSync({ entryPoints: [path.join(__dirname, '../src', file)], bundle: true, write: false,
    platform: 'node', format: 'cjs', jsx: 'automatic', loader: { '.css': 'empty' },
    external: ['react', 'react/jsx-runtime', 'react-dom', ...external], define: { 'import.meta.env': '{}' } }).outputFiles[0].text;
}
function load(code, deps = {}) {
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, console, setTimeout, FormData, Blob,
    require: name => deps[name] ?? require(name) });
  return module.exports;
}
/** Child components are not expanded; Modal footers and empty-state actions are props, so they are walked too. */
function tree(element) {
  if (element == null || typeof element === 'boolean') return [];
  if (Array.isArray(element)) return element.flatMap(tree);
  if (typeof element !== 'object') return [element];
  return [element, ...['children', 'footer', 'action'].flatMap(key => tree(element.props?.[key]))];
}
const elements = root => tree(root).filter(item => typeof item === 'object');
const textOf = root => tree(root).filter(item => typeof item !== 'object').join('');
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function statefulReact() {
  const state = []; let cursor = 0; let mounted = false; const effects = [];
  const react = { ...React,
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial;
      return [state[i], next => { state[i] = typeof next === 'function' ? next(state[i]) : next; }]; },
    useEffect(fn) { if (!mounted) effects.push(fn); },
    useCallback: fn => fn, useMemo: fn => fn(), useDeferredValue: value => value };
  return { react, render(fn) { cursor = 0; const result = fn(); mounted = true; effects.splice(0).forEach(effect => effect()); return result; } };
}

// esbuild's node-mode interop makes a mock module object the default import, so the picker is a function.
const Picker = Object.assign(function Picker() { return null; }, { MultiSelectSummary: 'Summary' });

const issued = { studentId: 'student-uuid', fullName: 'Sam Student', studentNumber: '261208001',
  approvalStatus: 'APPROVED', faceEnrollmentStatus: 'NOT_ENROLLED' };
// The real guardian rules; the guardian list itself is a named stub so its props can be inspected.
const signupModel = load(bundle('features/student-signup/profileFormModel.ts'));
const parent = { id: 'g1', name: ' Pat Parent ', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567' };

function modalHarness(create = async () => issued) {
  const { react, render } = statefulReact();
  const requests = []; const created = []; let closed = 0;
  const AddStudentModal = load(bundle('components/AddStudentModal.tsx', ['./Modal', './MultiSelectPickerModal', './SelectMenu',
    '../lib/healthIncidentApi', '../lib/apiClient', '../lib/studentApi', '../features/student-signup']), {
    react, './Modal': 'Modal', './SelectMenu': 'SelectMenu',
    './MultiSelectPickerModal': Picker,
    '../lib/healthIncidentApi': { listMyClassOptions: async () => [{ courseOfferingId: 'class-1', label: 'MATHS 101 · Term 1' }] },
    '../lib/apiClient': { apiMessage: error => error.message },
    '../lib/studentApi': { createStudentByStaff: async payload => { requests.push(payload); return create(payload); } },
    '../features/student-signup': { ...signupModel, GuardianListFields: 'GuardianListFields' },
  }).default;
  const props = { onClose: () => { closed += 1; }, onCreated: student => created.push(student) };
  return { requests, created, get closed() { return closed; }, render: () => render(() => AddStudentModal(props)) };
}

const guardianList = root => elements(root).find(node => node.type === 'GuardianListFields');

async function fillStudent(h, guardians = [parent]) {
  h.render(); await flush();
  const input = autoComplete => elements(h.render()).find(node => node.type === 'input' && node.props.autoComplete === autoComplete);
  input('given-name').props.onChange({ target: { value: ' Sam ' } });
  input('family-name').props.onChange({ target: { value: ' Student ' } });
  input('email').props.onChange({ target: { value: ' sam@example.test ' } });
  guardianList(h.render()).props.onChange(guardians);
  elements(h.render()).find(node => node.type === 'Summary').props.onOpen();
  const picker = h.render();
  assert.equal(picker.type, Picker);
  picker.props.onApply(['class-1']); picker.props.onClose();
}

const submitButton = root => elements(root).find(node => node.type === 'button' && node.props.type === 'submit');

test('the add-student form has no Student ID input and stays disabled until the details and a class are set', async () => {
  const h = modalHarness();
  h.render(); await flush();
  const form = h.render();
  assert.equal(form.type, 'Modal');
  assert.equal(form.props.title, 'Add student');
  assert.doesNotMatch(textOf(form), /Student ID|Student number/i);
  const labels = elements(form).filter(node => node.type === 'label').map(textOf);
  assert.deepEqual(labels, ['First name', 'Last name', 'Email', 'Level', 'Programme']);
  assert.equal(elements(form).filter(node => node.type === 'input').length, 4);
  const guardians = guardianList(form).props.guardians;
  assert.equal(guardians.length, 1, 'the form starts with an empty main guardian');
  assert.deepEqual([guardians[0].name, guardians[0].relationship, guardians[0].email, guardians[0].phone], ['', '', '', '']);
  assert.equal(submitButton(form).props.disabled, true);
  await fillStudent(h);
  assert.equal(submitButton(h.render()).props.disabled, false);
});

test('adding a student sends the main guardian but no Student ID, and keeps the issued ID on screen until Done', async () => {
  const h = modalHarness();
  await fillStudent(h);
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.equal(h.requests.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0])), { universityEmail: 'sam@example.test', firstName: 'Sam',
    lastName: 'Student', programme: '', classOfferingIds: ['class-1'], consentGiven: false, level: 'LEVEL_1',
    guardians: [{ name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567' }], captures: [] });
  assert.equal('studentNumber' in h.requests[0], false);
  assert.deepEqual(h.created, [issued], 'the directory refreshes as soon as the server creates the student');
  const confirmation = h.render();
  const modal = confirmation.type(confirmation.props);
  assert.equal(modal.type, 'Modal');
  assert.equal(modal.props.title, 'Student added');
  assert.match(modal.props.subtitle, /Sam Student is approved/);
  const status = elements(modal).find(node => node.props?.role === 'status');
  assert.equal(textOf(status), 'Student ID261208001');
  assert.equal(h.closed, 0, 'the issued ID stays visible until the administrator closes it');
  elements(modal).find(node => node.type === 'button' && textOf(node) === 'Done').props.onClick();
  assert.equal(h.closed, 1);
});

test('a failed add shows the server detail as is and keeps the form', async () => {
  const h = modalHarness(async () => { throw new Error('A student with this email already exists.'); });
  await fillStudent(h);
  await h.render().props.onSubmit({ preventDefault() {} });
  const form = h.render();
  assert.equal(form.type, 'Modal');
  assert.equal(form.props.title, 'Add student');
  assert.equal(textOf(elements(form).find(node => node.props?.role === 'alert')), 'A student with this email already exists.');
  assert.equal(h.created.length, 0);
});

test('a missing or same-email main guardian stops the add before any request', async () => {
  const empty = modalHarness();
  await fillStudent(empty, [{ id: 'g1', name: '', relationship: '', email: '', phone: '' }]);
  await empty.render().props.onSubmit({ preventDefault() {} });
  assert.equal(textOf(elements(empty.render()).find(node => node.props?.role === 'alert')), 'Enter a name for the main guardian.');
  assert.equal(empty.requests.length, 0);
  const same = modalHarness();
  await fillStudent(same, [{ ...parent, email: ' SAM@example.test ' }]);
  await same.render().props.onSubmit({ preventDefault() {} });
  assert.match(textOf(elements(same.render()).find(node => node.props?.role === 'alert')), /must differ from the student’s login/);
  assert.equal(same.requests.length, 0);
});

test('the staff create request carries guardians and no Student ID in its registration part', async () => {
  const calls = [];
  const api = load(bundle('lib/studentApi.ts', ['./apiClient']), {
    './apiClient': { absoluteApiUrl: route => route, request: async (route, options) => { calls.push({ route, options }); return issued; } },
  });
  const guardians = [{ name: 'Pat Parent', relationship: 'Mother', email: 'parent@example.test', phone: '021 123 4567' }];
  const result = await api.createStudentByStaff({ universityEmail: 'sam@example.test', firstName: 'Sam', lastName: 'Student',
    programme: '', classOfferingIds: ['class-1'], consentGiven: false, level: 'LEVEL_1', guardians, captures: [] });
  assert.equal(result.studentNumber, '261208001');
  assert.equal(calls[0].route, '/api/staff/students');
  assert.equal(calls[0].options.method, 'POST');
  const registration = JSON.parse(await calls[0].options.body.get('registration').text());
  assert.equal('studentNumber' in registration, false);
  assert.equal('captures' in registration, false);
  assert.deepEqual(registration.classOfferingIds, ['class-1']);
  assert.deepEqual(registration.guardians, guardians);
});

function studentsPage({ isAdmin, mobile = false }) {
  const { react, render } = statefulReact();
  let refreshed = 0;
  const Students = load(bundle('pages/Students.tsx', ['../components/AddStudentModal', '../components/DirectoryState',
    '../components/icons', '../components/Pager', '../components/PersonAvatar', '../components/SearchField',
    '../components/SelectMenu', '../components/SortableHeader', '../components/mobile/MobileStudentDirectory',
    '../features/student-overview', '../hooks/useMediaQuery', '../hooks/useServerPageControls',
    '../hooks/useStudentDirectoryPage', '../lib/classRows', '../lib/classroomApi', '../lib/format', '../lib/studentCourses',
    '../lib/sessionTime', '../lib/table', './StudentProfile']), {
    react, '../components/AddStudentModal': 'AddStudentModal', '../components/DirectoryState': 'DirectoryState',
    '../components/icons': { IconSearch: 'IconSearch', IconUserPlus: 'IconUserPlus', IconUsers: 'IconUsers' },
    '../components/Pager': 'Pager', '../components/PersonAvatar': 'PersonAvatar', '../components/SearchField': 'SearchField',
    '../components/SelectMenu': 'SelectMenu', '../components/SortableHeader': 'SortableHeader',
    '../components/mobile/MobileStudentDirectory': 'MobileStudentDirectory',
    '../features/student-overview': { StudentOverviewLauncher: 'Launcher', StudentWorkspaceTabs: 'Tabs' },
    '../hooks/useMediaQuery': () => mobile,
    '../hooks/useServerPageControls': { useServerPageControls: () => ({ label: '', pageCount: 1, canPrevious: false,
      canNext: false, previous() {}, next() {}, goToPage() {} }) },
    '../hooks/useStudentDirectoryPage': { useStudentDirectoryPage: () => ({ rows: [], loading: false, error: '', totalItems: 0, page: 0 }) },
    '../lib/classRows': { lastRecordedSessionForStudent: () => null },
    '../lib/classroomApi': { sessionRoomLabel: () => '' },
    '../lib/format': { avatarTone: () => 'tone', formatRate: String, studentRateLabel: () => '', studentRateLabelClass: () => '' },
    '../lib/studentCourses': { studentCourseLabel: () => '', studentCourses: () => [] },
    '../lib/sessionTime': { formatIsoDateInAuckland: () => '2026-12-08' },
    '../lib/table': { useSort: () => ({ sort: { key: 'rate', dir: -1 }, toggle() {} }) },
    './StudentProfile': 'StudentProfile',
  }).default;
  const consoleState = { students: [], sessions: [], query: '', course: 'All courses', courseOptions: [], profileId: null,
    setProfileId() {}, setQuery() {}, setCourse() {}, attendanceStatusFor() {}, refreshStudents: async () => { refreshed += 1; } };
  const page = { render: () => render(() => Students({ console: consoleState, isAdmin })), get refreshed() { return refreshed; } };
  // Administrators open on the status workspace; the directory is one tab away.
  if (isAdmin) elements(page.render()).find(node => node.type === 'Tabs').props.onChange('directory');
  return page;
}

const addButtons = root => elements(root).filter(node => node.type === 'button' && /Add student/.test(textOf(node)));
const dialog = root => elements(root).find(node => typeof node.type === 'function' && 'open' in node.props);
function emptyState(root) {
  const empty = elements(root).find(node => typeof node.type === 'function' && 'emptyRoster' in node.props);
  return empty.type(empty.props);
}

test('only administrators get the desktop Add student action, in the header and the empty roster', () => {
  const admin = studentsPage({ isAdmin: true });
  let root = admin.render();
  assert.equal(addButtons(root).length, 1);
  const adminEmpty = emptyState(root);
  assert.equal(adminEmpty.props.title, 'No students yet');
  assert.match(adminEmpty.props.description, /Add a student/);
  assert.match(textOf(adminEmpty.props.action), /Add student/);
  assert.equal(dialog(root).type(dialog(root).props), null);
  addButtons(root)[0].props.onClick();
  root = admin.render();
  const modal = dialog(root).type(dialog(root).props);
  assert.equal(modal.type, 'AddStudentModal');
  modal.props.onCreated(issued);
  assert.equal(admin.refreshed, 1);
  modal.props.onClose();
  assert.equal(dialog(admin.render()).props.open, false);

  const teacherRoot = studentsPage({ isAdmin: false }).render();
  assert.equal(addButtons(teacherRoot).length, 0);
  assert.equal(elements(teacherRoot).some(node => node.type === 'Tabs'), false);
  const teacherEmpty = emptyState(teacherRoot);
  assert.equal(teacherEmpty.props.action, undefined);
  assert.equal(teacherEmpty.props.description, 'Students appear here once an administrator adds them to your classes.');
  assert.equal(dialog(teacherRoot).props.open, false);
});

test('only administrators get the mobile Add action', () => {
  const directory = root => elements(root).find(node => node.type === 'MobileStudentDirectory');
  assert.equal(typeof directory(studentsPage({ isAdmin: true, mobile: true }).render()).props.onAdd, 'function');
  assert.equal(directory(studentsPage({ isAdmin: false, mobile: true }).render()).props.onAdd, undefined);

  const Mobile = load(bundle('components/mobile/MobileStudentDirectory.tsx', ['../SelectMenu']), { '../SelectMenu': () => null }).default;
  const noop = () => {};
  const props = { scope: 'assigned', records: [], totalCount: 0, query: '', course: 'All courses', courseOptions: [],
    level: 'All', loading: false, error: '', pageLabel: '', page: 0, pageCount: 1, canPrev: false, canNext: false,
    onQueryChange: noop, onCourseChange: noop, onLevelChange: noop, onOpen: noop, onRetry: noop, onClear: noop,
    onPrev: noop, onNext: noop, onGoToPage: noop };
  const teacher = renderToStaticMarkup(React.createElement(Mobile, props));
  assert.doesNotMatch(teacher, /mobile-directory__primary/);
  assert.match(teacher, /Students appear here once an administrator adds them\./);
  const admin = renderToStaticMarkup(React.createElement(Mobile, { ...props, scope: 'institution', onAdd: noop }));
  assert.match(admin, /class="mobile-directory__primary"/);
  assert.match(admin, /Add a student to start the directory\./);
});
