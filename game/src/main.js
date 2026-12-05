// Gobble Dash — boot, the fixed-step loop and the screen state machine.
// Title -> play -> pause -> play; play -> caught or escaped; either end
// restarts into a fresh run. ?shot=title|play|kitchen|escaped|caught stages
// one deterministic scene for a screenshot instead of starting the game.

import { FIELD, STEP, STAGES } from './config.js';
import {
  createWorld, resetWorld, stepWorld, distanceM, score,
  dateKeyFor, dailySeedFor,
  EVENT_JUMP, EVENT_LAND, EVENT_CORN, EVENT_FEATHER, EVENT_GOLDEN, EVENT_FEED,
  EVENT_HIT, EVENT_STAGE, EVENT_ESCAPED, EVENT_CAUGHT, EVENT_SPOTTED,
} from './world.js';
import { render, currentButtons } from './render.js';
import { createInput, ACTION_JUMP, ACTION_CONFIRM, ACTION_PAUSE, ACTION_MUTE } from './input.js';
import { createAudio } from './audio.js';
import { stageShot } from './shots.js';

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');
const ctx = canvas.getContext('2d');
canvas.width = FIELD.width;
canvas.height = FIELD.height;

const world = createWorld((Date.now() % 2147483647) | 1);
const input = createInput(canvas);
const audio = createAudio();
let endLockUntil = 0;

let canvasScale = 1;
let isPortraitViewport = false;

function fitCanvas() {
  const vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  canvasScale = Math.min(vw / FIELD.width, vh / FIELD.height);
  isPortraitViewport = vh > vw;
  canvas.style.width = `${Math.floor(FIELD.width * canvasScale)}px`;
  canvas.style.height = `${Math.floor(FIELD.height * canvasScale)}px`;
}
window.addEventListener('resize', fitCanvas);
window.addEventListener('orientationchange', fitCanvas);
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitCanvas);
fitCanvas();

/** Paint the page background with the current stage's sky, so the letterbox
 *  bars on tall/narrow screens blend with the scene instead of looking like
 *  empty chrome. Cached by stage index; cheap to call every frame. */
let lastBgStage = -1;
function updatePageBackground(world) {
  if (world.stageIndex === lastBgStage) return;
  lastBgStage = world.stageIndex;
  const stage = STAGES[world.stageIndex] || STAGES[0];
  document.documentElement.style.setProperty('--stage-sky', stage.skyTop || stage.sky);
}
updatePageBackground(world);

function announce(text) {
  if (statusEl) statusEl.textContent = text;
}

function playEvents(events) {
  if (events & EVENT_JUMP) audio.jump();
  if (events & EVENT_LAND) audio.land();
  if (events & EVENT_CORN) audio.corn();
  if (events & EVENT_FEATHER) audio.feather();
  if (events & EVENT_GOLDEN) audio.golden();
  if (events & EVENT_FEED) audio.feed();
  if (events & EVENT_HIT) audio.hit();
  if (events & EVENT_SPOTTED) audio.spotted();
  if (events & EVENT_STAGE) {
    audio.stage();
    if (world.banner.text) announce(world.banner.text);
  }
  if (events & EVENT_ESCAPED) audio.escape();
  if (events & EVENT_CAUGHT) audio.caught();
}

/** The button under the pointer, if any. On narrow portrait phones where the
 *  16:9 canvas is scaled below 0.5x, expand vertical hit zones into adjacent
 *  empty/letterbox space so buttons stay thumb-reachable without changing
 *  the landscape layout. */
function buttonAt(x, y) {
  const portraitPad = isPortraitViewport && canvasScale < 0.5;
  for (const b of currentButtons()) {
    let left = b.x;
    let right = b.x + b.width;
    let top = b.y;
    let bottom = b.y + b.height;
    if (portraitPad) {
      if (b.id === 'duck') {
        left -= 16;
        right += 20;
        top -= 12;
        bottom += 80;
      } else if (b.id === 'pause' || b.id === 'mute') {
        top -= 36;
        bottom += 16;
      } else {
        top -= 24;
        bottom += 24;
      }
    }
    if (x >= left && x <= right && y >= top && y <= bottom) return b;
  }
  return null;
}

function startRun(isDaily = true) {
  audio.unlock();
  const today = dateKeyFor();
  const seed = isDaily ? dailySeedFor(today) : ((Date.now() % 2147483647) | 1);
  resetWorld(world, seed, { isDaily, dailyDate: today });
  world.copied = false;
  world.screen = 'play';
  announce(isDaily
    ? `Daily run for ${today}! Jump the fences, duck the knives, reach the forest.`
    : 'Running! Jump the fences, duck the knives, reach the forest.');
}

function toggleMute() {
  audio.setMuted(!audio.isMuted());
  world.muted = audio.isMuted();
  announce(world.muted ? 'Sound muted.' : 'Sound unmuted.');
}

function shareTextFor(w) {
  const mode = w.isDaily ? `Daily ${w.dailyDate}` : 'Free Run';
  const result = w.screen === 'escaped' ? `Escaped! (${w.finalDistanceM}m)` : `Caught at ${w.finalDistanceM}m`;
  const barSlots = 6;
  const filled = Math.min(barSlots, Math.max(1, Math.round((w.finalDistanceM / 1200) * barSlots)));
  const track = '🟩'.repeat(filled) + '⬜'.repeat(barSlots - filled);
  const streakPart = w.isDaily && w.streak > 0 ? ` · 🔥 ${w.streak}d streak` : '';
  return `🦃 Gobble Dash (${mode})\n${track} ${result}\n🌽 Score: ${w.finalScore}${streakPart}`;
}

function copyScore() {
  const summary = shareTextFor(world);
  world.copied = true;
  announce('Score copied to clipboard.');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(summary).catch(() => {});
  }
}

/**
 * Process menu/HUD inputs and return whether a jump should fire on this play
 * step. Returning { stepPlay, jump } keeps UI button clicks and screen
 * transitions from leaking an unwanted jump into stepWorld().
 */
function handleActions(actions, now) {
  if (actions & ACTION_MUTE) toggleMute();
  const click = input.takeClick();
  const pressed = click ? buttonAt(click.x, click.y) : null;
  if (click) audio.unlock();

  if (world.screen === 'title') {
    if (pressed && pressed.id === 'daily') startRun(true);
    else if (pressed && pressed.id === 'start') startRun(false);
    else if (click || (actions & (ACTION_CONFIRM | ACTION_JUMP))) startRun(true);
    return { stepPlay: false, jump: false };
  }
  if (world.screen === 'play') {
    if (pressed && pressed.id === 'pause') {
      world.screen = 'pause';
      input.setPointerDucking(false);
      announce('Paused.');
      return { stepPlay: false, jump: false };
    }
    if (pressed && pressed.id === 'mute') {
      toggleMute();
      return { stepPlay: true, jump: Boolean(actions & ACTION_JUMP) };
    }
    if (pressed && pressed.id === 'duck') {
      input.setPointerDucking(true);
      return { stepPlay: true, jump: Boolean(actions & ACTION_JUMP) };
    }
    if (actions & ACTION_PAUSE) {
      world.screen = 'pause';
      input.setPointerDucking(false);
      announce('Paused.');
      return { stepPlay: false, jump: false };
    }
    // Any non-button tap/click during play triggers an immediate jump.
    const jump = Boolean(actions & ACTION_JUMP) || Boolean(click && !pressed);
    return { stepPlay: true, jump };
  }
  if (world.screen === 'pause') {
    if (pressed && pressed.id === 'resume') {
      world.screen = 'play';
      announce('Resumed.');
    } else if (actions & (ACTION_PAUSE | ACTION_CONFIRM | ACTION_JUMP)) {
      world.screen = 'play';
      announce('Resumed.');
    }
    return { stepPlay: false, jump: false };
  }
  if (world.screen === 'caught' || world.screen === 'escaped') {
    if (pressed && pressed.id === 'share') {
      copyScore();
      return { stepPlay: false, jump: false };
    }
    if (pressed && pressed.id === 'restart') {
      startRun(world.isDaily);
      return { stepPlay: false, jump: false };
    }
    // Brief lockout prevents a frantic tap right at death from skipping the end screen.
    if (now >= endLockUntil && (actions & (ACTION_CONFIRM | ACTION_JUMP))) {
      startRun(world.isDaily);
    }
    return { stepPlay: false, jump: false };
  }
  return { stepPlay: false, jump: false };
}

let last = performance.now();
let accumulator = 0;

function frame(now) {
  const elapsed = Math.min(0.25, (now - last) / 1000);
  last = now;
  accumulator += elapsed;
  while (accumulator >= STEP) {
    accumulator -= STEP;
    const actions = input.takeActions();
    if (actions) audio.unlock();
    const { stepPlay, jump } = handleActions(actions, now);
    if (stepPlay && world.screen === 'play') {
      const events = stepWorld(world, { jump, ducking: input.isDucking() });
      playEvents(events);
      if (world.screen === 'caught') {
        endLockUntil = now + 450;
        input.setPointerDucking(false);
        announce(`Caught at ${world.finalDistanceM} metres. Score ${world.finalScore}. Press R to run again.`);
      }
      if (world.screen === 'escaped') {
        endLockUntil = now + 450;
        input.setPointerDucking(false);
        announce(`Escaped! Score ${world.finalScore}. Press R to run again.`);
      }
    } else if (world.screen === 'title') {
      world.time += STEP;
    }
  }
  render(ctx, world);
  updatePageBackground(world);
  requestAnimationFrame(frame);
}

// A screenshot scene: stage it once and draw it; no loop, no interaction.
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
if (shot) {
  const seed = Number(params.get('seed') ?? 1) || 1;
  stageShot(shot, world, seed);
  updatePageBackground(world);
  render(ctx, world);
  document.title = `Gobble Dash — shot ${shot}`;
} else {
  requestAnimationFrame(frame);
}

// For play-testing from a script: the world, its score and distance.
window.__gobble = {
  world,
  distanceM: () => distanceM(world),
  score: () => score(world),
  startRun,
  startDailyRun: () => startRun(true),
  buttons: () => currentButtons(),
  pointer: () => input.pointerPosition(),
};
