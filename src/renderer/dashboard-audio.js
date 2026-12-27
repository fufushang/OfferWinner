'use strict';

function renderDashboardAudio() {
  stopDeviceCheck();
  const controls = el('div', '', 'audio-settings');
  const session = el('div', '', 'audio-session');
  const status = el('p', uiText('Loading audio inputs…'));
  status.setAttribute('role', 'status');
  const toggle = button(uiText('Resume audio'), () => update(listening ? 'pause' : 'resume'));
  toggle.id = 'dashboardListenControl';
  toggle.hidden = true;
  session.append(status, toggle);
  controls.append(session);

  function inputField(text, testLabel, action) {
    const group = el('section', '', 'audio-input-card');
    const label = el('label', uiText(text));
    const select = el('select');
    select.id = 'dashboardAudio-' + action;
    select.onchange = () => update(action, select.value);
    label.append(select);
    const test = el('button', uiText(testLabel));
    test.id='dashboardTest-'+action;
    test.type = 'button';
    const retry = button(uiText('Reconnect'), () => update('retry-' + action));
    retry.type = 'button';
    retry.hidden = true;
    retry.setAttribute('aria-label', action === 'system' ? 'Reconnect system audio' : 'Reconnect microphone');
    const actions = el('div', '', 'audio-input-actions');
    actions.append(test, retry);
    const result = el('p');
    result.setAttribute('role', 'status');
    bindSoundCheck(test, result, action === 'system', select);
    group.append(label, actions, result);
    controls.append(group);
    return { select, test, retry };
  }

  const microphone = inputField('Your microphone', 'Test microphone', 'microphone');
  const system = inputField('Interviewer audio', 'Test system audio', 'system');
  let listening = false;
  let updating = false;
  let ready = false;

  async function update(action, value) {
    if (updating) return;
    stopDeviceCheck();
    updating = true;
    updateDisabled();
    try {
      const audio = await window.dashboardAccount.audio(action, value);
      if (!controls.isConnected) return;
      for (const [field, inputs, selected] of [
        [microphone, audio.microphones, audio.microphone], [system, audio.systemInputs, audio.system],
      ]) {
        field.select.replaceChildren(...inputs.map(input => new Option(input.text, input.value)));
        field.select.value = selected;
        field.retry.hidden = !audio.listening;
      }
      listening = audio.listening;
      toggle.hidden = !audio.hasAudioSession;
      toggle.textContent = uiText(listening ? 'Pause audio' : 'Resume audio');
      const inputChanged = action === 'microphone' || action === 'system';
      status.textContent = listening && inputChanged ? uiText('Reconnect this input to use the selected device.') :
        audio.hasAudioSession ? audio.status : '';
      ready = true;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      updating = false;
      updateDisabled();
    }
  }

  function updateDisabled() {
    toggle.disabled = updating || !ready;
    for (const { select, test, retry } of [microphone, system]) {
      select.disabled = test.disabled = updating || !ready || select.options.length === 0;
      retry.disabled = updating || !ready;
    }
  }

  detail.append(el('h1', uiText('Audio & devices')), controls);
  update('load');
}
