import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { SECTOR_RADIUS } from './environment.js';

export class PlayerShip {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;

    this.root = new THREE.Group();
    this.visual = new THREE.Group(); // Used for banking/tilt visual polish
    this.root.add(this.visual);
    this.scene.add(this.root);

    this.thrusterMeshes = [];
    this.thrusterLight = null;

    // Flight state
    this.speed = 26;
    this.minSpeed = 6;
    this.cruiseSpeed = 30;
    this.maxSpeed = 62;
    this.boostSpeed = 108;

    this.shield = 100;
    this.maxShield = 100;
    this.hull = 100;
    this.maxHull = 100;
    this.boostEnergy = 100;
    this.isBoosting = false;
    this.shieldRegenDelay = 0;

    // Smooth angular rates
    this.yawVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.visualBank = 0;
    this.visualPitch = 0;

    // Camera inertia & shake
    this.camCurrentPos = new THREE.Vector3(0, 3.2, 10);
    this.camLookTarget = new THREE.Vector3(0, 0, -20);
    this.shakeIntensity = 0;

    // 4 cannon muzzles matching Aegis-9 Strike Fighter geometry (scaled x1.22)
    this.muzzles = [
      new THREE.Vector3(-0.41, -0.10, -2.46),
      new THREE.Vector3(0.41, -0.10, -2.46),
      new THREE.Vector3(-2.10, -0.12, -0.83),
      new THREE.Vector3(2.10, -0.12, -0.83),
    ];
    this.muzzleIndex = 0;

    // Thruster trail particle pool
    this.trailCount = 120;
    this.trailParticles = [];
    this.trailPoints = null;
    this.trailCursor = 0;
  }

  async init(onProgress) {
    onProgress?.('Cargando Aegis-9 Strike Fighter PBR...');
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync('./models/nave_optimizada.glb');
    const model = gltf.scene;
    // Align nose to -Z forward, twin rear exhaust nozzles to +Z, and scale up for crisp detail visibility
    model.rotation.y = Math.PI;
    model.scale.setScalar(1.22);

    model.traverse((child) => {
      if (child.isMesh) {
        const name = child.name || '';
        if (name.includes('Thruster')) {
          // Place emissive thruster cores inside the real rear exhaust nozzles
          const isLeft = name.includes('_L');
          const isCore = name.includes('Core');
          child.position.set(isLeft ? -0.64 : 0.64, 0.08, isCore ? -1.72 : -1.66);
          this.thrusterMeshes.push(child);
          if (child.material) {
            child.material.emissiveIntensity = 2.6;
            child.material.toneMapped = false;
          }
        } else if (name.includes('NavLight') || name.includes('Cockpit_Interior')) {
          if (child.material) {
            child.material.toneMapped = false;
          }
        } else if (child.material) {
          child.material.envMapIntensity = 1.25;
        }
      }
    });

    this.visual.add(model);

    // Dynamic engine glow light illuminating rear fuselage/wings
    this.thrusterLight = new THREE.PointLight(0x38d9ff, 3.2, 16, 1.8);
    this.thrusterLight.position.set(0, 0.15, 2.35);
    this.visual.add(this.thrusterLight);

    this._initThrusterTrail();
    this.reset();
  }

  _initThrusterTrail() {
    const positions = new Float32Array(this.trailCount * 3);
    const colors = new Float32Array(this.trailCount * 3);
    for (let i = 0; i < this.trailCount; i++) {
      positions[i * 3 + 1] = -99999;
      this.trailParticles.push({
        pos: new THREE.Vector3(0, -99999, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.35,
      });
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 64;
    glowCanvas.height = 64;
    const gctx = glowCanvas.getContext('2d');
    const g = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(90,225,255,0.85)');
    g.addColorStop(0.7, 'rgba(20,130,255,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    gctx.fillStyle = g;
    gctx.fillRect(0, 0, 64, 64);
    const trailTex = new THREE.CanvasTexture(glowCanvas);

    const mat = new THREE.PointsMaterial({
      size: 1.05,
      map: trailTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.trailPoints = new THREE.Points(geom, mat);
    this.trailPoints.frustumCulled = false;
    this.scene.add(this.trailPoints);
  }

  reset() {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.visual.rotation.set(0, 0, 0);
    this.speed = this.cruiseSpeed;
    this.shield = this.maxShield;
    this.hull = this.maxHull;
    this.boostEnergy = 100;
    this.isBoosting = false;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.visualBank = 0;
    this.visualPitch = 0;
    this.shakeIntensity = 0;
    this.camCurrentPos.set(0, 1.85, 5.8);
  }

  addShake(amount) {
    this.shakeIntensity = Math.min(1.8, this.shakeIntensity + amount);
  }

  takeDamage(amount) {
    this.shieldRegenDelay = 3.2;
    this.addShake(0.65);
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount);
      this.shield -= absorbed;
      const leftover = amount - absorbed;
      if (leftover > 0) this.hull = Math.max(0, this.hull - leftover);
    } else {
      this.hull = Math.max(0, this.hull - amount);
    }
    return this.hull <= 0;
  }

  healShield(amount) {
    this.shield = Math.min(this.maxShield, this.shield + amount);
    this.hull = Math.min(this.maxHull, this.hull + amount * 0.25);
  }

  getNextMuzzleWorld() {
    const local = this.muzzles[this.muzzleIndex % this.muzzles.length].clone();
    this.muzzleIndex++;
    this.visual.localToWorld(local);
    return local;
  }

  getForwardDir(out = new THREE.Vector3()) {
    return out.set(0, 0, -1).applyQuaternion(this.root.quaternion).normalize();
  }

  update(dt, input, isPlaying) {
    if (!isPlaying) {
      // Cinematic close-up idle orbit on start screen
      this.root.rotation.y += dt * 0.22;
      this.visual.rotation.z = Math.sin(performance.now() * 0.0012) * 0.09;
      const t = performance.now() * 0.00035;
      const camPos = new THREE.Vector3(Math.sin(t) * 6.0, 1.85 + Math.sin(t * 1.4) * 0.45, Math.cos(t) * 6.0);
      this.camera.position.lerp(camPos, 1 - Math.exp(-3 * dt));
      this.camera.lookAt(this.root.position);
      this._updateThrusters(dt, 0.35, false);
      return;
    }

    // 1. Speed & Turbo
    const wantsBoost = input.boost && this.boostEnergy > 4;
    this.isBoosting = wantsBoost;
    if (this.isBoosting) {
      this.boostEnergy = Math.max(0, this.boostEnergy - 32 * dt);
      this.speed = THREE.MathUtils.lerp(this.speed, this.boostSpeed, 1 - Math.exp(-5.5 * dt));
      this.addShake(0.03);
    } else {
      this.boostEnergy = Math.min(100, this.boostEnergy + 18 * dt);
      let targetSpeed = this.speed;
      if (input.throttle > 0) targetSpeed = Math.min(this.maxSpeed, this.speed + 42 * dt);
      else if (input.throttle < 0) targetSpeed = Math.max(this.minSpeed, this.speed - 46 * dt);
      else targetSpeed = THREE.MathUtils.lerp(this.speed, this.cruiseSpeed, 1 - Math.exp(-0.8 * dt));
      this.speed = targetSpeed;
    }

    // 2. Smooth 360° Steering (Keyboard + gentle Mouse steering)
    const yawInput = input.yaw + input.mouseX * -1.15;
    const pitchInput = input.pitch + input.mouseY * -0.95;
    const rollInput = input.roll;

    const damp = 1 - Math.exp(-8.5 * dt);
    this.yawVel = THREE.MathUtils.lerp(this.yawVel, yawInput * 1.65, damp);
    this.pitchVel = THREE.MathUtils.lerp(this.pitchVel, pitchInput * 1.35, damp);
    this.rollVel = THREE.MathUtils.lerp(this.rollVel, rollInput * 2.4, damp);

    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yawVel * dt);
    const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.pitchVel * dt);
    const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.rollVel * dt);

    this.root.quaternion.multiply(qYaw).multiply(qPitch).multiply(qRoll).normalize();

    // Forward movement
    const fwd = this.getForwardDir();
    this.root.position.addScaledVector(fwd, this.speed * dt);

    // Soft sector boundary turnback so player stays in the rich asteroid sector
    const distFromOrigin = this.root.position.length();
    if (distFromOrigin > SECTOR_RADIUS * 1.08) {
      const pullDir = this.root.position.clone().negate().normalize();
      this.root.position.addScaledVector(pullDir, (distFromOrigin - SECTOR_RADIUS * 1.08) * 0.5);
    }

    // Visual banking & pitch tilt (cinematic Star Wars feel)
    this.visualBank = THREE.MathUtils.lerp(this.visualBank, this.yawVel * 0.42, 1 - Math.exp(-7 * dt));
    this.visualPitch = THREE.MathUtils.lerp(this.visualPitch, this.pitchVel * 0.14, 1 - Math.exp(-7 * dt));
    this.visual.rotation.z = this.visualBank;
    this.visual.rotation.x = this.visualPitch;

    // Shield passive recharge
    if (this.shieldRegenDelay > 0) {
      this.shieldRegenDelay -= dt;
    } else if (this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + 7.5 * dt);
    }

    // 3. Thruster bloom & particle trail
    const speedRatio = this.speed / this.maxSpeed;
    this._updateThrusters(dt, speedRatio, this.isBoosting);

    // 4. Third-person cinematic chase camera (closer so Aegis-9 PBR details pop clearly on mobile)
    const isPortrait = window.innerHeight > window.innerWidth;
    const baseFov = isPortrait ? 58 : 54;
    const targetFov = this.isBoosting ? baseFov + 13 : baseFov + Math.min(6, speedRatio * 5);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-6 * dt));
    this.camera.updateProjectionMatrix();

    const chaseDist = isPortrait ? (this.isBoosting ? 7.2 : 6.4) : (this.isBoosting ? 6.2 : 5.4);
    const localOffset = new THREE.Vector3(
      -this.yawVel * 0.62,
      1.68 - this.pitchVel * 0.35,
      chaseDist
    );
    const desiredCamPos = localOffset.applyQuaternion(this.root.quaternion).add(this.root.position);
    this.camCurrentPos.lerp(desiredCamPos, 1 - Math.exp(-9.5 * dt));

    // Apply camera shake
    this.shakeIntensity = Math.max(0, this.shakeIntensity - 2.6 * dt);
    const shake = new THREE.Vector3(
      (Math.random() - 0.5) * this.shakeIntensity,
      (Math.random() - 0.5) * this.shakeIntensity,
      (Math.random() - 0.5) * this.shakeIntensity * 0.5
    );

    this.camera.position.copy(this.camCurrentPos).add(shake);

    const lookAhead = new THREE.Vector3(0, 0.35, -32)
      .applyQuaternion(this.root.quaternion)
      .add(this.root.position);
    this.camLookTarget.lerp(lookAhead, 1 - Math.exp(-14 * dt));

    const shipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.root.quaternion);
    this.camera.up.lerp(shipUp, 1 - Math.exp(-8 * dt)).normalize();
    this.camera.lookAt(this.camLookTarget);
  }

  _updateThrusters(dt, speedRatio, isBoosting) {
    const pulse = 0.92 + Math.sin(performance.now() * 0.03) * 0.08;
    const glowScale = isBoosting ? 1.55 : 0.85 + speedRatio * 0.4;

    for (const mesh of this.thrusterMeshes) {
      mesh.scale.set(1, 1, glowScale * pulse);
      if (mesh.material) {
        mesh.material.emissiveIntensity = (isBoosting ? 4.8 : 2.2 + speedRatio * 1.4) * pulse;
      }
    }
    if (this.thrusterLight) {
      this.thrusterLight.intensity = (isBoosting ? 6.5 : 2.4 + speedRatio * 1.8) * pulse;
      this.thrusterLight.color.setHex(isBoosting ? 0x8beeff : 0x38d9ff);
    }

    // Spawn 2 particles per frame from left & right rear nozzles (scaled x1.22)
    const fwd = this.getForwardDir();
    const nozzleOffsets = [
      new THREE.Vector3(-0.78, 0.10, 2.15),
      new THREE.Vector3(0.78, 0.10, 2.15),
    ];

    for (const off of nozzleOffsets) {
      const p = this.trailParticles[this.trailCursor % this.trailCount];
      this.trailCursor++;
      const worldPos = off.clone();
      this.visual.localToWorld(worldPos);
      p.pos.copy(worldPos);
      p.vel.copy(fwd).multiplyScalar(-(18 + (isBoosting ? 28 : 0))).add(
        new THREE.Vector3((Math.random() - 0.5) * 1.8, (Math.random() - 0.5) * 1.8, (Math.random() - 0.5) * 1.8)
      );
      p.maxLife = isBoosting ? 0.42 : 0.26;
      p.life = p.maxLife;
    }

    const posAttr = this.trailPoints.geometry.attributes.position;
    const colAttr = this.trailPoints.geometry.attributes.color;
    for (let i = 0; i < this.trailCount; i++) {
      const p = this.trailParticles[i];
      if (p.life > 0) {
        p.life -= dt;
        p.pos.addScaledVector(p.vel, dt);
        const t = Math.max(0, p.life / p.maxLife);
        posAttr.setXYZ(i, p.pos.x, p.pos.y, p.pos.z);
        colAttr.setXYZ(i, isBoosting ? 0.65 * t : 0.2 * t, 0.85 * t, 1.0 * t);
      } else {
        posAttr.setXYZ(i, 0, -99999, 0);
        colAttr.setXYZ(i, 0, 0, 0);
      }
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
  }
}
