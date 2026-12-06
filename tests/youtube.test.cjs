const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = { URL, AbortController };
for (const file of ['captions.js', 'youtube.js', 'adapters.js']) vm.runInNewContext(fs.readFileSync('extension/' + file, 'utf8'), context);

test('YouTube json3 ignores window metadata, joins word segments and clamps overlapping ASR cues', () => {
  const cues = context.SuiyiYouTube.parse(JSON.stringify({ events: [
    { tStartMs: 0, dDurationMs: 10000, wpWinPosId: 1 },
    { tStartMs: 1000, dDurationMs: 5000, segs: [{ utf8: 'A future ' }, { utf8: 'caption.' }] },
    { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: 'Next sentence.' }] },
    { tStartMs: 5000, dDurationMs: 0, segs: [{ utf8: '\n' }] }
  ] }));
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'A future caption.');
  assert.equal(cues[0].start, 1);
  assert.equal(cues[0].end, 3);
  assert.equal(cues[1].end, 5);
  assert.equal(context.SuiyiYouTube.parse('{invalid').length, 0);
  assert.equal(context.SuiyiYouTube.parse('x'.repeat(5 * 1024 * 1024)).length, 0);
});

test('YouTube timeline reuses shared sentence grouping, prefetch and playback windows', async () => {
  context.SuiyiYouTube.load = async () => ({ cues: [{ start: 5, end: 8, text: 'We focus the power of' }, { start: 8, end: 10, text: 'models on retrieval.' }, { start: 12, end: 15, text: 'A future sentence.' }], language: 'en', completeness: 'full' });
  let receive;
  context.SuiyiYouTube.subscribe = callback => { receive = callback; };
  const video = { currentTime: 0, textTracks: [], clientWidth: 640, clientHeight: 360, closest: () => ({}), querySelectorAll: () => [] };
  const location = new URL('https://www.youtube.com/watch?v=test');
  const doc = { querySelectorAll: selector => selector === 'video' ? [video] : [], fullscreenElement: null };
  const adapter = context.LightSubtitleAdapters.create(doc, location, () => {});
  await adapter.load(location.href);
  assert.equal(adapter.frame(video).text, '');
  assert.equal(adapter.frame(video).upcoming[0], 'We focus the power of models on retrieval.');
  video.currentTime = 6;
  assert.equal(adapter.frame(video).displayText, 'We focus the power of');
  assert.equal(adapter.transcript(video).language, 'en');
  assert.equal(adapter.transcript(video).completeness, 'full');
  receive({ cues: [{ start: 5, end: 10, text: 'Late native caption.' }], language: 'fr', completeness: 'partial' });
  assert.equal(adapter.frame(video).text, 'Late native caption.');
  assert.equal(adapter.transcript(video).completeness, 'partial');
  adapter.reset();
  receive({ cues: [{ start: 5, end: 10, text: 'Old video.' }] });
  assert.equal(adapter.frame(video).text, '');
});
