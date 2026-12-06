// 网站层仅负责获取/解析字幕轨道；断句、预翻译与显示继续走公共层。
globalThis.SuiyiYouTube = (() => {
  function parse(text) {
    if (typeof text !== 'string' || text.length > 4 * 1024 * 1024) return [];
    let cues = [];
    try {
      if (text.trimStart().startsWith('{')) {
        const data = JSON.parse(text);
        cues = (data.events || []).filter(event => event.segs?.length).map(event => ({
          start: Number(event.tStartMs) / 1000,
          end: (Number(event.tStartMs) + Number(event.dDurationMs)) / 1000,
          text: event.segs.map(segment => typeof segment.utf8 === 'string' ? segment.utf8 : '').join('')
        }));
      } else {
        const doc = new DOMParser().parseFromString(text, 'text/xml');
        if (doc.querySelector('parsererror')) return [];
        cues = Array.from(doc.querySelectorAll('text, body > p')).map(node => {
          const legacy = node.tagName === 'text';
          const start = Number(node.getAttribute(legacy ? 'start' : 't')) / (legacy ? 1 : 1000);
          return { start, end: start + Number(node.getAttribute(legacy ? 'dur' : 'd')) / (legacy ? 1 : 1000), text: node.textContent };
        });
      }
    } catch { return []; }
    cues = SuiyiCaptions.normalize(cues);
    // ASR 的事件时长可能覆盖下一条，避免滚动字幕重复叠加。
    return cues.map((cue, index) => ({ ...cue, end: cues[index + 1]?.start > cue.start ? Math.min(cue.end, cues[index + 1].start) : cue.end }));
  }
  function result(payload) {
    const cues = parse(payload?.text);
    return { cues, language: typeof payload?.language === 'string' ? payload.language.slice(0, 30) : 'und', completeness: payload?.completeness === 'full' ? 'full' : 'partial' };
  }
  function subscribe(callback) {
    window.addEventListener('message', event => {
      const message = event.data;
      if (event.source !== window || event.origin !== location.origin || message?.channel !== 'suiyi-youtube-captions-v1' || message.type !== 'available' || message.videoId !== new URL(location.href).searchParams.get('v')) return;
      const next = result(message.payload);
      if (next.cues.length) callback(next);
    });
  }
  function load({ url, signal }) {
    const target = new URL(url), videoId = target.searchParams.get('v');
    if (!videoId || signal.aborted) return Promise.resolve([]);
    return new Promise(resolve => {
      const channel = 'suiyi-youtube-captions-v1', id = crypto.randomUUID();
      let timer, retry, finished = false;
      function finish(cues = []) {
        if (finished) return;
        finished = true; clearTimeout(timer); clearInterval(retry);
        window.removeEventListener('message', receive); signal.removeEventListener('abort', abort); resolve(cues);
      }
      const abort = () => finish();
      function receive(event) {
        const message = event.data;
        if (event.source !== window || event.origin !== target.origin || message?.channel !== channel || message.type !== 'result' || message.id !== id || message.videoId !== videoId) return;
        const next = result(message.payload);
        if (next.cues.length) finish(next);
      }
      function request() {
        if (new URL(location.href).searchParams.get('v') !== videoId) return finish();
        window.postMessage({ channel, type: 'read', id, videoId }, target.origin);
      }
      window.addEventListener('message', receive); signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => finish(), 12000); retry = setInterval(request, 1000); request();
    });
  }
  return { parse, load, subscribe };
})();
