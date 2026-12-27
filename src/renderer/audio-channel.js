'use strict';

// A delayed permission prompt or socket callback may outlive its capture attempt.
class AudioChannel {
  constructor({acquire, transport, wire, transcript, status, trackEnded}) {
    Object.assign(this, {acquire, transport, wire, transcript, status, trackEnded});
    this.attempt = null;
  }

  stop() {
    const attempt = this.attempt;
    attempt?.dg?.flushPrefix?.();
    this.attempt = null;
    if (!attempt) return;
    attempt.dg?.close();
    attempt.stream?.getTracks().forEach(track => track.stop());
    if (attempt.context) attempt.context.close().catch(() => {});
  }

  async start() {
    this.stop();
    const attempt = { level: 0, sampledAt: null, lastSignalAt: null };
    this.attempt = attempt;
    const current = () => this.attempt === attempt;
    attempt.reportLevel = (peak, now = Date.now()) => {
      if (!current()) return false;
      attempt.level = peak;
      attempt.sampledAt = now;
      if (peak > 0.006) attempt.lastSignalAt = now;
      return true;
    };
    const notify = (status, info) => {
      if (!current()) return;
      if (status === 'closed' || status === 'unavailable') this.stop();
      this.status(status, info);
    };
    this.status('connecting');
    try {
      const stream = await this.acquire(attempt);
      if (!current()) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      attempt.stream = stream;
      const tracks = stream.getAudioTracks();
      if (!tracks.length || tracks.some(track => track.readyState === 'ended')) {
        throw Error('No live audio track. Check the device and recording permission.');
      }
      for (const track of tracks) track.addEventListener('ended', () => {
        if (!current()) return;
        notify('unavailable');
        this.trackEnded?.();
      }, {once:true});
      attempt.dg = this.transport(result => { if (current()) this.transcript(result); }, notify);
      await this.wire(attempt);
      if (current()) attempt.dg.connect();
    } catch (error) {
      if (!current()) return;
      notify('unavailable', error.message);
    }
  }
}

function audioToolbarText({enabled, starting, listening, failed, statuses, receivingSignal}) {
  if (!enabled) return 'Audio off';
  if (starting) return 'Connecting audio';
  if (failed || (listening && statuses.some(status => ['unavailable', 'closed', 'error'].includes(status)))) {
    return 'Audio issue';
  }
  if (!listening) return 'Audio paused';
  if (!statuses.includes('open')) return 'Connecting audio';
  return receivingSignal ? 'Listening' : 'No audio signal';
}

if (typeof module !== 'undefined') module.exports = {AudioChannel, audioToolbarText};
