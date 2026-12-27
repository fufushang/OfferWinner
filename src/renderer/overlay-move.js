'use strict';

(() => {
  // Keep selectable content and interactive controls out of the hover targets.
  const surfaces = '#commandBar, .workspace-header, .worksheet-header';
  const backgrounds = '#livePanel, #workspaceBody, #chatPage, #transcriptPage, #codingDialog';
  const controls = 'button, input, textarea, select, label, a, [contenteditable], [role="button"]';
  let dwell, following, dragId;

  function clearDwell() {
    if (dwell) clearTimeout(dwell.timer);
    dwell = undefined;
  }

  function cancel() {
    clearDwell();
    if (following) window.api.followPointer(false);
    following = dragId = undefined;
    document.body.classList.remove('following-pointer');
  }

  async function follow(mode = true) {
    dwell = undefined;
    const run = {};
    following = run;
    document.body.classList.add('following-pointer');
    try {
      await window.api.followPointer(mode);
    } finally {
      if (following === run) {
        following = dragId = undefined;
        document.body.classList.remove('following-pointer');
      }
    }
  }

  document.addEventListener('pointermove', event => {
    if (following) return;
    const { target, screenX, screenY, buttons, pointerType } = event;
    // Electron can leave the pointer type blank for mouse input.
    if ((pointerType && pointerType !== 'mouse') || buttons || target.closest(controls) ||
        (!target.closest(surfaces) && !target.matches(backgrounds))) {
      clearDwell();
      return;
    }
    if (dwell && Math.hypot(screenX - dwell.x, screenY - dwell.y) <= 3) return;
    clearDwell();
    dwell = { x: screenX, y: screenY, timer: setTimeout(follow, 500) };
  });
  document.addEventListener('pointerout', clearDwell);
  document.addEventListener('pointerdown', event => {
    cancel();
    if (event.button !== 0 || (event.pointerType && event.pointerType !== 'mouse') ||
        !event.target.closest('#commandBar') || event.target.closest(controls)) return;
    event.target.setPointerCapture(event.pointerId);
    dragId = event.pointerId;
    follow('drag');
  }, true);
  for (const event of ['pointerup', 'lostpointercapture']) {
    document.addEventListener(event, e => {
      if (dragId === e.pointerId) cancel();
    }, true);
  }
  for (const event of ['pointercancel', 'wheel', 'keydown', 'visibilitychange']) {
    document.addEventListener(event, cancel, { capture: true, passive: true });
  }
  window.addEventListener('blur', cancel);
})();
