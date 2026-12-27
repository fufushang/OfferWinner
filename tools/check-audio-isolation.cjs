'use strict';
// Use only Chromium's generated microphone and a disposable loopback endpoint.
const {app,BrowserWindow}=require('electron');
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs');
const {directVoiceHeaders}=require('../src/main/credentialBoundary');
const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ow-audio-test-'));
app.setPath('userData',profile);
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const server=http.createServer((_req,res)=>res.end('<!doctype html><title>Local audio check</title>'));
const stop=setTimeout(()=>app.exit(1),15000);
app.whenReady().then(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const host='127.0.0.1:'+server.address().port;
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  const web=win.webContents;
  const browser=web.session;
  browser.setPermissionRequestHandler((wc,permission,done,details)=>done(
    wc===web && permission==='media' && details.mediaTypes.join(',')==='audio'
  ));
  let accepted=false;
  server.on('upgrade',(req,socket)=>{
    accepted=req.headers.authorization==='Token synthetic';
    socket.destroy();
  });
  browser.webRequest.onBeforeSendHeaders({urls:['ws://127.0.0.1/*']},(request,callback)=>{
    if(request.url!=='ws://'+host+'/voice')return callback({cancel:true});
    callback(directVoiceHeaders({...request,url:'wss://api.deepgram.com/v1/listen'},web.id,'synthetic'));
  });
  await win.loadURL('http://'+host);
  const ok=await web.executeJavaScript(`(async()=>{
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const hasAudio=stream.getAudioTracks().length===1;
    stream.getTracks().forEach(t=>t.stop());
    await new Promise(done=>{const ws=new WebSocket('ws://'+location.host+'/voice');ws.onclose=done;});
    return hasAudio && typeof require==='undefined';
  })()`);
  if(!ok||!accepted)throw Error('fixture');
  console.log('PASS synthetic microphone, isolated renderer and loopback voice handshake');
  clearTimeout(stop);
  server.close();
  app.exit(0);
}).catch(()=>{console.error('Audio isolation check failed');app.exit(1);});
