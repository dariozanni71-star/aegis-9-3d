import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { SoundEngine } from './audio.js';
import { SpaceEnvironment } from './environment.js';
import { PlayerShip } from './ship.js';
import { CombatSystem } from './combat.js';
import { TiltController } from './gyro.js';

const BEST_SCORE_KEY = 'aegis9_best_score_v1';

// DOM refs
const canvas = document.getElementById('game-canvas');
const hud = document.getElementById('hud');
const markersLayer = document.getElementById('markers-layer');
const damageFlash = document.getElementById('damage-flash');
const bannerMsg = document.getElementById('banner-msg');

const overlayStart = document.getElementById('overlay-start');
const overlayGameOver = document.getElementById('overlay-gameover');
const btnStart = document.getElementById('btn-start');
const btnRestart = document.getElementById('btn-restart');
const btnMute = document.getElementById('btn-mute');
const btnPause = document.getElementById('btn-pause');
const btnGyro = document.getElementById('btn-gyro');
const btnCalibrate = document.getElementById('btn-calibrate');
const btnFullscreen = document.getElementById('btn-fullscreen');
const chTiltDot = document.getElementById('ch-tilt-dot');
const loadingStatus = document.getElementById('loading-status');

const hudWave = document.getElementById('hud-wave');
const hudTargets = document.getElementById('hud-targets');
const hudScore = document.getElementById('hud-score');
const hudBest = document.getElementById('hud-best');
const hudSpeed = document.getElementById('hud-speed');
const hudFps = document.getElementById('hud-fps');

const barShield = document.getElementById('bar-shield');
const valShield = document.getElementById('val-shield');
const barHull = document.getElementById('bar-hull');
const valHull = document.getElementById('val-hull');
const barBoost = document.getElementById('bar-boost');
const valBoost = document.getElementById('val-boost');

const finalScore = document.getElementById('final-score');
const finalWave = document.getElementById('final-wave');
const finalBest = document.getElementById('final-best');

const radarCanvas = document.getElementById('radar-canvas');
const radarCtx = radarCanvas.getContext('2d');

// Renderer + Scene + Camera + UnrealBloomPass
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !isTouchDevice, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouchDevice ? 1.25 : 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.25, 1600);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.72, // strength
  0.42, // radius
  0.86  // threshold: only emissives & lasers glow cleanly
);
composer.addPass(bloomPass);

// Subsystems
const sound = new SoundEngine();
const env = new SpaceEnvironment(scene, renderer);
const ship = new PlayerShip(scene, camera);
const combat = new CombatSystem(scene, sound);

// Safe localStorage helpers (never crash in restricted WebViews)
function readBestScore() {
  try { return Number(localStorage.getItem(BEST_SCORE_KEY) || 0); } catch { return 0; }
}
function saveBestScore(val) {
  try { localStorage.setItem(BEST_SCORE_KEY, String(val)); } catch {}
}

// State
let gameState = 'loading'; // loading | menu | playing | paused | gameover
let bestScore = readBestScore();
let bannerTimer = 0;

// Input state
const keys = new Set();
const touchState = {
  joyX: 0,
  joyY: 0,
  fire: false,
  boost: false,
  accel: false,
  brake: false,
};

// Gyroscope / Accelerometer gravity-vector flight control (atan2, zero gimbal lock, 4 orientations)
const tiltCtrl = new TiltController();
const gyroState = {
  enabled: isTouchDevice,
  hasDeviceMotion: false,
};
let sensorWatchdog = null;

function getScreenAngle() {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  if (typeof window.orientation === 'number') {
    return window.orientation;
  }
  return window.innerWidth > window.innerHeight ? 90 : 0;
}

const input = {
  throttle: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  boost: false,
  fire: false,
  mouseX: 0,
  mouseY: 0,
};

// Setup mobile touch controls (gyroscope + throttle OR virtual joystick)
const touchControlsEl = document.getElementById('touch-controls');
const joyZone = document.getElementById('joystick-zone');
const joyKnob = document.getElementById('joystick-knob');
const gyroThrottleZone = document.getElementById('gyro-throttle-zone');
const btnTouchFire = document.getElementById('touch-fire');
const btnTouchBoost = document.getElementById('touch-boost');
const btnTouchAccel = document.getElementById('touch-accel');
const btnTouchBrake = document.getElementById('touch-brake');

function syncMobileControlMode() {
  if (!isTouchDevice) {
    if (btnGyro) btnGyro.style.display = 'none';
    if (btnCalibrate) btnCalibrate.style.display = 'none';
    return;
  }
  touchControlsEl?.classList.add('active');
  if (gyroState.enabled) {
    joyZone?.classList.add('hidden');
    gyroThrottleZone?.classList.remove('hidden');
    if (btnGyro) btnGyro.textContent = tiltCtrl.available ? 'GIRO: OK' : 'GIRO: ON';
  } else {
    joyZone?.classList.remove('hidden');
    gyroThrottleZone?.classList.add('hidden');
    if (btnGyro) btnGyro.textContent = 'JOYSTICK';
  }
}

function calibrateGyro() {
  tiltCtrl.calibrate();
}

function handleDeviceMotion(e) {
  const acc = e.accelerationIncludingGravity;
  if (!acc || (acc.x === null && acc.y === null && acc.z === null)) return;
  const ax = acc.x || 0;
  const ay = acc.y || 0;
  const az = acc.z || 0;
  if (Math.hypot(ax, ay, az) < 0.5) return;

  const wasAvailable = tiltCtrl.available;
  const ok = tiltCtrl.updateFromGravity(ax, ay, az, getScreenAngle(), 22);
  if (ok) {
    gyroState.hasDeviceMotion = true;
    if (!wasAvailable) syncMobileControlMode();
  }
}

// Fallback for devices that only fire deviceorientation (synthesize unit gravity vector from beta/gamma)
function handleDeviceOrientation(e) {
  if (gyroState.hasDeviceMotion) return;
  if (e.beta === null || e.gamma === null) return;
  const b = (e.beta * Math.PI) / 180;
  const g = (e.gamma * Math.PI) / 180;
  const gx = -Math.sin(g) * Math.cos(b) * 9.81;
  const gy = Math.sin(b) * 9.81;
  const gz = Math.cos(g) * Math.cos(b) * 9.81;

  const wasAvailable = tiltCtrl.available;
  const ok = tiltCtrl.updateFromGravity(gx, gy, gz, getScreenAngle(), 22);
  if (ok && !wasAvailable) syncMobileControlMode();
}

async function enableGyroSensor() {
  if (!isTouchDevice) return;
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      await DeviceMotionEvent.requestPermission().catch(() => {});
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission().catch(() => {});
    }
    window.removeEventListener('devicemotion', handleDeviceMotion);
    window.removeEventListener('deviceorientation', handleDeviceOrientation);
    window.addEventListener('devicemotion', handleDeviceMotion);
    window.addEventListener('deviceorientation', handleDeviceOrientation);
    tiltCtrl.beginSettle(Date.now(), 2400, false);

    // Watchdog: if no valid sensor fires within 1.8s, automatically switch to Joystick so player is never stuck
    if (sensorWatchdog) clearTimeout(sensorWatchdog);
    sensorWatchdog = setTimeout(() => {
      sensorWatchdog = null;
      if (!tiltCtrl.available && gyroState.enabled && gameState === 'playing') {
        gyroState.enabled = false;
        syncMobileControlMode();
        showBanner('SENSOR NO DETECTADO — MODO JOYSTICK');
      }
    }, 1800);
  } catch {
    gyroState.enabled = false;
    syncMobileControlMode();
  }
}

function onScreenOrientationChange() {
  // Resize canvas cleanly across Samsung One UI rotation animation (0ms, 180ms, 480ms)
  // Note: TiltController auto-detects screenAngleDeg changes and settles once hands stop moving!
  handleViewportResize();
  setTimeout(handleViewportResize, 180);
  setTimeout(handleViewportResize, 480);
}

window.addEventListener('orientationchange', onScreenOrientationChange);
screen.orientation?.addEventListener?.('change', onScreenOrientationChange);

syncMobileControlMode();

if (joyZone && joyKnob) {
  let activeTouchId = null;

  const updateJoystick = (clientX, clientY) => {
    const rect = joyZone.getBoundingClientRect();
    const maxRadius = Math.max(28, rect.width * 0.36);
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }
    joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    touchState.joyX = dx / maxRadius;
    touchState.joyY = dy / maxRadius;
  };

  const resetJoystick = () => {
    activeTouchId = null;
    joyKnob.style.transform = 'translate(-50%, -50%)';
    touchState.joyX = 0;
    touchState.joyY = 0;
  };

  joyZone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (activeTouchId === null && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      activeTouchId = t.identifier;
      updateJoystick(t.clientX, t.clientY);
    }
  }, { passive: false });

  joyZone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === activeTouchId) {
        updateJoystick(t.clientX, t.clientY);
      }
    }
  }, { passive: false });

  joyZone.addEventListener('touchend', (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === activeTouchId) resetJoystick();
    }
  });
  joyZone.addEventListener('touchcancel', resetJoystick);
}

function bindTouchHold(el, key) {
  if (!el) return;
  const onDown = (e) => {
    e.preventDefault();
    touchState[key] = true;
    el.classList.add('pressed');
  };
  const onUp = (e) => {
    e.preventDefault();
    touchState[key] = false;
    el.classList.remove('pressed');
  };
  el.addEventListener('touchstart', onDown, { passive: false });
  el.addEventListener('touchend', onUp, { passive: false });
  el.addEventListener('touchcancel', onUp, { passive: false });
}

bindTouchHold(btnTouchFire, 'fire');
bindTouchHold(btnTouchBoost, 'boost');
bindTouchHold(btnTouchAccel, 'accel');
bindTouchHold(btnTouchBrake, 'brake');

function resetTouchState() {
  touchState.joyX = 0;
  touchState.joyY = 0;
  touchState.fire = false;
  touchState.boost = false;
  touchState.accel = false;
  touchState.brake = false;
  if (joyKnob) joyKnob.style.transform = 'translate(-50%, -50%)';
  [btnTouchFire, btnTouchBoost, btnTouchAccel, btnTouchBrake].forEach((b) => b?.classList.remove('pressed'));
}

window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyM') toggleMute();
  if ((e.code === 'KeyP' || e.code === 'Escape') && (gameState === 'playing' || gameState === 'paused')) {
    togglePause();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Only attach mouse steering/firing on non-touch devices (prevents Android synthetic mouse events from locking steering!)
if (!isTouchDevice) {
  window.addEventListener('mousemove', (e) => {
    if (gameState !== 'playing') return;
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    // Deadzone in center so ship flies straight cleanly
    input.mouseX = Math.abs(nx) < 0.08 ? 0 : (nx - Math.sign(nx) * 0.08) / 0.92;
    input.mouseY = Math.abs(ny) < 0.08 ? 0 : (ny - Math.sign(ny) * 0.08) / 0.92;
  });

  window.addEventListener('mousedown', (e) => {
    if (e.button === 0 && gameState === 'playing') input.fire = true;
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) input.fire = false;
  });
}

// Safe resize on window resize, visualViewport (Telegram/Chrome bar collapse), and fullscreenchange
function handleViewportResize() {
  const w = Math.round(window.visualViewport?.width || window.innerWidth);
  const h = Math.round(window.visualViewport?.height || window.innerHeight);
  if (w <= 0 || h <= 0) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
}

function updateFullscreenButton() {
  if (!btnFullscreen) return;
  const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  btnFullscreen.textContent = isFs ? 'SALIR' : 'FULL';
}

function onFullscreenChange() {
  updateFullscreenButton();
  handleViewportResize();
  setTimeout(handleViewportResize, 150);
  setTimeout(handleViewportResize, 450);
}

window.addEventListener('resize', handleViewportResize);
window.visualViewport?.addEventListener?.('resize', handleViewportResize);
document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);

function showBanner(text) {
  bannerMsg.textContent = text;
  bannerMsg.classList.remove('hidden');
  bannerTimer = 2.6;
}

function flashDamage() {
  damageFlash.style.opacity = '1';
  setTimeout(() => {
    damageFlash.style.opacity = '0';
  }, 140);
}

function toggleMute() {
  sound.setMuted(!sound.muted);
  btnMute.textContent = sound.muted ? 'MUTE' : 'AUDIO';
}

function togglePause() {
  if (gameState === 'playing') {
    gameState = 'paused';
    resetTouchState();
    btnPause.textContent = 'PLAY';
    showBanner('MISIÓN EN PAUSA');
    sound.updateEngine(0, false, false);
  } else if (gameState === 'paused') {
    gameState = 'playing';
    btnPause.textContent = 'PAUSA';
    bannerMsg.classList.add('hidden');
  }
}

function requestMobileFullscreen() {
  try {
    const el = document.documentElement;
    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (isFs) {
      screen.orientation?.lock?.('landscape').catch(() => {});
      return;
    }

    let fsPromise = null;
    if (el.requestFullscreen) {
      try {
        fsPromise = el.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        fsPromise = el.requestFullscreen();
      }
    } else if (el.webkitRequestFullscreen) {
      fsPromise = el.webkitRequestFullscreen();
    }

    Promise.resolve(fsPromise)
      .then(() => screen.orientation?.lock?.('landscape').catch(() => {}))
      .catch(() => screen.orientation?.lock?.('landscape').catch(() => {}))
      .finally(() => {
        updateFullscreenButton();
        handleViewportResize();
        setTimeout(handleViewportResize, 150);
        setTimeout(handleViewportResize, 450);
      });
  } catch {}
}

function toggleFullscreen() {
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      Promise.resolve(exitFs?.call(document)).finally(onFullscreenChange);
    } else {
      requestMobileFullscreen();
    }
  } catch {}
}

function startGame() {
  if (gameState === 'playing') return;

  // 1. Trigger Fullscreen + Landscape synchronously inside the user tap gesture (NON-BLOCKING — never awaits!)
  if (isTouchDevice) {
    requestMobileFullscreen();
    enableGyroSensor().catch(() => {});
  }

  // 2. Immediately enter active flight on the VERY FIRST tap
  try { sound.init(); } catch {}
  resetTouchState();
  env.resetAsteroids();
  ship.reset();
  combat.reset();
  input.mouseX = 0;
  input.mouseY = 0;
  input.fire = false;

  overlayStart.classList.add('hidden');
  overlayGameOver.classList.add('hidden');
  hud.classList.remove('hidden');
  btnPause.textContent = 'PAUSA';
  updateFullscreenButton();
  gameState = 'playing';
  showBanner('SECTOR 01 // ELIMINÁ LOS DRONES CENTINELA');
}

function triggerGameOver() {
  if (gameState === 'gameover') return;
  gameState = 'gameover';
  resetTouchState();
  sound.updateEngine(0, false, false);

  if (combat.score > bestScore) {
    bestScore = combat.score;
    saveBestScore(bestScore);
  }

  finalScore.textContent = String(combat.score);
  finalWave.textContent = String(combat.wave);
  finalBest.textContent = String(bestScore);

  hud.classList.add('hidden');
  markersLayer.innerHTML = '';
  overlayGameOver.classList.remove('hidden');
}

btnStart.addEventListener('click', startGame);
btnRestart.addEventListener('click', startGame);
btnMute.addEventListener('click', toggleMute);
btnPause.addEventListener('click', togglePause);
btnFullscreen?.addEventListener('click', toggleFullscreen);
btnGyro?.addEventListener('click', () => {
  gyroState.enabled = !gyroState.enabled;
  if (gyroState.enabled) {
    if (!tiltCtrl.available) enableGyroSensor();
    else calibrateGyro();
  }
  syncMobileControlMode();
  showBanner(gyroState.enabled ? 'GIROSCOPIO ACTIVADO' : 'MODO JOYSTICK TÁCTIL');
});
btnCalibrate?.addEventListener('click', () => {
  calibrateGyro();
  showBanner('GIROSCOPIO CENTRADO');
});

// Project 3D targets (enemies + beacons) to 2D HUD markers
const projVec = new THREE.Vector3();
function updateTargetMarkers() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const pad = 34;
  const shipPos = ship.root.position;
  let html = '';

  const drawMarker = (worldPos, cls, labelPrefix) => {
    const dist = Math.round(worldPos.distanceTo(shipPos));
    projVec.copy(worldPos).project(camera);
    const isBehind = projVec.z > 1;

    let sx = (projVec.x * 0.5 + 0.5) * w;
    let sy = (-projVec.y * 0.5 + 0.5) * h;

    if (isBehind) {
      sx = w - sx;
      sy = h - sy;
    }

    const offscreen = isBehind || sx < pad || sx > w - pad || sy < pad || sy > h - pad;
    if (offscreen) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const ang = Math.atan2(sy - cy, sx - cx);
      const rx = w * 0.5 - pad;
      const ry = h * 0.5 - pad;
      sx = cx + Math.cos(ang) * rx;
      sy = cy + Math.sin(ang) * ry;
    }

    html += `<div class="target-marker ${cls}${offscreen ? ' offscreen' : ''}" style="left:${sx.toFixed(0)}px;top:${sy.toFixed(0)}px;">
      <div class="marker-box"></div>
      <span>${labelPrefix} ${dist}m</span>
    </div>`;
  };

  for (const e of combat.enemies) drawMarker(e.mesh.position, 'enemy', 'DRON');
  for (const b of combat.beacons) drawMarker(b.mesh.position, 'beacon', 'ENERGÍA');

  markersLayer.innerHTML = html;
}

// Draw 360° relative radar (rotated to ship heading)
const invQuat = new THREE.Quaternion();
const relPos = new THREE.Vector3();
function updateRadar() {
  const size = radarCanvas.width;
  const half = size * 0.5;
  const range = 220;

  radarCtx.clearRect(0, 0, size, size);

  // Grid rings
  radarCtx.strokeStyle = 'rgba(56, 217, 255, 0.22)';
  radarCtx.lineWidth = 1;
  [0.33, 0.66, 0.96].forEach((r) => {
    radarCtx.beginPath();
    radarCtx.arc(half, half, half * r, 0, Math.PI * 2);
    radarCtx.stroke();
  });

  // Cross axes
  radarCtx.beginPath();
  radarCtx.moveTo(half, 4);
  radarCtx.lineTo(half, size - 4);
  radarCtx.moveTo(4, half);
  radarCtx.lineTo(size - 4, half);
  radarCtx.stroke();

  invQuat.copy(ship.root.quaternion).invert();

  const plotDot = (worldPos, color, r) => {
    relPos.copy(worldPos).sub(ship.root.position).applyQuaternion(invQuat);
    const rx = (relPos.x / range) * (half - 8);
    const rz = (relPos.z / range) * (half - 8);
    const mag = Math.hypot(rx, rz);
    const clamp = mag > half - 8 ? (half - 8) / mag : 1;
    radarCtx.fillStyle = color;
    radarCtx.beginPath();
    radarCtx.arc(half + rx * clamp, half + rz * clamp, r, 0, Math.PI * 2);
    radarCtx.fill();
  };

  // Nearby asteroids (subtle gray dots)
  for (let i = 0; i < env.asteroids.length; i += 2) {
    const a = env.asteroids[i];
    if (!a.alive) continue;
    if (a.pos.distanceToSquared(ship.root.position) < range * range) {
      plotDot(a.pos, 'rgba(175, 195, 215, 0.35)', 1.5);
    }
  }
  for (const b of combat.beacons) plotDot(b.mesh.position, '#42f59b', 3);
  for (const e of combat.enemies) plotDot(e.mesh.position, '#ff4d5e', 3.2);

  // Player triangle at center
  radarCtx.fillStyle = '#38d9ff';
  radarCtx.beginPath();
  radarCtx.moveTo(half, half - 5);
  radarCtx.lineTo(half - 3.5, half + 4);
  radarCtx.lineTo(half + 3.5, half + 4);
  radarCtx.closePath();
  radarCtx.fill();
}

function readKeyboardInput() {
  const kbThrottle = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const kbYaw = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
  const kbPitch = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);

  const touchThrottle = (touchState.accel ? 1 : 0) - (touchState.brake ? 1 : 0);
  input.throttle = touchThrottle !== 0 ? touchThrottle : kbThrottle;

  if (isTouchDevice && gyroState.enabled && tiltCtrl.available) {
    input.yaw = kbYaw + tiltCtrl.yaw * 1.3;
    input.pitch = kbPitch + tiltCtrl.pitch * 1.25;
  } else {
    input.yaw = kbYaw - touchState.joyX * 1.25;
    input.pitch = kbPitch - touchState.joyY * 1.15;
  }

  // Visual live feedback dot inside crosshair so player immediately sees both tilt axes
  if (chTiltDot) {
    const dx = Math.max(-16, Math.min(16, -input.yaw * 14));
    const dy = Math.max(-16, Math.min(16, -input.pitch * 14));
    chTiltDot.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  }

  input.roll = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
  input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight') || touchState.boost;
}

function updateHUD(fps) {
  hudWave.textContent = String(combat.wave).padStart(2, '0');
  hudTargets.textContent = `${combat.targetsCleared} / ${combat.waveTargetCount}`;
  hudScore.textContent = String(combat.score).padStart(5, '0');
  if (combat.score > bestScore) bestScore = combat.score;
  hudBest.textContent = String(bestScore).padStart(5, '0');
  hudSpeed.textContent = `${Math.round(ship.speed * 2)} m/s`;
  hudFps.textContent = String(fps);

  const sh = Math.round(ship.shield);
  const hu = Math.round(ship.hull);
  const bo = Math.round(ship.boostEnergy);
  barShield.style.width = `${sh}%`;
  valShield.textContent = `${sh}%`;
  barHull.style.width = `${hu}%`;
  valHull.textContent = `${hu}%`;
  barBoost.style.width = `${bo}%`;
  valBoost.textContent = `${bo}%`;
}

// Main Loop
let lastTime = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;
let currentFps = 60;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    currentFps = Math.round(fpsFrames / fpsAccum);
    fpsFrames = 0;
    fpsAccum = 0;
  }

  if (bannerTimer > 0) {
    bannerTimer -= dt;
    if (bannerTimer <= 0 && gameState === 'playing') {
      bannerMsg.classList.add('hidden');
    }
  }

  if (gameState !== 'paused') {
    readKeyboardInput();
    const isPlaying = gameState === 'playing';

    ship.update(dt, input, isPlaying);
    env.update(dt, ship.root.position);

    if (isPlaying) {
      if (input.fire || touchState.fire || keys.has('Space')) {
        combat.firePlayerLaser(ship);
      }
      combat.update(dt, ship, env, showBanner, flashDamage, triggerGameOver);
      sound.updateEngine(ship.speed / ship.maxSpeed, ship.isBoosting, true);
      updateHUD(currentFps);
      updateTargetMarkers();
      updateRadar();
    }
  }

  composer.render();
}

// Bootstrap assets in parallel for faster mobile load
async function boot() {
  btnStart.disabled = true;
  btnStart.textContent = 'CARGANDO...';
  try {
    await Promise.all([
      env.init((msg) => { loadingStatus.textContent = msg; }),
      ship.init((msg) => { loadingStatus.textContent = msg; }),
    ]);
    loadingStatus.textContent = 'Listo para desplegar — Aegis-9 operativa';
    btnStart.textContent = 'INICIAR DESPLIEGUE';
    btnStart.disabled = false;
    gameState = 'menu';
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('Error iniciando escena 3D:', err);
    loadingStatus.textContent = `Error cargando assets: ${err.message}`;
  }
}

// Register passive SW silently — NEVER reload on controllerchange (would kill fullscreen on 1st tap!)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

boot();
