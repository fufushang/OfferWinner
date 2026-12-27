'use strict';

class CaptionQueue {
  constructor(translate) {
    this.translate = translate;
    this.pending = [];
    this.active = 0;
  }

  add(text, { visible, finish }) {
    if (this.pending.length >= 10) {
      finish('字幕积压，已跳过这一句', 'skipped');
      return;
    }
    this.pending.push({ text, visible, finish });
    this.drain();
  }

  clear() {
    this.pending.length = 0;
  }

  drain() {
    while (this.active < 2 && this.pending.length) {
      const job = this.pending.shift();
      if (!job.visible()) {
        job.finish('', '');
        continue;
      }
      this.run(job);
    }
  }

  async run({ text, finish }) {
    this.active++;
    try {
      const translation = await this.translate(text);
      finish(translation || '暂时无法翻译', translation ? 'ready' : 'error');
    } catch {
      finish('暂时无法翻译', 'error');
    } finally {
      this.active--;
      this.drain();
    }
  }
}

if (typeof module !== 'undefined') module.exports = CaptionQueue;
