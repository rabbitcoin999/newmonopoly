// Three.js Scene Manager

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import eventBus from '../utils/EventBus.js';

export class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.animationId = null;
    this.clock = new THREE.Clock();
    
    this.init();
  }

  init() {
    // Create scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1a2e);

    // Create camera
    const aspect = window.innerWidth / window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 1000);
    this.camera.position.set(0, 15, 12);
    this.camera.lookAt(0, 0, 0);

    // Create renderer
    this.renderer = new THREE.WebGLRenderer({ 
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'low-power'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // Cap pixel ratio to 1.5 to reduce GPU memory pressure on
    // low-VRAM machines (prevents GL_OUT_OF_MEMORY stalls)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Create controls
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI / 2.1; // Prevent going below table
    this.controls.target.set(0, 0, 0);

    // Setup lighting
    this.setupLighting();

    this.fitCamera(aspect);

    // Handle resize
    window.addEventListener('resize', () => this.onResize());

    // Start render loop
    this.animate();
  }

  setupLighting() {
    // Ambient light (warm room feel)
    const ambientLight = new THREE.AmbientLight(0xfff5e6, 0.4);
    this.scene.add(ambientLight);

    // Main overhead light
    const mainLight = new THREE.DirectionalLight(0xffffff, 0.8);
    mainLight.position.set(5, 15, 5);
    mainLight.castShadow = true;
    mainLight.shadow.mapSize.width = 1024;
    mainLight.shadow.mapSize.height = 1024;
    mainLight.shadow.camera.near = 0.5;
    mainLight.shadow.camera.far = 50;
    mainLight.shadow.camera.left = -15;
    mainLight.shadow.camera.right = 15;
    mainLight.shadow.camera.top = 15;
    mainLight.shadow.camera.bottom = -15;
    this.scene.add(mainLight);

    // Fill light (softer, from opposite side)
    const fillLight = new THREE.DirectionalLight(0xffeedd, 0.3);
    fillLight.position.set(-5, 10, -5);
    this.scene.add(fillLight);

    // Warm point light (simulating fireplace glow)
    const warmLight = new THREE.PointLight(0xff6b35, 0.5, 20);
    warmLight.position.set(-8, 2, -8);
    this.scene.add(warmLight);
  }

  animate() {
    this.animationId = requestAnimationFrame(() => this.animate());
    
    const delta = this.clock.getDelta();
    
    // Update controls
    this.controls.update();
    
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
    this.camera.zoom = Math.min(1, aspect * 1.75);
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

  // Set camera position with smooth transition
  setCameraPosition(x, y, z, lookAt = null) {
    // For now, instant move. Animation can be added later.
    this.camera.position.set(x, y, z);
    if (lookAt) {
      this.controls.target.copy(lookAt);
    }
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
    this.camera.position.set(0, 15, 12);
    this.controls.target.set(0, 0, 0);
  }

  // Cleanup
  dispose() {
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
    }
    
    this.controls.dispose();
    this.renderer.dispose();
    
    // Dispose geometries and materials
    this.scene.traverse((object) => {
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
