'use strict';

globalThis.formatTrialTime = (seconds, locale = 'zh-CN', hourPack = false) => {
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, '0');
  if (hourPack) {
    return (locale.startsWith('zh') ? '时长剩余 ' : 'Time left ') + Math.floor(mins / 60) + ':' +
      String(mins % 60).padStart(2, '0') + ':' + secs;
  }
  return (locale.startsWith('zh') ? '试用剩余 ' : 'Trial left ') + mins + ':' + secs;
};

globalThis.formatAccessTime = (seconds, locale = 'zh-CN') => {
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 253402300799) return '—';
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(seconds * 1000) + ' (UTC+08:00)';
};
