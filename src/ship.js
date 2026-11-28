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

    // Flight state (comfortable, tactical & enjoyable speed curve for mobile & desktop)
    this.speed = 8.5;
    this.minSpeed = 2.0;
    this.cruiseSpeed = 8.5;
    this.maxSpeed = 18.0;
    this.boostSpeed = 32.0;

    this.shield = 100;
    this.maxShield = 100;
    this.hull = 100;
    this.maxHull = 100;
    this.boostEnergy = 100;
    this.isBoosting = false;
    this.shieldRegenDelay = 0;

    // Horizon-stabilized 360° flight angles (YXZ Euler -> never flips upside down or loses orientation!)
    this.heading = 0;    // Yaw (unlimited 360°)
    this.elevation = 0;  // Pitch (clamped to +/- 65 deg so up/down always stays intuitive)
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

    // Continuous volumetric plasma plumes (outer jet + inner hot core per nozzle)
    this.plumes = [];
    this.plumeTime = 0;
    this.visualThrust = 0.35; // smoothed 0..1.6 thrust level for smooth color/length transitions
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

    this._initThrusterPlumes();
    this.reset();
  }

  _initThrusterPlumes() {
    const vertexShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uThrust;

      void main() {
        vUv = uv;
        vec3 pos = position;

        // Taper smoothly toward the tail (uv.y = 0 at nozzle, 1 at tip)
        float along = 1.0 - uv.y; // 0 at nozzle mouth, 1 at tail tip
        float flutter = sin(along * 16.0 - uTime * (22.0 + uThrust * 18.0)) * 0.035 * along * (0.5 + uThrust);
        pos.x *= (1.0 + flutter);
        pos.y *= (1.0 + flutter);

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `;

    const fragmentShader = /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uThrust;
      uniform vec3 uColorBase;
      uniform vec3 uColorTip;
      uniform float uIntensity;
      uniform float uIsCore;

      void main() {
        // along: 0.0 right at nozzle exit -> 1.0 at far tip
        float along = 1.0 - vUv.y;

        // Smooth continuous fade from nozzle to tip (no balls/gaps)
        float lengthFade = pow(1.0 - along, uIsCore > 0.5 ? 2.1 : 1.55);
        // Tiny soft entry right inside nozzle
        float entrySoft = smoothstep(0.0, 0.06, along);

        // Soft volumetric edge falloff so cone feels like plasma gas, not solid geometry
        float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float edgeFade = pow(ndv, uIsCore > 0.5 ? 1.15 : 1.65);

        // High-speed plasma flow + subtle shock-diamond rings when accelerating / boosting
        float flow = 0.88 + 0.12 * sin(along * 24.0 - uTime * (28.0 + uThrust * 24.0));
        float shock = 1.0 + 0.28 * max(0.0, uThrust - 0.55) * pow(max(0.0, sin(along * 18.0 - uTime * 14.0)), 4.0);

        vec3 col = mix(uColorBase, uColorTip, smoothstep(0.05, 0.85, along));
        float alpha = lengthFade * entrySoft * edgeFade * flow * uIntensity;

        gl_FragColor = vec4(col * shock * (1.0 + uThrust * 0.45), clamp(alpha, 0.0, 1.0));
      }
    `;

    // Cone/tapered cylinder anchored at z=0 (nozzle) extending toward +Z (behind ship)
    // CylinderGeometry default: Y from +0.5 (top) to -0.5 (bottom).
    // After translate(0, -0.5, 0) -> Y from 0 to -1; rotateX(-PI/2) -> Z from 0 to +1!
    const outerGeom = new THREE.CylinderGeometry(0.24, 0.015, 1.0, 20, 10, true);
    outerGeom.translate(0, -0.5, 0);
    outerGeom.rotateX(-Math.PI / 2);

    const coreGeom = new THREE.CylinderGeometry(0.13, 0.008, 1.0, 16, 8, true);
    coreGeom.translate(0, -0.5, 0);
    coreGeom.rotateX(-Math.PI / 2);

    const nozzlePositions = [
      new THREE.Vector3(-0.78, 0.10, 2.04),
      new THREE.Vector3(0.78, 0.10, 2.04),
    ];

    for (const pos of nozzlePositions) {
      const outerMat = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uThrust: { value: 0.35 },
          uColorBase: { value: new THREE.Color(0x38d9ff) },
          uColorTip: { value: new THREE.Color(0x0c58d6) },
          uIntensity: { value: 0.92 },
          uIsCore: { value: 0.0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });

      const coreMat = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          uTime: { value: 0 },
          uThrust: { value: 0.35 },
          uColorBase: { value: new THREE.Color(0xd8f8ff) },
          uColorTip: { value: new THREE.Color(0x38b6ff) },
          uIntensity: { value: 1.0 },
          uIsCore: { value: 1.0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });

      const outerMesh = new THREE.Mesh(outerGeom, outerMat);
      outerMesh.position.copy(pos);
      this.visual.add(outerMesh);

      const coreMesh = new THREE.Mesh(coreGeom, coreMat);
      coreMesh.position.copy(pos);
      this.visual.add(coreMesh);

      this.plumes.push({ outerMesh, outerMat, coreMesh, coreMat });
    }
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
    this.heading = 0;
    this.elevation = 0;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.visualBank = 0;
    this.visualPitch = 0;
    this.shakeIntensity = 0;
    this.camCurrentPos.set(0, 1.85, 5.8);
    this.camLookTarget.set(0, 0.35, -32);
    this.camera.up.set(0, 1, 0);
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
      this.camera.up.set(0, 1, 0);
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
      this.boostEnergy = Math.min(100, this.boostEnergy + 20 * dt);
      let targetSpeed = this.speed;
      if (input.throttle > 0) targetSpeed = Math.min(this.maxSpeed, this.speed + 12 * dt);
      else if (input.throttle < 0) targetSpeed = Math.max(this.minSpeed, this.speed - 16 * dt);
      else targetSpeed = THREE.MathUtils.lerp(this.speed, this.cruiseSpeed, 1 - Math.exp(-1.2 * dt));
      this.speed = targetSpeed;
    }

    // 2. Horizon-Stabilized 360° Steering (left/right/up/down NEVER invert or flip upside down)
    const yawInput = input.yaw + input.mouseX * -0.95;
    const pitchInput = input.pitch + input.mouseY * -0.8;

    const damp = 1 - Math.exp(-7.5 * dt);
    this.yawVel = THREE.MathUtils.lerp(this.yawVel, yawInput * 1.15, damp);
    this.pitchVel = THREE.MathUtils.lerp(this.pitchVel, pitchInput * 0.95, damp);

    this.heading += this.yawVel * dt;
    this.elevation = THREE.MathUtils.clamp(
      this.elevation + this.pitchVel * dt,
      -Math.PI * 0.36, // -65 deg max dive
      Math.PI * 0.36   // +65 deg max climb
    );

    const euler = new THREE.Euler(this.elevation, this.heading, 0, 'YXZ');
    this.root.quaternion.setFromEuler(euler);

    // Forward movement
    const fwd = this.getForwardDir();
    this.root.position.addScaledVector(fwd, this.speed * dt);

    // Soft sector boundary turnback so player stays in the rich asteroid sector
    const distFromOrigin = this.root.position.length();
    if (distFromOrigin > SECTOR_RADIUS * 1.08) {
      const pullDir = this.root.position.clone().negate().normalize();
      this.root.position.addScaledVector(pullDir, (distFromOrigin - SECTOR_RADIUS * 1.08) * 0.5);
    }

    // Visual banking & pitch tilt (cinematic Star Wars feel while keeping horizon stable)
    this.visualBank = THREE.MathUtils.lerp(this.visualBank, this.yawVel * 0.45 + input.roll * 0.55, 1 - Math.exp(-7 * dt));
    this.visualPitch = THREE.MathUtils.lerp(this.visualPitch, this.pitchVel * 0.14, 1 - Math.exp(-7 * dt));
    this.visual.rotation.z = this.visualBank;
    this.visual.rotation.x = this.visualPitch;

    // Shield passive recharge (generous so mobile combat feels fair)
    if (this.shieldRegenDelay > 0) {
      this.shieldRegenDelay -= dt;
    } else if (this.shield < this.maxShield) {
      this.shield = Math.min(this.maxShield, this.shield + 12.0 * dt);
    }

    // 3. Thruster bloom & continuous volumetric plasma plumes
    const speedRatio = this.speed / this.maxSpeed;
    this._updateThrusters(dt, speedRatio, this.isBoosting, input.throttle);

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

  _updateThrusters(dt, speedRatio, isBoosting, throttleInput = 0) {
    this.plumeTime += dt;
    const pulse = 0.95 + Math.sin(this.plumeTime * 36) * 0.05;

    // Distinct thrust regimes:
    // Brake ~0.12 | Cruise ~0.42 | Accelerate ~0.92 | Turbo ~1.55
    let targetThrust = 0.42;
    if (isBoosting) targetThrust = 1.55;
    else if (throttleInput > 0) targetThrust = 0.92 + Math.max(0, speedRatio - 0.5) * 0.25;
    else if (throttleInput < 0) targetThrust = 0.14;
    else targetThrust = 0.25 + Math.min(0.65, speedRatio * 0.48);

    this.visualThrust = THREE.MathUtils.lerp(this.visualThrust, targetThrust, 1 - Math.exp(-7.5 * dt));
    const th = this.visualThrust;

    // Color transitions:
    // Cruise: bright cyan (#38d9ff) -> Accel: deeper cobalt blue (#1266ff) -> Turbo: intense deep indigo-blue (#1d36ff)
    const cCruiseBase = new THREE.Color(0x3ce0ff);
    const cAccelBase = new THREE.Color(0x1668ff);
    const cTurboBase = new THREE.Color(0x2840ff);

    const cCruiseTip = new THREE.Color(0x1482e8);
    const cAccelTip = new THREE.Color(0x0a2ca8);
    const cTurboTip = new THREE.Color(0x3a1aff);

    const baseCol = new THREE.Color();
    const tipCol = new THREE.Color();
    if (th <= 0.95) {
      const t = THREE.MathUtils.clamp((th - 0.38) / 0.57, 0, 1);
      baseCol.lerpColors(cCruiseBase, cAccelBase, t);
      tipCol.lerpColors(cCruiseTip, cAccelTip, t);
    } else {
      const t = THREE.MathUtils.clamp((th - 0.95) / 0.6, 0, 1);
      baseCol.lerpColors(cAccelBase, cTurboBase, t);
      tipCol.lerpColors(cAccelTip, cTurboTip, t);
    }

    // Core stays hot bright white-cyan -> electric blue-white on turbo
    const coreBase = new THREE.Color(0xe6fbff).lerp(new THREE.Color(0xa6ccff), THREE.MathUtils.clamp((th - 0.4) / 1.1, 0, 1));
    const coreTip = baseCol.clone();

    for (const mesh of this.thrusterMeshes) {
      if (mesh.material) {
        mesh.material.emissiveIntensity = (1.9 + th * 1.9) * pulse;
        if (mesh.material.emissive) mesh.material.emissive.copy(baseCol);
      }
    }

    if (this.thrusterLight) {
      this.thrusterLight.intensity = (2.0 + th * 3.4) * pulse;
      this.thrusterLight.color.copy(baseCol);
    }

    // Continuous tapered plume length & width by engine power:
    // Brake ~0.95u | Cruise ~1.65u | Accel ~2.65u | Turbo ~3.95u
    const outerLen = (0.72 + th * 2.1) * pulse;
    const outerWidth = 0.88 + Math.min(0.45, th * 0.28);
    const coreLen = outerLen * 0.68;
    const coreWidth = 0.85 + Math.min(0.4, th * 0.25);

    for (const p of this.plumes) {
      p.outerMesh.scale.set(outerWidth, outerWidth, outerLen);
      p.outerMat.uniforms.uTime.value = this.plumeTime;
      p.outerMat.uniforms.uThrust.value = th;
      p.outerMat.uniforms.uColorBase.value.copy(baseCol);
      p.outerMat.uniforms.uColorTip.value.copy(tipCol);
      p.outerMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(0.65 + th * 0.26, 0.55, 1.0);

      p.coreMesh.scale.set(coreWidth, coreWidth, coreLen);
      p.coreMat.uniforms.uTime.value = this.plumeTime;
      p.coreMat.uniforms.uThrust.value = th;
      p.coreMat.uniforms.uColorBase.value.copy(coreBase);
      p.coreMat.uniforms.uColorTip.value.copy(coreTip);
      p.coreMat.uniforms.uIntensity.value = THREE.MathUtils.clamp(0.75 + th * 0.22, 0.65, 1.0);
    }
  }
}
