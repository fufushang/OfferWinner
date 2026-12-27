'use strict';

function appendFinalTurn(history, role, text) {
  const value = text.trim();
  if (!value) return;
  const last = history.at(-1);
  if (last?.role === role && last.text === value) return;
  history.push({role, text:value});
  if (history.length > 60) history.shift();
}

function formatDialogue(turns) {
  return turns.map(({role,text}) => (role === 'unknown' ? 'Unknown: ' : role === 'interviewer' ? 'Interviewer: ' : 'Candidate: ') + text).join('\n');
}

function questionSeparator(left, right) {
  return /[\u3400-\u9fff，。！？；：、]$/.test(left) || /^[\u3400-\u9fff，。！？；：、,.!?;:]/.test(right) ? '' : ' ';
}

function unfinishedPremise(text) {
  return /(?:[,，、:：]|(?:的时候|函数时|对象时|情况下|场景下|前提下|例如|比如|以及|假设|如果|中)[。.]?|\b(?:when|if|given|suppose|and|or|the|of|to|for))$/i.test(text.trim());
}

function continuesQuestion(previous, next, gap) {
  const limit = unfinishedPremise(previous) ? 18000 : 10000;
  return gap <= limit && !/^(?:第[一二三四五六七八九十\d]+题|下一个问题|换个问题|还有[一两二三四五\d]+个问题|下一题|next question\b)/i.test(next.trim());
}

class InterviewQuestions {
  constructor(normalize = text => text) {
    this.normalize = normalize;
    this.reset();
  }
  reset() { this.latest = null; this.earlier = []; this.close(); }
  candidate(overlapping) {
    // A delayed mic transcript must not cut a still-unfinished system clause.
    if (overlapping && this.latest && (this.interim?.id === this.latest.id ||
        unfinishedPremise(this.latest.text))) return false;
    this.close();
    return true;
  }
  close({ automatic = false } = {}) {
    this.open = false;
    this.interim = null;
    this.allowTail = automatic;
  }
  continuation(text, now) {
    if (!this.latest) return false;
    const gap = now - this.lastSpeech;
    if (this.open) return continuesQuestion(this.latest.text, text, gap);
    // A recognizer endpoint can precede the final clause of a compound question.
    if (!this.allowTail || !continuesQuestion(this.latest.text, text, gap)) return false;
    if (unfinishedPremise(this.latest.text)) return true;
    return gap <= 10000 &&
      /^[，,、。\s]*(?:以\s*及|还\s*有|并\s*且|包\s*括|再补充|补充一下|前提是|不能用|不允许|只能用|更正|改成|注意[，,:：]|and\s+also\b|as\s+well\s+as\b|without\b|correction\b|assuming\b)/i.test(text);
  }
  preview(text, now = Date.now()) {
    const base = this.continuation(text, now) ? this.latest : null;
    const combined = base ? base.text + questionSeparator(base.text, text) + text : text;
    this.interim = { id: base?.id, text: this.normalize(combined) };
    if (base && this.open) this.lastSpeech = now;
    return this.interim;
  }
  confirm(text, now = Date.now(), language) {
    const next = this.preview(text, now);
    if (!next.id && this.latest) this.earlier.push(this.latest);
    const segments = next.id ? [...this.latest.segments] : [];
    segments.push({text, language});
    this.latest = Object.freeze({id:next.id || crypto.randomUUID(), text:next.text, segments});
    this.interim = null;
    this.open = true;
    this.lastSpeech = now;
    return this.latest;
  }
  snapshot(reqId, text, questionId, sessionId) {
    return Object.freeze({reqId, answerId:crypto.randomUUID(), questionId:questionId || crypto.randomUUID(), text, sessionId});
  }
}

// Find a near-verbatim microphone fragment anywhere in recent system speech.
// The two recognizers may split a sentence differently or disagree on punctuation.
function matchesPlayback(mic, system) {
  // Fold sound-alikes only for echo comparison, never for the candidate's display.
  const normalize = text => text.normalize('NFKC').toLowerCase()
    .replace(/(?:c|一)\s*[加家]\s*[加家]|c\s*\+\s*\+/g, 'cpp')
    .replace(/[^\p{L}\p{N}]/gu, '').replace(/什麽/g,'什么').replace(/裏/g,'里')
    .replace(/许函数/g,'虚函数').replace(/按职传/g,'按值传');
  const fragment = normalize(mic);
  const reference = normalize(system).slice(-1200);
  if (!fragment || !reference) return false;
  if (reference.includes(fragment)) return true;
  if (fragment.length < 10 || fragment.length > 400) return false;
  let row = new Uint16Array(reference.length + 1);
  let next = new Uint16Array(row.length);
  for (let i = 1; i <= fragment.length; i++) {
    next[0] = i;
    for (let j = 1; j < row.length; j++) {
      next[j] = Math.min(next[j-1]+1, row[j]+1, row[j-1]+Number(fragment[i-1] !== reference[j-1]));
    }
    [row, next] = [next, row];
  }
  const errors = Math.min(...row);
  if (errors <= Math.floor(fragment.length * 0.16)) return true;
  // Noisy Chinese playback can have several wrong syllables. Require matching
  // anchors as well as similarity, and keep first-person replies distinct.
  return fragment.length >= 14 && /[\u3400-\u9fff]/.test(fragment) && !fragment.includes('我') &&
    reference.includes(fragment.slice(0,4)) && reference.includes(fragment.slice(-1)) &&
    errors <= Math.floor(fragment.length * 0.30);
}

// Match the question assembly window for long echoes. Keep short replies on the
// narrower window so a candidate can repeat a term from an earlier clause.
const echoWindow = 10000;
const shortEchoWindow = 5000;

class PlaybackTranscriptFilter {
  constructor(emit) { this.emit = emit; this.recent = []; this.pending = new Set(); }
  receive(role, result, overlapping, now = Date.now()) {
    this.recent = this.recent.filter(item => now - item.time <= echoWindow);
    if (role === 'interviewer') {
      this.recent = this.recent.filter(item => item.final);
      this.recent.push({time:now, text:result.text, final:result.isFinal});
      this.emit(role, result);
      return;
    }
    if (!overlapping) {
      this.flush();
      this.emit(role, result);
      return;
    }
    if (!result.isFinal) return;
    // Match before waiting: a subsequent system result can evict the beginning
    // of this very question while the microphone result is pending.
    if (this.isEcho(result.text, now)) return;
    const pending = {result, time:now};
    pending.timer = setTimeout(() => this.finish(pending), 1600);
    this.pending.add(pending);
  }
  isEcho(text, time) {
    const windowMs = text.replace(/[^\p{L}\p{N}]/gu, '').length >= 10 ? echoWindow : shortEchoWindow;
    const system = this.recent.filter(r => Math.abs(r.time - time) <= windowMs).map(r => r.text).join(' ');
    return matchesPlayback(text, system);
  }
  finish(item) {
    clearTimeout(item.timer);
    this.pending.delete(item);
    if (!this.isEcho(item.result.text, item.time)) this.emit('interviewee', {...item.result, overlapping:true});
  }
  flush() { for (const item of this.pending) this.finish(item); }
  reset() {
    for (const item of this.pending) clearTimeout(item.timer);
    this.pending.clear();
    this.recent = [];
  }
}

function continuedScreenDialogue(turn, history) {
  const added = history.slice(history.lastIndexOf(turn.lastFinal) + 1).slice(-15);
  return {
    hasNewSpeech: added.length > 0,
    transcript: [turn.transcript, formatDialogue(added)].filter(Boolean).join('\n').slice(-12000)
  };
}

if (typeof module !== 'undefined') module.exports = {appendFinalTurn, continuedScreenDialogue, questionSeparator, continuesQuestion, PlaybackTranscriptFilter, InterviewQuestions};
