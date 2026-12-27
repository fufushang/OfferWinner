'use strict';
const path=require('node:path');
const fs=require('node:fs');
exports.render=async function render(kind){
  const {BrowserWindow}=require('electron');
  const icon=kind==='icon';
  const root=path.resolve(__dirname,'../..');
  const preview=new BrowserWindow({width:icon?1024:1280,height:icon?1024:640,frame:false,show:false,
    transparent:icon,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  try{
    if(icon)await preview.loadFile(path.join(root,'build','icon.svg'));
    else await preview.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(require('./_screenshotDemo').page(kind==='social')));
    await new Promise(resolve=>setTimeout(resolve,250));
    const assets=path.join(root,'assets');
    fs.mkdirSync(assets,{recursive:true});
    if(kind==='gif')return await require('./_gifDemo').animate(preview,path.join(assets,'demo.gif'));
    const image=await preview.webContents.capturePage();
    if(!icon){
      const name=kind==='social'?'social-preview.png':'screenshot.png';
      fs.writeFileSync(path.join(assets,name),image.toPNG());
      return;
    }
    const chunks=[];
    const header=(code,length)=>{
      const buffer=Buffer.alloc(8);
      buffer.write(code);buffer.writeUInt32BE(length+8,4);
      return buffer;
    };
    for(const [code,width] of [['icp4',16],['icp5',32],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]]){
      const png=image.resize({width,height:width,quality:'best'}).toPNG();
      chunks.push(header(code,png.length),png);
      if(width===1024)fs.writeFileSync(path.join(root,'build/icon.png'),png);
    }
    const bundle=Buffer.concat(chunks);
    fs.writeFileSync(path.join(root,'build/icon.icns'),Buffer.concat([header('icns',bundle.length),bundle]));
  }finally{preview.destroy();}
};
