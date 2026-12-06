// 真实扩展的 MAIN / ISOLATED 世界通信测试，所有字幕和模型响应均为自造 fixture。
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('./helpers/browser.cjs');
(async () => {
  const context = await chromium.launchPersistentContext('', { channel: 'chrome', headless: true, args: ['--enable-unsafe-extension-debugging'], ignoreDefaultArgs: ['--disable-extensions'] });
  try {
    const devtools = await context.browser().newBrowserCDPSession();
    const installed = await devtools.send('Extensions.loadUnpacked', { path: path.resolve('extension') });
    const requests = [], errors = [];
    const timeline = { events: [
      { tStartMs: 10000, dDurationMs: 5000, segs: [{ utf8: 'The first future sentence.' }] },
      { tStartMs: 18000, dDurationMs: 5000, segs: [{ utf8: 'The second future sentence.' }] }
    ] };
    await context.route('https://www.youtube.com/**', route => {
      const url = new URL(route.request().url()), id = url.searchParams.get('v');
      if (url.pathname === '/api/timedtext') {
        if (id === 'native') return route.fulfill({ contentType: 'application/json', body: url.searchParams.has('native') ? JSON.stringify(timeline) : '' });
        if (id === 'xhr') return route.fulfill({ contentType: 'text/xml', body: url.searchParams.has('native') ? '<timedtext format="3"><body><p t="10000" d="5000"><s>Decoded &amp; safe.</s></p></body></timedtext>' : '' });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(timeline) });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Caption timing test</title><style>#movie_player{width:800px;height:450px}</style><div id="movie_player"><video></video></div><script>
        window.ytInitialPlayerResponse = {videoDetails:{videoId:${JSON.stringify(id)}},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{languageCode:'en',baseUrl:'https://www.youtube.com/api/timedtext?v=${id}&lang=en'}]}}};
        document.getElementById('movie_player').getPlayerResponse = () => window.ytInitialPlayerResponse;
      </script>` });
    });
    await context.route('https://dashscope.aliyuncs.com/**', async route => {
      const text = route.request().postDataJSON().messages.at(-1).content;
      requests.push(text);
      await new Promise(resolve => setTimeout(resolve, 400));
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: text.includes('second') ? '第二句译文。' : '第一句译文。' } }] }) });
    });
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${installed.id}/popup.html`);
    await popup.evaluate(() => chrome.storage.local.set({ enabled: true, mode: 'translate', historyEnabled: false, providerConfig: { protocol: 'qwen-mt', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: 'fake-test-key', model: 'qwen-mt-plus', targetLanguage: 'Chinese' } }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://www.youtube.com/watch?v=timeline');
    await page.locator('[data-suiyi-status]').waitFor();
    await page.waitForFunction(() => document.querySelector('video').paused);
    for (let i = 0; i < 50 && requests.length < 2; i++) await page.waitForTimeout(100);
    assert.deepEqual(requests, ['The first future sentence.', 'The second future sentence.']);
    await page.waitForTimeout(600);
    const cdp = await context.newCDPSession(page);
    async function targetText() {
      const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
      const nodes = [];
      function visit(node) { nodes.push(node); for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) visit(child); }
      visit(root);
      const target = nodes.find(node => node.nodeName === 'DIV' && (node.attributes || []).some(value => value === 'target' || value === 'target status'));
      return { hidden: nodes.some(node => (node.attributes || []).includes('hidden') && (node.attributes || []).includes('box')), text: target?.children?.map(node => node.nodeValue || '').join('') || '' };
    }
    assert.equal((await targetText()).hidden, true, 'prefetch must not display future subtitles');
    await page.evaluate(() => { document.querySelector('video').currentTime = 10.5; });
    await page.waitForTimeout(250);
    assert.equal((await targetText()).text, '第一句译文。', 'already-prefetched translation should be visible within one polling interval');
    await page.evaluate(() => { document.querySelector('video').currentTime = 18.5; });
    await page.waitForTimeout(250);
    assert.equal((await targetText()).text, '第二句译文。');
    // SPA 进入轨道直取为空的新视频，播放器晚到的原生响应仍能提供时间轴。
    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=native');
      window.ytInitialPlayerResponse.videoDetails.videoId = 'native';
      window.ytInitialPlayerResponse.captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl = 'https://www.youtube.com/api/timedtext?v=native&lang=en';
      document.querySelector('video').currentTime = 0;
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => fetch('/api/timedtext?v=native&lang=en&native=1').then(response => response.text()));
    await page.waitForTimeout(600);
    await page.evaluate(() => { document.querySelector('video').currentTime = 10.5; });
    await page.waitForTimeout(250);
    assert.equal((await targetText()).text, '第一句译文。');
    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=xhr');
      window.ytInitialPlayerResponse.videoDetails.videoId = 'xhr';
      window.ytInitialPlayerResponse.captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl = 'https://www.youtube.com/api/timedtext?v=xhr&lang=en';
      document.querySelector('video').currentTime = 0;
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => new Promise(resolve => {
      const request = new XMLHttpRequest();
      request.open('GET', '/api/timedtext?v=xhr&lang=en&native=1');
      request.onload = resolve; request.send();
    }));
    for (let i = 0; i < 30 && !requests.includes('Decoded & safe.'); i++) await page.waitForTimeout(100);
    assert.ok(requests.includes('Decoded & safe.'), 'XML entities and XHR native captions must be parsed');
    assert.deepEqual(errors, []);
    console.log('PASS: real YouTube bridge, paused lookahead, 400ms model response hidden by prefetch, timed display within 250ms, SPA, fetch/XHR fallback and XML parsing');
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
