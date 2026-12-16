const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { buildSync } = require('esbuild');
const code = buildSync({ entryPoints: [path.join(__dirname, '../src/features/webcam-events/caresCameraSession.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };
function harness() {
  let now = 0, next = 0;
  const permissions = [], uploads = [], frames = [], errors = [], unavailable = [], timers = new Map();
  const track = { stopped: false, handlers: {}, stop() { this.stopped = true; }, addEventListener(k, fn) { this.handlers[k] = fn; } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const video = { currentTime: 1, readyState: 2, videoWidth: 640, videoHeight: 480, srcObject: null, play: async () => {}, pause() {} };
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob(fn) { fn(new Blob(['synthetic'], { type: 'image/jpeg' })); } };
  const handlers = {};
  const document = { hidden: false, createElement: () => canvas,
    addEventListener(k, fn) { handlers[k] = fn; }, removeEventListener(k) { delete handlers[k]; } };
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, Headers, Blob, FormData, AbortController, Error,
    window: { isSecureContext: true }, document, navigator: { mediaDevices: { getUserMedia: () => new Promise(resolve => permissions.push(resolve)) } },
    performance: { now: () => now }, setTimeout(fn, ms) { timers.set(++next, { fn, ms }); return next; }, clearTimeout(id) { timers.delete(id); },
    Worker: class { constructor() { throw new Error('A local model must never load in laboratory mode'); } },
    fetch: async (url, init) => url === '/api/auth/csrf' ? { ok: true, json: async () => ({ headerName: 'X-CSRF-TOKEN', token: 'synthetic-csrf' }) }
      : new Promise(resolve => uploads.push({ url, init, resolve })),
  });
  const session = module.exports.createCaresCameraSession(video, { onState() {}, onMedia() {}, onFrame: r => frames.push(r),
    onFailure: e => errors.push(e), onUnavailable: () => unavailable.push(true) }, 'student-id');
  const respond = (value = { count: 0, boxes: [], pose: { provider: 'cares', keypoints: [], events: [] } }, status = 200) =>
    uploads.at(-1).resolve({ ok: status === 200, status, text: async () => JSON.stringify(value) });
  return { session, video, track, canvas, document, permissions, uploads, frames, errors, unavailable, timers, respond, handlers,
    clock: value => now = value, fire(ms) { const entry = [...timers].find(([, t]) => t.ms === ms); assert(entry, `timer ${ms}`); timers.delete(entry[0]); entry[1].fn(); },
    async start() { const pending = session.start(); permissions[0](stream); await flush(); return pending; }, stream };
}

test('laboratory mode requests no camera before start and releases late permission after stop', async () => {
  const h = harness(); assert.equal(h.permissions.length, 0);
  const starting = h.session.start(); h.session.stop(); h.permissions[0](h.stream); await starting;
  assert(h.track.stopped); assert.equal(h.uploads.length, 0); assert.equal(h.video.srcObject, null);
});
test('only one frame is uploaded with explicit laboratory consent and no local worker', async () => {
  const h = harness(); const starting = h.start(); await flush();
  assert.equal(h.uploads.length, 1);
  assert.equal(h.uploads[0].init.body.get('laboratoryProcessingConsent'), 'true');
  assert.equal(h.uploads[0].init.headers.get('X-CSRF-TOKEN'), 'synthetic-csrf');
  assert.equal(h.uploads[0].url, '/api/vision/students/student-id/camera-frame');
  assert(![...h.timers.values()].some(t => t.ms === 1100));
  h.respond(); await starting;
  assert.equal(h.frames.length, 1); assert.equal(h.frames[0].matrix, null);
  assert([...h.timers.values()].some(t => t.ms === 1100)); h.session.stop();
});
test('stopping aborts a pending upload and ignores its late response', async () => {
  const h = harness(); const starting = h.start(); await flush();
  h.session.stop(); assert(h.uploads[0].init.signal.aborted); assert(h.track.stopped);
  h.respond(); await starting; assert.equal(h.frames.length, 0); assert.equal(h.timers.size, 0);
  assert.equal(h.canvas.width, 0);
});
test('upstream errors stop capture without retries or local fallback', async () => {
  const h = harness(); const starting = h.start(); await flush();
  h.respond({ message: 'Laboratory unavailable' }, 503); await starting;
  assert.equal(h.errors.length, 1); assert(h.track.stopped); assert.equal(h.uploads.length, 1); assert.equal(h.timers.size, 0);
});
test('delayed replies reset observation timing and do not emit a no-face result', async () => {
  const h = harness(); const starting = h.start(); await flush();
  h.clock(2000); h.respond(); await starting;
  assert.equal(h.frames.length, 0); assert.equal(h.unavailable.length, 1); h.session.stop();
});
test('hidden pages keep capture but do not upload frames', async () => {
  const h = harness(); h.document.hidden = true;
  await h.start(); assert.equal(h.uploads.length, 0); assert.equal(h.unavailable.length, 1); assert(!h.track.stopped);
  h.session.stop(); assert(h.track.stopped);
});
test('request watchdog aborts and releases the camera', async () => {
  const h = harness(); const starting = h.start(); await flush(); h.fire(20000);
  assert(h.track.stopped); assert(h.uploads[0].init.signal.aborted); assert.equal(h.errors.length, 1);
  h.respond(); await starting; assert.equal(h.frames.length, 0);
});
test('a visibility change invalidates an otherwise fast in-flight result', async () => {
  const h = harness(); const starting = h.start(); await flush();
  h.handlers.visibilitychange(); h.respond(); await starting;
  assert.equal(h.frames.length, 0); assert(h.unavailable.length >= 1); h.session.stop();
  assert.equal(h.handlers.visibilitychange, undefined);
});
test('repeated start never acquires a second camera', async () => {
  const h = harness(); const starting = h.start(); await flush(); await h.session.start();
  assert.equal(h.permissions.length, 1); assert.equal(h.uploads.length, 1);
  h.respond(); await starting; h.session.stop();
});

const providerCode = buildSync({ entryPoints: [path.join(__dirname, '../src/features/webcam-events/cameraProvider.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;
function providerSelector() {
  const module = { exports: {} };
  vm.runInNewContext(providerCode, { module, exports: module.exports });
  return module.exports.cameraProviderFor;
}
test('staged upgrade retains the known old backend mode until the backend is restarted', () => {
  assert.equal(providerSelector()({ enabled: true, noticeVersion: 'adult-pilot-v1' }), 'local');
});
test('explicit laboratory selection never becomes local when disabled or unreachable', () => {
  const select = providerSelector();
  assert.equal(select({ provider: 'cares', enabled: true, noticeVersion: 'adult-pilot-cares-v1' }), 'cares');
  assert.throws(() => select({ provider: 'cares', enabled: false, noticeVersion: 'adult-pilot-cares-v1' }));
});
test('OpenVINO attendance uses browser-local observations, even when attendance capture is disabled', () => {
  const select = providerSelector();
  for (const enabled of [true, false]) {
    assert.equal(select({ provider: 'openvino', enabled, noticeVersion: 'registration-adult-pilot-visual-api-v1' }), 'local');
  }
});
test('missing or unknown provider metadata in a new backend fails closed', () => {
  const select = providerSelector();
  assert.throws(() => select({ enabled: true, noticeVersion: 'adult-pilot-cares-v1' }));
  assert.throws(() => select({ provider: 'unknown', enabled: true, noticeVersion: 'adult-pilot-cares-v1' }));
});
test('a local backup frame without pose is accepted, but a frame missing pose entirely is rejected', async () => {
  const backup = harness(); const startingBackup = backup.start(); await flush();
  backup.respond({ count: 1, boxes: [{ x: 0, y: 0, width: .5, height: .5 }], provider: 'local', pose: null }); await startingBackup;
  assert.equal(backup.frames.length, 1); assert.equal(backup.frames[0].pose, null); assert.equal(backup.errors.length, 0);
  backup.session.stop();
  const missing = harness(); const startingMissing = missing.start(); await flush();
  missing.respond({ count: 0, boxes: [] }); await startingMissing;
  assert.equal(missing.frames.length, 0); assert.equal(missing.errors.length, 1);
});
