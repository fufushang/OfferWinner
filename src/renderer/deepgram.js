// The customer build connects through the account service using a one-use ticket.
// Only correct the homophone next to vocabulary that refers to collection elements.
const collectionElement = /((?:不同|重复|数组|列表|集合|矩阵|最大|最小)(?:中的|中|的)?\s*)[原元]\s*(?:素(?!材)|$)/g;

class DeepgramLive {
  constructor(opts){
    const noop=()=>{};
    Object.assign(this,{language:opts.language||'zh',
      sampleRate:opts.sampleRate||16000,onState:opts.onState||noop,
      onTranscript:opts.onTranscript||noop,ws:null,keepAlive:null,closedByUser:false});
    this.managedVoice = opts.managedVoice;
    this.phoneTimeline = opts.phoneTimeline;
    this.autoEndpoint = opts.autoEndpoint === true;
    this.ticketRequest = null;

    this.retries = 0;
    this.retryTimer = null;
    this.pendingAudio = [];
    this.pendingBytes = 0;
    this.chinesePrefix = '';
    this.prefixTimer = null;
  }

  static correctTerms(caption) {
    // Only correct homophones inside C++ type and dispatch expressions.
    caption = caption.replace(/[Cc]\s*[家加]\s*[家加](?=\s*(?:中|里|的|语言|标准|[0-9]|[，,。]|$))/g,'C++');
    if (/派生类|虚函数|析构函数|[Cc]\s*\+\s*\+/.test(caption)) {
      caption = caption.replace(/(?:鸡类|鸡肋|机类|基累|积累)(?=\s*(?:对象|指针|引用|的实现|的虚函数|的[析吸][构垢]函数))/g, '基类')
        .replace(/吸垢函数/g, '析构函数')
        .replace(/按职(?=传递|传给)/g, '按值');
    }
    return caption;
  }

  resetPrefix() {
    clearTimeout(this.prefixTimer);
    this.prefixTimer = null;
    this.chinesePrefix = '';
  }

  flushPrefix() {
    const text = this.chinesePrefix;
    this.resetPrefix();
    if (text) this.onTranscript({ text, isFinal: true });
  }

  transcript(text, isFinal, speechFinal = false) {
    if (this.language !== 'zh' && this.language !== 'multi') {
      this.onTranscript({ text, isFinal, ...(speechFinal && {speechFinal:true}) });
      return;
    }
    const prefix = this.chinesePrefix;
    let continues;
    if (prefix.endsWith('不')) continues = text.startsWith('同');
    else if (/[原元]$/.test(prefix)) continues = text.startsWith('素');
    else continues = /^(数组|链表|矩阵|节点|二叉树)/.test(text);
    if (prefix && !continues && isFinal) this.flushPrefix();
    let caption = prefix && (continues || !isFinal) ? prefix + text : text;
    caption = caption.replace(/不\s+同/g, '不同')
      .replace(/便利\s*(?=数组|链表|矩阵|节点|二叉树)/g, '遍历')
      .replace(/哈\s*[希西]\s*(表|冲突)/g, '哈希$1');
    caption = DeepgramLive.correctTerms(caption);
    let partialElement = false;
    caption = caption.replace(collectionElement, (match, context) => {
      if (match.endsWith('素')) return context + '元素';
      partialElement = true;
      return match;
    });
    if (isFinal) {
      this.resetPrefix();
      if (partialElement || /(不|便利)$/.test(caption)) this.chinesePrefix = caption;
    }
    if (this.chinesePrefix) {
      // Keep a confirmed partial word visible until the next segment or silence.
      clearTimeout(this.prefixTimer);
      this.prefixTimer = setTimeout(() => this.flushPrefix(), 1500);
    }
    this.onTranscript({ text: caption, isFinal: isFinal && !this.chinesePrefix, ...(speechFinal && {speechFinal:true}) });
  }

  connect() {
    this.closedByUser = false;
    if (this.managedVoice) {
      const request = this.managedVoice();
      this.ticketRequest = request;
      request.then(({ url, ticket, phoneDiarization, liveEndpoint }) => {
        if (this.closedByUser || this.ticketRequest !== request) return;
        this.ticketRequest = null;
        const params = new URLSearchParams({ language: this.language, sample_rate: String(this.sampleRate) });
        if (liveEndpoint && this.autoEndpoint && !this.phoneTimeline) params.set('live','1');
        if (phoneDiarization && this.phoneTimeline?.self) params.set('diarize_model','v1');
        this.connectSocket(url + '?' + params.toString(), ['interview-audio', ticket]);
      }).catch(error => {
        if (this.closedByUser || this.ticketRequest !== request) return;
        this.ticketRequest = null;
        this.onState('unavailable', error.message || 'Account transcription service unavailable.');
      });
      return;
    }
    const fast=this.autoEndpoint&&!this.phoneTimeline;
    const nova3=this.language==='multi'||(fast&&this.language==='zh');
    const params=new URLSearchParams({
      language:this.language,channels:'1',model:nova3?'nova-3':'nova-2',
      encoding:'linear16',interim_results:'true',sample_rate:String(this.sampleRate),
      smart_format:'true',endpointing:fast?'150':'300'
    });
    if(this.phoneTimeline?.self)params.set('diarize_model','v1');
    const url='wss://api.deepgram.com/v1/listen?'+params;
    this.connectSocket(url, []);
  }

  connectSocket(url, protocols) {
    try {
      this.ws = new WebSocket(url, protocols);
    } catch (_error) {
      this.onState('unavailable', 'Unable to open the transcription connection.');
      return;
    }
    const socket = this.ws;
    socket.binaryType='arraybuffer';
    socket.onopen=()=>{
      if(this.closedByUser || this.ws !== socket) return;
      this.retries = 0;
      this.phoneTimeline?.reset();
      for(const buffer of this.pendingAudio) this.send(buffer);
      this.pendingAudio = [];
      this.pendingBytes = 0;
      this.onState('open');
      const heartbeat=()=>{
        if(this.ws===socket && socket.readyState===WebSocket.OPEN)socket.send('{"type":"KeepAlive"}');
      };
      this.keepAlive=setInterval(heartbeat,8000);
    };

    socket.onmessage=event=>{
      if(socket!==this.ws||this.closedByUser)return;
      let data;
      try{data=JSON.parse(event.data);}catch{return;}
      if(data?.type==='Error'){
        const reason=data.description||data.message||'Deepgram 错误';
        this.onState('error',reason);
        return;
      }
      if(data?.type==='Results'){
        const alt=data.channel?.alternatives?.[0];
        const text=alt?.transcript;
        if(typeof text==='string' && text.trim()){
          if (this.phoneTimeline) {
            const words = alt.words || [];
            const groups = [];
            for (const word of words) {
              if (groups.length && groups.at(-1)[0].speaker === word.speaker) groups.at(-1).push(word);
              else groups.push([word]);
            }
            if (!groups.length || !data.is_final) groups.splice(0,groups.length,words);
            for (const [index,group] of groups.entries()) {
              const start = group[0]?.start ?? data.start;
              const end = group.at(-1)?.end ?? data.start + data.duration;
              const overlapping = groups[index-1]?.at(-1)?.end > start || groups[index+1]?.[0]?.start < end;
              const attribution = overlapping ? {role:'unknown'} :
                this.phoneTimeline.identify(start,end,group[0]?.speaker,!!data.is_final);
              const fragment = groups.length === 1 ? text.trim() : group.map(w => w.punctuated_word || w.word)
                .join(' ').replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g,'$1').trim();
              if (fragment) this.onTranscript({text:fragment,isFinal:!!data.is_final,...attribution});
            }
          } else this.transcript(text.trim(), !!data.is_final, !!data.speech_final);
        }
      }
    };

    this.ws.onerror = () => {
      if(this.closedByUser || this.ws!==socket)return;
      this.onState('error', '语音连接失败，请检查网络或重连声音通道。');
    };

    this.ws.onclose = (evt) => {
      if(this.ws !== socket) return;
      this.flushPrefix();
      clearInterval(this.keepAlive);
      this.keepAlive = null;
      this.ws = null;
      if (!this.closedByUser && [1001,1006,1011,1012,1013].includes(evt.code) && this.retries < 4) {
        this.onState('reconnecting');
        this.retryTimer = setTimeout(()=>{ this.retryTimer=null; if(!this.closedByUser) this.connect(); },500 * 2 ** this.retries++);
        return;
      }
      this.pendingAudio = [];
      this.pendingBytes = 0;
      const detail=this.closedByUser?'':'连接关闭('+evt.code+')';
      this.onState('closed',detail);
    };
  }

  send(buffer) {
    if(this.ws?.readyState===WebSocket.OPEN){
      this.ws.send(buffer);
      this.phoneTimeline?.sent(buffer, this.sampleRate);
    } else if(!this.closedByUser && (this.ws || this.retryTimer || this.ticketRequest) && buffer.byteLength) {
      this.pendingAudio.push(buffer);
      this.pendingBytes += buffer.byteLength;
      while(this.pendingBytes > this.sampleRate * 2 * 10) this.pendingBytes -= this.pendingAudio.shift().byteLength;
    }
  }

  close() {
    this.flushPrefix();
    this.closedByUser = true;
    this.ticketRequest = null;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.pendingAudio = [];
    this.pendingBytes = 0;
    const previous=this.ws;
    this.ws=null;
    clearInterval(this.keepAlive);
    this.keepAlive=null;
    if(!previous)return;
    try{
      if(previous.readyState===WebSocket.OPEN)previous.send('{"type":"CloseStream"}');
    }catch{ /* A disconnect may race with stopping the microphone. */ }
    try{previous.close(1000);}catch{ /* Already disconnected. */ }
  }
}

window.DeepgramLive = DeepgramLive;
