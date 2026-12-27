'use strict';
// Render a deployment outside the repository. Never put the private input JSON in the deployment.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const inside = (base, file) => {
  const rel = path.relative(base, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
};

function customize(text, config) {
  if (!/^[a-z0-9.-]+$/i.test(config.legacy) ||
      !/^https:\/\/discord\.gg\/[\w-]+$/.test(config.community) ||
      ![config.english, config.chinese].every(v => /^[\w.+-]+@[\w.-]+$/.test(v)) ||
      ![config.contact, config.recipient].every(v => typeof v === 'string' && /^[\p{L}\p{N} ()*_.-]{1,80}$/u.test(v))) {
    throw Error('Invalid deployment fields');
  }
  for (const [name,value] of config.verification) {
    if (!['baidu-site-verification','bytedance-verification-code'].includes(name) || !/^[\w.-]+$/.test(value)) throw Error('Invalid ownership field');
    const marker = name.startsWith('baidu') ? 'OW_BAIDU_EXAMPLE' : 'OW_TOUTIAO_EXAMPLE';
    text = text.replace('<!-- '+marker+' -->','<meta name="'+name+'" content="'+value+'" />');
  }
  return text.replaceAll('legacy-api.example.invalid',config.legacy)
    .replaceAll('support-cn@example.invalid',config.chinese)
    .replaceAll('support-en@example.invalid',config.english)
    .replaceAll('https://discord.com/',config.community)
    .replaceAll('本站指定收款人',config.recipient).replaceAll('本站客服',config.contact);
}

function build(source, target) {
  const folder=fs.realpathSync(source);
  const dest=path.join(fs.realpathSync(path.dirname(path.resolve(target))),path.basename(target));
  if (inside(root, folder)||inside(root, dest)||inside(dest,folder)||fs.existsSync(dest)) throw Error('Use an unused output path outside the checkout');
  const config=JSON.parse(fs.readFileSync(path.join(folder,'site.json'),'utf8'));
  customize('',config);
  const files=require('node:child_process').execFileSync('git',['ls-files','-z','website','deploy','src/renderer','src/shared','assets/youtube'],{cwd:root}).toString().split('\0').filter(Boolean);
  if(!files.includes('website/index.html')) throw Error('Missing website checkout');
  fs.mkdirSync(dest,{mode:0o700});
  for(const file of files){
    const to=path.join(dest,file);
    const from=path.join(/^website\/wechat-(?:contact|payment)\.png$/.test(file)?folder:root,
      /^website\/wechat-(?:contact|payment)\.png$/.test(file)?path.basename(file):file);
    if(!fs.lstatSync(from).isFile())throw Error('Expected a regular file');
    fs.mkdirSync(path.dirname(to),{recursive:true});
    if(file.startsWith('deploy/') || /^website\/.*\.(?:html|js)$/.test(file)){
      fs.writeFileSync(to,customize(fs.readFileSync(from,'utf8'),config));
    }else fs.copyFileSync(from,to);
  }
}
module.exports={customize,build};
if(require.main===module)build(...process.argv.slice(2));
