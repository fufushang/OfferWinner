'use strict';

// One descriptor per voiced 100 ms PCM block. Keep pitch and the broad spectral
// envelope; neither the samples nor the words used for enrollment are retained.
function voiceFrame(buffer, rate) {
  const pcm = new Int16Array(buffer);
  const step = Math.max(1, Math.round(rate / 8000));
  const samples = [];
  let energy = 0, clipped = 0;
  for (let i = 0; i < pcm.length; i += step) {
    const x = pcm[i] / 32768;
    samples.push(x);
    energy += x*x;
    if (Math.abs(x) > 0.98) clipped++;
  }
  if (samples.length < 240 || energy / samples.length < 0.00006 || clipped > samples.length * 0.02) return null;
  const hz = rate / step;
  let best = 0, lag = 0;
  for (let k = Math.floor(hz/420); k <= Math.ceil(hz/65); k++) {
    let cross = 0, a = 0, b = 0;
    for (let i = k; i < samples.length; i += 2) {
      const x = samples[i], y = samples[i-k];
      cross += x*y; a += x*x; b += y*y;
    }
    const similarity = cross / Math.sqrt(a*b || 1);
    if (similarity > best + 0.025) { best = similarity; lag = k; }
  }
  if (best < 0.66) return null;
  const envelope = [1, 2, 4, 8].map(delay => {
    let sum = 0;
    for (let i = delay; i < samples.length; i++) sum += samples[i] * samples[i-delay];
    return sum / energy;
  });
  return [Math.log2(hz/lag), ...envelope];
}

function voiceMedian(frames) {
  return frames[0].map((_, i) => frames.map(frame => frame[i]).sort((a,b) => a-b)[Math.floor(frames.length/2)]);
}

// Bridge brief unvoiced sounds and pauses only when voiced speech resumes.
// Leading/trailing silence and long gaps never advance the reading duration.
class ReadingDuration {
  constructor() { this.samples = 0; this.voiced = 0; this.gap = 0; }
  add(frame, samples, rate) {
    if (!frame) { this.gap += samples; return; }
    if (this.voiced && this.gap <= rate * 0.6) this.samples += this.gap;
    this.samples += samples;
    this.voiced += samples;
    this.gap = 0;
  }
  seconds(rate) { return this.samples / rate; }
  sufficient(rate, target) {
    return this.samples >= rate * target && this.voiced >= rate * target * 0.25;
  }
}
function validVoice(vector) {
  return Array.isArray(vector) && vector.length === 5 && vector.every((x,i) =>
    Number.isFinite(x) && (i ? Math.abs(x) <= 1 : x >= 5.9 && x <= 9));
}
function voiceDistance(a, b) {
  return Math.hypot(a[0]-b[0], ...a.slice(1).map((x,i) => (x-b[i+1]) * 0.65));
}
class PhoneVoiceTimeline {
  constructor(self, other) {
    this.self = self;
    this.other = other;
    this.reset();
  }
  reset() { this.frames = []; this.seconds = 0; this.speakers = new Map(); }
  sent(buffer, rate) {
    const start = this.seconds;
    this.seconds += buffer.byteLength / (2*rate);
    if (!this.self || !this.other) return;
    const frame = voiceFrame(buffer, rate);
    if (frame) this.frames.push({at:(start + this.seconds)/2, frame});
    while (this.frames.length && this.frames[0].at < this.seconds - 90) this.frames.shift();
  }
  role(start, end) {
    const frames = this.frames.filter(f => f.at >= start && f.at <= end);
    if (frames.length < 5) return 'unknown';
    // Pool neighboring vowels before comparing. A single vowel's spectrum
    // changes considerably between words spoken by the same person.
    const votes = {interviewee:0, interviewer:0};
    let windows = 0;
    for (let i=0; i+5<=frames.length; i+=3) {
      const frame = voiceMedian(frames.slice(i,i+5).map(f => f.frame));
      const a = voiceDistance(frame, this.self), b = voiceDistance(frame, this.other);
      windows++;
      if (Math.min(a,b) < 0.45 && Math.abs(a-b) > 0.15) votes[a < b ? 'interviewee' : 'interviewer']++;
    }
    for (const role of Object.keys(votes)) {
      if (votes[role] >= windows * 0.65 && Math.min(...Object.values(votes)) === 0) return role;
    }
    return 'unknown';
  }
  identify(start,end,speaker,final) {
    const acoustic = this.role(start,end);
    if (!Number.isInteger(speaker) || !this.self || !this.other) return {role:acoustic};
    const mapping = this.speakers;
    const known = mapping.get(speaker);
    const occupied = [...mapping.entries()].some(([id,role]) => id !== speaker && role === acoustic);
    let role = occupied ? 'unknown' : acoustic;
    if (known) role = end-start < 0.45 || (acoustic !== 'unknown' && acoustic !== known) ? 'unknown' : known;
    if (final && !known && role !== 'unknown') mapping.set(speaker,role);
    return {role, correctRole(next) {
      mapping.delete(speaker);
      if (next === 'unknown') return;
      for (const [id,value] of mapping) if (value === next) mapping.delete(id);
      mapping.set(speaker,next);
    }};
  }
}
if (typeof module !== 'undefined') module.exports = {voiceFrame, voiceMedian, validVoice, voiceDistance, PhoneVoiceTimeline, ReadingDuration};
