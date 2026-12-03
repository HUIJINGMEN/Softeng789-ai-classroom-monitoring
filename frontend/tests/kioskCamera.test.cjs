const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const { buildSync } = require('esbuild');

function harness(getUserMedia) {
  const module = { exports: {} }, events = [];
  const code = buildSync({ entryPoints: [path.join(__dirname, '../src/features/entrance-kiosk/kioskCamera.ts')],
    bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;
  vm.runInNewContext(code, { module, exports: module.exports,
    navigator: { mediaDevices: { getUserMedia } },
    Worker: class { constructor() { throw new Error('Local worker must not be used in CARES mode'); } },
    performance: { now: () => 0 }, Error, clearTimeout, setTimeout });
  const video = { srcObject: null, play: async () => {}, pause() {} };
  const callbacks = { onState: value => events.push(['state', value]),
    onMedia: value => events.push(['media', value]), onFrame: () => assert.fail('No continuous frame analysis'),
    onFailure: value => events.push(['failure', value]) };
  return { create: provider => module.exports.createKioskCameraSession(video, callbacks, provider), video, events };
}
function media() {
  const track = { stopped: false, addEventListener() {}, stop() { this.stopped = true; } };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } };
}
test('CARES kiosk starts only a preview, never the local model, and releases the camera', async () => {
  const { track, stream } = media();
  const h = harness(async options => { assert.equal(options.audio, false); return stream; });
  const session = h.create('cares');
  await session.start();
  assert.equal(h.video.srcObject, stream);
  assert(h.events.some(([type, value]) => type === 'media' && value === stream));
  session.stop(); session.stop();
  assert.equal(track.stopped, true);
  assert.equal(h.video.srcObject, null);
});
test('late permission after kiosk closes cannot retain a camera stream', async () => {
  let accept;
  const { track, stream } = media();
  const h = harness(() => new Promise(resolve => { accept = resolve; }));
  const session = h.create('cares');
  const started = session.start(); session.stop(); accept(stream); await started;
  assert.equal(track.stopped, true);
  assert.equal(h.video.srcObject, null);
  assert(!h.events.some(([type, value]) => type === 'media' && value === stream));
});
test('unknown provider fails closed and denied permission never triggers local fallback', async () => {
  const h = harness(async () => { throw new Error('Permission denied'); });
  assert.throws(() => h.create(undefined), /provider is unavailable/);
  await h.create('cares').start();
  assert(h.events.some(([type, value]) => type === 'failure' && value === 'Permission denied'));
});
