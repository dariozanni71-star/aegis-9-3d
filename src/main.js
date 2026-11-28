import './style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { SoundEngine } from './audio.js';
import { SpaceEnvironment } from './environment.js';
import { PlayerShip } from './ship.js';
import { CombatSystem } from './combat.js';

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

// State
let gameState = 'loading'; // loading | menu | playing | paused | gameover
let bestScore = Number(localStorage.getItem(BEST_SCORE_KEY) || 0);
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

// Gyroscope / Accelerometer gravity-vector flight control (works on 100% of Android/iOS, zero gimbal lock)
const gyroState = {
  enabled: isTouchDevice,
  available: false,
  source: 'none', // 'motion' | 'orientation'
  calibrated: false,
  // Smoothed gravity vector (devicemotion)
  gx: 0,
  gy: 0,
  gz: 0,
  baseGx: 0,
  baseGy: 0,
  baseGz: 0,
  // Fallback orientation angles
  rawBeta: 0,
  rawGamma: 0,
  baseBeta: 0,
  baseGamma: 0,
  // Final steering output (-1..1)
  yaw: 0,
  pitch: 0,
};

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
    if (btnGyro) btnGyro.textContent = gyroState.available ? 'GIRO: OK' : 'GIRO: ON';
  } else {
    joyZone?.classList.remove('hidden');
    gyroThrottleZone?.classList.add('hidden');
    if (btnGyro) btnGyro.textContent = 'JOYSTICK';
  }
}

function calibrateGyro() {
  gyroState.baseGx = gyroState.gx;
  gyroState.baseGy = gyroState.gy;
  gyroState.baseGz = gyroState.gz;
  gyroState.baseBeta = gyroState.rawBeta;
  gyroState.baseGamma = gyroState.rawGamma;
  gyroState.calibrated = true;
}

function applyDeadzone(v, dz = 0.07) {
  const clamped = Math.max(-1.15, Math.min(1.15, v));
  return Math.abs(clamped) < dz ? 0 : (clamped - Math.sign(clamped) * dz) / (1 - dz);
}

// Primary sensor: devicemotion (accelerationIncludingGravity -> zero gimbal lock, universal on Android)
function handleDeviceMotion(e) {
  const acc = e.accelerationIncludingGravity;
  if (!acc || (acc.x === null && acc.y === null && acc.z === null)) return;

  const nx = (acc.x || 0) / 9.81;
  const ny = (acc.y || 0) / 9.81;
  const nz = (acc.z || 0) / 9.81;

  if (!gyroState.available || gyroState.source !== 'motion') {
    gyroState.gx = nx;
    gyroState.gy = ny;
    gyroState.gz = nz;
    gyroState.available = true;
    gyroState.source = 'motion';
    gyroState.calibrated = false;
    syncMobileControlMode();
  } else {
    // Low-pass filter for buttery smooth steering
    const a = 0.22;
    gyroState.gx += (nx - gyroState.gx) * a;
    gyroState.gy += (ny - gyroState.gy) * a;
    gyroState.gz += (nz - gyroState.gz) * a;
  }

  if (!gyroState.calibrated) {
    calibrateGyro();
  }

  const isLandscape = window.innerWidth > window.innerHeight;
  let steerX = 0;
  let steerY = 0;

  if (isLandscape) {
    const orient = screen.orientation?.angle ?? window.orientation ?? 90;
    const flip = orient === 270 || orient === -90 ? -1 : 1;
    // Tilting phone like a steering wheel in landscape shifts Y gravity; tilting forward/back shifts Z
    steerX = ((gyroState.gy - gyroState.baseGy) / 0.38) * flip;
    steerY = (gyroState.gz - gyroState.baseGz) / 0.36;
  } else {
    // Portrait: tilting left/right shifts X gravity; tilting forward/back shifts Z
    steerX = -(gyroState.gx - gyroState.baseGx) / 0.38;
    steerY = (gyroState.gz - gyroState.baseGz) / 0.36;
  }

  gyroState.yaw = -applyDeadzone(steerX);
  gyroState.pitch = applyDeadzone(steerY);
}

// Secondary fallback sensor: deviceorientation
function handleDeviceOrientation(e) {
  if (gyroState.source === 'motion') return;
  if (e.beta === null || e.gamma === null) return;

  gyroState.rawBeta = e.beta;
  gyroState.rawGamma = e.gamma;
  if (!gyroState.available) {
    gyroState.available = true;
    gyroState.source = 'orientation';
    gyroState.calibrated = false;
    syncMobileControlMode();
  }
  if (!gyroState.calibrated) calibrateGyro();

  const isLandscape = window.innerWidth > window.innerHeight;
  let tiltX = 0;
  let tiltY = 0;

  if (isLandscape) {
    const orient = screen.orientation?.angle ?? window.orientation ?? 90;
    const sign = orient === 270 || orient === -90 ? -1 : 1;
    tiltX = ((e.beta - gyroState.baseBeta) / 26) * sign;
    tiltY = ((e.gamma - gyroState.baseGamma) / 24) * sign;
  } else {
    tiltX = (e.gamma - gyroState.baseGamma) / 24;
    tiltY = (e.beta - gyroState.baseBeta) / 24;
  }

  gyroState.yaw = -applyDeadzone(tiltX);
  gyroState.pitch = -applyDeadzone(tiltY);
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
    gyroState.calibrated = false;
    // Re-calibrate once orientation finishes settling (e.g. after fullscreen/landscape lock)
    setTimeout(() => {
      if (gyroState.available) calibrateGyro();
    }, 650);
  } catch {
    gyroState.enabled = false;
    syncMobileControlMode();
  }
}

window.addEventListener('orientationchange', () => {
  gyroState.calibrated = false;
  setTimeout(() => {
    if (gyroState.available) calibrateGyro();
  }, 450);
});

syncMobileControlMode();

if (joyZone && joyKnob) {
  let activeTouchId = null;
  const maxRadius = 46;

  const updateJoystick = (clientX, clientY) => {
    const rect = joyZone.getBoundingClientRect();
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

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
});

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
  btnMute.textContent = sound.muted ? 'AUDIO: OFF' : 'AUDIO: ON';
}

function togglePause() {
  if (gameState === 'playing') {
    gameState = 'paused';
    btnPause.textContent = 'REANUDAR';
    showBanner('MISIÓN EN PAUSA');
    sound.updateEngine(0, false, false);
  } else if (gameState === 'paused') {
    gameState = 'playing';
    btnPause.textContent = 'PAUSA';
    bannerMsg.classList.add('hidden');
  }
}

async function startGame() {
  sound.init();
  if (isTouchDevice) {
    await enableGyroSensor();
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
      if (screen.orientation?.lock) {
        await screen.orientation.lock('landscape').catch(() => {});
      }
    } catch {
      // Ignore if browser restricts fullscreen/orientation lock
    }
  }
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
  gameState = 'playing';
  showBanner('SECTOR 01 // ELIMINÁ LOS DRONES CENTINELA');
}

function triggerGameOver() {
  if (gameState === 'gameover') return;
  gameState = 'gameover';
  sound.updateEngine(0, false, false);

  if (combat.score > bestScore) {
    bestScore = combat.score;
    localStorage.setItem(BEST_SCORE_KEY, String(bestScore));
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
btnGyro?.addEventListener('click', () => {
  gyroState.enabled = !gyroState.enabled;
  if (gyroState.enabled) calibrateGyro();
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

  if (isTouchDevice && gyroState.enabled && gyroState.available) {
    input.yaw = kbYaw + gyroState.yaw * 1.35;
    input.pitch = kbPitch + gyroState.pitch * 1.15;
  } else {
    input.yaw = kbYaw - touchState.joyX * 1.25;
    input.pitch = kbPitch - touchState.joyY * 1.1;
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
  hudSpeed.textContent = `${Math.round(ship.speed * 4.2)} m/s`;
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

// Bootstrap assets
async function boot() {
  btnStart.disabled = true;
  try {
    await env.init((msg) => { loadingStatus.textContent = msg; });
    await ship.init((msg) => { loadingStatus.textContent = msg; });
    loadingStatus.textContent = 'Listo para desplegar — Aegis-9 operativa';
    btnStart.disabled = false;
    gameState = 'menu';
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('Error iniciando escena 3D:', err);
    loadingStatus.textContent = `Error cargando assets: ${err.message}`;
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

boot();
