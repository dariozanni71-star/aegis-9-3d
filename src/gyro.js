// Módulo puro de cálculo de inclinación (Giroscopio / Acelerómetro) sin gimbal lock
// Incluye estabilización inteligente (settling) tolerante a la latencia de reacción humana Portrait <-> Landscape

export function wrapAngleRad(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export function applyDeadzone(v, dz = 0.08, maxVal = 1.0) {
  const clamped = Math.max(-maxVal, Math.min(maxVal, v));
  if (Math.abs(clamped) < dz) return 0;
  return ((clamped - Math.sign(clamped) * dz) / (maxVal - dz)) * maxVal;
}

/**
 * Convierte el vector de aceleración con gravedad (ax, ay, az) del dispositivo
 * al marco de referencia de la pantalla según el ángulo de orientación (0, 90, 180, 270).
 */
export function gravityToScreenFrame(ax, ay, az, screenAngleDeg = 0) {
  const angle = ((screenAngleDeg % 360) + 360) % 360;
  if (angle === 90) {
    return { sx: -ay, sy: ax, sz: az };
  }
  if (angle === 270) {
    return { sx: ay, sy: -ax, sz: az };
  }
  if (angle === 180) {
    return { sx: -ax, sy: -ay, sz: az };
  }
  return { sx: ax, sy: ay, sz: az };
}

/**
 * Calcula ángulos lineales exactos de inclinación lateral (roll) y vertical (pitch)
 * usando atan2 sobre el vector gravedad en el marco de la pantalla.
 */
export function computeTiltAngles(ax, ay, az, screenAngleDeg = 0) {
  const len = Math.hypot(ax, ay, az);
  if (len < 0.001) return { roll: 0, pitch: 0 };

  const { sx, sy, sz } = gravityToScreenFrame(ax / len, ay / len, az / len, screenAngleDeg);
  const roll = Math.atan2(sx, Math.hypot(sy, sz));
  const pitch = Math.atan2(sy, sz);
  return { roll, pitch };
}

export class TiltController {
  constructor() {
    this.available = false;
    this.calibrated = false;
    this.lastScreenAngle = null;
    this.settling = false;
    this.stableFrames = 0;
    this.settleMinTime = 0;
    this.settleDeadline = 0;
    this.settleRequireUpright = false;
    this.prevRoll = 0;
    this.prevPitch = 0;

    this.gx = 0;
    this.gy = 0;
    this.gz = 0;
    this.baseRoll = 0;
    this.basePitch = 0;
    this.currentRoll = 0;
    this.currentPitch = 0;
    this.yaw = 0;   // +1 girar izquierda, -1 girar derecha
    this.pitch = 0; // +1 nariz arriba, -1 nariz abajo
  }

  calibrate() {
    this.baseRoll = this.currentRoll;
    this.basePitch = this.currentPitch;
    this.calibrated = true;
    this.settling = false;
    this.settleRequireUpright = false;
    this.stableFrames = 0;
    this.yaw = 0;
    this.pitch = 0;
  }

  beginSettle(nowMs = Date.now(), maxWaitMs = 2400, requireUpright = false) {
    this.settling = true;
    this.stableFrames = 0;
    this.settleMinTime = nowMs + 250;
    this.settleDeadline = nowMs + maxWaitMs;
    this.settleRequireUpright = requireUpright;
    this.yaw = 0;
    this.pitch = 0;
  }

  /**
   * Alimenta una lectura del acelerómetro (accelerationIncludingGravity).
   * Detecta automáticamente cambios de orientación (0° <-> 90°/270°), espera a que el usuario
   * termine de girar físicamente el teléfono (requireUpright + settleMinTime) y calibra al quedar quieto.
   */
  updateFromGravity(ax, ay, az, screenAngleDeg = 0, maxTiltDeg = 22, nowMs = Date.now()) {
    if (ax === null || ay === null || az === null) return false;
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) return false;
    if (Math.hypot(ax, ay, az) < 0.5) return false;

    const normAngle = ((screenAngleDeg % 360) + 360) % 360;
    const orientationChanged = this.lastScreenAngle !== null && normAngle !== this.lastScreenAngle;

    if (!this.available || orientationChanged) {
      this.gx = ax;
      this.gy = ay;
      this.gz = az;
      this.available = true;
      this.lastScreenAngle = normAngle;
      const { roll, pitch } = computeTiltAngles(this.gx, this.gy, this.gz, normAngle);
      this.currentRoll = roll;
      this.currentPitch = pitch;
      this.prevRoll = roll;
      this.prevPitch = pitch;

      if (orientationChanged) {
        // Require user to physically level the phone in the new orientation (|roll| < 26°) or timeout at 2.4s
        this.beginSettle(nowMs, 2400, true);
        return true;
      }
      if (this.settling) {
        // Respect settling already initiated by enableGyroSensor()
        return true;
      }
      this.calibrate();
      return true;
    }

    // Converge faster during settling so calibration triggers promptly once hands hold steady
    const alpha = this.settling ? 0.45 : 0.25;
    this.gx += (ax - this.gx) * alpha;
    this.gy += (ay - this.gy) * alpha;
    this.gz += (az - this.gz) * alpha;

    const { roll, pitch } = computeTiltAngles(this.gx, this.gy, this.gz, normAngle);
    const deltaMove = Math.abs(wrapAngleRad(roll - this.prevRoll)) + Math.abs(wrapAngleRad(pitch - this.prevPitch));
    this.prevRoll = roll;
    this.prevPitch = pitch;
    this.currentRoll = roll;
    this.currentPitch = pitch;

    if (this.settling) {
      this.yaw = 0;
      this.pitch = 0;
      const isLevelEnough = !this.settleRequireUpright || Math.abs(roll) < 0.45;
      if (nowMs >= this.settleMinTime && deltaMove < 0.018 && isLevelEnough) {
        this.stableFrames++;
      } else {
        this.stableFrames = 0;
      }
      if (this.stableFrames >= 12 || nowMs >= this.settleDeadline) {
        this.calibrate();
      }
      return true;
    }

    if (!this.calibrated) {
      this.calibrate();
      return true;
    }

    const maxRad = (maxTiltDeg * Math.PI) / 180;
    const dRoll = wrapAngleRad(this.currentRoll - this.baseRoll);
    const dPitch = wrapAngleRad(this.currentPitch - this.basePitch);

    this.yaw = applyDeadzone(dRoll / maxRad, 0.08, 1.0);
    this.pitch = applyDeadzone(dPitch / maxRad, 0.08, 1.0);
    return true;
  }
}
