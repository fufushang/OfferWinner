'use strict';

// Run on an interactive Windows desktop with node tools/check-window-protection.cjs.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function checkAffinity(window, requireForeground = false) {
  const handle = window.getNativeWindowHandle();
  const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE());
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    '$ErrorActionPreference = "Stop"',
    "Add-Type -Namespace WindowProtection -Name Native -MemberDefinition '[DllImport(\"user32.dll\", SetLastError=true)] public static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);'",
    '[uint32]$affinity = 0',
    'if (-not [WindowProtection.Native]::GetWindowDisplayAffinity([IntPtr]' + hwnd + ', [ref]$affinity)) {',
    '  throw ("GetWindowDisplayAffinity failed: " + [Runtime.InteropServices.Marshal]::GetLastWin32Error())',
    '}',
    ...(requireForeground ? [
      'Add-Type -Namespace WindowProtection -Name HitTest -MemberDefinition @\'',
      '[StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }',
      '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);',
      '[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long point);',
      '[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);',
      "'@",
      '$rect = New-Object WindowProtection.HitTest+Rect',
      '$hwnd = [IntPtr]' + hwnd,
      'if (![WindowProtection.HitTest]::GetWindowRect($hwnd, [ref]$rect)) { throw "No fixture bounds" }',
      '$x = [int64](($rect.left + $rect.right) / 2)',
      '$y = [int64](($rect.top + $rect.bottom) / 2)',
      '$hit = [WindowProtection.HitTest]::WindowFromPoint(($y -shl 32) -bor ($x -band 4294967295L))',
      'if ([WindowProtection.HitTest]::GetAncestor($hit, 2) -ne $hwnd) { throw "Foreground fixture is covered" }',
    ] : []),
    '[Console]::Write($affinity)',
  ].join('\n');
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  return Number(execFileSync('powershell.exe', args, { encoding: 'utf8', windowsHide: true }).trim());
}

async function verify(window, { BrowserWindow, desktopCapturer, screen }) {
  const excludeFromCapture = 0x11;
  assert.ok(window.isVisible());
  assert.equal(checkAffinity(window), excludeFromCapture, 'Affinity after first show');

  const backingColor = '#25b241';
  const foregroundColor = '#ed29aa';
  const backing = new BrowserWindow({
    ...window.getBounds(), show: false, frame: false, focusable: false, alwaysOnTop: true, backgroundColor: backingColor,
  });
  try {
    await window.webContents.executeJavaScript("setView('compact')");
    assert.equal(checkAffinity(window), excludeFromCapture, 'Affinity after switching to the compact toolbar');
    await window.webContents.executeJavaScript("setView('expanded')");
    assert.equal(checkAffinity(window), excludeFromCapture, 'Affinity after expanding the workspace');
    const bounds = window.getBounds();
    const display = screen.getDisplayMatching(bounds);
    backing.setBounds(bounds);
    await backing.loadURL('data:text/html,' + encodeURIComponent('<style>html { background: ' + backingColor + '; }</style>'));
    backing.showInactive();
    // Apply the new monitor's scale and keep the real app above the test surface.
    backing.setBounds(bounds);
    window.setAlwaysOnTop(false);
    await window.webContents.executeJavaScript("setView('expanded')");
    window.focus();
    await window.webContents.insertCSS('html::after { content: ""; position: fixed; z-index: 100000; inset: 0; background: ' + foregroundColor + '; }');
    // Inserting CSS completes before Chromium submits the first painted frame.
    await new Promise(resolve => setTimeout(resolve, 250));
    const localPixel = await window.webContents.capturePage({ x: Math.floor(bounds.width / 2), y: Math.floor(bounds.height / 2), width: 1, height: 1 });
    assertPixel(localPixel, foregroundColor, 'The app rendered the foreground fixture');

    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    async function checkScreen(label) {
      assert.equal(checkAffinity(window, true), excludeFromCapture, 'The protected app covers the test point');
      for (let i = 0; i < 8; i++) {
        const size = {
          width: Math.round(display.bounds.width * display.scaleFactor),
          height: Math.round(display.bounds.height * display.scaleFactor),
        };
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
        const capture = sources.find(source => source.display_id === String(display.id))?.thumbnail;
        assert.ok(capture && !capture.isEmpty(), 'Captured the display containing the fixtures');
        const { width, height } = capture.getSize();
        const x = Math.round((center.x - display.bounds.x) * width / display.bounds.width);
        const y = Math.round((center.y - display.bounds.y) * height / display.bounds.height);
        const pixel = capture.crop({ x, y, width: 1, height: 1 });
        if (matchesPixel(pixel, backingColor)) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail(label);
    }

    assert.ok(window.isVisible());
    await checkScreen('First capture should show the backing fixture through the protected window');
    await window.webContents.executeJavaScript('window.api.testVisibility()');
    assert.ok(window.isVisible());
    assert.equal(checkAffinity(window), excludeFromCapture, 'Affinity after hiding and showing the window');
    await checkScreen('Capture after showInactive should still exclude the app window');
  } finally {
    backing.destroy();
  }
}

function matchesPixel(image, color) {
  const [blue, green, red] = image.toBitmap();
  const expected = Buffer.from(color.slice(1), 'hex');
  return [red, green, blue].every((value, index) => Math.abs(value - expected[index]) <= 12);
}

function assertPixel(image, color, label) {
  assert.ok(matchesPixel(image, color), label);
}

function runInElectron() {
  const electron = require('electron');
  const { app } = electron;
  // Keep fixture colors deterministic across displays with different ICC profiles.
  app.commandLine.appendSwitch('force-color-profile', 'srgb');
  const profile = process.argv.at(-1);
  app.setPath('appData', profile);
  app.setPath('userData', profile);
  require('../src/main/interfaceLanguage').detectLanguage = async () => {};
  require('../src/main/windowsUpdate').checkAtStartup = async () => {};
  require('../src/main/accounts').accountClient = () => Object.assign(async () => null, {
    stopInterview: async () => {},
  });
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', () => {
      // Let the production startup listener show the window first.
      setImmediate(async () => {
        try {
          await verify(window, electron);
          console.log('PASS: Windows affinity and display capture after first show, resize and hide/show.');
          app.exit(0);
        } catch (error) {
          console.error(error.message);
          app.exit(1);
        }
      });
    });
  });
  require('../src/main/main');
}

if (require.main !== module && !(process.versions.electron && path.resolve(process.argv[1] || '.') === __filename)) {
  module.exports = { checkAffinity };
} else if (process.platform !== 'win32') {
  console.error('This check requires an interactive Windows desktop.');
  process.exitCode = 1;
} else if (process.versions.electron) {
  runInElectron();
} else {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-window-protection-'));
  const env = { ...process.env };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'INTERVIEW_SMOKE', 'INTERVIEW_SCREENSHOT', 'INTERVIEW_GIF']) delete env[name];
  try {
    const result = spawnSync(require('electron'), [__filename, profile], { env, stdio: 'inherit', timeout: 25000, windowsHide: true });
    if (result.error) console.error(result.error.message);
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
