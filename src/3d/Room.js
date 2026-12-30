// Cozy wooden room environment

import * as THREE from 'three';

export class Room {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'room';
    
    this.createRoom();
    this.scene.add(this.group);
  }

  createRoom() {
    // Create floor
    this.createFloor();
    
    // Create walls
    this.createWalls();
    
    // Create table
    this.createTable();
  }

  createFloor() {
    // Wooden floor
    const floorGeometry = new THREE.PlaneGeometry(30, 30);
    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0x8B4513,
      roughness: 0.8,
      metalness: 0.1
    });
    
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2;
    floor.receiveShadow = true;
    
    this.group.add(floor);
  }

  createWalls() {
    const wallMaterial = new THREE.MeshStandardMaterial({
      color: 0xdeb887, // Burlywood color
      roughness: 0.9,
      metalness: 0
    });

    // Back wall
    const backWallGeometry = new THREE.PlaneGeometry(30, 15);
    const backWall = new THREE.Mesh(backWallGeometry, wallMaterial);
    backWall.position.set(0, 5.5, -15);
    backWall.receiveShadow = true;
    this.group.add(backWall);

    // Left wall
    const leftWall = new THREE.Mesh(backWallGeometry, wallMaterial);
    leftWall.position.set(-15, 5.5, 0);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.receiveShadow = true;
    this.group.add(leftWall);

    // Right wall
    const rightWall = new THREE.Mesh(backWallGeometry, wallMaterial);
    rightWall.position.set(15, 5.5, 0);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.receiveShadow = true;
    this.group.add(rightWall);
  }

  createTable() {
    const tableGroup = new THREE.Group();
    tableGroup.name = 'table';

    // Table top
    const tableTopGeometry = new THREE.BoxGeometry(12, 0.3, 12);
    const tableMaterial = new THREE.MeshStandardMaterial({
      color: 0x654321, // Dark wood
      roughness: 0.6,
      metalness: 0.1
    });
    
    const tableTop = new THREE.Mesh(tableTopGeometry, tableMaterial);
    tableTop.position.y = -0.15;
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    tableGroup.add(tableTop);

    // Table legs
    const legGeometry = new THREE.CylinderGeometry(0.15, 0.2, 2, 8);
    const legMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a3520,
      roughness: 0.7,
      metalness: 0.1
    });

    const legPositions = [
      [-5, -1.3, -5],
      [5, -1.3, -5],
      [-5, -1.3, 5],
      [5, -1.3, 5]
    ];

    legPositions.forEach(pos => {
      const leg = new THREE.Mesh(legGeometry, legMaterial);
      leg.position.set(...pos);
      leg.castShadow = true;
      tableGroup.add(leg);
    });

    // Table edge trim
    const trimGeometry = new THREE.BoxGeometry(12.2, 0.15, 0.2);
    const trimMaterial = new THREE.MeshStandardMaterial({
      color: 0x3d2817,
      roughness: 0.5,
      metalness: 0.2
    });

    // Front and back trim
    const frontTrim = new THREE.Mesh(trimGeometry, trimMaterial);
    frontTrim.position.set(0, -0.07, 6);
    tableGroup.add(frontTrim);

    const backTrim = new THREE.Mesh(trimGeometry, trimMaterial);
    backTrim.position.set(0, -0.07, -6);
    tableGroup.add(backTrim);

    // Side trim
    const sideTrimGeometry = new THREE.BoxGeometry(0.2, 0.15, 12.2);
    
    const leftTrim = new THREE.Mesh(sideTrimGeometry, trimMaterial);
    leftTrim.position.set(-6, -0.07, 0);
    tableGroup.add(leftTrim);

    const rightTrim = new THREE.Mesh(sideTrimGeometry, trimMaterial);
    rightTrim.position.set(6, -0.07, 0);
    tableGroup.add(rightTrim);

    this.group.add(tableGroup);
  }

  // Cleanup
  dispose() {
    this.group.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) object.material.dispose();
    });
    this.scene.remove(this.group);
  }
}

export default Room;
