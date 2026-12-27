'use strict';
const {spawnSync}=require('node:child_process');
exports.animate=async function animate(window,output){
  const frames=[];
  const answer='Give each purchase a stable ID. Store that ID with the order in a single transaction. A retry returns the saved result.';
  for(let i=0;i<=answer.length+32;i+=4){
    const text=JSON.stringify(answer.slice(0,i));
    await window.webContents.executeJavaScript("document.getElementById('sample').textContent="+text);
    await new Promise(resolve=>setTimeout(resolve,45));
    frames.push((await window.webContents.capturePage()).toPNG());
  }
  const args=['-v','error','-y','-framerate','9','-f','image2pipe','-c:v','png','-i','pipe:0',
    '-vf','scale=900:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse','-loop','0',output];
  const result=spawnSync('ffmpeg',args,{windowsHide:true,input:Buffer.concat(frames),stdio:['pipe','ignore','ignore']});
  if(result.status!==0)throw Error('ffmpeg could not export the demo');
};
