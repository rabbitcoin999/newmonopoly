// Three.js Scene Manager
// Owns the renderer, camera, lights and graphics-quality application.
// Room decoration, board, tokens etc. are created by GameController and added
// to `scene`.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import eventBus from '../utils/EventBus.js';
import { getQuality } from './GraphicsQuality.js';
import { ChaseCam, CAMERA_MODES, DEFAULT_CAMERA_POSITION, DEFAULT_CAMERA_TARGET } from './ChaseCam.js';

export class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.animationId = null;
    this.clock = new THREE.Clock();

    this.keyLight = null;
    this.fillLight = null;
    this.hemiLight = null;

    this.envMap = null;
    this.envRT = null;

    this.quality = getQuality();
    this.unsubscribeQuality = null;
    this.onWindowResizeBound = () => this.onResize();

    this.init();
  }

  init() {
    // Create scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x15110d);

    // Create camera
    const aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 200);
    this.camera.position.copy(DEFAULT_CAMERA_POSITION);
    this.camera.lookAt(0, 0, 0);

    // Create renderer (created once so MSAA/context stays stable across
    // quality switches - quality only toggles resolution, shadows, env)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    // Create controls - orbit stays inside the room walls
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 13.5;
    this.controls.maxPolarAngle = Math.PI / 2.1; // Prevent going below table
    this.controls.minPolarAngle = 0.15;
    this.controls.target.set(0, 0.15, 0.2);

    // Chase camera (follows the current player's token). Free orbit remains
    // the default; the mode is toggled from the HUD or with the C key.
    this.chaseCam = new ChaseCam(this.camera, this.controls);

    // Setup lighting
    this.setupLighting();

    this.fitCamera(aspect);

    // Apply persisted graphics preset (and react to live changes)
    this.applyQuality(this.quality);
    this.unsubscribeQuality = eventBus.on('graphics:qualityChanged', ({ quality }) => {
      this.applyQuality(quality);
    });

    // Handle resize
    window.addEventListener('resize', this.onWindowResizeBound);

    // Start render loop
    this.animate();
  }

  setupLighting() {
    // Warm/cool hemisphere for soft ambient fill (also colors shadow sides)
    this.hemiLight = new THREE.HemisphereLight(0xfff1dc, 0x3a2a1e, 1.0);
    this.scene.add(this.hemiLight);

    // Main shadow-casting key light above the table
    const keyLight = new THREE.DirectionalLight(0xfff0d8, 2.5);
    keyLight.position.set(6, 14, 6);
    keyLight.target.position.set(0, 0, 0);
    keyLight.castShadow = true;
    const shadow = keyLight.shadow;
    shadow.mapSize.width = 1024;
    shadow.mapSize.height = 1024;
    shadow.camera.near = 0.5;
    shadow.camera.far = 40;
    shadow.camera.left = -8;
    shadow.camera.right = 8;
    shadow.camera.top = 8;
    shadow.camera.bottom = -8;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.02;
    this.scene.add(keyLight);
    this.scene.add(keyLight.target);
    this.keyLight = keyLight;

    // Cool fill from the opposite side, no shadows
    this.fillLight = new THREE.DirectionalLight(0x9fb8ff, 0.65);
    this.fillLight.position.set(-7, 8, -6);
    this.scene.add(this.fillLight);

    // Note: warm point lights (fireplace, floor lamp) live in Room.js and are
    // toggled by the active graphics preset.
  }

  // Lazily build the PMREM environment map (only when a preset enables it)
  ensureEnvironment() {
    if (this.envMap) return this.envMap;
    if (!this.renderer) return null;
    if (this.renderer.getContext().isContextLost?.()) return null;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new RoomEnvironment(this.renderer);
    const envRT = pmrem.fromScene(envScene, 0.04);
    this.envRT = envRT;
    this.envMap = envRT.texture;

    envScene.dispose();
    pmrem.dispose();
    return this.envMap;
  }

  // Apply a graphics preset live (pixel ratio, shadows, environment)
  applyQuality(quality = getQuality()) {
    const preset = quality || getQuality();
    this.quality = preset;
    if (!this.renderer) return;

    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    this.renderer.setPixelRatio(Math.min(dpr, preset.pixelRatioCap));

    // Shadows
    const wantShadows = !!preset.shadows;
    const shadowToggleChanged = this.renderer.shadowMap.enabled !== wantShadows;
    this.renderer.shadowMap.enabled = wantShadows;
    let materialChanged = shadowToggleChanged;

    if (this.keyLight) {
      this.keyLight.castShadow = wantShadows;
      const size = preset.shadowMapSize || 1024;
      const shadow = this.keyLight.shadow;
      if (shadow.mapSize.x !== size) {
        shadow.mapSize.set(size, size);
        if (shadow.map) {
          shadow.map.dispose();
          shadow.map = null;
        }
      }
    }

    // Environment reflections
    const wantEnv = !!preset.environment;
    const env = wantEnv ? this.ensureEnvironment() : null;
    if (this.scene.environment !== env) {
      this.scene.environment = env;
      materialChanged = true;
    }

    if (materialChanged) this.refreshMaterialPrograms();
  }

  // Shader programs depend on shadow/env state; flag materials for rebuild
  refreshMaterialPrograms() {
    if (!this.scene) return;
    this.scene.traverse((obj) => {
      if (obj.isSprite) return;
      const material = obj.material;
      if (!material) return;
      if (Array.isArray(material)) {
        material.forEach(m => { m.needsUpdate = true; });
      } else {
        material.needsUpdate = true;
      }
    });
  }

  animate() {
    this.animationId = requestAnimationFrame(() => this.animate());

    const delta = this.clock.getDelta();

    // Update the camera: the chase cam drives it in chase mode, OrbitControls
    // own it in free mode
    if (this.chaseCam && this.chaseCam.mode === CAMERA_MODES.CHASE) {
      this.chaseCam.update(delta);
    } else {
      this.controls.update();
    }

    // Emit update event for animations (continue even if the WebGL
    // context is lost, so game logic and animations keep progressing)
    eventBus.emit('scene:update', { delta });

    // Skip the render call if the WebGL context is lost (GPU out of
    // memory); rendering resumes automatically when context is restored.
    if (this.renderer.getContext().isContextLost?.()) {
      return;
    }

    // Render
    this.renderer.render(this.scene, this.camera);
  }

  onResize() {
    const width = window.innerWidth;
    const height = window.innerHeight;

    this.fitCamera(width / height);

    this.renderer.setSize(width, height);
  }

  // Zoom out on narrow screens so the whole board stays visible
  fitCamera(aspect) {
    this.camera.aspect = aspect;
    this.camera.zoom = Math.min(1, aspect * 1.2);
    this.camera.updateProjectionMatrix();
  }

  // Add object to scene
  add(object) {
    this.scene.add(object);
  }

  // Remove object from scene
  remove(object) {
    this.scene.remove(object);
  }

  // Set camera position
  setCameraPosition(x, y, z, lookAt = null) {
    this.camera.position.set(x, y, z);
    if (lookAt) {
      this.controls.target.copy(lookAt);
    }
    this.controls.update();
  }

  // Focus camera on a position
  focusOn(position, distance = 10) {
    const target = new THREE.Vector3(position.x, 0, position.z);
    this.controls.target.copy(target);

    // Position camera above and back from target
    this.camera.position.set(
      position.x,
      distance * 0.8,
      position.z + distance * 0.6
    );
  }

  // Reset camera to default view
  resetCamera() {
    this.setCameraMode(CAMERA_MODES.FREE);
    this.camera.position.copy(DEFAULT_CAMERA_POSITION);
    this.controls.target.copy(DEFAULT_CAMERA_TARGET);
    this.controls.update();
  }

  // === Camera mode (free orbit vs chase cam) ===

  /** Register the callback returning the token mesh to follow (or null). */
  setChaseTargetProvider(provider) {
    this.chaseCam?.setTargetProvider(provider);
  }

  /** Register the callback returning the dice framing point (or null). */
  setDiceFocusProvider(provider) {
    this.chaseCam?.setDiceFocusProvider(provider);
  }

  getCameraMode() {
    return this.chaseCam ? this.chaseCam.mode : CAMERA_MODES.FREE;
  }

  setCameraMode(mode) {
    return this.chaseCam ? this.chaseCam.setMode(mode) : mode;
  }

  toggleCameraMode() {
    return this.chaseCam ? this.chaseCam.toggleMode() : CAMERA_MODES.FREE;
  }

  // Cleanup
  dispose() {
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    window.removeEventListener('resize', this.onWindowResizeBound);
    if (this.unsubscribeQuality) {
      this.unsubscribeQuality();
      this.unsubscribeQuality = null;
    }

    if (this.chaseCam) {
      this.chaseCam.dispose();
      this.chaseCam = null;
    }

    if (this.controls) this.controls.dispose();

    if (this.scene) this.scene.environment = null;
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    this.envMap = null;

    this.renderer.dispose();

    // Dispose geometries and materials left on the scene
    this.scene?.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (Array.isArray(object.material)) {
          object.material.forEach(m => m.dispose());
        } else {
          object.material.dispose();
        }
      }
    });
  }
}

export default SceneManager;
