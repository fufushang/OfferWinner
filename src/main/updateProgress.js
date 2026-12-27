'use strict';
/* global window, document */

// Read-only preload. Only the main process sends progress to this local window.
const {ipcRenderer} = require('electron');
const english = {
  prepare: 'Checking installed files',
  fallback: 'Switching to the full download',
  delta: 'Downloading changed files',
  estimating: 'Estimating time…',
  connect: 'Connecting to the update service',
  download: 'Downloading update',
  verify: 'Verifying update',
  install: 'Installing update and refreshing shortcuts',
  hint: 'If you close this window, the update will continue in the background.',
  wait: 'Please wait…',
  verified: 'Update verified. Keep OfferWinner open.',
};
const chinese = {
  hint: '关闭此窗口后，更新会在后台继续。',
  wait: '请稍候…',
  verified: '校验通过，请保持客户端运行。',
  prepare: '正在检查已安装的文件',
  fallback: '正在切换到完整更新包',
  delta: '正在下载增量更新',
  estimating: '正在估算时间…',
  connect: '正在连接更新服务',
  download: '正在下载更新',
  verify: '正在校验安装包',
  install: '正在安装新版并更新快捷方式',
};
const mb = value => (value / 1e6).toFixed(1) + ' MB';

ipcRenderer.on('update-progress', (event, data) => {
  if (event.sender !== ipcRenderer || window.location.protocol !== 'file:' ||
      !window.location.pathname.endsWith('/renderer/update-progress.html') ||
      !data || !['zh-CN','en'].includes(data.language) ||
      !['connect','prepare','fallback','download','verify','install'].includes(data.phase) ||
      typeof data.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version)) return;
  const {phase, size, total, speed} = data;
  if (phase === 'download' && (!Number.isSafeInteger(size) || size < 0 ||
      !Number.isSafeInteger(total) || total < 0 || (total && size > total))) return;
  const titles = data.language === 'zh-CN' ? chinese : english;
  document.documentElement.lang = data.language;
  document.getElementById('hint').textContent = titles.hint;
  const bar = document.getElementById('bar');
  const percent = document.getElementById('percent');
  const stats = document.getElementById('stats');
  document.getElementById('version').textContent = 'OfferWinner  ' + data.version;
  document.getElementById('phase').textContent = phase==='download' && data.delta ? titles.delta : titles[phase];
  const remaining = document.getElementById('remaining');
  remaining.textContent = '';
  if (phase==='download' && size<total) {
    const seconds = data.seconds;
    if (!Number.isSafeInteger(seconds) || seconds<=0) remaining.textContent=titles.estimating;
    else {
      const minutes = Math.floor(seconds/60);
      const rest = seconds % 60;
      remaining.textContent = data.language==='zh-CN'
        ? '预计剩余 '+(minutes ? minutes+' 分 ' : '')+rest+' 秒'
        : 'About '+(minutes ? minutes+'m ' : '')+rest+'s left';
    }
  }
  if (phase === 'download' && total) {
    bar.value = size / total;
    percent.textContent = Math.floor(100 * size / total) + '%';
  } else {
    bar.removeAttribute('value');
    percent.textContent = '';
  }
  if (phase === 'download') {
    const rate = Number.isFinite(speed) && speed > 0 ?
      '  ·  ' + (speed < 100000 ? Math.ceil(speed / 1000) + ' KB' : mb(speed)) + '/s' : '';
    stats.textContent = mb(size) + (total ? ' / ' + mb(total) : '') + rate;
  } else {
    stats.textContent = phase === 'install' ? titles.verified : titles.wait;
  }
});
