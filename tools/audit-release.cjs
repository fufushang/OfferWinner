'use strict';
// Examine index blobs, not local files. Findings intentionally omit the matched values.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const git=(...args)=>execFileSync('git',args,{cwd:path.resolve(__dirname,'..'),maxBuffer:64*1024*1024});
const sensitive=/(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|Local State|Cookies|Login Data|access\.json|settings(?:\.local)?\.json|knowledge\.json|test-gateway\.bin|site\.json|desktop\.json|materials-backup-.*|.*\.(?:p12|pfx|pem|key|token|sqlite\w*|db|har|dmp|bundle|log|env|kdbx|jks|private\.json))$|(?:^|\/)(?:profiles|test-mailbox|private|secrets|\.ssh|evidence|node_modules|dist|recordings|backups)\//i;
const rules=[
  ['private key',/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/],
  ['provider credential',/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{28,}|AIza[\w-]{35}|pdl_(?:live|sdbx)_apikey_[\w-]{25,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{45,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[\w-]{16,})/],
  ['authenticated URL',/\b(?:https?|postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^\s/@:'"]+:[^\s/@'"]+@/i],
  ['embedded authorization',/\bBearer\s+[a-zA-Z0-9_.-]{32,}/],
  ['deployment address',/https?:\/\/(?!127\.|0\.0\.0\.0|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)(?:\d{1,3}\.){3}\d{1,3}\b/],
  ['live website verification',/<meta name="(?:baidu-site-verification|bytedance-verification-code)" content="[\w.-]{10,}"/i]
];
function inspect(name,body){
  if(name!=='.env.example'&&sensitive.test(name))return ['private filename'];
  if(body.includes(0))return [];
  let content=body.toString('utf8');
  // Only exempt the literal invalid-input cases, never a whole test directory.
  if(name==='backend/test_beta.py')content=content.replace('https://'+'account:secret@checkout.example/buy','');
  if(name==='tools/test_public_windows_package.py')content=content.replace('https://'+'user:secret@example.com','').replace('https://'+'192.168.1.10','');
  return rules.filter(([,pattern])=>pattern.test(content)).map(([label])=>label);
}
function run(){
  const records=git('ls-files','--stage','-z').toString().split('\0').filter(Boolean);
  if(!records.length)throw Error('No staged files');
  const ids=records.map(line=>line.split(' ')[1]);
  const data=execFileSync('git',['cat-file','--batch'],{cwd:path.resolve(__dirname,'..'),input:ids.join('\n')+'\n',maxBuffer:512*1024*1024});
  let cursor=0,failed=false;
  for(const row of records){
    const file=row.slice(row.indexOf('\t')+1);
    const end=data.indexOf(10,cursor);
    const size=Number(data.subarray(cursor,end).toString().split(' ')[2]);
    if(end<0||!Number.isSafeInteger(size))throw Error('Incomplete Git object stream');
    const issues=inspect(file,data.subarray(end+1,end+1+size));
    if(!row.startsWith('100'))issues.push('non-regular file');
    cursor=end+size+2;
    if(issues.length){failed=true;console.error(file,issues.join(', '));}
  }
  console.log('Checked '+records.length+' indexed files');
  if(failed)process.exitCode=1;
}
module.exports={inspect};
if(require.main===module)run();
