'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');

const loopback = '127.0.0.1';
const isToken = value => typeof value === 'string' && value.length === 43 && /^[A-Za-z0-9_-]+$/.test(value);
const errors = {
  cancelled: 'Google sign-in was cancelled.',
  verification: 'The account service could not verify your Google sign-in.',
  expired: 'Google sign-in expired. Try again.',
};

async function googleLogin({ origin, mode, request, openExternal, signal, timeout = 300000 }) {
  const deadline = AbortSignal.timeout(timeout);
  const active = AbortSignal.any([signal, deadline]);
  const verifier = randomBytes(32).toString('base64url');
  const callback = randomBytes(32).toString('base64url');
  const route = '/google/' + callback;
  let resolve, reject;
  const completed = new Promise((success, failure) => { resolve = success; reject = failure; });
  completed.catch(() => {});
  const abort = () => reject(new Error(deadline.aborted ? errors.expired : errors.cancelled));
  let received = false;
  const server = createServer({ headersTimeout: 5000, requestTimeout: 5000 }, async (req, res) => {
    const host = loopback + ':' + server.address()?.port;
    if (received || active.aborted || req.method !== 'GET' || req.headers.host !== host || req.url.split('?')[0] !== route) {
      res.writeHead(404, { 'Connection': 'close' }).end();
      return;
    }
    const url = new URL(req.url, 'http://' + host);
    const handoff = url.searchParams.getAll('handoff');
    const failed = url.searchParams.getAll('error');
    const validHandoff = handoff.length === 1 && isToken(handoff[0]) && failed.length === 0;
    const validError = failed.length === 1 && Object.hasOwn(errors, failed[0]) && handoff.length === 0;
    if (!validHandoff && !validError) {
      res.writeHead(404, { 'Connection': 'close' }).end();
      return;
    }
    received = true;
    try {
      if (validError) throw new Error(errors[failed[0]]);
      const account = await request('finish', { handoff: handoff[0], verifier }, active);
      respond(res, 200, 'Google sign-in complete. You can close this tab and return to OfferWinner.');
      resolve(account);
    } catch (error) {
      respond(res, 400, 'Google sign-in did not complete. Return to OfferWinner for details.');
      reject(error);
    }
  });
  try {
    active.throwIfAborted();
    active.addEventListener('abort', abort, { once: true });
    await once(server.listen(0, loopback), 'listening', { signal: active });
    const { flow } = await request('start', {
      mode, port: server.address().port, callback, challenge: createHash('sha256').update(verifier).digest('hex'),
    }, active);
    if (!isToken(flow)) throw new Error('Invalid Google sign-in response.');
    active.throwIfAborted();
    const browser = new URL('/auth/google/browser', origin);
    browser.searchParams.set('flow', flow);
    const opened = openExternal(browser.href).catch(() => { throw new Error('Could not open your browser.'); });
    await Promise.race([opened, completed]);
    return await completed;
  } catch (error) {
    if (active.aborted) throw new Error(deadline.aborted ? errors.expired : errors.cancelled);
    throw error;
  } finally {
    active.removeEventListener('abort', abort);
    server.close();
    if (!received || active.aborted) server.closeAllConnections();
  }
}

function respond(res, status, message) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Connection': 'close',
  }).end('<!doctype html><html lang="en"><meta charset="utf-8"><title>OfferWinner</title><p>' + message + '</p></html>');
}

module.exports = { googleLogin };
