const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
function bundle(file, extra = []) {
  return buildSync({ entryPoints: [path.join(__dirname, '../src', file)], bundle: true,
    write: false, platform: 'node', format: 'cjs', external: ['react', '../features/webcam-events', ...extra], loader: { '.css': 'empty' } }).outputFiles[0].text;
}
const geometry = { exports: {} };
vm.runInNewContext(bundle('features/webcam-events/observationModel.ts'), { module: geometry, exports: geometry.exports });
const model = { exports: {} };
vm.runInNewContext(bundle('lib/registrationCaptureGuide.ts'), { module: model, exports: model.exports, require: () => geometry.exports });
const { registrationGuideSample: sample, RegistrationCaptureHold: Hold } = model.exports;
function frame(yaw = 0, pitch = 0) {
  const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180;
  return { type: 'result', timestamp: 100, count: 1, inferenceMs: 10,
    boxes: [{ x: .35, y: .2, width: .3, height: .6 }],
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p), 0, 0, 0, 0, 1] };
}
test('all seven requested directions match only their own angle band', () => {
  const poses = [['front', 0, 0], ['slight_left', 17, 0], ['left', 30, 0],
    ['slight_right', -17, 0], ['right', -30, 0], ['chin_up', 0, -16], ['chin_down', 0, 16]];
  for (const [pose, yaw, pitch] of poses) {
    assert.equal(sample(frame(yaw, pitch), pose, 4 / 3, 0).ready, true, pose);
    for (const [other] of poses.filter(([name]) => name !== pose))
      assert.equal(sample(frame(yaw, pitch), other, 4 / 3, 0).ready, false, `${pose} cannot satisfy ${other}`);
  }
  assert.equal(sample(frame(0, 6), 'chin_up', 4 / 3, 22).ready, true, 'pitch is relative to frontal capture');
});
test('no face, multiple faces, off-centre, bad size, missing pose and malformed bounds never capture', () => {
  const invalid = [ { count: 0 }, { count: 2 }, { matrix: null }, { boxes: [] },
    { boxes: [{ x: 0, y: .2, width: .3, height: .6 }] },
    { boxes: [{ x: .45, y: .4, width: .1, height: .2 }] },
    { boxes: [{ x: .1, y: .1, width: .8, height: .8 }] },
    { boxes: [{ x: NaN, y: .2, width: .3, height: .6 }] } ];
  for (const change of invalid) assert.equal(sample({ ...frame(), ...change }, 'front', 4 / 3, 0).ready, false);
});
test('hold requires one second of fresh stable samples, resets for motion, gaps and loss', () => {
  const hold = new Hold(), good = sample(frame(), 'front', 4 / 3, 0);
  assert.equal(hold.update(good, 100), 0);
  for (let at = 300; at <= 1100; at += 200) assert.equal(hold.update(good, at), (at - 100) / 1000);
  assert.equal(hold.update(good, 1800), 0, 'stalled video cannot complete a hold');
  assert.equal(hold.update(sample(frame(6), 'front', 4 / 3, 0), 2000), 0, 'movement restarts hold');
  assert.equal(hold.update({ ...good, ready: false }, 2200), 0);
  assert.equal(hold.update(good, 2400), 0);
  assert.equal(hold.update(good, 2400), 0, 'duplicate frames reset');
});

function harness() {
  let now = 0, cursor = 0, worker, onVisibility;
  const state = [], effects = [], timers = new Map(), captures = [];
  const react = {
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial;
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++; if (!state[i] || deps.some((v, n) => v !== state[i].deps[n])) {
      state[i]?.cleanup?.(); state[i] = { deps }; effects.push(() => { state[i].cleanup = fn(); });
    } }
  };
  const doc = { hidden: false, baseURI: 'http://localhost/', addEventListener(_, fn) { onVisibility = fn; }, removeEventListener() {} };
  const track = { readyState: 'live', muted: false };
  const stream = { getVideoTracks: () => [track] };
  const videoRef = { current: { readyState: 2, currentTime: 1, videoWidth: 640, videoHeight: 480 } };
  const module = { exports: {} };
  vm.runInNewContext(bundle('hooks/useRegistrationGuide.ts'), {
    module, exports: module.exports, require: name => name === 'react' ? react : geometry.exports, URL, document: doc, performance: { now: () => now },
    window: { setTimeout(fn, ms) { const id = Symbol(); timers.set(id, { fn, ms }); return id; } }, clearTimeout: id => timers.delete(id),
    Worker: class { constructor() { worker = this; } postMessage() {} terminate() { this.terminated = true; } },
    createImageBitmap: async () => ({ close() {} })
  });
  return { doc, track, captures,
    ready() { worker.onmessage({ data: { type: 'ready' } }); },
    show() { doc.hidden = false; onVisibility(); },
    timeout(at, ms = 5000) {
      now = at;
      const entry = [...timers].find(([, timer]) => timer.ms === ms);
      assert(entry, 'expected an armed watchdog'); timers.delete(entry[0]); entry[1].fn();
    },
    workerCreated() { return !!worker; },
    render(enabled = true, target = 'front', reset = '', localGuidance = true) { cursor = 0;
      const result = module.exports.useRegistrationGuide(videoRef, stream, target, enabled, () => captures.push(target), reset, localGuidance);
      effects.splice(0).forEach(fn => fn()); return result; },
    send(at, data = frame()) { now = at; worker.onmessage({ data: { ...data, timestamp: at } }); },
    stale(at) { now = at; worker.onmessage({ data: { ...frame(), timestamp: at - 600 } }); },
    hide() { doc.hidden = true; onVisibility(); },
    fail() { worker.onerror(); },
    unmount() { state.forEach(s => s?.cleanup?.()); return worker.terminated; }
  };
}
test('laboratory registration never starts the preserved local pose worker', () => {
  const h = harness(); h.render(false, 'front', '', false);
  assert.equal(h.workerCreated(), false);
  const state = h.render(false, 'front', '', false);
  assert.equal(state.available, false);
  assert.match(state.message, /laboratory service/);
  assert.deepEqual(h.captures, []);
});
test('automatic hook fires once per hold, pauses, and requires a new hold for the next pose', () => {
  const h = harness(); h.render();
  for (let at = 100; at <= 1500; at += 200) h.send(at);
  assert.deepEqual(h.captures, ['front']);
  h.render(false);
  for (let at = 1700; at <= 2900; at += 200) h.send(at);
  assert.equal(h.captures.length, 1);
  h.render(true, 'slight_left');
  for (let at = 3100; at <= 4100; at += 200) h.send(at, frame(17));
  assert.deepEqual(h.captures, ['front', 'slight_left']);
  assert.equal(h.unmount(), true);
  h.send(4300, frame(17)); assert.equal(h.captures.length, 2);
});
test('hidden tabs, muted cameras, stale results and model failure cannot auto capture', () => {
  for (const interrupt of [h => h.hide(), h => { h.track.muted = true; }, h => h.fail()]) {
    const h = harness(); h.render(); h.send(100); h.send(300); h.send(500); interrupt(h);
    for (let at = 700; at <= 2100; at += 200) h.send(at);
    assert.equal(h.captures.length, 0); h.unmount();
  }
  const h = harness(); h.render(); h.send(100); h.send(300); h.send(500); h.stale(700);
  h.send(900); h.send(1100); assert.equal(h.captures.length, 0);
  h.fail(); assert.equal(h.render().available, false); h.unmount();
});


test('slow hidden frames and sleep keep guidance available; visible stalls still fail', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const h = harness(); h.render(); h.ready(); await flush();
  h.hide(); h.timeout(5000);
  assert.equal(h.render().available, true); assert.equal(h.render().progress, 0);
  h.show(); h.stale(5200);
  for (let at = 5400; at <= 6400; at += 200) h.send(at);
  assert.deepEqual(h.captures, ['front'], 'fresh frames can complete a new hold'); h.unmount();
  const sleep = harness(); sleep.render(); sleep.ready(); await flush(); sleep.timeout(8000);
  assert.equal(sleep.render().available, true, 'late watchdog after sleep is not a failure');
  sleep.timeout(13000); assert.equal(sleep.render().available, false, 'a fresh visible stall does fail'); sleep.unmount();
  const visible = harness(); visible.render(); visible.ready(); await flush(); visible.timeout(5000);
  assert.equal(visible.render().available, false); visible.unmount();
});

test('manual front baseline uses the accepted shutter sample; reset and stale samples cannot restore it', () => {
  const h = harness(); h.render(false); h.send(100, frame(0, 18));
  const accept = h.render(false).prepareFrontCapture();
  h.send(200, frame(0, 0)); // Movement while the server checks must not change the snapshot.
  h.render(true, 'chin_up'); h.send(300, frame(0, 2));
  assert.match(h.render(true, 'chin_up').message, /front pose/);
  accept();
  for (let at = 500; at <= 1500; at += 200) h.send(at, frame(0, 2));
  assert.deepEqual(h.captures, ['chin_up'], '18 degree baseline makes 2 degrees an upward pose');
  h.render(false, 'front').resetFrontBaseline(); h.send(1700, frame(0, 10));
  const lateAccept = h.render(false).prepareFrontCapture();
  h.render(false).resetFrontBaseline(); lateAccept();
  h.render(true, 'chin_down'); h.send(1900, frame(0, 16));
  assert.match(h.render(true, 'chin_down').message, /front pose/);
  h.render(false, 'front'); h.send(2100, frame(0, 18)); h.stale(2800);
  h.render(false).prepareFrontCapture()(); h.render(true, 'chin_up'); h.send(3000, frame(0, 2));
  assert.match(h.render(true, 'chin_up').message, /front pose/); h.unmount();
});

test('automatic hold alone does not establish a baseline before server acceptance', () => {
  const h = harness(); h.render();
  for (let at = 100; at <= 1100; at += 200) h.send(at, frame(0, 18));
  assert.deepEqual(h.captures, ['front']);
  h.render(true, 'chin_down'); h.send(1300, frame(0, 16));
  assert.match(h.render(true, 'chin_down').message, /front pose/); h.unmount();
});

function cameraHarness(visionProvider = 'local') {
  const state = [], effects = [], timers = new Map(), pending = [];
  let cursor = 0, tree, enabled, onReady, prepareCount = 0, acceptCount = 0, resetCount = 0, retryCount = 0;
  const doc = { hidden: false };
  const react = { ...require('react'),
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial;
      return [state[i], value => state[i] = typeof value === 'function' ? value(state[i]) : value]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++; if (!state[i] || deps.some((v, n) => v !== state[i].deps[n])) {
      state[i]?.cleanup?.(); state[i] = { deps }; effects.push(() => state[i].cleanup = fn());
    } }
  };
  const guide = { available: true, progress: 0, message: '',
    retry() { retryCount++; guide.available = true; },
    prepareFrontCapture() { prepareCount++; return () => { acceptCount++; }; },
    resetFrontBaseline() { resetCount++; } };
  const camera = { videoRef: {}, canvasRef: {}, stream: {}, isStarting: false, image: 'test-image',
    captureFrame() { return camera.image; },
    stopCamera() { camera.stream = null; },
    startCamera() { camera.stream = {}; } };
  const validation = { checking: false, error: '', rejectedPhoto: '',
    check: () => { validation.checking = true; validation.clear();
      return new Promise(resolve => pending.push(resolve)); },
    clear() { validation.error = ''; validation.rejectedPhoto = ''; },
    cancel() { validation.checking = false; validation.clear(); } };
  const props = { captures: [], busy: false, retakeIndex: null, noticeVersion: 'test', visionProvider,
    onChange(next) { props.captures = next; }, onRetakeChange(index) { props.retakeIndex = index; } };
  const module = { exports: {} };
  const code = bundle('components/auth/RegistrationCamera.tsx', ['../../hooks/useCameraCapture', '../../hooks/useCaptureValidation', '../../hooks/useRegistrationGuide', '../../hooks/useCaptureSound', 'react/jsx-runtime']);
  vm.runInNewContext(code, { module, exports: module.exports, document: doc,
    window: { setTimeout(fn, ms) { const id = Symbol(); timers.set(id, { fn, ms }); return id; }, clearTimeout(id) { timers.delete(id); } },
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require(name);
      if (name.endsWith('/useCameraCapture')) return { useCameraCapture: () => camera };
      if (name.endsWith('/useCaptureValidation')) return { useCaptureValidation: () => validation };
      if (name.endsWith('/useRegistrationGuide')) return { useRegistrationGuide: (_video, _stream, _pose, active, ready) => {
        enabled = active; onReady = ready; return guide;
      } };
      if (name.endsWith('/useCaptureSound')) return { useCaptureSound: () => ({ unlock() {}, play() {} }) };
      throw new Error(name);
    }
  });
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  function text(node) { if (node == null || typeof node === 'boolean') return ''; if (typeof node === 'number') return String(node); return typeof node === 'string' ? node : [node?.props?.children].flat(Infinity).map(c => typeof c === 'string' ? c : text(c)).join(''); }
  return { guide, props, camera, validation, doc,
    render() { cursor = 0; tree = module.exports.default(props); effects.splice(0).forEach(fn => fn()); return text(tree); },
    button(label) { const node = nodes(tree).find(n => n.type === 'button' && text(n) === label); assert(node, label); return node; },
    ready() { onReady(); },
    active: () => enabled,
    pending: () => pending.length,
    resolve(value, quality = true) {
      validation.checking = false;
      validation.error = value ? '' : quality ? 'Too dark' : 'Service unavailable';
      validation.rejectedPhoto = !value && quality ? 'rejected-image' : '';
      pending.shift()(value);
    },
    elapse(ms) { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); } },
    unmount() { state.forEach(s => s?.cleanup?.()); },
    counts: () => ({ prepareCount, acceptCount, resetCount, retryCount })
  };
}
const flushCamera = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

test('camera starts in automatic mode without manual controls and guards duplicate/hidden/busy captures', async () => {
  const h = cameraHarness();
  assert.match(h.render(), /Auto capture on/);
  assert.doesNotMatch(h.render(), /Capture photo|Start auto capture|Pause auto capture|Manual capture/);
  assert.equal(h.active(), true);
  h.doc.hidden = true; h.ready(); assert.equal(h.pending(), 0);
  h.doc.hidden = false; h.props.busy = true; h.render(); h.ready(); assert.equal(h.pending(), 0);
  h.props.busy = false; h.render(); h.ready(); h.ready(); assert.equal(h.pending(), 1);
  h.resolve(true); await flushCamera(); h.render();
  assert.equal(h.props.captures.length, 1); assert.equal(h.active(), false);
  h.elapse(1000); h.render(); assert.equal(h.active(), true);
});

test('quality rejection retains accepted photos and automatically rearms after a pause', async () => {
  const h = cameraHarness(); h.render(); h.ready();
  h.resolve(false); await flushCamera();
  assert.match(h.render(), /Auto capture on/);
  assert.equal(h.props.captures.length, 0); assert.equal(h.active(), false);
  assert.equal(h.counts().acceptCount, 0);
  h.elapse(2000); h.render(); assert.equal(h.active(), true);
  h.ready(); h.resolve(true); await flushCamera(); h.render();
  assert.equal(h.props.captures.length, 1); assert.equal(h.counts().acceptCount, 1);
});

test('transport and frame failures retry into automatic capture without repeated service requests', async () => {
  for (const failFrame of [false, true]) {
    const h = cameraHarness(); if (failFrame) h.camera.image = null;
    h.render(); h.ready();
    if (!failFrame) { h.resolve(false, false); await flushCamera(); }
    assert.match(h.render(), /Auto capture · retry needed/);
    h.elapse(2000); h.render(); assert.equal(h.active(), false);
    h.ready(); assert.equal(h.pending(), 0);
    h.camera.image = 'new-image';
    h.button('Retry automatic capture').props.onClick();
    assert.match(h.render(), /Auto capture on/);
    assert.equal(h.active(), true);
    h.ready(); h.resolve(true); await flushCamera(); h.render();
    assert.equal(h.props.captures.length, 1);
  }
});

test('local guidance failure offers Retry and manual capture; manual photos never set the front baseline', async () => {
  const h = cameraHarness(); h.render();
  h.guide.available = false;
  assert.match(h.render(), /Manual capture/);
  h.ready(); assert.equal(h.pending(), 0, 'a failed guide cannot capture on its own');
  h.button('Capture photo').props.onClick(); assert.equal(h.pending(), 1);
  h.resolve(true); await flushCamera(); h.render();
  assert.equal(h.props.captures.length, 1);
  assert.deepEqual([h.counts().prepareCount, h.counts().acceptCount], [0, 0]);
  h.elapse(1000); h.render();
  h.button('Retry automatic capture').props.onClick();
  assert.match(h.render(), /Auto capture on/); assert.equal(h.counts().retryCount, 1);
  assert.equal(h.active(), true);
});

test('CARES keeps manual capture with pose prompts and never arms the in-browser guide', async () => {
  const h = cameraHarness('cares');
  assert.match(h.render(), /Manual capture/);
  assert.equal(h.active(), false);
  assert.throws(() => h.button('Retry automatic capture'));
  h.button('Capture photo').props.onClick(); h.resolve(false); await flushCamera();
  h.render();
  assert.equal(h.button('Capture photo').props.disabled, false, 'a rejection waits for the next manual capture, not a timer');
  assert.equal(h.active(), false);
  h.button('Capture photo').props.onClick(); h.resolve(true); await flushCamera(); h.render();
  assert.equal(h.props.captures.length, 1);
});

test('sound stays off until the user turns it on', () => {
  const h = cameraHarness();
  assert.match(h.render(), /Sound off/);
  h.button('Sound off').props.onClick();
  assert.match(h.render(), /Sound on/);
});

test('all seven poses complete automatically; retakes and reset restart automatic capture', async () => {
  const h = cameraHarness();
  for (let index = 0; index < 7; index++) {
    h.render(); assert.equal(h.active(), true); h.ready(); h.resolve(true); await flushCamera();
    h.render(); assert.equal(h.props.captures.length, index + 1);
    h.elapse(1000);
  }
  assert.match(h.render(), /All seven photos captured/); assert.equal(h.camera.stream, null);
  const original = h.props.captures[2];
  h.button('Retake 3').props.onClick(); h.render();
  assert(h.camera.stream); assert.equal(h.active(), true);
  h.ready(); h.resolve(false); await flushCamera(); h.render();
  assert.equal(h.props.captures[2], original);
  h.elapse(2000); h.render(); h.ready(); h.resolve(true); await flushCamera(); h.render();
  assert.notEqual(h.props.captures[2], original); assert.equal(h.camera.stream, null);
  h.elapse(1000); h.render(); h.button('Retake 1').props.onClick(); h.render();
  assert.equal(h.counts().resetCount, 0, 'retain the accepted baseline until its replacement passes');
  h.button('Retake all').props.onClick(); h.render();
  assert.equal(h.props.captures.length, 0); assert.equal(h.counts().resetCount, 1);
  assert.equal(h.active(), true);
});

test('cancel retake and unmount discard late accepted captures', async () => {
  for (const unmount of [false, true]) {
    const h = cameraHarness(); h.render(); h.ready(); h.resolve(true); await flushCamera();
    h.elapse(1000); h.render(); const original = h.props.captures[0];
    h.button('Retake 1').props.onClick(); h.render(); h.ready(); h.render();
    if (unmount) h.unmount(); else h.button('Cancel retake').props.onClick();
    h.resolve(true); await flushCamera();
    assert.equal(h.props.captures[0], original); assert.equal(h.props.captures.length, 1);
    if (!unmount) { h.render(); assert.equal(h.active(), true); }
  }
});

test('worker retry replaces the failed worker and requires a fresh hold', () => {
  const h = harness(); h.render(); h.send(100); h.send(300); h.fail();
  const failed = h.render(); assert.equal(failed.available, false);
  failed.retry(); h.render(); assert.equal(h.render().available, true);
  h.send(500); h.send(700); assert.equal(h.captures.length, 0);
  for (let at = 900; at <= 1500; at += 200) h.send(at);
  assert.deepEqual(h.captures, ['front']); h.unmount();
});

test('supervised enrollment shares the camera for its provider but still requires teacher confirmation', async () => {
  const state = [], calls = []; let cursor = 0, tree, done = 0;
  const Camera = () => null;
  const react = { ...require('react'), useState(initial) { const i = cursor++;
    if (!(i in state)) state[i] = initial;
    return [state[i], value => state[i] = typeof value === 'function' ? value(state[i]) : value];
  }, useEffect(fn, deps) { const i = cursor++; if (!(i in state)) { state[i] = deps; fn(); } } };
  const module = { exports: {} };
  vm.runInNewContext(bundle('features/photo-attendance/EnrollmentCapture.tsx',
    ['../../components/auth/RegistrationCamera', '../../lib/apiClient', './api', 'react/jsx-runtime']), {
    module, exports: module.exports, require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require(name);
      if (name.endsWith('/RegistrationCamera')) return Camera;
      if (name === './api') return { enroll: async (...args) => calls.push(args), getProfile: async () => ({ enabled: true, consentActive: true, provider: 'local' }) };
      if (name.endsWith('/apiClient')) return { apiMessage: error => error.message };
      throw new Error(name);
    }
  });
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  const render = () => { cursor = 0; tree = module.exports.default({ studentId: 'test-student', name: 'Synthetic',
    onDone: () => done++, onCancel() {} }); };
  const camera = () => nodes(tree).find(node => node.type === Camera).props;
  const checkbox = () => nodes(tree).find(node => node.type === 'input');
  const save = () => nodes(tree).find(node => node.type === 'button' && node.props.children === 'Check and save face enrollment');
  render();
  assert.equal(nodes(tree).some(node => node.type === Camera), false, 'the camera waits for the provider');
  await flushCamera(); render();
  assert.equal(camera().visionProvider, 'local');
  assert.equal(camera().validationPath, '/api/vision/students/test-student/capture-check');
  assert.equal(save(), undefined);
  const photos = Array.from({ length: 7 }, (_, i) => ({ photo: 'synthetic-' + i }));
  camera().onChange(photos); render(); assert.equal(save().props.disabled, true);
  save().props.onClick(); await flushCamera(); assert.equal(calls.length, 0);
  checkbox().props.onChange({ target: { checked: true } }); render();
  camera().onRetakeChange(2); render(); assert.equal(save().props.disabled, true);
  camera().onRetakeChange(null); render(); assert.equal(checkbox().props.checked, false);
  checkbox().props.onChange({ target: { checked: true } }); render(); assert.equal(save().props.disabled, false);
  save().props.onClick(); await flushCamera();
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'test-student');
  assert.deepEqual(Array.from(calls[0][1]), photos.map(photo => photo.photo)); assert.equal(done, 1);
});

function enrollmentHarness(profile) {
  const state = [], effects = []; let cursor = 0, tree, requests = 0;
  const Camera = () => null;
  const react = { ...require('react'), useState(initial) { const i = cursor++;
    if (!(i in state)) state[i] = initial;
    return [state[i], value => state[i] = typeof value === 'function' ? value(state[i]) : value];
  }, useEffect(fn, deps) { const i = cursor++;
    // Re-run when a dependency changes, like React, so a retry really asks again.
    if (!(i in effects) || deps.some((value, index) => value !== effects[i][index])) { effects[i] = deps; fn(); } } };
  const module = { exports: {} };
  vm.runInNewContext(bundle('features/photo-attendance/EnrollmentCapture.tsx',
    ['../../components/auth/RegistrationCamera', '../../lib/apiClient', './api', 'react/jsx-runtime']), {
    module, exports: module.exports, require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require(name);
      if (name.endsWith('/RegistrationCamera')) return Camera;
      if (name === './api') return { enroll: async () => {}, getProfile: async () => profile(requests++) };
      if (name.endsWith('/apiClient')) return { apiMessage: error => error.message };
      throw new Error(name);
    }
  });
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  const render = () => { cursor = 0; tree = module.exports.default({ studentId: 'test-student', name: 'Synthetic',
    onDone() {}, onCancel() {} }); return tree; };
  return { render, requests: () => requests, camera: () => nodes(tree).some(node => node.type === Camera),
    alert: () => nodes(tree).filter(node => node.props?.role === 'alert').map(node => [node.props.children].flat().join('')).join(' '),
    button: label => nodes(tree).find(node => node.type === 'button' && node.props.children === label) };
}

test('supervised enrollment keeps the camera closed when the fresh profile has no active consent', async () => {
  for (const profile of [{ enabled: true, consentActive: false, provider: 'local' },
    { enabled: false, consentActive: true, provider: 'local' }, { provider: 'local' }]) {
    const h = enrollmentHarness(() => profile);
    h.render(); await flushCamera(); h.render();
    assert.equal(h.camera(), false, JSON.stringify(profile));
    assert.match(h.alert(), /consent|not available/);
    assert.ok(h.button('Close enrollment'));
  }
});

test('a failed consent check offers retry and close instead of a manual camera', async () => {
  const h = enrollmentHarness(attempt => {
    if (attempt === 0) throw new Error('Network unavailable.');
    return { enabled: true, consentActive: true, provider: 'cares' };
  });
  h.render(); await flushCamera(); h.render();
  assert.equal(h.camera(), false, 'a failed lookup never falls back to the CARES camera');
  assert.match(h.alert(), /camera stays closed/);
  assert.ok(h.button('Close enrollment'));
  h.button('Try again').props.onClick(); h.render(); await flushCamera(); h.render();
  assert.equal(h.requests(), 2);
  assert.equal(h.camera(), true, 'a successful retry with active consent opens the camera');
});
