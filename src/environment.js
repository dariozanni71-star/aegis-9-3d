import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const SECTOR_RADIUS = 320;

export class SpaceEnvironment {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.asteroids = []; // { meshIndex, instanceId, pos, rot, rotSpeed, scale, radius, hp, alive }
    this.instancedMeshes = [];
    this.dummy = new THREE.Object3D();
    this.dustPoints = null;
  }

  async init(onProgress) {
    // 1. Skybox 360 + PBR Environment Map (PMREM)
    onProgress?.('Cargando skybox espacial y mapa PBR...');
    const texLoader = new THREE.TextureLoader();
    const skyTex = await texLoader.loadAsync('./textures/skybox_nebulosa_sector.jpg');
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    skyTex.colorSpace = THREE.SRGBColorSpace;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(skyTex);

    this.scene.background = skyTex;
    this.scene.environment = envRT.texture;
    this.scene.environmentIntensity = 1.15;
    pmrem.dispose();

    // 2. Cinematic Space Lighting (warm star key + cool nebula fill + subtle rim)
    const sun = new THREE.DirectionalLight(0xfff0dd, 3.2);
    sun.position.set(140, 95, 110);
    this.scene.add(sun);

    const nebulaFill = new THREE.HemisphereLight(0x3a78c9, 0x1a1026, 0.85);
    this.scene.add(nebulaFill);

    const rimLight = new THREE.DirectionalLight(0x46b8ff, 1.35);
    rimLight.position.set(-120, -40, -140);
    this.scene.add(rimLight);

    // 3. Space dust particles (gives crisp 3D speed sensation in open space)
    this._createSpaceDust();

    // 4. Load 3 PBR asteroid GLBs and build 240 instanced asteroids (60 FPS)
    onProgress?.('Generando campo de 240 asteroides PBR...');
    const gltfLoader = new GLTFLoader();
    const paths = [
      './models/asteroide_1.glb',
      './models/asteroide_2.glb',
      './models/asteroide_3.glb',
    ];
    const loaded = await Promise.all(paths.map((p) => gltfLoader.loadAsync(p)));

    const totalAsteroids = 165;
    const perType = Math.floor(totalAsteroids / paths.length);

    loaded.forEach((gltf, typeIdx) => {
      let geom = null;
      let mat = null;
      gltf.scene.traverse((child) => {
        if (child.isMesh && !geom) {
          geom = child.geometry;
          mat = child.material;
          if (mat) {
            mat.vertexColors = true;
            mat.roughness = Math.min(0.95, mat.roughness ?? 0.88);
          }
        }
      });

      const inst = new THREE.InstancedMesh(geom, mat, perType);
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

      for (let i = 0; i < perType; i++) {
        // Random spherical distribution, keeping a wide safe spawn clearing around origin (r > 56)
        const pos = this._randomSectorPos(56, SECTOR_RADIUS);
        const scale = 2.2 + Math.pow(Math.random(), 2.2) * 11.5;
        const rot = new THREE.Euler(
          Math.random() * Math.PI * 2,
          Math.random() * Math.PI * 2,
          Math.random() * Math.PI * 2
        );
        const rotSpeed = new THREE.Vector3(
          (Math.random() - 0.5) * 0.28,
          (Math.random() - 0.5) * 0.28,
          (Math.random() - 0.5) * 0.28
        );

        this.dummy.position.copy(pos);
        this.dummy.rotation.copy(rot);
        this.dummy.scale.setScalar(scale);
        this.dummy.updateMatrix();
        inst.setMatrixAt(i, this.dummy.matrix);

        this.asteroids.push({
          meshIndex: typeIdx,
          instanceId: i,
          pos,
          rot,
          rotSpeed,
          scale,
          radius: scale * 1.05,
          hp: Math.ceil(scale * 0.9),
          alive: true,
        });
      }

      inst.instanceMatrix.needsUpdate = true;
      this.scene.add(inst);
      this.instancedMeshes.push(inst);
    });
  }

  _randomSectorPos(minR, maxR) {
    const dir = new THREE.Vector3(
      Math.random() * 2 - 1,
      (Math.random() * 2 - 1) * 0.72,
      Math.random() * 2 - 1
    ).normalize();
    const r = minR + Math.cbrt(Math.random()) * (maxR - minR);
    return dir.multiplyScalar(r);
  }

  _createSpaceDust() {
    const count = 1400;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const spread = 240;

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * spread;
      positions[i * 3 + 1] = (Math.random() - 0.5) * spread;
      positions[i * 3 + 2] = (Math.random() - 0.5) * spread;

      const tint = Math.random();
      if (tint > 0.75) {
        colors[i * 3] = 0.65; colors[i * 3 + 1] = 0.88; colors[i * 3 + 2] = 1.0;
      } else if (tint < 0.2) {
        colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.85; colors[i * 3 + 2] = 0.65;
      } else {
        colors[i * 3] = 0.85; colors[i * 3 + 1] = 0.92; colors[i * 3 + 2] = 0.98;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const spriteCanvas = document.createElement('canvas');
    spriteCanvas.width = 64;
    spriteCanvas.height = 64;
    const sctx = spriteCanvas.getContext('2d');
    const grad = sctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(210,240,255,0.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
    const dustTex = new THREE.CanvasTexture(spriteCanvas);

    const mat = new THREE.PointsMaterial({
      size: 0.9,
      map: dustTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.dustPoints = new THREE.Points(geom, mat);
    this.scene.add(this.dustPoints);
  }

  damageAsteroid(ast, dmg = 1) {
    if (!ast.alive) return false;
    ast.hp -= dmg;
    if (ast.hp <= 0) {
      ast.alive = false;
      const inst = this.instancedMeshes[ast.meshIndex];
      this.dummy.position.set(0, -99999, 0);
      this.dummy.scale.setScalar(0.0001);
      this.dummy.updateMatrix();
      inst.setMatrixAt(ast.instanceId, this.dummy.matrix);
      inst.instanceMatrix.needsUpdate = true;
      return true;
    }
    return false;
  }

  resetAsteroids() {
    for (const ast of this.asteroids) {
      if (!ast.alive) {
        ast.alive = true;
        ast.hp = Math.ceil(ast.scale * 0.9);
      }
    }
  }

  update(dt, shipPos) {
    // Rotate asteroids smoothly
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      if (!a.alive) continue;
      a.rot.x += a.rotSpeed.x * dt;
      a.rot.y += a.rotSpeed.y * dt;
      a.rot.z += a.rotSpeed.z * dt;
      this.dummy.position.copy(a.pos);
      this.dummy.rotation.copy(a.rot);
      this.dummy.scale.setScalar(a.scale);
      this.dummy.updateMatrix();
      this.instancedMeshes[a.meshIndex].setMatrixAt(a.instanceId, this.dummy.matrix);
    }
    for (const inst of this.instancedMeshes) {
      inst.instanceMatrix.needsUpdate = true;
    }

    // Wrap space dust around ship so you always feel motion anywhere in the 3D sector
    if (this.dustPoints && shipPos) {
      const posAttr = this.dustPoints.geometry.attributes.position;
      const arr = posAttr.array;
      const half = 120;
      const full = 240;
      for (let i = 0; i < arr.length; i += 3) {
        let dx = arr[i] - shipPos.x;
        let dy = arr[i + 1] - shipPos.y;
        let dz = arr[i + 2] - shipPos.z;
        if (dx > half) arr[i] -= full; else if (dx < -half) arr[i] += full;
        if (dy > half) arr[i + 1] -= full; else if (dy < -half) arr[i + 1] += full;
        if (dz > half) arr[i + 2] -= full; else if (dz < -half) arr[i + 2] += full;
      }
      posAttr.needsUpdate = true;
    }
  }
}
