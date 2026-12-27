'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createServer} = require('node:http');
const {createHash} = require('node:crypto');
const {accountOrigin} = require('../src/main/accounts');
const {interfaceLanguage} = require('../src/main/interfaceLanguage');
const {updateDialogs, releaseInfo, newer, download, installDirectory, checkAtStartup, visibleUpdateWindow} = require('../src/main/windowsUpdate');
const updateSettings = require('../src/shared/beta.json');

test('Windows installer retargets both existing launchers and preserves unrelated links', {skip:process.platform !== 'win32'}, async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'launcher-test-'));
  const script = `
    $ErrorActionPreference='Stop'
    $base=$env:LAUNCHER_TEST_DIR
    $first=Join-Path $base 'versions/1.0.0-aaaaaaaaaaaa'
    $second=Join-Path $base 'versions/1.0.1-bbbbbbbbbbbb'
    $folders=@((Join-Path $base 'desktop'),(Join-Path $base 'programs'))
    New-Item -Type Directory -Path (@($first,$second)+$folders) | Out-Null
    $before=Join-Path $first 'Interview Assistant.exe'
    $after=Join-Path $second 'Interview Assistant.exe'
    New-Item -Type File -Path $before,$after | Out-Null
    . ./tools/Install-Windows.ps1 -InstallDir $base -RepairFor $after
    foreach($folder in $folders) {
      $l=$shell.CreateShortcut((Join-Path $folder 'Real Time Interview Copilot.lnk'))
      $l.TargetPath=$before; $l.Arguments='--example'; $l.Save()
      $l=$shell.CreateShortcut((Join-Path $folder 'Interview Assistant.lnk'))
      $l.TargetPath=$env:ComSpec; $l.Save()
    }
    Update-UserLaunchers $second $folders
    foreach($folder in $folders) {
      $l=$shell.CreateShortcut((Join-Path $folder 'Real Time Interview Copilot.lnk'))
      if($l.TargetPath -ne $after -or $l.Arguments -ne '--example' -or $l.WorkingDirectory -ne $second){throw 'Invalid launcher'}
      if($shell.CreateShortcut((Join-Path $folder 'Interview Assistant.lnk')).TargetPath -ne $env:ComSpec){throw 'Unrelated target changed'}
    }`;
  try {
    await require('node:util').promisify(require('node:child_process').execFile)('powershell.exe',
      ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],
      {windowsHide:true, env:{...process.env,LAUNCHER_TEST_DIR:temp}});
  } finally { await fs.rm(temp,{recursive:true,force:true}); }
});

test('portable shortcuts follow upgrades by product identity, including legacy first-run repair', {skip:process.platform !== 'win32'}, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-links-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  const installer = (await fs.readFile('tools/Install-Windows.ps1','utf8'))
    .replace("[Environment]::GetFolderPath('DesktopDirectory')", "(Join-Path $env:LAUNCHER_TEST_DIR 'Desktop')")
    .replace("[Environment]::GetFolderPath('Programs')", "(Join-Path $env:LAUNCHER_TEST_DIR 'Programs')");
  assert.doesNotMatch(installer, /GetFolderPath/);
  await fs.writeFile(path.join(temp,'install.ps1'),installer);
  const script = `
    $ErrorActionPreference='Stop'
    $base=$env:LAUNCHER_TEST_DIR
    $sh=New-Object -ComObject WScript.Shell
    function New-TestCopy($folder,$ver,$name='interview-copilot') {
      $path=Join-Path $base $folder
      New-Item -ItemType Directory -Path "$path/resources/app/src/main" -Force | Out-Null
      New-Item -ItemType File -Path "$path/Interview Assistant.exe","$path/resources/app/src/main/main.js" | Out-Null
      @{name=$name;version=$ver;main='src/main/main.js';build=@{appId='com.interview.copilot'}} | ConvertTo-Json | Set-Content "$path/resources/app/package.json"
      return "$path/Interview Assistant.exe".Replace('/','\\')
    }
    function New-TestLink($path,$location) {
      $l=$sh.CreateShortcut($path);$l.TargetPath=$location;$l.Arguments='--lang=zh-CN'
      $l.WorkingDirectory=Split-Path $location; $l.IconLocation=$location+',0';$l.Save()
    }
    $a=New-TestCopy 'Downloads/Unpacked old' '1.16.9'
    $b=New-TestCopy 'Downloads/Unpacked new' '1.16.10'
    $other=New-TestCopy 'Other' '1.16.1' 'another-product'
    $newer=New-TestCopy 'Future' '1.17.0'
    $installed=New-TestCopy 'App/versions/1.16.17-aaaaaaaaaaaa' '1.16.17'
    $appDir=Join-Path $base 'App'
    $dirs=@("$base/Desktop","$base/Programs")
    New-Item -ItemType Directory -Path $dirs | Out-Null
    foreach($d in $dirs){
      New-TestLink "$d/My Assistant.lnk" $a
      New-TestLink "$d/Real Time Interview Copilot.lnk" $a
      New-TestLink "$d/Other.lnk" $other
      New-TestLink "$d/Future.lnk" $newer
    }
    & "$base/install.ps1" -InstallDir $appDir -RepairFor $b
    if ($sh.CreateShortcut("$base/Desktop/My Assistant.lnk").TargetPath -ne $b) {throw 'portable to portable'}
    New-TestLink "$appDir/Interview Assistant.lnk" $installed
    New-Item -ItemType File -Path ((Split-Path $installed)+'/.launchers-updated') | Out-Null
    & "$base/install.ps1" -InstallDir $appDir -RepairFor $installed
    if (!(Test-Path ((Split-Path $installed)+'/.launchers-v2'))) {throw 'missing repair marker'}
    foreach($d in $dirs){
      foreach($name in 'My Assistant','Real Time Interview Copilot'){
        $l=$sh.CreateShortcut("$d/$name.lnk")
        if($l.TargetPath -ne $installed -or $l.WorkingDirectory -ne (Split-Path $installed) -or
          $l.Arguments -ne '--lang=zh-CN' -or !$l.IconLocation.StartsWith($installed+',')){throw 'bad portable upgrade'}
      }
      if ($sh.CreateShortcut("$d/Other.lnk").TargetPath -ne $other -or
          $sh.CreateShortcut("$d/Future.lnk").TargetPath -ne $newer){throw 'wrong product or version'}
    }`;
  await require('node:util').promisify(require('node:child_process').execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],
    {windowsHide:true, env:{...process.env,LAUNCHER_TEST_DIR:temp}});
});

test('unpublished Windows builds skip startup release checks', async t => {
  assert.equal(updateSettings.windowsStartupUpdates, false);
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Startup update check made a network request');
  });
  const dialog = { showMessageBox: t.mock.fn() };
  await checkAtStartup({ isPackaged: true, getVersion: () => '1.14.9' }, dialog, () => ({ isDestroyed: () => false }));
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(dialog.showMessageBox.mock.callCount(), 0);
});

test('published Windows builds prompt when a newer release is available', { skip: process.platform !== 'win32' }, async t => {
  const original = updateSettings.windowsStartupUpdates;
  updateSettings.windowsStartupUpdates = true;
  t.after(() => { updateSettings.windowsStartupUpdates = original; });
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ version: '1.14.10', sha256: '0'.repeat(64) }),
  }));
  const dialog = { showMessageBox: t.mock.fn(async () => ({ response: 1 })) };
  const win = { isDestroyed: () => false, focus: t.mock.fn() };
  await checkAtStartup({ isPackaged: true, getVersion: () => '1.14.9' }, dialog, () => win, ()=>'zh-CN');
  assert.equal(dialog.showMessageBox.mock.callCount(), 1);
  assert.equal(dialog.showMessageBox.mock.calls[0].arguments[0],win);
  assert.equal(win.focus.mock.callCount(),1);
  const options = dialog.showMessageBox.mock.calls[0].arguments[1];
  assert.equal(options.message, '是否更新到 OfferWinner 1.14.10？');
  assert.match(options.detail,/1\.14\.9/);
  assert.deepEqual(options.buttons, ['立即更新','稍后提醒']);
  assert.equal(options.cancelId,1);
});

test('startup update chooses the visible dashboard after account restoration and never uses its hidden workspace', { skip: process.platform !== 'win32' }, async t => {
  const original = updateSettings.windowsStartupUpdates;
  updateSettings.windowsStartupUpdates = true;
  t.after(() => { updateSettings.windowsStartupUpdates = original; });
  const window = (view, visible, ready) => ({workspaceView:view, updateWindowReady:ready,
    visible, isVisible(){return this.visible;}, isDestroyed:()=>false, isMinimized:()=>false,focus:t.mock.fn()});
  const workspace = window('welcome',true,false);
  const dashboard = window(undefined,false,false);
  assert.equal(visibleUpdateWindow(workspace,dashboard),null);
  workspace.updateWindowReady=true;
  assert.equal(visibleUpdateWindow(workspace,dashboard),workspace);
  workspace.workspaceView='dashboard';
  assert.equal(visibleUpdateWindow(workspace,dashboard),null);
  t.mock.method(globalThis, 'fetch', async () => {
    workspace.visible=false;
    dashboard.visible=true;
    return {ok:true,json:async()=>({version:'1.14.10',sha256:'0'.repeat(64)})};
  });
  const dialog = {showMessageBox:t.mock.fn(async()=>({response:1}))};
  await checkAtStartup({isPackaged:true,getVersion:()=> '1.14.9'},dialog,()=>visibleUpdateWindow(workspace,dashboard));
  assert.equal(dialog.showMessageBox.mock.calls[0].arguments[0],dashboard);
  assert.equal(dashboard.focus.mock.callCount(),1);
  assert.equal(workspace.focus.mock.callCount(),0);
});

test('startup compares numeric versions without reinstalling equal or earlier releases', () => {
  assert.ok(newer('1.10.0','1.9.9'));
  for (const value of ['1.9.9','1.0.0','1.09.10','bad']) assert.ok(!newer(value,'1.9.9'));
  assert.throws(()=>accountOrigin('http://beta.example.org'));
  assert.throws(()=>accountOrigin('https://beta.example.org/private'));
  const root = path.join('test','installed');
  assert.equal(installDirectory(path.join(root,'versions','1.4.0-012345abcdef','app.exe'),'local'),root);
});
test('release download validates archive bytes and rejects redirects and invalid manifests',async t=>{
  const content = Buffer.from('release-fixture');
  const hash = createHash('sha256').update(content).digest('hex');
  let manifest = {version:'1.5.0',sha256:hash}, redirect = false;
  const server = createServer((req,res)=>{
    if (req.url === '/release/windows-current') res.end(JSON.stringify(manifest));
    else if (redirect) { res.writeHead(302,{location:'/other'}); res.end(); }
    else res.end(content);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'release-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const release=await releaseInfo('1.4.0',origin);
  await download(release,path.join(root,'good'),origin);
  await assert.rejects(download({...release,sha256:'0'.repeat(64)},path.join(root,'bad'),origin),/checksum/);
  redirect=true;
  await assert.rejects(download(release,path.join(root,'redirect'),origin));
  manifest={version:'1.5.0',sha256:'invalid'};
  await assert.rejects(releaseInfo('1.4.0',origin),/manifest/);
});

test('streamed update progress tracks bytes and verification, even without a content length',async t=>{
  const content = Buffer.alloc(140000, 42);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'progress-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const release={version:'1.16.17',sha256:createHash('sha256').update(content).digest('hex'),bytes:content.length};
  const server=createServer((_req,res)=>{
    res.write(content.subarray(0,48000));
    setTimeout(()=>res.end(content.subarray(48000)),50);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const updates=[];
  await download(release,path.join(root,'package'),origin,event=>updates.push(event));
  assert.equal(updates[0].size,0);
  assert.ok(updates.some(item=>item.size>0 && item.size<content.length && item.speed>0));
  assert.equal(updates.at(-2).size,content.length);
  assert.ok(updates.every((item,i)=>item.total===content.length && (!i || item.size>=updates[i-1].size)));
  assert.equal(updates.at(-1).phase,'verify');
  await assert.rejects(download({...release,bytes:content.length+1},path.join(root,'short'),origin),/size mismatch/);
  await assert.rejects(download({...release,bytes:content.length-1},path.join(root,'large'),origin),/exceeds/);
  const unknown=[];
  await download({...release,bytes:undefined},path.join(root,'unknown'),origin,event=>unknown.push(event));
  assert.equal(unknown[0].total,0);
  assert.equal(unknown.at(-1).total,content.length);
});

test('account language overrides the first OS display language and regional format', () => {
  for (const locale of ['zh','zh-Hans-CN','zh-TW','zh_HK','ZH-SG','en-US','de-DE','ja-JP','fr-CA']) {
    const app = {getPreferredSystemLanguages:()=>[locale,'zh-CN'], getSystemLocale:()=> 'zh-CN'};
    assert.equal(interfaceLanguage(null,app),locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
    for (const saved of ['en','zh-CN']) assert.equal(interfaceLanguage(saved,app), saved);
  }
  assert.equal(interfaceLanguage(undefined,{getSystemLocale:()=> 'zh-CN'}),'zh-CN');
  assert.equal(interfaceLanguage('invalid',{}),'en');
});

test('localized Windows notices include versions, optional size, restart and safe defaults', () => {
  for (const lang of ['en','zh-CN']) {
    const {available,complete,failed} = updateDialogs({version:'1.16.25',bytes:125300000},'1.16.24',lang);
    for (const notice of [available,complete,failed]) {
      for (const text of [notice.title,notice.message,notice.detail,...notice.buttons].filter(Boolean)) {
        assert.equal(/\p{Script=Han}/u.test(text), lang==='zh-CN');
      }
    }
    assert.ok(available.detail.includes('125.3 MB') && available.detail.includes('1.16.24'));
    assert.ok(complete.message.includes('1.16.25'));
    assert.equal(complete.defaultId,1);
    assert.equal(available.cancelId,1);
    assert.ok(!updateDialogs({version:'1.16.25'},'1.16.24',lang).available.detail.includes('MB'));
  }
});

test('OfferWinner keeps legacy install roots and upgrades old launcher names', {skip:process.platform !== 'win32'}, async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-upgrade-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'Programs', 'Interview Assistant');
  const directory = path.join(root, 'versions', '1.16.40-aaaaaaaaaaaa');
  const exe = path.join(directory, 'OfferWinner.exe');
  assert.equal(installDirectory(exe, base), root);
  assert.equal(installDirectory(path.join(base, 'OfferWinner.exe'), base), path.join(base, 'Programs', 'OfferWinner'));
  const pkg = path.join(directory, 'resources', 'app');
  await fs.mkdir(path.join(pkg,'src','main'), {recursive:true});
  await fs.writeFile(path.join(pkg,'package.json'), JSON.stringify(require('../package.json')));
  for (const file of [exe, path.join(directory,'Interview Assistant.exe'), path.join(pkg,'src','main','main.js')]) {
    await fs.writeFile(file,'');
  }
  const installer = (await fs.readFile('tools/Install-Windows.ps1','utf8'))
    .replace("[Environment]::GetFolderPath('DesktopDirectory')", "(Join-Path $env:QA_ROOT 'Desktop')")
    .replace("[Environment]::GetFolderPath('Programs')", "(Join-Path $env:QA_ROOT 'Menu')");
  assert.doesNotMatch(installer, /GetFolderPath/);
  await fs.writeFile(path.join(base,'install.ps1'),installer);
  const script = `
    $ErrorActionPreference='Stop'
    $sh=New-Object -ComObject WScript.Shell
    $root=Join-Path $env:QA_ROOT 'Programs/Interview Assistant'
    $legacy=Join-Path (Split-Path $env:QA_EXE) 'Interview Assistant.exe'
    foreach($name in 'Desktop','Menu'){
      $dir=New-Item -Type Directory (Join-Path $env:QA_ROOT $name)
      $link=$sh.CreateShortcut((Join-Path $dir.FullName 'Real Time Interview Copilot.lnk'))
      $link.TargetPath=$legacy; $link.Arguments='--lang=en'; $link.Save()
    }
    $link=$sh.CreateShortcut((Join-Path $root 'Interview Assistant.lnk'))
    $link.TargetPath=$legacy; $link.Save()
    & "$env:QA_ROOT/install.ps1" -InstallDir $root -RepairFor $env:QA_EXE
    foreach($dir in $root,"$env:QA_ROOT/Desktop","$env:QA_ROOT/Menu"){
      $link=$sh.CreateShortcut((Join-Path $dir 'OfferWinner.lnk'))
      if($link.TargetPath -ne $env:QA_EXE){throw 'Failed to migrate launcher'}
      if($dir -ne $root -and $link.Arguments -ne '--lang=en'){throw 'Shortcut arguments lost'}
    }`;
  await require('node:util').promisify(require('node:child_process').execFile)('powershell.exe',
    ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],
    {windowsHide:true, env:{...process.env,QA_ROOT:base,QA_EXE:exe}});
});
