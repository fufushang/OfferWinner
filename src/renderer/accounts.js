'use strict';
let signedInAccount;
let googlePending = false;
let accountDisplayVersion = 0;

function displayGoogleOption() {
  $('googleAccount').hidden = !window.api.googleAccount || !$('recoverAccount').hidden || signedInAccount?.googleLinked === true;
  $('googleAccountLabel').textContent = uiText(signedInAccount ? 'Link Google account' : 'Continue with Google');
}

async function displayAccount(user) {
  const version = ++accountDisplayVersion;
  if (user?.email) {
    try { await restorePracticeRecording(user.email); }
    catch {
      if (version === accountDisplayVersion) toast(uiText('Could not restore the local recording. Open Sessions to try again.'), true);
    }
    if (version !== accountDisplayVersion) return;
  } else {
    cancelPracticeRestoration();
  }
  signedInAccount = user;
  $('accountForm').hidden = Boolean(user) || !$('recoverAccount').hidden;
  $('forgotPassword').hidden = Boolean(user) || !$('recoverAccount').hidden;
  $('logoutBtn').hidden = !user;
  renderAccountStatus(user);
  displayGoogleOption();
  window.dispatchEvent(new CustomEvent('account-state', { detail: user }));
}
function renderAccountStatus(user) {
  $('accountStatus').textContent = user ? uiText('Signed in as {email}', {email:user.email}) + (window.api.googleAccount && user.googleLinked ? ' · ' + uiText('Google linked') : '') : '';
  if (Number.isInteger(user?.access?.trialRemaining)) {
    $('accountStatus').textContent += ' · ' + globalThis.formatTrialTime(user.access.trialRemaining, document.documentElement.lang, user.access.hourPack);
  } else if (user?.access) {
    const labels = {
      active: 'Hosted access active',
      expired: 'Hosted access expired',
      inactive: 'Hosted access inactive',
    };
    const label = labels[user.access.status];
    if (label) $('accountStatus').textContent += ' · ' + uiText(label);
    if (user.access.expiresAt) $('accountStatus').textContent += ' · ' + globalThis.formatAccessTime(user.access.expiresAt, document.documentElement.lang);
  }
}
function renderAccountLanguage() {
  displayGoogleOption();
  if (signedInAccount) renderAccountStatus(signedInAccount);
  const input = !$('recoverAccount').hidden ? $('recoveryPassword') : $('accountPassword');
  input.oninput();
}
window.api.onPracticeLoginRequired(() => {
  displayAccount(null);
  if (!$('accountDialog').open) $('accountDialog').showModal();
});
async function canStartPractice() {
  try { return await window.api.practiceAccess(); }
  catch (error) { toast(error.message, true); return false; }
}
async function accountAction(action, credentials) {
  if (googlePending) return;
  const controls = $('accountDialog').querySelectorAll('button:not(#minimizeAccount)');
  controls.forEach(button => { button.disabled = true; });
  try {
    await displayAccount(await window.api.account(action, credentials));
    $('accountPassword').value = '';
  } catch (error) {
    $('accountStatus').textContent = uiText(error.message.replace(/^.*?Error: /, ''));
  } finally { controls.forEach(button => { button.disabled = false; }); }
}
function openAccountDialog() {
  $('accountDialog').showModal();
  return accountAction('account');
}
$('closeAccount').onclick = () => $('accountDialog').close();
$('webDashboard').onclick = () => window.api.webDashboard().catch(error=>{ $('accountStatus').textContent=error.message; });
$('logoutBtn').onclick = () => accountAction('logout');
$('googleAccount').onclick = async () => {
  if (googlePending || !window.api.googleAccount) return;
  googlePending = true;
  const controls = $('accountDialog').querySelectorAll('button:not(#cancelGoogleAccount):not(#closeAccount):not(#minimizeAccount)');
  controls.forEach(button => { button.disabled = true; });
  $('cancelGoogleAccount').hidden = false;
  $('accountStatus').textContent = uiText('Complete Google sign-in in your browser.');
  try {
    await displayAccount(await window.api.googleAccount(signedInAccount ? 'link' : 'login', signedInAccount ? '' : $('accountReferral').value.trim(), $('registrationMarket').value));
    $('accountPassword').value = '';
  } catch (error) {
    $('accountStatus').textContent = uiText(error.message.replace(/^.*?Error: /, ''));
  } finally {
    googlePending = false;
    $('cancelGoogleAccount').hidden = true;
    controls.forEach(button => { button.disabled = false; });
  }
};
function cancelGoogleAccount() {
  if (googlePending) window.api.googleAccount('cancel').catch(() => {});
}
$('cancelGoogleAccount').onclick = cancelGoogleAccount;
$('accountDialog').addEventListener('close', cancelGoogleAccount);
$('accountForm').onsubmit = event => {
  event.preventDefault();
  accountAction(event.submitter?.value || 'login', { email: $('accountEmail').value, password: $('accountPassword').value, referral:$('accountReferral').value.trim(), market:$('registrationMarket').value });
};
window.addEventListener('DOMContentLoaded', () => accountAction('account'), {once:true});
window.api.onAccountRefresh(() => accountAction('account'));

$('forgotPassword').onclick=()=>{
  $('recoveryEmail').value=$('accountEmail').value;
  $('recoverAccount').hidden=false;$('accountForm').hidden=$('forgotPassword').hidden=true;
  displayGoogleOption();
  $('accountStatus').textContent=$('passwordHint').textContent='';
};
$('backToLogin').onclick=()=>{
  $('recoverAccount').hidden=true;$('accountForm').hidden=$('forgotPassword').hidden=false;
  displayGoogleOption();
  $('recoveryCode').value=$('recoveryPassword').value=$('passwordHint').textContent='';
};
$('recoverAccount').onsubmit=async e=>{
  e.preventDefault();const button=e.submitter;button.disabled=true;
  try {
    const email=$('recoveryEmail').value, confirm=button.value==='confirm';
    const result=await window.api.account(confirm?'reset-password':'request-reset',confirm?{email,code:$('recoveryCode').value.trim(),newPassword:$('recoveryPassword').value}:{email});
    if(confirm){$('backToLogin').click();$('accountEmail').value=email;$('accountPassword').value='';}
    $('accountStatus').textContent=result.message;
  } catch(error){$('accountStatus').textContent=error.message;}
  finally {button.disabled=false;}
};
for(const id of ['accountPassword','recoveryPassword']) $(id).oninput=()=>{
  const p=$(id).value; $('passwordHint').textContent=!p?'':uiText(p.length<10?'Use at least 10 characters.':p.length>=16?'Long password':'Consider a longer passphrase.');
};
