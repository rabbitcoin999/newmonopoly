// 3D House and Hotel Renderer

import * as THREE from 'three';
import { BOARD_SPACES, SPACE_TYPES } from '../core/Board.js';
import { COLOR_GROUPS } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';

export class HouseRenderer {
  constructor(scene) {
    this.scene = scene;
    this.houses = new Map(); // position -> [house meshes]
    this.hotels = new Map(); // position -> hotel mesh
    
    this.houseMaterial = new THREE.MeshStandardMaterial({
      color: 0x228B22, // Green
      roughness: 0.7,
      metalness: 0.1
    });
    
    this.hotelMaterial = new THREE.MeshStandardMaterial({
      color: 0xCC0000, // Red
      roughness: 0.6,
      metalness: 0.2
    });
    
    this.setupEventListeners();
  }

  setupEventListeners() {
    eventBus.on('house:built', (data) => this.onHouseBuilt(data));
    eventBus.on('house:sold', (data) => this.onHouseSold(data));
    eventBus.on('property:mortgaged', (data) => this.onPropertyMortgaged(data));
  }

  // Create a house mesh
  createHouse() {
    const house = new THREE.Group();
    
    // Base (cube)
    const baseGeo = new THREE.BoxGeometry(0.08, 0.06, 0.06);
    const base = new THREE.Mesh(baseGeo, this.houseMaterial);
    base.position.y = 0.03;
    base.castShadow = true;
    base.receiveShadow = true;
    house.add(base);
    
    // Roof (pyramid/wedge)
    const roofGeo = new THREE.ConeGeometry(0.05, 0.04, 4);
    const roof = new THREE.Mesh(roofGeo, this.houseMaterial);
    roof.position.y = 0.08;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    house.add(roof);
    
    return house;
  }

  // Create a hotel mesh
  createHotel() {
    const hotel = new THREE.Group();
    
    // Base (larger cube)
    const baseGeo = new THREE.BoxGeometry(0.15, 0.1, 0.1);
    const base = new THREE.Mesh(baseGeo, this.hotelMaterial);
    base.position.y = 0.05;
    base.castShadow = true;
    base.receiveShadow = true;
    hotel.add(base);
    
    // Roof
    const roofGeo = new THREE.BoxGeometry(0.17, 0.02, 0.12);
    const roof = new THREE.Mesh(roofGeo, this.hotelMaterial);
    roof.position.y = 0.11;
    roof.castShadow = true;
    hotel.add(roof);
    
    // Top piece
    const topGeo = new THREE.BoxGeometry(0.06, 0.04, 0.06);
    const top = new THREE.Mesh(topGeo, this.hotelMaterial);
    top.position.y = 0.14;
    top.castShadow = true;
    hotel.add(top);
    
    return hotel;
  }

  // Get position on board for houses (near the color bar edge)
  getHousePosition(spaceIndex, houseIndex, totalHouses) {
    const boardSize = 2.4;
    const halfBoard = boardSize / 2;
    const spaceWidth = boardSize / 11;
    const cornerSize = spaceWidth * 1.5;
    
    let x, z, rotation;
    
    // Calculate position based on board side
    if (spaceIndex >= 1 && spaceIndex <= 9) {
      // Bottom row (excluding corners)
      const offset = (spaceIndex - 0.5) * spaceWidth - halfBoard + cornerSize;
      x = offset + (houseIndex - (totalHouses - 1) / 2) * 0.1;
      z = halfBoard - 0.08;
      rotation = 0;
    } else if (spaceIndex >= 11 && spaceIndex <= 19) {
      // Left column
      const offset = (spaceIndex - 10 - 0.5) * spaceWidth - halfBoard + cornerSize;
      x = -halfBoard + 0.08;
      z = -offset;
      rotation = Math.PI / 2;
    } else if (spaceIndex >= 21 && spaceIndex <= 29) {
      // Top row
      const offset = (spaceIndex - 20 - 0.5) * spaceWidth - halfBoard + cornerSize;
      x = -offset;
      z = -halfBoard + 0.08;
      rotation = Math.PI;
    } else if (spaceIndex >= 31 && spaceIndex <= 39) {
      // Right column
      const offset = (spaceIndex - 30 - 0.5) * spaceWidth - halfBoard + cornerSize;
      x = halfBoard - 0.08;
      z = offset;
      rotation = -Math.PI / 2;
    }
    
    return { x, z, rotation };
  }

  // Update houses display for a property
  updateProperty(position, houseCount) {
    // Clear existing houses/hotel
    this.clearProperty(position);
    
    if (houseCount === 0) return;
    
    if (houseCount === 5) {
      // Hotel
      this.placeHotel(position);
    } else {
      // Houses
      this.placeHouses(position, houseCount);
    }
  }

  // Place houses on a property
  placeHouses(position, count) {
    const meshes = [];
    
    for (let i = 0; i < count; i++) {
      const house = this.createHouse();
      const pos = this.getHousePosition(position, i, count);
      
      if (pos.x !== undefined) {
        house.position.set(pos.x, 0, pos.z);
        house.rotation.y = pos.rotation;
        this.scene.add(house);
        meshes.push(house);
      }
    }
    
    this.houses.set(position, meshes);
  }

  // Place hotel on a property
  placeHotel(position) {
    const hotel = this.createHotel();
    const pos = this.getHousePosition(position, 0, 1);
    
    if (pos.x !== undefined) {
      hotel.position.set(pos.x, 0, pos.z);
      hotel.rotation.y = pos.rotation;
      this.scene.add(hotel);
      this.hotels.set(position, hotel);
    }
  }

  // Clear houses/hotel from a property
  clearProperty(position) {
    // Remove houses
    const houseMeshes = this.houses.get(position);
    if (houseMeshes) {
      houseMeshes.forEach(mesh => {
        this.scene.remove(mesh);
        mesh.traverse(child => {
          if (child.geometry) child.geometry.dispose();
        });
      });
      this.houses.delete(position);
    }
    
    // Remove hotel
    const hotelMesh = this.hotels.get(position);
    if (hotelMesh) {
      this.scene.remove(hotelMesh);
      hotelMesh.traverse(child => {
        if (child.geometry) child.geometry.dispose();
      });
      this.hotels.delete(position);
    }
  }

  // Event handlers
  onHouseBuilt(data) {
    const space = data.space;
    const position = BOARD_SPACES.findIndex(s => s.name === space.name);
    if (position !== -1) {
      this.updateProperty(position, data.houses);
    }
  }

  onHouseSold(data) {
    const space = data.space;
    const position = BOARD_SPACES.findIndex(s => s.name === space.name);
    if (position !== -1) {
      this.updateProperty(position, data.houses);
    }
  }

  onPropertyMortgaged(data) {
    const space = data.space;
    const position = BOARD_SPACES.findIndex(s => s.name === space.name);
    if (position !== -1) {
      this.clearProperty(position);
    }
  }

  // Dispose all resources
  dispose() {
    this.houses.forEach((meshes, position) => {
      this.clearProperty(position);
    });
    this.hotels.forEach((mesh, position) => {
      this.clearProperty(position);
    });
    
    this.houseMaterial.dispose();
    this.hotelMaterial.dispose();
  }
}

export default HouseRenderer;
