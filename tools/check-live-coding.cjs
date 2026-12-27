// Run with Electron. Requires a temporary DEEPSEEK_API_KEY and uses synthetic inputs.
'use strict';
const {app}=require('electron');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const evidence=process.env.CHECK_P1_EVIDENCE;
if(!evidence)throw Error('Choose a test output directory.');
if(!process.env.DEEPSEEK_API_KEY){console.error('Set the temporary DeepSeek test credential.');process.exit(2);}
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'interview-model-'));
app.setPath('userData',profile);
fs.writeFileSync(path.join(profile,'settings.json'),JSON.stringify({answerLanguage:'en',codeLanguage:'Python',encryptedKeys:{}}));
app.once('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{
  try{
    const cases=[
      ['array','Return the first repeated integer encountered while scanning [4, 2, 5, 2, 4] left to right. Return None when all are distinct.'],
      ['graph','Find the shortest path from A to D in this undirected diagram. List each edge weight used and the minimum total.'],
      ['debug','Fix this Python function. It should remove every zero from the list. With [0,0,2,0] it returns [2,0]. def clean(a):\\n    for x in a:\\n        if x == 0: a.remove(x)\\n    return a'.replaceAll('\\n','\n')]
    ];
    for(const [name,prompt] of cases){
      if(process.env.CHECK_LIVE_CASE && process.env.CHECK_LIVE_CASE!==name)continue;
      const result=await win.webContents.executeJavaScript('('+runCase.toString()+')('+JSON.stringify(name)+','+JSON.stringify(prompt)+')');
      if(!result.trim())throw Error('Empty response: '+name);
      fs.writeFileSync(path.join(evidence,name+'.md'),'# '+name+'\n\n'+prompt+'\n\n'+result);
      console.log('Received '+name+' response.');
    }
    app.exit(0);
  }catch(e){console.error(e.message);app.exit(1);}
}));
async function runCase(name,prompt){
  let jpeg;
  if(name==='graph'){
    const c=document.createElement('canvas');c.width=600;c.height=350;
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,600,350);
    const points={A:[60,175],B:[300,45],C:[300,300],D:[550,175]};
    ctx.lineWidth=3;ctx.font='26px Arial';
    for(const [from,to,w] of [['A','B',2],['A','C',6],['B','D',8],['C','D',2],['B','C',1]]){
      const [x,y]=points[from],[u,v]=points[to];ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();ctx.fillStyle='black';ctx.fillText(w,(x+u)/2+8,(y+v)/2-8);
    }
    for(const [n,[x,y]] of Object.entries(points)){
      ctx.beginPath();ctx.arc(x,y,22,0,Math.PI*2);ctx.fillStyle='white';ctx.fill();ctx.stroke();ctx.fillStyle='black';ctx.fillText(n,x-9,y+9);
    }
    jpeg=c.toDataURL('image/jpeg').split(',')[1];
  }
  return new Promise((resolve,reject)=>{
    const reqId=Date.now(),parts=[];
    const timeout=setTimeout(()=>reject(Error('Model response timed out')),150000);
    window.api.onAnswerChunk(x=>{if(x.reqId===reqId)parts.push(x.delta);});
    window.api.onAnswerError(x=>{if(x.reqId===reqId){clearTimeout(timeout);reject(Error(x.message));}});
    window.api.onAnswerDone(x=>{if(x.reqId===reqId){clearTimeout(timeout);resolve(parts.join(''));}});
    window.api.localCoding(jpeg?{reqId,engine:'deepseek-image',jpeg,language:'Python',supplement:prompt}:{reqId,engine:'deepseek',language:'Python',question:prompt});
  });
}
require('../dist/Interview-Assistant-win-x64/resources/app/src/main/main');
