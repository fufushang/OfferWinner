'use strict';
/* global closePhoneTools, webDashboard, location */
const websiteSections = [
  ['home','⌂','Home'], ['interviews','◫','Practice library'], ['versions','◴','Previous versions'],
  ['affiliate','↗','Earn money'], ['pricing','▤','Billing'], ['changelog','♧','Changelog'], ['profile','♙','Profile']
];
const desktopSections = [
  ['home','⌂','Home'], ['preparations','▧','Interview preparation'], ['materials','▤','My materials'], ['sessions','◷','Sessions'],
  ['audio-devices','♪','Audio & devices'], ['phone-tools','⚙','Tools · My voice profile'], ['language','◎','Language'],
  ['affiliate','↗','Earn money'], ['shortcuts','⌨','Shortcuts'], ['rename','✎','Rename Application'],
];
const sections = webDashboard ? websiteSections : desktopSections;
const routes = webDashboard ? websiteSections : [...desktopSections, ...websiteSections];
let visitor = 'Guest', visitorEmail = '';
const nav = document.querySelector('nav');
for (const [key,icon,title] of sections) {
  const link = document.createElement('a');
  const symbol = document.createElement('span');
  symbol.setAttribute('aria-hidden','true');
  symbol.textContent = icon;
  link.href = '#' + key;
  const caption = document.createElement('span');
  caption.className = 'nav-title';
  bindInterfaceText(caption, title);
  link.append(symbol, caption);
  nav.append(link);
}
if (!webDashboard) {
  const menu = document.querySelector('.account-disclosure');
  const trigger = menu.querySelector('summary');
  menu.querySelector('a').onclick = () => { menu.open = false; };
  document.querySelector('#dashboardLogout').onclick = async () => {
    menu.open = false;
    try { await window.dashboardAccount.logout(); }
    catch (error) { modal(el('p', error.message)); }
  };
  document.querySelector('#dashboardQuit').onclick = () => {
    menu.open = false;
    window.dashboardAccount.quit();
  };
  document.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      trigger.focus();
    }
  });
  const tutorial=button('',async()=>{
    tutorial.disabled=true;
    try {
      if (!await window.dashboardAccount.startTutorial()) {
        modal(el('p',uiText('End the current session before starting the menu tutorial.')));
      }
    } catch(error) {
      modal(el('p',uiText(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,''))));
    } finally { tutorial.disabled=false; }
  });
  tutorial.id='dashboardTutorial';
  bindInterfaceText(tutorial,'Start Tutorial');
  nav.append(tutorial);
}
function route() {
  if (!webDashboard) closePhoneTools?.();
  const aliases = webDashboard ? { '#profile/billing': '#pricing' } :
    { '#profile/billing': '#pricing', '#profile/preferences': '#language' };
  const fragment = aliases[location.hash] || location.hash.split('/')[0];
  const [key] = routes.find(([id]) => '#' + id === fragment) || sections[0];
  document.querySelector('#journalSettings').hidden=webDashboard || key!=='sessions';
  if (!webDashboard && key !== 'audio-devices') stopDeviceCheck();
  for (const a of [...nav.querySelectorAll('a'), document.querySelector('.dashboard-account')]) {
    if (a.hash === '#' + key || (key === 'profile' && a.matches('.dashboard-account'))) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  document.querySelector('#home').hidden = key !== 'home';
  document.querySelector('#detail').hidden = key === 'home';
  if (key !== 'home') renderPage(key);
  document.querySelector('main').scrollTop = 0;
}

let dashboardShortcutConflicts = [];
function renderDashboardShortcutConflicts(actions) {
  dashboardShortcutConflicts = actions;
  for (const warning of document.querySelectorAll('[data-shortcut-warning]')) {
    warning.hidden = !actions.includes(warning.dataset.shortcutWarning);
  }
  const capture = actions.includes('capture');
  const solve = actions.includes('solve');
  const warning = document.querySelector('#writtenShortcutWarning');
  warning.hidden = !capture && !solve;
  if (capture || solve) {
    warning.textContent = uiText(capture && solve ? 'Capture and answer shortcuts unavailable · Edit' :
      capture ? 'Capture shortcut unavailable · Edit' : 'Answer shortcut unavailable · Edit');
    warning.hash = '#shortcuts/' + (capture ? 'capture' : 'solve');
  }
}

async function loadHomeShortcuts() {
  const status = document.querySelector('#homeShortcutsStatus');
  try {
    const info = await window.dashboardAccount.preferences();
    const entries = document.querySelectorAll('[data-home-shortcut],[data-written-shortcut]');
    function render(shortcuts) {
      const bindings = {...info.schema.shortcuts, ...shortcuts};
      for (const entry of entries) {
        const action = entry.dataset.homeShortcut || entry.dataset.writtenShortcut;
        const keys = formatDashboardShortcut(bindings[action], info.platform).split('+');
        entry.replaceChildren(...keys.map(key => el('kbd', key)));
      }
    }
    render(info.values.shortcuts);
    document.querySelector('#writtenShortcutFlow').hidden = false;
    window.dashboardAccount.onShortcutsChanged(render);
    window.dashboardAccount.onShortcutConflicts(renderDashboardShortcutConflicts);
    renderDashboardShortcutConflicts(info.conflicts);
  } catch {
    status.hidden = false;
    status.textContent = uiText('Could not load the current shortcuts.');
  }
}

async function startDashboard() {
  if (window.dashboardAccount.identity) {
    const user = await window.dashboardAccount.identity();
    visitorEmail = user.email;
    visitor = visitorEmail.split('@')[0];
  } else {
    visitorEmail = pageParams.get('email') || '';
    visitor = pageParams.get('name') || 'Guest';
  }
  document.querySelector('#name').textContent = visitor;
  if (!webDashboard) {
    window.dashboardAccount.onReturnHome(() => {
      document.querySelector('#preview').close();
      document.querySelector('.account-disclosure').open = false;
      document.querySelector('#workspaceStatus').hidden = true;
      if (location.hash === '#home') route();
      else location.replace('#home');
    });
    document.querySelector('#homeUpgrade').onclick = () => window.dashboardAccount.openPricing()
      .catch(() => modal(el('p', uiText('Could not open the pricing page.'))));
    const accountEmail = document.querySelector('#dashboardEmail');
    accountEmail.textContent = accountEmail.title = visitorEmail || visitor;
    document.querySelector('#dashboardAccountInitial').textContent = visitor[0].toUpperCase();
    setDashboardDisplayName(await window.dashboardAccount.displayName());
    loadHomeShortcuts();
    window.dashboardAccount.onInterfaceLanguage(language => {
      applyInterfaceLanguage(language);
      renderDashboardShortcutConflicts(dashboardShortcutConflicts);
      route();
    });
  }
  if (visitorEmail && typeof window.dashboardAccount.openWorkspace === 'function') {
    const entries = document.querySelector('#workspaceEntries');
    const buttons = entries.querySelectorAll('button[data-workspace]');
    const audioMode = document.getElementById('interviewAudioMode');
    const status = document.querySelector('#workspaceStatus');
    entries.hidden = false;
    for (const button of buttons) {
      button.onclick = async () => {
        status.hidden = true;
        const mode = button.dataset.workspace === 'interview' ? audioMode.value : button.dataset.workspace;
        if (mode === 'interview-phone') { location.hash = 'phone-tools/prepare'; return; }
        audioMode.disabled = true;
        for (const entry of buttons) entry.disabled = true;
        button.setAttribute('aria-busy', 'true');
        try {
          if (await window.dashboardAccount.openWorkspace(mode) === false) {
            throw new Error(uiText('Could not open the practice workspace.'));
          }
        } catch (error) {
          status.textContent = error.message.includes('Account service unavailable.')
            ? uiText('Could not connect to the account service. Check your connection and try again.')
            : error.message.replace(/^(?:Error invoking remote method '[^']+': Error: )+/, '');
          status.hidden = false;
        } finally {
          audioMode.disabled = false;
          for (const entry of buttons) entry.disabled = false;
          button.removeAttribute('aria-busy');
        }
      };
    }
  }
  window.addEventListener('hashchange',route);
  route();
}
startDashboard().catch(error => { document.querySelector('main').textContent = error.message; });
