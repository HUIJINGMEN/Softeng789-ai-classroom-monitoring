const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');

const code = buildSync({ entryPoints: [path.join(__dirname, '../src/features/feedback-dictation/browserDictation.ts')],
  bundle: true, write: false, platform: 'node', format: 'cjs' }).outputFiles[0].text;

function harness() {
  const timers = new Map();
  const module = { exports: {} };
  let id = 0;
  vm.runInNewContext(code, { module, exports: module.exports,
    setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    clearTimeout(key) { timers.delete(key); } });
  const api = module.exports;
  const phases = [], outcomes = [], calls = [];
  const recognition = { start() { calls.push('start'); }, stop() { calls.push('stop'); }, abort() { calls.push('abort'); } };
  const session = api.createDictationSession(recognition, 'en-NZ', {
    onPhase: phase => phases.push(phase), onFinish: outcome => outcomes.push({ ...outcome })
  });
  return { api, session, recognition, phases, outcomes, calls, timers,
    expire() {
      assert.equal(timers.size, 1);
      const [key, timer] = [...timers][0]; timers.delete(key); timer.fn(); return timer.delay;
    } };
}
const result = (transcript, isFinal = true) => ({ isFinal, 0: { transcript } });

test('standard and prefixed browser speech APIs are detected; unsupported remains unavailable', () => {
  const { api } = harness();
  const normal = function () {}, prefixed = function () {};
  assert.equal(api.browserRecognition({ SpeechRecognition: normal, webkitSpeechRecognition: prefixed }), normal);
  assert.equal(api.browserRecognition({ webkitSpeechRecognition: prefixed }), prefixed);
  assert.equal(api.browserRecognition({}), undefined);
});

test('dictated text appends to the latest text without erasing typed text or line breaks', () => {
  const { api } = harness();
  assert.equal(api.appendTranscript('Written.\n', '  Dictated.  '), 'Written.\nDictated.');
  assert.equal(api.appendTranscript('Written.', 'Dictated.'), 'Written. Dictated.');
  assert.equal(api.appendTranscript('Written.', ' '), 'Written.');
  assert.equal(api.appendTranscript('', 'Dictated.'), 'Dictated.');
  assert.equal(api.appendTranscript('x'.repeat(498), 'No truncation.').length, 513);
});

test('one user start, final segments only, no duplicate text on repeated browser result events', () => {
  const h = harness(), speech = h.recognition;
  assert.deepEqual(h.calls, []);
  h.session.start(); h.session.start(); speech.onstart();
  assert.equal(speech.lang, 'en-NZ');
  speech.onresult({ resultIndex: 0, results: [result('First.'), result('Not final', false)] });
  speech.onresult({ resultIndex: 0, results: [result('First.'), result('Second.')] });
  assert.deepEqual(h.outcomes, []);
  h.session.stop(); h.session.stop();
  speech.onresult({ resultIndex: 2, results: [result('First.'), result('Second.'), result('Last.')] });
  const lateEnd = speech.onend;
  lateEnd(); lateEnd();
  assert.deepEqual(h.phases, ['starting', 'listening', 'finishing']);
  assert.deepEqual(h.outcomes, [{ transcript: 'First. Second. Last.' }]);
  assert.deepEqual(h.calls, ['start', 'stop']);
  assert.equal(h.timers.size, 0);
});

test('discard aborts and ignores late end/results', () => {
  const h = harness(), speech = h.recognition;
  h.session.start(); speech.onstart();
  speech.onresult({ resultIndex: 0, results: [result('Do not add this.')] });
  const { onend, onresult } = speech;
  h.session.cancel(); h.session.cancel();
  onresult({ resultIndex: 0, results: [result('Late text.')] }); onend();
  assert.deepEqual(h.calls, ['start', 'abort']);
  assert.deepEqual(h.outcomes, []);
  assert.equal(h.timers.size, 0);
});

test('permission, network and no-speech failures return a typing path and release the session', () => {
  for (const code of ['not-allowed', 'network', 'no-speech']) {
    const h = harness(); h.session.start(); h.recognition.onerror({ error: code });
    assert.match(h.outcomes[0].error, /keep typing/);
    assert.deepEqual(h.calls, ['start', 'abort']);
    assert.equal(h.recognition.onend, null);
  }
});

test('bounds the permission wait, the recording duration and finalization', () => {
  const pending = harness(); pending.session.start();
  assert.equal(pending.expire(), 20000);
  assert.match(pending.outcomes[0].error, /microphone did not start/);
  const recording = harness(); recording.session.start(); recording.recognition.onstart();
  assert.equal(recording.expire(), 60000);
  assert.deepEqual(recording.calls, ['start', 'stop']);
  assert.equal(recording.expire(), 8000);
  assert.match(recording.outcomes[0].error, /did not return a transcript/);
  assert.deepEqual(recording.calls, ['start', 'stop', 'abort']);
  assert.equal(recording.timers.size, 0);
});
