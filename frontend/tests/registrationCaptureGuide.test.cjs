const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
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
const { registrationGuideSample: sample, RegistrationCaptureHold: Hold, poseRetryGuide } = model.exports;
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
test('OpenVINO guides all seven poses with room between small and larger turns', () => {
  const poses = [['front', 0, 0], ['slight_left', 18, 0], ['left', 32, 0],
    ['slight_right', -18, 0], ['right', -32, 0], ['chin_up', 0, -20], ['chin_down', 0, 20]];
  for (const [pose, yaw, pitch] of poses) {
    for (const [target] of poses)
      assert.equal(sample(frame(yaw, pitch), target, 4 / 3, null, 'openvino').ready, pose === target);
  }
  for (const [pose, yaw, pitch] of [['front', 0, 18], ['chin_up', 0, 3], ['chin_down', 12, 20],
    ['slight_left', 26, 0], ['left', 24, 0], ['right', -34, 22]]) {
    assert.equal(sample(frame(yaw, pitch), pose, 4 / 3, 20, 'openvino').ready, false, pose);
  }
  assert.equal(sample(frame(0, 12), 'front', 4 / 3, null, 'openvino').ready, true);
  assert.equal(sample(frame(22, 0), 'slight_left', 4 / 3, null, 'openvino').ready, true);
  assert.equal(sample(frame(27, 0), 'left', 4 / 3, null, 'openvino').ready, false);
  assert.match(sample(frame(29), 'slight_left', 4 / 3, null, 'openvino').message, /Turn back/);
  const smallerFace = { ...frame(), boxes: [{ x: .32, y: .39, width: .20, height: .35 }] };
  assert.equal(sample(smallerFace, 'front', 4 / 3, null, 'openvino').ready, true);
  assert.equal(sample({ ...smallerFace, boxes: [{ x: .02, y: .25, width: .35, height: .5 }] }, 'front', 4 / 3, null, 'openvino').ready, false);
});

test('step three keeps the left/right hint actionable and will not accept the same rejected angle again', () => {
  const initial = sample(frame(30), 'left', 4 / 3, null, 'openvino');
  assert.equal(initial.ready, true);
  const retry = poseRetryGuide('left', initial.pose);
  const unchanged = sample(frame(31), 'left', 4 / 3, null, 'openvino', retry);
  assert.equal(unchanged.ready, false);
  assert.equal(unchanged.direction, 'left');
  assert.equal(sample(frame(34), 'left', 4 / 3, null, 'openvino', retry).ready, true);
  const overshot = sample(frame(44), 'left', 4 / 3, null, 'openvino');
  assert.equal(overshot.ready, false);
  assert.equal(overshot.direction, 'right');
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
  const state = [], effects = [], timers = new Map(), captures = [], capturedFrames = [];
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
  return { doc, track, captures, capturedFrames,
    ready() { worker.onmessage({ data: { type: 'ready' } }); },
    show() { doc.hidden = false; onVisibility(); },
    timeout(at, ms = 5000) {
      now = at;
      const entry = [...timers].find(([, timer]) => timer.ms === ms);
      assert(entry, 'expected an armed watchdog'); timers.delete(entry[0]); entry[1].fn();
    },
    workerCreated() { return !!worker; },
    render(enabled = true, target = 'front', reset = '', mode = 'local') { cursor = 0;
      const result = module.exports.useRegistrationGuide(videoRef, stream, target, enabled, bitmap => {
        assert.notEqual(bitmap?.closed, true, 'allow the callback to draw the bitmap before release');
        captures.push(target); capturedFrames.push(bitmap);
      }, reset, mode);
      effects.splice(0).forEach(fn => fn()); return result; },
    send(at, data = frame()) { now = at; worker.onmessage({ data: { ...data, timestamp: at } }); },
    stale(at) { now = at; worker.onmessage({ data: { ...frame(), timestamp: at - 600 } }); },
    hide() { doc.hidden = true; onVisibility(); },
    fail() { worker.onerror(); },
    unmount() { state.forEach(s => s?.cleanup?.()); return worker.terminated; }
  };
}
test('OpenVINO accepts three fresh aligned samples in about half a second, and releases the exact frame it captured', () => {
  const h = harness(); h.render(true, 'front', '', 'openvino');
  function send(at, yaw) {
    const bitmap = { closed: false, close() { this.closed = true; } };
    h.send(at, { ...frame(yaw), bitmap });
    assert.equal(bitmap.closed, true);
    return bitmap;
  }
  send(100, 0);
  send(400, 5);
  assert.deepEqual(h.captures, []);
  const last = send(650, 2);
  assert.deepEqual(h.captures, ['front']);
  assert.equal(h.capturedFrames[0], last);
  h.unmount();
});

test('the registration worker chooses still-image mode without changing the shared live webcam mode', async () => {
  const code = fs.readFileSync(path.join(__dirname, '../public/webcam-worker.js'), 'utf8');
  for (const [registrationStillFrames, mode] of [[true, 'IMAGE'], [false, 'VIDEO']]) {
    const seen = [];
    const result = { faceLandmarks: [], facialTransformationMatrixes: [] };
    const self = { location: { href: 'https://example.test/webcam-worker.js' }, postMessage() {} };
    vm.runInNewContext(code, { self, URL, performance: { now: () => 50 }, importScripts() {}, Vision: {
      FilesetResolver: { forVisionTasks: async () => ({}) },
      FaceLandmarker: { createFromOptions: async (_, options) => {
        seen.push(options.runningMode);
        return { detect: () => { seen.push('detect'); return result; }, detectForVideo: () => { seen.push('detectForVideo'); return result; } };
      } }
    } });
    await self.onmessage({ data: { type: 'init', registrationStillFrames } });
    await self.onmessage({ data: { type: 'frame', timestamp: 50, bitmap: { close() {} } } });
    assert.deepEqual(seen, [mode, registrationStillFrames ? 'detect' : 'detectForVideo']);
  }
});
test('laboratory registration never starts the preserved local pose worker', () => {
  const h = harness(); h.render(false, 'front', '', null);
  assert.equal(h.workerCreated(), false);
  const state = h.render(false, 'front', '', null);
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

function cameraHarness() {
  const state = [], effects = [], timers = new Map();
  const requests = [];
  const camera = { videoRef: {}, canvasRef: {}, stream: {}, captureFrame: () => 'test-image', stopCamera() {},
    startCamera() { camera.restarts++; }, restarts: 0 };
  let autoCapture;
  let cursor = 0, tree, resolveCheck, prepareCount = 0, acceptCount = 0, resetCount = 0;
  const react = { ...require('react'),
    useState(initial) { const i = cursor++; if (!(i in state)) state[i] = initial;
      return [state[i], value => state[i] = typeof value === 'function' ? value(state[i]) : value]; },
    useRef(initial) { return state[cursor++] ??= { current: initial }; },
    useEffect(fn, deps) { const i = cursor++; if (!state[i] || deps.some((v, n) => v !== state[i].deps[n])) {
      state[i]?.cleanup?.(); state[i] = { deps }; effects.push(() => state[i].cleanup = fn());
    } }
  };
  const guide = { available: true, progress: 0, message: '',
    prepareFrontCapture() { prepareCount++; return () => { acceptCount++; }; },
    resetFrontBaseline() { resetCount++; } };
  const props = { captures: [], busy: false, retakeIndex: null, noticeVersion: 'registration-adult-pilot-v1', visionProvider: 'local',
    onChange(next) { props.captures = next; }, onRetakeChange(index) { props.retakeIndex = index; } };
  const module = { exports: {} };
  const code = bundle('components/auth/RegistrationCamera.tsx', ['../../hooks/useCameraCapture', '../../hooks/useCaptureValidation', '../../hooks/useRegistrationGuide', '../../hooks/useCaptureSound', 'react/jsx-runtime']);
  vm.runInNewContext(code, { module, exports: module.exports, document: { hidden: false },
    window: { setTimeout(fn) { const id = Symbol(); timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); } },
    require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require(name);
      if (name === '../features/webcam-events') return geometry.exports;
      if (name.endsWith('/useCameraCapture')) return { useCameraCapture: () => camera };
      if (name.endsWith('/useCaptureValidation')) return { useCaptureValidation: () => ({ checking: false, checkResult: (_, pose) => {
        requests.push(pose); return new Promise(resolve => resolveCheck = resolve);
      }, clear() {}, cancel() {} }) };
      if (name.endsWith('/useRegistrationGuide')) return { useRegistrationGuide: (_, __, ___, enabled, onReady, key, mode) => {
        guide.mode = mode; autoCapture = enabled ? onReady : null; return guide;
      } };
      if (name.endsWith('/useCaptureSound')) return { useCaptureSound: () => ({ unlock() {}, play() {} }) };
      throw new Error(name);
    }
  });
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  function text(node) { if (node == null || typeof node === 'boolean') return ''; if (typeof node === 'number') return String(node); return typeof node === 'string' ? node : [node?.props?.children].flat(Infinity).map(c => typeof c === 'string' ? c : text(c)).join(''); }
  return { camera, guide, props, requests, autoCapture() { autoCapture?.(); }, autoOn: () => !!autoCapture,
    render() { cursor = 0; tree = module.exports.default(props); effects.splice(0).forEach(fn => fn()); return text(tree); },
    result() { return nodes(tree).find(node => node.props?.title && node.props?.message)?.props; },
    viewfinder() { return nodes(tree).find(node => node.props?.videoRef === camera.videoRef)?.props; },
    button(label) { const node = nodes(tree).find(n => n.type === 'button' && text(n) === label); assert(node, label); return node; },
    resolve(value) { resolveCheck(typeof value === 'boolean' ? { status: value ? 'accepted' : 'error' } : value); },
    finishSuccess() { const pending = [...timers.values()]; timers.clear(); pending.forEach(fn => fn()); },
    counts: () => ({ prepareCount, acceptCount, resetCount })
  };
}

const flushCamera = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

// Teacher-supervised enrollment keeps upstream's camera; Phase 4D only adds the readiness check in front of it.
function enrollmentHarness(profile) {
  const state = [], effects = [], calls = [], paths = []; let cursor = 0, tree, inner, requests = 0, done = 0;
  const camera = { videoRef: {}, canvasRef: {}, stream: {}, isStarting: false, error: '',
    captureFrame: () => 'synthetic-image', stopCamera() { camera.stream = null; }, startCamera() { camera.stream = {}; } };
  const validation = { checking: false, error: '', rejectedPhoto: '', check: async () => true, clear() {}, cancel() {} };
  const react = { ...require('react'), useState(initial) { const i = cursor++;
    if (!(i in state)) state[i] = initial;
    return [state[i], value => state[i] = typeof value === 'function' ? value(state[i]) : value];
  }, useRef(initial) { return state[cursor++] ??= { current: initial }; }, useEffect(fn, deps) { const i = cursor++;
    // Re-run when a dependency changes, like React, so a retry really asks again.
    if (!(i in effects) || deps.some((value, index) => value !== effects[i][index])) { effects[i] = deps; fn(); } } };
  const module = { exports: {} };
  vm.runInNewContext(bundle('features/photo-attendance/EnrollmentCapture.tsx', ['../../hooks/useCameraCapture',
    '../../hooks/useCaptureValidation', '../../lib/apiClient', './api', 'react/jsx-runtime']), {
    module, exports: module.exports, require(name) {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return require(name);
      if (name.endsWith('/useCameraCapture')) return { useCameraCapture: () => camera };
      if (name.endsWith('/useCaptureValidation')) return { useCaptureValidation: (...args) => { paths.push(args); return validation; } };
      if (name === './api') return { enroll: async (...args) => { calls.push(args); }, getProfile: async () => profile(requests++) };
      if (name.endsWith('/apiClient')) return { apiMessage: error => error.message };
      throw new Error(name);
    }
  });
  function nodes(node) { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(child => nodes(child))]; }
  const label = node => [node.props.children].flat(Infinity).join('');
  const all = () => [...nodes(tree), ...nodes(inner)];
  const render = () => {
    cursor = 0; tree = module.exports.default({ studentId: 'test-student', name: 'Synthetic', onDone: () => done++, onCancel() {} });
    // The camera is a child component: render it with the same hook slots, after the outer component, as React would.
    const camera = nodes(tree).find(node => typeof node.type === 'function');
    inner = camera ? camera.type(camera.props) : null;
    return tree;
  };
  return { render, calls, paths, requests: () => requests, done: () => done, camera: () => inner !== null,
    alert: () => all().filter(node => node.props?.role === 'alert').map(label).join(' '),
    input: () => all().find(node => node.type === 'input'),
    button: text => all().find(node => node.type === 'button' && label(node) === text) };
}

test('supervised enrollment opens the upstream camera after the readiness check and still needs teacher confirmation', async () => {
  const h = enrollmentHarness(() => ({ enabled: true, consentActive: true }));
  h.render();
  assert.equal(h.camera(), false, 'the camera waits for a fresh profile');
  await flushCamera(); h.render();
  assert.equal(h.camera(), true);
  assert.deepEqual(h.paths[0], ['/api/vision/students/test-student/capture-check'], 'the teacher check sends no pose or adult flag');
  const capture = async () => { h.button('Capture pose').props.onClick(); await flushCamera(); h.render(); };
  for (let i = 0; i < 7; i++) await capture();
  assert.equal(h.button('Capture pose'), undefined);
  assert.equal(h.button('Check and save face enrollment').props.disabled, true);
  h.button('Check and save face enrollment').props.onClick(); await flushCamera();
  assert.equal(h.calls.length, 0, 'nothing is saved before the teacher confirms');
  h.input().props.onChange({ target: { checked: true } }); h.render();
  h.button('Retake 3').props.onClick(); h.render();
  assert.deepEqual([h.input().props.checked, h.input().props.disabled], [false, true], 'a retake clears and locks the confirmation');
  assert.equal(h.button('Check and save face enrollment').props.disabled, true);
  await capture();
  assert.equal(h.input().props.checked, false, 'the teacher confirms again after the retake');
  h.input().props.onChange({ target: { checked: true } }); h.render();
  assert.equal(h.button('Check and save face enrollment').props.disabled, false);
  h.button('Check and save face enrollment').props.onClick(); await flushCamera();
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0][0], 'test-student');
  assert.equal(Array.from(h.calls[0][1]).length, 7); assert.equal(h.done(), 1);
});

test('supervised enrollment keeps the camera closed when the fresh profile has no active consent', async () => {
  for (const profile of [{ enabled: true, consentActive: false }, { enabled: false, consentActive: true }, {}]) {
    const h = enrollmentHarness(() => profile);
    h.render(); await flushCamera(); h.render();
    assert.equal(h.camera(), false, JSON.stringify(profile));
    assert.match(h.alert(), /consent|not available/);
    assert.ok(h.button('Close enrollment'));
    assert.equal(h.button('Try again'), undefined, 'a refusal is not a lookup failure');
  }
});

test('a failed consent check offers retry and close instead of a camera', async () => {
  const h = enrollmentHarness(attempt => {
    if (attempt === 0) throw new Error('Network unavailable.');
    return { enabled: true, consentActive: true };
  });
  h.render(); await flushCamera(); h.render();
  assert.equal(h.camera(), false, 'a failed lookup never opens the camera');
  assert.match(h.alert(), /camera stays closed/);
  assert.ok(h.button('Close enrollment'));
  h.button('Try again').props.onClick(); h.render(); await flushCamera(); h.render();
  assert.equal(h.requests(), 2);
  assert.equal(h.camera(), true, 'a successful retry with active consent opens the camera');
});

test('camera turns auto off on guidance failure, including after guidance recovers', () => {
  const h = cameraHarness(); h.render(); h.button('Start auto capture').props.onClick();
  assert.match(h.render(), /Pause auto capture/);
  h.guide.available = false; h.render();
  assert.doesNotMatch(h.render(), /Auto capture on|Pause auto capture/);
  assert.equal(h.button('Resume auto capture').props.disabled, true);
  h.guide.available = true; assert.doesNotMatch(h.render(), /Auto capture on|Pause auto capture/);
});

test('OpenVINO retries a rejected pose without a click and only advances on acceptance', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const h = cameraHarness(); h.props.visionProvider = 'openvino';
  assert.doesNotMatch(h.render(), /Capture photo|Manual capture|Start auto capture/i);
  assert.equal(h.guide.mode, 'openvino');
  const steps = ['front', 'slight_left', 'left', 'slight_right', 'right', 'chin_up', 'chin_down'];
  for (const [index, pose] of steps.entries()) {
    assert.doesNotMatch(h.render(), /Pause|Resume|Sound|Retake/, 'automatic capture keeps the area below the camera clear');
    assert.equal(h.autoOn(), true);
    assert.equal(h.viewfinder().pose, pose);
    assert.equal(h.viewfinder().step, index + 1);
    h.autoCapture(); h.autoCapture(); // Ignore another ready signal while checking.
    assert.equal(h.requests.at(-1), pose);
    if (index === 1) {
      h.resolve({ status: 'rejected', reasons: ['POSE_MISMATCH'], message: 'Follow the pose prompt.' }); await flush();
      assert.doesNotMatch(h.render(), /Resume auto capture/);
      assert.equal(h.viewfinder().state, 'retrying');
      assert.equal(h.viewfinder().hint, 'Follow the pose prompt.');
      assert.doesNotMatch(h.render(), /Capture photo|Manual capture/i);
      h.autoCapture(); assert.deepEqual(h.requests, ['front', 'slight_left']);
      assert.equal(h.props.captures.length, 1);
      h.finishSuccess(); h.render(); h.autoCapture();
      assert.equal(h.requests.at(-1), pose);
    }
    h.resolve(true); await flush();
    h.render();
    assert.equal(h.viewfinder().state, 'accepted');
    assert.equal(h.viewfinder().step, index + 1);
    assert.equal(h.viewfinder().pose, pose, 'the accepted outline stays on the pose that was just taken');
    h.finishSuccess();
    assert.equal(h.props.captures.length, index + 1);
  }
  h.props.children = 'submit action';
  assert.match(h.render(), /submit action/, 'the submit action appears with the completed result');
  assert.equal(h.result().title, 'Face photos complete');
  assert.doesNotMatch(h.render(), /Retake \d/);
  assert(!h.button('Retake all photos').props.disabled);
  assert.deepEqual(h.requests, ['front', 'slight_left', ...steps.slice(1)]);
  assert.equal(h.counts().prepareCount, 0, 'OpenVINO does not depend on a manual front baseline');
});

test('a photo the final check rejects can be replaced on its own before submitting again', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const h = cameraHarness(); h.props.visionProvider = 'openvino'; h.props.children = 'submit action';
  assert.doesNotMatch(h.render(), /submit action/, 'nothing to submit while photos are missing');
  const poses = ['front', 'slight_left', 'left', 'slight_right', 'right', 'chin_up', 'chin_down'];
  h.props.captures = poses.map(pose => ({ pose, label: pose, photo: `old-${pose}` }));
  h.props.rejection = { index: 2, message: 'Capture 3 of 7 (Left): Hold still. Use Retake 3 to replace this photo.' };
  assert.doesNotMatch(h.render(), /submit action/, 'the same rejected set cannot be sent again');
  assert.equal(h.result().rejected, true);
  h.button('Retake 3').props.onClick(); h.render();
  assert.equal(h.result(), undefined);
  assert.equal(h.viewfinder().pose, 'left');
  h.autoCapture(); assert.deepEqual(h.requests, ['left']);
  h.resolve(true); await flush(); h.props.rejection = null; h.render(); h.finishSuccess();
  assert.match(h.render(), /submit action/);
  assert.equal(h.props.captures.filter(capture => !capture.photo.startsWith('old-')).map(capture => capture.pose).join(), 'left');
});

test('a service error stops automatic capture until the user resumes it', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const h = cameraHarness(); h.props.visionProvider = 'openvino';
  h.render(); h.autoCapture(); h.resolve({ status: 'rejected', reasons: ['BLUR'], message: 'Hold still.' });
  await flush(); h.render(); assert.equal(h.autoOn(), false, 'wait before retrying');
  h.finishSuccess(); h.render(); h.autoCapture(); h.resolve(false); await flush();
  assert.match(h.render(), /Resume auto capture/);
  h.finishSuccess(); h.render(); h.autoCapture(); assert.deepEqual(h.requests, ['front', 'front']);
  h.button('Resume auto capture').props.onClick();
  assert.doesNotMatch(h.render(), /Resume auto capture/);
  h.autoCapture(); assert.deepEqual(h.requests, ['front', 'front', 'front']);
});

test('a pending check that lost its permission closes the camera and hands over; busy services only stop auto', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  for (const httpStatus of [401, 403, 409]) {
    const h = cameraHarness(); const lost = []; let stopped = 0;
    h.camera.stopCamera = () => { stopped++; };
    h.props.validationPath = '/check/student'; h.props.onAccessLost = message => lost.push(message);
    h.render(); h.button('Capture photo').props.onClick();
    h.resolve({ status: 'error', httpStatus, message: 'Consent changed.' }); await flush(); h.render();
    assert.deepEqual(lost, ['Consent changed.'], String(httpStatus));
    assert.equal(stopped, 1, 'the camera stops at once');
    assert.equal(h.props.captures.length, 0);
  }
  for (const httpStatus of [429, 503]) {
    const h = cameraHarness(); const lost = [];
    h.props.validationPath = '/check/student'; h.props.onAccessLost = message => lost.push(message);
    h.props.visionProvider = 'openvino';
    h.render(); h.autoCapture(); h.resolve({ status: 'error', httpStatus, message: 'Busy.' }); await flush();
    assert.match(h.render(), /Resume auto capture/, String(httpStatus));
    assert.deepEqual(lost, [], 'a busy service is not a lost permission');
  }
  // The public signup check has no handover, so a conflict there only stops capture as before.
  const signup = cameraHarness(); signup.props.visionProvider = 'openvino';
  signup.render(); signup.autoCapture(); signup.resolve({ status: 'error', httpStatus: 409, message: 'Conflict.' }); await flush();
  assert.match(signup.render(), /Resume auto capture/);
});

test('OpenVINO camera and guide failures offer retries without exposing a manual shutter', () => {
  const h = cameraHarness(); h.props.visionProvider = 'openvino';
  h.camera.stream = null;
  assert.doesNotMatch(h.render(), /Capture photo|Manual capture/i);
  h.autoCapture(); assert.equal(h.requests.length, 0);
  h.button('Retry camera').props.onClick(); assert.equal(h.camera.restarts, 1);
  h.camera.stream = {}; h.render(); assert.equal(h.autoOn(), true);
  h.guide.available = false; h.render();
  assert.doesNotMatch(h.render(), /Capture photo|Manual capture|Resume auto capture/i);
  h.button('Retry auto capture').props.onClick(); assert.equal(h.camera.restarts, 2);
  h.guide.available = true;
  h.render(); h.render(); assert.equal(h.autoOn(), true);
});

test('OpenVINO waits for camera startup, then captures without a click', () => {
  const h = cameraHarness(); h.props.visionProvider = 'openvino';
  h.camera.isStarting = true; h.render(); h.autoCapture();
  assert.equal(h.requests.length, 0);
  assert.equal(h.viewfinder().state, 'starting');
  assert.equal(h.viewfinder().soundOn, false);
  h.viewfinder().onSoundToggle(); h.render();
  assert.equal(h.viewfinder().soundOn, true);
  h.camera.isStarting = false;
  h.render(); h.autoCapture();
  assert.deepEqual(h.requests, ['front']);
});

test('the viewfinder pairs each movement with its direction and shows hold progress only when aligned', () => {
  const component = { exports: {} };
  vm.runInNewContext(bundle('components/auth/RegistrationViewfinder.tsx', ['react/jsx-runtime']), {
    module: component, exports: component.exports, require
  });
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const render = props => renderToStaticMarkup(createElement(component.exports.default, {
    videoRef: { current: null }, step: 2, total: 7, state: 'guiding', hint: '', hold: 0, soundOn: false, onSoundToggle() {}, ...props
  }));
  assert.match(render({ pose: 'front' }), /aria-label="Capture sound" aria-pressed="false"/);
  assert.match(render({ pose: 'front', soundOn: true }), /aria-label="Capture sound" aria-pressed="true"/);
  const left = render({ pose: 'slight_left' });
  assert.match(left, /Turn slightly left/);
  assert.match(left, /direction--left/);
  assert.match(render({ pose: 'right' }), /direction--right/);
  assert.match(render({ pose: 'chin_up' }), /direction--up/);
  assert.match(render({ pose: 'chin_down' }), /direction--down/);
  assert.match(render({ pose: 'left', direction: 'right', state: 'retrying' }), /direction--right/);
  assert.doesNotMatch(render({ pose: 'front' }), /direction--/);
  const poses = ['front', 'slight_left', 'left', 'slight_right', 'right', 'chin_up', 'chin_down'];
  const heads = poses.map(pose => render({ pose }).match(/<g class="registration-viewfinder__head".*?<\/g>/s)[0]);
  assert.equal(new Set(heads).size, poses.length, 'every pose has its own head outline');
  const holding = render({ pose: 'left', hold: .5 });
  assert.match(holding, /Hold still/);
  assert.match(holding, /stroke-dasharray="0\.5 1"/);
  assert.doesNotMatch(holding, /direction--/);
});

test('camera commits manual baseline only on acceptance and resets it for front retake and Retake all', async () => {
  const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const h = cameraHarness(); h.render(); h.button('Capture photo').props.onClick();
  assert.deepEqual(h.counts(), { prepareCount: 1, acceptCount: 0, resetCount: 0 });
  h.resolve(false); await flush(); h.render();
  h.button('Capture photo').props.onClick(); h.resolve(true); await flush();
  assert.equal(h.counts().acceptCount, 1);
  h.finishSuccess(); h.render(); h.button('Retake 1').props.onClick();
  assert.equal(h.counts().resetCount, 1);
  h.render(); h.button('Retake all').props.onClick();
  assert.equal(h.counts().resetCount, 2); assert.equal(h.props.captures.length, 0);
});
