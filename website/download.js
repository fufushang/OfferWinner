'use strict';

async function downloadWindows({ request, signal, progress, chunkSize = 2 * 1024 * 1024 }) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  const options = { cache: 'no-store', redirect: 'error', credentials: 'omit' };

  // Reset the timeout on each read so slow connections can keep making progress.
  async function transfer(path, headers, consume) {
    const conn = new AbortController();
    const abort = () => conn.abort();
    controller.signal.throwIfAborted();
    controller.signal.addEventListener('abort', abort, { once: true });
    let timer;
    function reset() {
      clearTimeout(timer);
      timer = setTimeout(abort, 18000);
    }
    reset();
    try {
      const response = await request(path, { ...options, signal: conn.signal, headers });
      return await consume(response, reset);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', abort);
      abort();
    }
  }

  try {
    const release = await transfer('/release/windows-setup', {}, response => {
      if (!response.ok) throw Error('manifest');
      return response.json();
    });
    const { bytes, version, sha256 } = release;
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > 512 * 1024 * 1024 ||
        typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) ||
        typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) throw Error('manifest');

    const path = '/downloads/windows-setup.exe';
    const data = new Uint8Array(bytes);
    let next = 0, received = 0, active = 0, limit = 4, successes = 0;
    let lastTime = performance.now(), lastSize = 0, speed = 0;
    function report(force = false) {
      const now = performance.now();
      const elapsed = (now - lastTime) / 1000;
      if (elapsed >= 0.5) {
        const rate = (received - lastSize) / elapsed;
        speed = speed ? speed * 0.75 + rate * 0.25 : rate;
        lastTime = now;
        lastSize = received;
      } else if (!force) return;
      progress({ received, bytes, version, speed, active });
    }

    async function readPart(start, end) {
      let offset = start;
      for (let attempt = 0; ; attempt++) {
        const begin = performance.now();
        const before = offset;
        try {
          await transfer(path, { Range: 'bytes=' + offset + '-' + end }, async (r, reset) => {
            if (r.status === 200 || r.status === 416) throw Error('range');
            if (r.status !== 206) throw Error('network');
            if (r.headers.get('content-range') !== 'bytes ' + offset + '-' + end + '/' + bytes)
              throw Error('range');
            const reader = r.body.getReader();
            while (offset <= end) {
              const { done, value } = await reader.read();
              if (done) throw Error('truncated');
              if (offset + value.length > end + 1) throw Error('range');
              data.set(value, offset);
              offset += value.length;
              received += value.length;
              reset();
              report();
            }
          });
          const rate = (offset - before) * 1000 / Math.max(1, performance.now() - begin);
          if (rate < 32000 && active > 2) {
            limit = Math.max(2, limit - 1);
            successes = 0;
          } else if (++successes >= 3) {
            limit = Math.min(4, limit + 1);
            successes = 0;
          }
          return;
        } catch (error) {
          controller.signal.throwIfAborted();
          if (error.message === 'range' || attempt >= 3) throw error;
          successes = 0;
          limit = Math.max(1, limit - 1);
          await new Promise(resolve => setTimeout(resolve, 300 * 2 ** attempt));
        }
      }
    }

    // Only schedule a replacement when there is room under the current limit.
    const running = new Set();
    report(true);
    while (next < bytes || running.size) {
      controller.signal.throwIfAborted();
      while (next < bytes && running.size < limit) {
        const start = next;
        next = Math.min(bytes, next + chunkSize);
        active++;
        const part = readPart(start, next - 1).finally(() => {
          active--;
          running.delete(part);
        });
        running.add(part);
      }
      await Promise.race(running);
    }
    if (received !== bytes) throw Error('truncated');
    report(true);
    const hash = await globalThis.crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    signal.throwIfAborted();
    if (hex !== sha256.toLowerCase()) throw Error('checksum');
    return data;
  } finally {
    cancel();
    signal.removeEventListener('abort', cancel);
  }
}

if (typeof module !== 'undefined') module.exports = downloadWindows;

function setupDownload() {
  const fast = document.getElementById('fast-download');
  if (!fast || !globalThis.crypto?.subtle || !globalThis.ReadableStream ||
      !globalThis.AbortSignal?.prototype.throwIfAborted || !URL.createObjectURL) return;
  const english = document.documentElement.lang === 'en';
  const label = (zh, en) => english ? en : zh;
  const panel = document.getElementById('transfer');
  const status = document.getElementById('transfer-status');
  const stats = document.getElementById('transfer-stats');
  const stop = document.getElementById('transfer-cancel');
  const save = document.getElementById('transfer-save');
  const bar = panel.querySelector('progress');
  const normal = document.getElementById('standard-download');
  const mb = n => (n / 1e6).toFixed(1);
  const rate = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB/s' : Math.round(n / 1000) + ' KB/s';
  let current;
  function release() {
    if (save.hasAttribute('href')) URL.revokeObjectURL(save.href);
    save.removeAttribute('href');
    save.hidden = true;
  }
  stop.onclick = () => current?.abort();
  normal.addEventListener('click', e => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) current?.abort();
  });
  window.addEventListener('pagehide', event => {
    current?.abort();
    if (!event.persisted) release();
  });
  function recordDownload(event) {
    try {
      navigator.sendBeacon('/web-api/traffic-event',
        new Blob([JSON.stringify({event,path:location.pathname})],{type:'application/json'}));
    } catch { /* Measurement cannot interfere with downloads. */ }
  }
  fast.hidden = false;
  fast.onclick = async () => {
    if (current) return;
    recordDownload('fast_start');
    release();
    const controller = current = new AbortController();
    const started = performance.now();
    fast.disabled = true;
    stop.hidden = panel.hidden = false;
    bar.removeAttribute('value');
    status.textContent = label('正在连接下载服务器…', 'Connecting…');
    stats.textContent = label('请保持页面打开，完成后自动保存。', 'Keep this page open until the installer is ready.');
    try {
      const data = await downloadWindows({
        request: (path, options) => fetch(path, options),
        signal: controller.signal,
        progress({ received, bytes, version, speed, active }) {
          if (controller.signal.aborted) return;
          document.querySelector('[data-windows-version]').textContent = 'v' + version;
          bar.value = received / bytes;
          status.textContent = received === bytes ? label('正在校验 SHA-256…', 'Verifying SHA-256…')
            : label('正在下载 ', 'Downloading ') + Math.floor(bar.value * 100) + '%';
          const details = [mb(received) + ' / ' + mb(bytes) + ' MB'];
          if (active) details.push(label(active + ' 路并发', active + (active === 1 ? ' stream' : ' streams')));
          if (speed && received < bytes) {
            const seconds = Math.ceil((bytes - received) / speed);
            const eta = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
            details.push(rate(speed), label('预计剩余 ' + eta, eta + ' left'));
          }
          stats.textContent = details.join(' · ');
        },
      });
      controller.signal.throwIfAborted();
      const seconds = (performance.now() - started) / 1000;
      save.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
      recordDownload('fast_verified');
      save.hidden = false;
      status.textContent = label('校验通过，文件已就绪', 'Verified and ready');
      stats.textContent = mb(data.length) + ' MB · ' + Math.ceil(seconds) + ' s · ' +
        label('平均 ', 'Average ') + rate(data.length / seconds);
      save.click();
    } catch (error) {
      status.textContent = controller.signal.aborted ? label('下载已取消', 'Download cancelled')
        : error.message === 'checksum' ? label('文件校验失败，未保存', 'Checksum failed. File discarded.')
          : label('高速下载未完成', 'Fast download interrupted');
      stats.textContent = label('可重试高速下载，或选择普通下载。', 'Try again or choose Standard download.');
      bar.value = 0;
    } finally {
      current = null;
      fast.disabled = false;
      stop.hidden = true;
    }
  };
}

if (typeof document !== 'undefined') setupDownload();
