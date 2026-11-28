// Módulo puro de cálculo de inclinación (Giroscopio / Acelerómetro) sin gimbal lock
// Probado en las 4 orientaciones de pantalla (0°, 90°, 180°, 270°)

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
 * Devuelve { sx, sy, sz } donde:
 *   sx: derecha de la pantalla
 *   sy: arriba de la pantalla
 *   sz: saliendo de la pantalla hacia la cara del usuario
 */
export function gravityToScreenFrame(ax, ay, az, screenAngleDeg = 0) {
  const angle = ((screenAngleDeg % 360) + 360) % 360;
  if (angle === 90) {
    // Landscape (botón home / puerto USB a la derecha -> pantalla rotada 90° CCW)
    return { sx: -ay, sy: ax, sz: az };
  }
  if (angle === 270) {
    // Landscape inverso (pantalla rotada 90° CW)
    return { sx: ay, sy: -ax, sz: az };
  }
  if (angle === 180) {
    return { sx: -ax, sy: -ay, sz: az };
  }
  // Portrait normal (0°)
  return { sx: ax, sy: ay, sz: az };
}

/**
 * Calcula ángulos lineales exactos de inclinación lateral (roll) y vertical (pitch)
 * usando atan2 sobre el vector gravedad en el marco de la pantalla.
 * Funciona igual sosteniendo el celular plano (0°), inclinado (45°) o vertical (90°).
 */
export function computeTiltAngles(ax, ay, az, screenAngleDeg = 0) {
  const len = Math.hypot(ax, ay, az);
  if (len < 0.001) return { roll: 0, pitch: 0 };

  const { sx, sy, sz } = gravityToScreenFrame(ax / len, ay / len, az / len, screenAngleDeg);

  // Inclinación lateral (volante izq/der)
  const roll = Math.atan2(sx, Math.hypot(sy, sz));
  // Inclinación vertical: atan2(sy, sz) -> plano = 0°, 45° = 45°, vertical (borde superior hacia el usuario) = +90°
  // Tirar el borde superior hacia vos (levantar nariz) AUMENTA pitch; empujar hacia adelante REDUCE pitch.
  const pitch = Math.atan2(sy, sz);

  return { roll, pitch };
}

export class TiltController {
  constructor() {
    this.available = false;
    this.calibrated = false;
    this.gx = 0;
    this.gy = 0;
    this.gz = 0;
    this.baseRoll = 0;
    this.basePitch = 0;
    this.currentRoll = 0;
    this.currentPitch = 0;
    this.yaw = 0;   // +1 girar izquierda, -1 girar derecha (convención Three.js Y-up)
    this.pitch = 0; // +1 nariz arriba, -1 nariz abajo
  }

  calibrate() {
    this.baseRoll = this.currentRoll;
    this.basePitch = this.currentPitch;
    this.calibrated = true;
    this.yaw = 0;
    this.pitch = 0;
  }

  /**
   * Alimenta una lectura del acelerómetro (accelerationIncludingGravity).
   * maxTiltDeg: grados de inclinación desde el centro para alcanzar giro 100% (default 28°).
   */
  updateFromGravity(ax, ay, az, screenAngleDeg = 0, maxTiltDeg = 28) {
    if (ax === null || ay === null || az === null) return false;
    if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az)) return false;
    // Reject bogus (0, 0, 0) readings from restricted WebViews/sensors
    if (Math.hypot(ax, ay, az) < 0.5) return false;

    if (!this.available) {
      this.gx = ax;
      this.gy = ay;
      this.gz = az;
      this.available = true;
    } else {
      // Filtro paso-bajo suave (elimina temblor de manos sin lag perceptible)
      const alpha = 0.25;
      this.gx += (ax - this.gx) * alpha;
      this.gy += (ay - this.gy) * alpha;
      this.gz += (az - this.gz) * alpha;
    }

    const { roll, pitch } = computeTiltAngles(this.gx, this.gy, this.gz, screenAngleDeg);
    this.currentRoll = roll;
    this.currentPitch = pitch;

    if (!this.calibrated) {
      this.calibrate();
      return true;
    }

    const maxRad = (maxTiltDeg * Math.PI) / 180;
    const dRoll = wrapAngleRad(this.currentRoll - this.baseRoll);
    const dPitch = wrapAngleRad(this.currentPitch - this.basePitch);

    // En Android, inclinar el borde derecho hacia abajo -> sx negativo -> queremos girar derecha (yaw < 0)
    // Por lo tanto yaw = +dRoll / maxRad (positivo a la izquierda, negativo a la derecha)
    this.yaw = applyDeadzone(dRoll / maxRad, 0.08, 1.0);
    // Tirar el borde superior del teléfono hacia vos (levantar nariz) -> dPitch positivo -> pitch > 0
    this.pitch = applyDeadzone(dPitch / maxRad, 0.08, 1.0);
    return true;
  }
}
