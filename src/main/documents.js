'use strict';
const {readFile}=require('node:fs/promises');
const {extname}=require('node:path');

async function parseFile(file,language='zh-CN'){
  const kind=extname(file).slice(1).toUpperCase();
  if(kind!=='DOCX' && kind!=='PDF')return readFile(file,'utf8');
  try{
    if(kind==='DOCX'){
      const word=await require('mammoth').extractRawText({path:file});
      return word.value??'';
    }
    const pdf=await require('pdf-parse')(await readFile(file));
    return pdf.text??'';
  }catch(error){
    const reason=language==='en'?'Could not read '+kind+': ':'解析 '+kind+' 失败：';
    throw Error(reason+error.message);
  }
}

function chunkText(input,maxLen=900,overlap=150){
  const width=Math.max(1,Math.floor(maxLen));
  const shared=Math.min(width-1,Math.max(0,Math.floor(overlap)));
  const result=[];
  let pending='';
  for(const raw of input.replaceAll('\r\n','\n').split(/\n{2,}/)){
    const paragraph=raw.trim();
    if(!paragraph)continue;
    if(pending && pending.length+2+paragraph.length>width){
      result.push(pending);
      const keep=Math.min(shared,width-paragraph.length-2);
      pending=keep>0?pending.slice(-keep):'';
    }
    if(paragraph.length<=width){
      pending=pending?pending+'\n\n'+paragraph:paragraph;
      continue;
    }
    let offset=0;
    while(offset<paragraph.length){
      result.push(paragraph.substring(offset,offset+width).trim());
      if(offset+width>=paragraph.length)break;
      offset+=width-shared;
    }
  }
  if(pending)result.push(pending);
  return result.filter(Boolean);
}
module.exports={chunkText,parseFile};
