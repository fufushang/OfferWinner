// Transfer one complete group of render quanta at a time. The peak travels
// with the samples so the audio meter uses exactly the transcribed signal.
class CaptionEncoder extends AudioWorkletProcessor {
  constructor(){
    super();
    this.limit=Math.max(512,Math.trunc(sampleRate/25));
    this.samples=new Int16Array(this.limit);
    this.used=0;
    this.level=0;
  }

  process(channels){
    const mono=channels[0]?.[0];
    if(!mono?.length)return true;
    const end=this.used+mono.length;
    if(end>this.samples.length){
      const expanded=new Int16Array(end);
      expanded.set(this.samples);
      this.samples=expanded;
    }
    for(const value of mono){
      const amplitude=Math.min(1,Math.max(-1,value));
      this.samples[this.used++]=amplitude*(amplitude<0?32768:32767);
      this.level=Math.max(this.level,Math.abs(amplitude));
    }
    if(this.used>=this.limit){
      const pcm=this.samples.buffer;
      this.port.postMessage({peak:this.level,pcm},[pcm]);
      this.samples=new Int16Array(this.limit);
      this.used=this.level=0;
    }
    return true;
  }
}
registerProcessor('pcm-worklet',CaptionEncoder);
