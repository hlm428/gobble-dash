// Keyboard and pointer input. Held keys (or holding the touch DUCK button /
// swiping down) give a duck state; one-shot presses (jump, start, restart,
// pause, mute) are queued as bit flags and taken once by the loop, so a
// press between two frames is never lost and never counted twice. Pointer
// presses are tracked separately via takeClick() so clicking a HUD/menu
// button never leaks a jump into gameplay.

export const ACTION_JUMP = 1;
export const ACTION_CONFIRM = 2;
export const ACTION_PAUSE = 4;
export const ACTION_MUTE = 8;

const JUMP = new Set(['Space', 'ArrowUp', 'KeyW']);
const CONFIRM = new Set(['Enter']);
const DUCK = new Set(['ArrowDown', 'KeyS']);
const PAUSE = new Set(['KeyP', 'Escape']);
const MUTE = new Set(['KeyM']);
const RESTART = new Set(['KeyR']);

export function createInput(target) {
  let keyDucking = false;
  let pointerDucking = false;
  let swipeDucking = false;
  let activePointerId = null;
  let pointerStartY = 0;
  let actions = 0;
  /** The last pointer position, for button hover/click hit-testing. */
  let pointer = { x: -1, y: -1 };
  /**
   * The pending click (a pointerdown), as canvas pixels. A click is a
   * discrete event: it is set by pointerdown and consumed by takeClick.
   * pointerup does NOT clear it — a fast click's up event would otherwise
   * erase the down before the game loop reads it.
   */
  let click = null;

  window.addEventListener('keydown', (event) => {
    if (JUMP.has(event.code)) {
      if (!event.repeat) actions |= ACTION_JUMP;
    } else if (CONFIRM.has(event.code) || RESTART.has(event.code)) {
      if (!event.repeat) actions |= ACTION_CONFIRM;
    } else if (DUCK.has(event.code)) {
      keyDucking = true;
    } else if (PAUSE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_PAUSE;
    } else if (MUTE.has(event.code)) {
      if (!event.repeat) actions |= ACTION_MUTE;
    } else {
      return;
    }
    event.preventDefault();
  });
  window.addEventListener('keyup', (event) => {
    if (DUCK.has(event.code)) keyDucking = false;
  });
  // A key or pointer released while the tab is hidden never sends keyup/pointerup.
  window.addEventListener('blur', () => {
    keyDucking = false;
    pointerDucking = false;
    swipeDucking = false;
    activePointerId = null;
  });

  function readPointer(event) {
    const rect = target.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer = {
      x: (event.clientX - rect.left) * (target.width / rect.width),
      y: (event.clientY - rect.top) * (target.height / rect.height),
    };
  }

  // Listen on window so tapping the letterbox sky area on a tall phone still registers.
  window.addEventListener('pointermove', (event) => {
    readPointer(event);
    if (activePointerId !== null && event.pointerId === activePointerId) {
      if (pointer.y - pointerStartY >= 28) swipeDucking = true;
    }
  });
  window.addEventListener('pointerdown', (event) => {
    readPointer(event);
    activePointerId = event.pointerId;
    pointerStartY = pointer.y;
    swipeDucking = false;
    click = { x: pointer.x, y: pointer.y };
  });
  function releasePointer(event) {
    if (activePointerId === event.pointerId) {
      activePointerId = null;
      pointerDucking = false;
      swipeDucking = false;
    }
  }
  window.addEventListener('pointerup', releasePointer);
  window.addEventListener('pointercancel', releasePointer);

  return {
    /** True while a duck key, touch DUCK button, or downward swipe is held. */
    isDucking() {
      return keyDucking || pointerDucking || swipeDucking;
    },
    /** Called by main.js when a pointerdown lands on the on-screen DUCK button. */
    setPointerDucking(value) {
      pointerDucking = Boolean(value);
    },
    /** The one-shot keyboard presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
    /** The last pointer position in canvas coordinates. */
    pointerPosition() {
      return pointer;
    },
    /** The pending click's position, or null; consumes it. */
    takeClick() {
      const taken = click;
      click = null;
      return taken;
    },
  };
}
