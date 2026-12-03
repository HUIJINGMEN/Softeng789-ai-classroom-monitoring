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
const model = load('components/auth/studentRegistrationModel.ts');
const valid = {phone:'+64 21 123 4567',email:'parent@example.test'};
test('at least one complete contact is required and every additional row is validated', () => {
  assert.equal(model.parentContactIssue([valid]), null);
  assert.equal(model.parentContactIssue([valid, {...valid,email:'guardian@example.test'}]), null);
  for (const contacts of [[],[valid,{phone:'',email:''}],[{...valid,phone:'abc'}],[{...valid,phone:'123'}],
    [{...valid,phone:'1234567890123456'}],[{...valid,email:'bad@'}],Array(11).fill(valid)]) {
    assert.ok(model.parentContactIssue(contacts));
  }
  assert.deepEqual(model.cleanParentContacts([{id:'draft',phone:' +64 21 123 4567 ',email:' parent@example.test '}]), [valid]);
});
test('contact validation identifies the exact field and contact without parsing messages', () => {
  assert.equal(model.validateParentContacts([valid]), null);
  for (const field of ['phone', 'email']) {
    const issue = model.validateParentContacts([valid, { ...valid, [field]: 'invalid' }]);
    assert.equal(issue.field, field);
    assert.equal(issue.contactIndex, 1);
    assert.equal(model.parentContactIssue([valid, { ...valid, [field]: 'invalid' }]), issue.message);
  }
  assert.equal(model.validateParentContacts([]).field, 'contacts');
  assert.equal(model.validateParentContacts(Array(11).fill(valid)).field, 'contacts');
});
test('inline contact errors mark only the invalid control', () => {
  const Fields = load('components/auth/ParentContactFields.tsx').default;
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...React.Children.toArray(node.props?.children).flatMap(nodes)]; }
  for (const [field, label] of [['phone', 'Phone number'], ['email', 'Email']]) {
    const tree = nodes(Fields({ contacts: [{ id: 'first', ...valid, [field]: 'invalid' }],
      disabled: false, showErrors: true, onChange() {}, onActiveContactChange() {} }));
    const errors = tree.filter(node => node.props?.error);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].props.label, label);
  }
});
test('registration renders required contacts and policy links without level, attendance or course selectors', () => {
  const Form = load('components/auth/RegisterForm.tsx').default;
  const html = renderToStaticMarkup(React.createElement(Form, {role:'student',fullName:'',email:'',
    studentNumber:'261129007',password:'',confirmPassword:'',faceEnabled:true,parentContacts:[{id:'first',phone:'',email:''}],
    faceConsent:false,contactPolicyAccepted:false,busy:false}));
  for (const removed of ['Attendance method','Add courses','Manual attendance','<select','name="attendance-method"']) assert.ok(!html.includes(removed));
  for (const expected of ['Phone number','Email','Add another parent or guardian','face recognition policy','contact information policy','Continue to face photos']) assert.ok(html.includes(expected));
  // The school-assigned student ID is shown, never typed.
  assert.ok(html.replace(/<[^>]+>/g, '').includes('261129007')); // Rendered as date + daily-number spans.
  assert.ok(html.includes('Assigned by the school'));
  assert.ok(!html.includes('Provisional'));
  assert.ok(!/<label[^>]*>\s*Student ID/.test(html));
  assert.equal((html.match(/type="checkbox"/g)||[]).length, 2);
  assert.equal((html.match(/aria-haspopup="dialog"/g)||[]).length, 2);
  assert.ok(!html.includes('laboratory staff must handle')); // Detailed policy is disclosed on demand.
});
test('contact switching retains every parent while keeping one editable pair visible', () => {
  const Fields = load('components/auth/ParentContactFields.tsx').default;
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node,...React.Children.toArray(node.props?.children).flatMap(nodes)]; }
  let contacts = [{id:'first',...valid}];
  let activeContactId = 'first';
  const render = () => nodes(Fields({contacts,disabled:false,activeContactId,
    onActiveContactChange:value => {activeContactId=value;},onChange:value => {contacts = value;}}));
  assert.equal(render().filter(node=>node.props?.['aria-label']?.startsWith('Remove')).length, 0);
  render().find(node=>node.props?.className==='registration-parents__add').props.onPress();
  assert.equal(contacts.length, 2); assert.equal(contacts[0].id, 'first');
  assert.equal(activeContactId, contacts[1].id);
  assert.equal(render().filter(node=>['Phone number','Email'].includes(node.props?.label)).length, 2);
  const selector = render().find(node=>node.type==='select');
  assert.equal(selector.props.children.length, 2);
  selector.props.onChange({target:{value:'first'}});
  assert.equal(render().find(node=>node.props?.label==='Email').props.value, valid.email);
  activeContactId = contacts[1].id;
  render().find(node=>node.props?.['aria-label']==='Remove parent or guardian 2').props.onPress();
  assert.equal(contacts.length, 1); assert.equal(contacts[0].email, valid.email);
});
test('the browser never generates student IDs; it only checks the server-assigned format', () => {
  assert.equal(model.provisionalStudentNumber, undefined);
  assert.match('261129007', model.STUDENT_NUMBER_PATTERN);
  assert.doesNotMatch('26112900', model.STUDENT_NUMBER_PATTERN);
});
test('unset levels remain distinct from assigned level ranges', () => {
  const levels = load('lib/studentLevels.ts');
  assert.equal(levels.studentLevelLabel('UNSET'), 'Not set');
  assert.equal(levels.summarizeLevels(['UNSET']), 'Not set');
  assert.equal(levels.summarizeLevels(['UNSET','LEVEL_2','LEVEL_4']), 'Level 2–4');
});
