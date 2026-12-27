'use strict';

let networkLanguage;

// Ask only our configured account server. No token or location is sent.
async function detectLanguage(origin, request = fetch) {
  try {
    const response = await request(new URL('/ui-language', origin).href, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(1800),
    });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) return;
    const {language} = await response.json();
    if (language === 'en' || language === 'zh-CN') networkLanguage = language;
  } catch { /* Offline or older backend: use the system language. */ }
}


function interfaceLanguage(saved, app) {
  if (saved === 'en' || saved === 'zh-CN') return saved;
  if (networkLanguage) return networkLanguage;
  const locale = app.getPreferredSystemLanguages?.()?.[0] || app.getSystemLocale?.() || app.getLocale?.();
  return /^zh(?:[-_]|$)/i.test(locale || '') ? 'zh-CN' : 'en';
}

module.exports = { interfaceLanguage, detectLanguage };
