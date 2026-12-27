// Integration hook. Listeners receive only the event name, canonical path and UI language.
'use strict';
(() => {
  function emit(event) {
    const page = new URL(document.querySelector('link[rel="canonical"]').getAttribute('href'), location.origin).pathname;
    window.dispatchEvent(new CustomEvent('interview-assistant:analytics', {
      detail: { event, page, language: document.documentElement.lang },
    }));
  }
  document.addEventListener('click', action => {
    const link = action.target.closest?.('a[href]');
    if (!link || link.origin !== location.origin) return;
    if (link.pathname === '/download' ||
        (link.hash === '#download' && ['/', '/overview', '/zh', '/en'].includes(link.pathname))) {
      emit('download_cta_click');
    }
    if (link.pathname === '/downloads/offerwinner.zip' || link.pathname === '/downloads/windows' || link.pathname === '/downloads/windows-setup.exe') emit('windows_download_click');
  });
  for (const player of document.querySelectorAll('#recording video')) {
    player.addEventListener('playing', () => emit('demo_play'), { once: true });
  }
})();

// Only send identifiers of public, rendered questions. Never send answer text.
if (typeof location.pathname === 'string' &&
    /^\/(?:en\/questions\/[a-z0-9-]+|(?:java|cpp|python|ai)-interview)$/.test(location.pathname)) {
  for (const details of document.querySelectorAll('.bank article[id] details')) {
    details.addEventListener('toggle', () => {
      if (!details.open || details.dataset.counted) return;
      const item = details.closest('article').id;
      try {
        const body = JSON.stringify({event:'open_answer',path:location.pathname,item});
        if (navigator.sendBeacon('/web-api/traffic-event',new Blob([body],{type:'application/json'}))) {
          details.dataset.counted = '1';
        }
      } catch { /* Reading the question still works without analytics. */ }
    });
  }
}
