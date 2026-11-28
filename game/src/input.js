// Keyboard and mouse, read once a frame. The pointer locks on the canvas so the mouse turns the
// swimmer's head; the clicks queue up for the run to spend on digging and placing, and the hotbar
// keys pick a block. A plain drag turns the view too, for a browser that will not lock the pointer.
import { HOTBAR_KEYS } from './config.js';

export function createInput(canvas) {
  const keys = new Set();
  const queued = new Set();
  const look = { x: 0, y: 0 };
  const clicks = { dig: false, place: false };
  const pointer = { left: false, right: false };
  let slot = 0;
  let wheel = 0;
  let drag = null;
  let locked = false;
  let onLockChange = null;

  const KEY_ACTION = {
    KeyE: 'interact',
    KeyM: 'mute',
    KeyR: 'restart',
    KeyP: 'pause',
    Escape: 'pause',
    Tab: 'hint',
  };

  function down(event) {
    const code = event.code;
    if (code === 'Tab' || code === 'Space' || code.startsWith('Arrow')) event.preventDefault();
    keys.add(code);
    const action = KEY_ACTION[code];
    if (action && !event.repeat) queued.add(action);
    const slotIndex = HOTBAR_KEYS.indexOf(event.key);
    if (slotIndex >= 0) slot = slotIndex;
  }

  function up(event) {
    keys.delete(event.code);
  }

  function mouseDown(event) {
    if (!locked && event.target === canvas && event.button === 0) {
      lock();
      return;
    }
    if (event.button === 0) clicks.dig = true;
    if (event.button === 2) clicks.place = true;
    if (event.button === 0) pointer.left = true;
    if (event.button === 2) pointer.right = true;
  }

  function mouseUp(event) {
    if (event.button === 0) pointer.left = false;
    if (event.button === 2) pointer.right = false;
  }

  function move(event) {
    if (locked) {
      look.x += event.movementX;
      look.y += event.movementY;
      return;
    }
    if (drag !== null) {
      look.x += event.clientX - drag.x;
      look.y += event.clientY - drag.y;
      drag = { x: event.clientX, y: event.clientY };
    }
  }

  function lock() {
    if (canvas.requestPointerLock) {
      const request = canvas.requestPointerLock();
      if (request && typeof request.catch === 'function') request.catch(() => {});
    }
  }

  function unlock() {
    if (document.pointerLockElement === canvas && document.exitPointerLock) document.exitPointerLock();
  }

  function startDrag(event) {
    if (locked) return;
    drag = { x: event.clientX, y: event.clientY };
  }

  function endDrag() {
    drag = null;
  }

  function onLock() {
    locked = document.pointerLockElement === canvas;
    if (onLockChange) onLockChange(locked);
  }

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', () => keys.clear());
  canvas.addEventListener('mousedown', (event) => {
    startDrag(event);
    mouseDown(event);
  });
  window.addEventListener('mouseup', (event) => {
    mouseUp(event);
    endDrag();
  });
  window.addEventListener('mousemove', move);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    wheel += Math.sign(event.deltaY);
  }, { passive: false });
  document.addEventListener('pointerlockchange', onLock);

  const held = (...codes) => codes.some((code) => keys.has(code));

  return {
    /** Consume the look this frame, in pixels. */
    takeLook() {
      const out = { x: look.x, y: look.y };
      look.x = 0;
      look.y = 0;
      return out;
    },
    /** Consume this frame's clicks. */
    takeClicks() {
      const out = { dig: clicks.dig, place: clicks.place };
      clicks.dig = false;
      clicks.place = false;
      return out;
    },
    /** Consume one-shot actions (interact, mute, restart, pause). */
    takeActions() {
      const out = new Set(queued);
      queued.clear();
      return out;
    },
    /** Consume the wheel, returning -1, 0 or 1 in hotbar steps. */
    takeWheel() {
      const out = Math.sign(wheel);
      wheel = 0;
      return out;
    },
    get slot() {
      return slot;
    },
    set slot(value) {
      slot = value;
    },
    /** The swimmer's wish, in the frame of its yaw. */
    wish() {
      return {
        forward: (held('KeyW', 'ArrowUp') ? 1 : 0) - (held('KeyS', 'ArrowDown') ? 1 : 0),
        strafe: (held('KeyD', 'ArrowRight') ? 1 : 0) - (held('KeyA', 'ArrowLeft') ? 1 : 0),
        up: (held('Space') ? 1 : 0) - (held('ShiftLeft', 'ShiftRight') ? 1 : 0),
      };
    },
    get locked() {
      return locked;
    },
    get digHeld() {
      return pointer.left;
    },
    lock,
    unlock,
    set onLockChange(fn) {
      onLockChange = fn;
    },
  };
}
