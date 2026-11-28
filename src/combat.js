import * as THREE from 'three';
import { SECTOR_RADIUS } from './environment.js';

export class CombatSystem {
  constructor(scene, sound) {
    this.scene = scene;
    this.sound = sound;

    this.playerBolts = [];
    this.enemyBolts = [];
    this.enemies = [];
    this.beacons = [];
    this.explosions = [];

    this.fireCooldown = 0;
    this.wave = 1;
    this.score = 0;
    this.targetsCleared = 0;
    this.waveTargetCount = 5;

    // Shared geometries & bloom-ready emissive materials
    this.laserGeom = new THREE.CylinderGeometry(0.08, 0.08, 4.4, 6);
    this.laserGeom.rotateX(Math.PI / 2);
    this.playerLaserMat = new THREE.MeshBasicMaterial({ color: 0x54f0ff, toneMapped: false });
    this.enemyLaserMat = new THREE.MeshBasicMaterial({ color: 0xff4655, toneMapped: false });

    this.expGeom = new THREE.IcosahedronGeometry(0.42, 0);
    this.expMatHot = new THREE.MeshBasicMaterial({ color: 0xffb347, toneMapped: false });
    this.expMatCyan = new THREE.MeshBasicMaterial({ color: 0x4de8ff, toneMapped: false });

    // Shared enemy & beacon geometries/materials (prevents GPU memory leaks across waves)
    this.enemyBodyMat = new THREE.MeshStandardMaterial({
      color: 0x353c48,
      metalness: 0.82,
      roughness: 0.32,
    });
    this.enemyCoreMat = new THREE.MeshBasicMaterial({ color: 0xff3b4e, toneMapped: false });
    this.enemyCoreGeom = new THREE.OctahedronGeometry(1.15, 1);
    this.enemyRingGeom = new THREE.TorusGeometry(1.75, 0.2, 8, 20);
    this.enemyEyeGeom = new THREE.SphereGeometry(0.62, 12, 12);

    this.beaconCrystalMat = new THREE.MeshBasicMaterial({ color: 0x42f59b, toneMapped: false });
    this.beaconRingMat = new THREE.MeshStandardMaterial({ color: 0x2a6650, metalness: 0.7, roughness: 0.25 });
    this.beaconCrystalGeom = new THREE.OctahedronGeometry(1.2, 0);
    this.beaconRingGeom = new THREE.TorusGeometry(2.2, 0.14, 8, 24);
  }

  reset() {
    this._clearList(this.playerBolts);
    this._clearList(this.enemyBolts);
    this._clearList(this.enemies);
    this._clearList(this.beacons);
    this._clearExplosions();

    this.wave = 1;
    this.score = 0;
    this.targetsCleared = 0;
    this.spawnWave(1);
  }

  _clearList(list) {
    for (const item of list) {
      if (item.mesh) this.scene.remove(item.mesh);
    }
    list.length = 0;
  }

  _clearExplosions() {
    for (const exp of this.explosions) {
      for (const p of exp.particles) this.scene.remove(p.mesh);
    }
    this.explosions.length = 0;
  }

  spawnWave(waveNum) {
    this.wave = waveNum;
    this.targetsCleared = 0;
    this.waveTargetCount = 3 + waveNum;

    // Spawn tactical sentinel drones across the 3D sector
    for (let i = 0; i < this.waveTargetCount; i++) {
      this._spawnEnemy(waveNum);
    }

    // Spawn 2 energy beacons to reward 360° exploration
    this._clearList(this.beacons);
    for (let i = 0; i < 2; i++) {
      this._spawnBeacon();
    }
  }

  _spawnEnemy(waveNum) {
    const group = new THREE.Group();

    const core = new THREE.Mesh(this.enemyCoreGeom, this.enemyBodyMat);
    const ring = new THREE.Mesh(this.enemyRingGeom, this.enemyBodyMat);
    const eye = new THREE.Mesh(this.enemyEyeGeom, this.enemyCoreMat);
    group.add(core, ring, eye);

    // Random position in sector (between 75 and 240 units away)
    const dir = new THREE.Vector3(Math.random() * 2 - 1, (Math.random() - 0.5) * 1.1, Math.random() * 2 - 1).normalize();
    const dist = 80 + Math.random() * (SECTOR_RADIUS * 0.65);
    group.position.copy(dir.multiplyScalar(dist));

    group.scale.setScalar(1.35);
    this.scene.add(group);
    this.enemies.push({
      mesh: group,
      ring,
      hp: 2 + Math.floor((waveNum - 1) * 0.5),
      maxHp: 2 + Math.floor((waveNum - 1) * 0.5),
      speed: 4.2 + waveNum * 0.9,
      fireTimer: 3.0 + Math.random() * 2.4,
      collisionCooldown: 0,
      orbitAngle: Math.random() * Math.PI * 2,
      radius: 3.1,
    });
  }

  _spawnBeacon() {
    const group = new THREE.Group();
    const crystal = new THREE.Mesh(this.beaconCrystalGeom, this.beaconCrystalMat);
    const ring = new THREE.Mesh(this.beaconRingGeom, this.beaconRingMat);
    group.add(crystal, ring);

    const dir = new THREE.Vector3(Math.random() * 2 - 1, (Math.random() - 0.5) * 0.9, Math.random() * 2 - 1).normalize();
    group.position.copy(dir.multiplyScalar(70 + Math.random() * 140));

    this.scene.add(group);
    this.beacons.push({ mesh: group, ring, radius: 5.5 });
  }

  firePlayerLaser(ship) {
    if (this.fireCooldown > 0) return;
    this.fireCooldown = 0.13;

    // Fire 2 alternating cannons at a time for punchy Star Wars feel
    for (let k = 0; k < 2; k++) {
      const origin = ship.getNextMuzzleWorld();
      const dir = ship.getForwardDir();
      const mesh = new THREE.Mesh(this.laserGeom, this.playerLaserMat);
      mesh.position.copy(origin);
      mesh.quaternion.copy(ship.root.quaternion);
      this.scene.add(mesh);

      this.playerBolts.push({
        mesh,
        vel: dir.multiplyScalar(155 + ship.speed),
        life: 1.9,
      });
    }
    this.sound.playLaser();
  }

  spawnExplosion(pos, scale = 1.0, cyan = false) {
    const particles = [];
    const count = Math.floor(14 * scale);
    const mat = cyan ? this.expMatCyan : this.expMatHot;

    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.expGeom, mat);
      m.position.copy(pos);
      m.scale.setScalar((0.4 + Math.random() * 0.9) * scale);
      this.scene.add(m);
      particles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
          .normalize()
          .multiplyScalar((10 + Math.random() * 28) * scale),
      });
    }
    this.explosions.push({ particles, life: 0.65, maxLife: 0.65 });
    this.sound.playExplosion(scale);
  }

  update(dt, ship, env, onBanner, onPlayerHit, onGameOver) {
    if (this.fireCooldown > 0) this.fireCooldown -= dt;

    const shipPos = ship.root.position;

    // 1. Update player lasers & check hits on enemies + asteroids
    for (let i = this.playerBolts.length - 1; i >= 0; i--) {
      const b = this.playerBolts[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);

      let hit = false;

      // Hit enemies (generous mobile-friendly hit radius)
      for (let j = this.enemies.length - 1; j >= 0; j--) {
        const e = this.enemies[j];
        if (b.mesh.position.distanceTo(e.mesh.position) < e.radius + 2.4) {
          hit = true;
          e.hp -= 1;
          if (e.hp <= 0) {
            this.spawnExplosion(e.mesh.position, 1.35, false);
            this.scene.remove(e.mesh);
            this.enemies.splice(j, 1);
            this.targetsCleared++;
            this.score += 250 * this.wave;
            ship.addShake(0.3);
          } else {
            this.spawnExplosion(b.mesh.position, 0.45, true);
          }
          break;
        }
      }

      // Hit asteroids
      if (!hit) {
        for (let j = 0; j < env.asteroids.length; j++) {
          const a = env.asteroids[j];
          if (!a.alive) continue;
          if (b.mesh.position.distanceToSquared(a.pos) < (a.radius + 0.8) ** 2) {
            hit = true;
            const destroyed = env.damageAsteroid(a, 1);
            if (destroyed) {
              this.spawnExplosion(a.pos, Math.min(1.8, a.scale * 0.22), false);
              this.score += 60;
            } else {
              this.spawnExplosion(b.mesh.position, 0.35, false);
            }
            break;
          }
        }
      }

      if (hit || b.life <= 0) {
        this.scene.remove(b.mesh);
        this.playerBolts.splice(i, 1);
      }
    }

    // 2. Update sentinel enemies (patrol / pursue / fire)
    for (const e of this.enemies) {
      e.ring.rotation.x += dt * 2.2;
      e.ring.rotation.y += dt * 1.6;

      const toShip = shipPos.clone().sub(e.mesh.position);
      const dist = toShip.length();

      if (dist > 42) {
        toShip.normalize();
        e.mesh.position.addScaledVector(toShip, e.speed * dt);
      } else {
        // Strafe orbit around player at comfortable tactical distance
        e.orbitAngle += dt * 0.9;
        const tangent = new THREE.Vector3(Math.cos(e.orbitAngle), 0.2, Math.sin(e.orbitAngle));
        e.mesh.position.addScaledVector(tangent, e.speed * 0.8 * dt);
      }
      e.mesh.lookAt(shipPos);

      // Fire plasma bolt when within 120m
      e.fireTimer -= dt;
      if (e.fireTimer <= 0 && dist < 120) {
        e.fireTimer = Math.max(2.0, 3.8 - this.wave * 0.2) + Math.random() * 1.2;
        const boltMesh = new THREE.Mesh(this.laserGeom, this.enemyLaserMat);
        boltMesh.position.copy(e.mesh.position);
        boltMesh.lookAt(shipPos);
        this.scene.add(boltMesh);
        const dir = shipPos.clone().sub(e.mesh.position).normalize();
        this.enemyBolts.push({
          mesh: boltMesh,
          vel: dir.multiplyScalar(32 + this.wave * 3),
          life: 4.0,
        });
      }

      // Collision enemy <-> player (with separation impulse + cooldown to prevent 60fps insta-kill)
      if (e.collisionCooldown > 0) e.collisionCooldown -= dt;
      if (dist < e.radius + 2.0 && e.collisionCooldown <= 0) {
        e.collisionCooldown = 0.85;
        const push = e.mesh.position.clone().sub(shipPos);
        if (push.lengthSq() < 0.001) push.set(0, 0, -1);
        push.normalize();
        e.mesh.position.copy(shipPos).addScaledVector(push, e.radius + 4.0);
        this.spawnExplosion(e.mesh.position, 0.9, false);
        const dead = ship.takeDamage(14);
        this.sound.playHit();
        onPlayerHit?.();
        if (dead) onGameOver?.();
      }
    }

    // 3. Update enemy plasma bolts
    for (let i = this.enemyBolts.length - 1; i >= 0; i--) {
      const b = this.enemyBolts[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);

      if (b.mesh.position.distanceTo(shipPos) < 2.2) {
        this.scene.remove(b.mesh);
        this.enemyBolts.splice(i, 1);
        const dead = ship.takeDamage(8 + this.wave);
        this.sound.playHit();
        onPlayerHit?.();
        if (dead) onGameOver?.();
        continue;
      }

      if (b.life <= 0) {
        this.scene.remove(b.mesh);
        this.enemyBolts.splice(i, 1);
      }
    }

    // 4. Asteroid collision with player
    for (let i = 0; i < env.asteroids.length; i++) {
      const a = env.asteroids[i];
      if (!a.alive) continue;
      const minDist = a.radius + 1.8;
      if (shipPos.distanceToSquared(a.pos) < minDist * minDist) {
        // Bounce ship away & deal hull/shield damage
        const push = shipPos.clone().sub(a.pos).normalize();
        ship.root.position.copy(a.pos).addScaledVector(push, minDist + 1.2);
        this.spawnExplosion(shipPos, 0.8, true);
        const dead = ship.takeDamage(12);
        this.sound.playHit();
        onPlayerHit?.();
        if (dead) onGameOver?.();
      }
    }

    // 5. Energy Beacons pickup
    for (let i = this.beacons.length - 1; i >= 0; i--) {
      const b = this.beacons[i];
      b.mesh.rotation.y += dt * 1.4;
      b.ring.rotation.x += dt * 2.0;

      if (shipPos.distanceTo(b.mesh.position) < b.radius + 2.2) {
        this.scene.remove(b.mesh);
        this.beacons.splice(i, 1);
        ship.healShield(40);
        this.score += 150;
        this.sound.playPickup();
        onBanner?.('BALIZA CAPTURADA // ESCUDOS +40%');
      }
    }

    // 6. Wave completion -> advance sector
    if (this.enemies.length === 0) {
      const nextWave = this.wave + 1;
      this.score += 500 * this.wave;
      this.sound.playPickup();
      this.spawnWave(nextWave);
      onBanner?.(`SECTOR ${String(nextWave).padStart(2, '0')} DESBLOQUEADO`);
    }

    // 7. Explosions decay
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i];
      exp.life -= dt;
      const ratio = Math.max(0, exp.life / exp.maxLife);
      for (const p of exp.particles) {
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.scale.multiplyScalar(0.95);
        p.mesh.rotation.x += dt * 5;
        p.mesh.rotation.y += dt * 4;
      }
      if (ratio <= 0) {
        for (const p of exp.particles) this.scene.remove(p.mesh);
        this.explosions.splice(i, 1);
      }
    }
  }
}
