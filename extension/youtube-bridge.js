// 仅运行在 YouTube 主世界：读取播放器字幕轨道，旁听原生字幕响应。
// 不接触扩展设置/密钥，也不接受外部 URL 或执行代码的指令。
(() => {
  const channel = 'suiyi-youtube-captions-v1', maxBytes = 4 * 1024 * 1024;
  const nativeFetch = window.fetch.bind(window);
  let captured, activeRequest;
  const videoId = () => new URL(location.href).searchParams.get('v');
  function captionUrl(value) {
    try {
      const url = new URL(value, location.href);
      return url.origin === location.origin && url.pathname === '/api/timedtext' && url.searchParams.get('v') === videoId() ? url : null;
    } catch { return null; }
  }
  function keep(url, text) {
    const parsed = captionUrl(url);
    if (!parsed || !text || text.length > maxBytes || !(text.trimStart().startsWith('{') && /"events"\s*:/.test(text) || /<(?:timedtext|transcript)(?:\s|>)/.test(text))) return;
    let details;
    try { details = document.getElementById('movie_player')?.getPlayerResponse?.()?.videoDetails || window.ytInitialPlayerResponse?.videoDetails; } catch { /* 暂时无法判断完整性。 */ }
    captured = { videoId: parsed.searchParams.get('v'), language: parsed.searchParams.get('tlang') || parsed.searchParams.get('lang') || 'und', completeness: details?.videoId === videoId() && details.isLiveContent !== true && !parsed.searchParams.has('seq') ? 'full' : 'partial', text };
    window.postMessage({ channel, type: 'available', videoId: captured.videoId, payload: captured }, location.origin);
    if (activeRequest) window.postMessage({ channel, type: 'result', id: activeRequest, videoId: captured.videoId, payload: captured }, location.origin);
  }
  // 保留播放器实际请求中的签名/校验参数，不生成或绕过站点校验。
  window.fetch = function (...args) {
    const result = nativeFetch(...args);
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || String(args[0]);
    if (captionUrl(url)) result.then(response => {
      if (response.ok) response.clone().text().then(text => keep(url, text)).catch(() => {});
    }).catch(() => {});
    return result;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (captionUrl(url)) this.addEventListener('load', () => {
      try {
        if (this.status === 200) keep(this.responseURL || url, this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText);
      } catch { /* 二进制响应不属于可读取文本字幕。 */ }
    }, { once: true });
    return open.call(this, method, url, ...rest);
  };
  async function read(id) {
    if (captured?.videoId === id) return captured;
    const player = document.getElementById('movie_player');
    let response;
    try { response = player?.getPlayerResponse?.(); } catch { /* 播放器初始化中。 */ }
    if (response?.videoDetails?.videoId !== id) response = window.ytInitialPlayerResponse;
    if (response?.videoDetails?.videoId !== id) return null;
    const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    let selected;
    try { selected = player?.getOption?.('captions', 'track'); } catch { /* 使用默认语言。 */ }
    const track = tracks.find(track => selected?.vss_id && track.vssId === selected.vss_id) ||
      tracks.find(track => selected?.languageCode && track.languageCode === selected.languageCode) ||
      tracks.find(track => /^en(?:-|$)/.test(track.languageCode) && track.kind !== 'asr') ||
      tracks.find(track => /^en(?:-|$)/.test(track.languageCode)) || tracks[0];
    const url = captionUrl(track?.baseUrl);
    if (!url) return null;
    url.searchParams.set('fmt', 'json3');
    try {
      const result = await nativeFetch(url.href, { credentials: 'same-origin', signal: AbortSignal.timeout(5000) });
      if (result.ok) keep(url.href, await result.text());
    } catch { /* 未取得完整轨道时继续使用原生字幕响应或屏幕字幕。 */ }
    return captured?.videoId === id ? captured : null;
  }
  let busy = false;
  window.addEventListener('message', async event => {
    const message = event.data;
    if (event.source !== window || event.origin !== location.origin || message?.channel !== channel || message.type !== 'read' || typeof message.id !== 'string' || message.id.length > 100 || busy) return;
    const id = videoId();
    if (!id || message.videoId !== id) return;
    busy = true; activeRequest = message.id;
    try {
      const result = await read(id);
      if (id === videoId()) window.postMessage({ channel, type: 'result', id: message.id, videoId: id, payload: result }, location.origin);
    } finally { busy = false; activeRequest = null; }
  });
})();
