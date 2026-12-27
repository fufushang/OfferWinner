'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { available } = require('./keyStore');
const { googleLogin } = require('./googleLogin');

const localOrigin = 'http://127.0.0.1:18745';
function transientNetworkError(error) {
  return error.name === 'TimeoutError' ||
    ['ECONNRESET','ETIMEDOUT','EAI_AGAIN','ENOTFOUND','ECONNREFUSED','EPIPE','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET']
      .includes(error.cause?.code ?? error.code);
}
function accountOrigin(origin = process.env.INTERVIEW_ACCOUNT_ORIGIN || require('../shared/beta.json').accountOrigin || localOrigin) {
  const url = new URL(origin);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid account service origin.');
  return url.origin;
}
function accountClient(directory, vault, origin = accountOrigin()) {
  origin = accountOrigin(origin);
  const file = path.join(directory, origin === localOrigin ? 'account.token' : 'account.'+createHash('sha256').update(origin).digest('hex')+'.token');
  let pending = Promise.resolve();
  function readToken() {
    return fs.existsSync(file) ? vault.decryptString(fs.readFileSync(file)) : undefined;
  }
  function writeToken(token) {
    const tmp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(tmp, vault.encryptString(token), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  let verifiedSession;
  function profile(result, token) {
    const user = {
      ...(['cn','intl'].includes(result.market) && {market:result.market}),
      email: result.email, billing: result.billing, preferences: result.preferences,
      ...(/^[a-f0-9]{32}$/.test(result.accountId) && {
        storageId: createHash('sha256').update(origin+'\0'+result.accountId).digest('hex'),
        accountCreatedAt: result.accountCreatedAt,
      }),
      googleLinked: result.googleLinked === true,
      ...(result.access && { access: result.access }),
    };
    if (user.storageId && token) {
      verifiedSession = {storageId:user.storageId, digest:createHash('sha256').update(token).digest('hex')};
    }
    return user;
  }
  async function accountRequest(route, method, credentials, token, signal, run) {
    let response;
    try {
      response = await fetch(origin + route, {
        method, redirect: 'error', signal,
        headers: { ...(token && { Authorization: 'Bearer ' + token }), ...(credentials && { 'Content-Type': 'application/json' }),
          ...(run && { 'X-Interview-Run': run }) },
        body: credentials ? JSON.stringify(credentials) : undefined,
      });
    } catch (cause) {
      const error = new Error('Account service unavailable. Check your connection.');
      error.retryable = transientNetworkError(cause);
      throw error;
    }
    return response;
  }
  async function perform(action, credentials) {
    const recovery = ['request-reset','reset-password'].includes(action);
    const billing = ['billing','demo-checkout','demo-confirm','demo-usage','support-ticket','support-reply','support','affiliate','affiliate-usd','affiliate-withdraw','preferences'].includes(action);
    if (!recovery && !billing && !['register', 'login', 'logout', 'account','change-password','delete-account'].includes(action)) throw new Error('Unknown account action.');
    let token;
    if (!recovery && !['register','login'].includes(action)) {
      token = readToken();
      if (!token) {
        if (action === 'logout' || action === 'account') return null;
        throw new Error('Please sign in.');
      }
    } else if (!available(vault)) throw new Error('Unlock the system credential store to sign in.');
    const method = ['account','billing','support','affiliate','affiliate-usd'].includes(action) ? 'GET' : 'POST';
    const response = await accountRequest('/' + action, method, credentials, token,
      AbortSignal.timeout(action === 'request-reset' ? 45000 : 7000));
    const result = await response.json();
    if (action === 'account' && response.status === 401) {
      verifiedSession = undefined;
      trialRun = null;
      fs.unlinkSync(file);
      return null;
    }
    if (!response.ok) throw new Error(result.error || 'Account request failed.');
    if (billing || recovery) return result;
    if (action === 'logout' || action === 'delete-account') {
      verifiedSession = undefined;
      trialRun = null;
      fs.unlinkSync(file);
      return null;
    }
    if (result.token) {
      trialRun = null;
      writeToken(result.token);
    }
    return profile(result, result.token || token);
  }
  function enqueue(work) {
    const request = pending.then(work);
    pending = request.catch(() => {});
    return request;
  }
  const client = (action, credentials) => enqueue(() => perform(action, credentials));
  let trialRun;
  let starting = 0;
  client.hasTrial = () => Boolean(trialRun || starting);
  client.stopInterview = () => enqueue(async () => {
    if (!trialRun) return;
    const run = trialRun;
    try {
      const token = readToken();
      if (!token) return;
      const response = await accountRequest('/interview-stop', 'POST', undefined, token, AbortSignal.timeout(3500), run);
      if (!response.ok) throw Error('Could not confirm trial pause.');
      return (await response.json()).access?.trialRemaining;
    } finally {
      trialRun = null;
    }
  });
  client.interviewAccess = start => {
    if (start) starting++;
    return enqueue(() => interviewRequest(start)).finally(() => { if (start) starting--; });
  };
  async function interviewRequest(start) {
    const token = readToken();
    if (!token) throw new Error('Please sign in.');
    const run = start ? randomUUID().replaceAll('-', '') : trialRun;
    const route = start ? '/interview-start' : run ? '/interview-heartbeat' : '/interview-status';
    // A dropped response can follow a successful start. Keep the same run for
    // both attempts and any subsequent heartbeat or stop.
    async function request(timeout) {
      const response = await accountRequest(route, run ? 'POST' : 'GET', undefined, token, AbortSignal.timeout(timeout), run);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not check interview access.');
      return data;
    }
    const result = await request(6000).catch(async error => {
      if (!start || !(error.retryable || transientNetworkError(error))) throw error;
      await new Promise(resolve => setTimeout(resolve, 350));
      return request(12000);
    });
    if (!Number.isSafeInteger(result.now) || !['active','expired','inactive'].includes(result.access?.status) ||
        (result.access.status === 'active' && !(Number.isSafeInteger(result.access.expiresAt) && result.access.expiresAt > result.now))) {
      throw new Error('Invalid interview access response.');
    }
    trialRun = result.trial && result.access.status === 'active' && Number.isInteger(result.access.trialRemaining)
      ? run : null;
    return result;
  }
  client.google = async (mode, openExternal, signal, referral = '', market) => {
    const session = await enqueue(() => {
      if (!available(vault)) throw new Error('Unlock the system credential store to sign in.');
      const current = readToken();
      if (mode === 'link' && !current) throw new Error('Sign in before linking Google.');
      if (mode === 'login' && current) throw new Error('Sign out before using another account.');
      return current;
    });
    async function submit(step, body, active) {
      const response = await accountRequest('/auth/google/' + step, 'POST', body, session,
        AbortSignal.any([active, AbortSignal.timeout(10000)]));
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Google sign-in failed.');
      return result;
    }
    return googleLogin({ origin, mode, openExternal, signal, request: (step, body, active) => {
      if (step === 'start') return submit(step, body, active);
      return enqueue(async () => {
        active.throwIfAborted();
        if (readToken() !== session) throw new Error('Your account changed. Start Google sign-in again.');
        const extra = mode === 'login' ? {...(referral && {referral}), ...(market && {market})} : {};
        const result = await submit(step, {...body, ...extra}, active);
        active.throwIfAborted();
        const validToken = typeof result.token === 'string' && result.token.length === 43 &&
          /^[A-Za-z0-9_-]+$/.test(result.token);
        if (typeof result.email !== 'string' || !result.email || result.googleLinked !== true ||
            (mode === 'login' ? !validToken : Object.hasOwn(result, 'token'))) {
          throw new Error('Invalid Google sign-in response.');
        }
        if (mode === 'login') writeToken(result.token);
        return profile(result, result.token || session);
      });
    } });
  };
  async function managedRequest(route, body, signal, extraHeaders = {}, owner) {
    if (!fs.existsSync(file)) throw new Error('Sign in to use this service.');
    const token = vault.decryptString(fs.readFileSync(file));
    if (owner !== undefined && (!owner || verifiedSession?.storageId !== owner ||
        verifiedSession.digest !== createHash('sha256').update(token).digest('hex'))) {
      throw Error('Account changed.');
    }
    return fetch(origin + route, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extraHeaders },
      body: JSON.stringify(body),
    });
  }
  client.materials = async (owner, body, signal) => {
    if (Buffer.byteLength(JSON.stringify(body)) > 12 * 1024 * 1024) {
      throw Object.assign(Error('Materials too large.'), {code:'LIMIT'});
    }
    const response = await managedRequest('/materials-sync',body,
      AbortSignal.any([signal,AbortSignal.timeout(12000)]),{},owner || null);
    if (response.status === 409) return {...await response.json(),conflict:true};
    if (!response.ok) throw Error('Materials unavailable.');
    return response.json();
  };
  client.answer = (body, signal) => managedRequest('/managed/deepseek', body, signal);
  // The hosted endpoint authenticates this exact token and checks entitlement
  // before accepting the body. Avoid a second /account round trip per question.
  client.spokenAnswer = (owner, body, signal, fast) =>
    managedRequest('/managed/deepseek', body, signal, fast ? {'X-Interview-Task':'live-interview'} : {}, owner || null);
  client.translateCaption = (body, signal) =>
    managedRequest('/managed/deepseek', body, signal, { 'X-Interview-Task': 'live-caption' });
  client.voice = async () => {
    const response = await managedRequest('/managed/voice-ticket', {}, AbortSignal.timeout(7000));
    if (!response.ok) {
      if (response.status === 401) throw new Error('Sign in to start transcription.');
      if (response.status === 403) throw new Error('Hosted service access is inactive or expired.');
      if (response.status === 429) throw new Error('Transcription connection limit reached. Try again later.');
      throw new Error('The account transcription service is unavailable.');
    }
    const { ticket, phoneDiarization, liveEndpoint } = await response.json();
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('Invalid transcription ticket.');
    const url = new URL('/managed/voice', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return { url: url.href, ticket, ...(phoneDiarization === true ? {phoneDiarization:true} : {}),
      ...(liveEndpoint === true ? {liveEndpoint:true} : {}) };
  };
  return client;
}
module.exports = { accountClient, accountOrigin };
