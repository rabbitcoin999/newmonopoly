// 3D Token Renderer for player pieces

import * as THREE from 'three';
import { TOKENS } from '../utils/Constants.js';
import eventBus from '../utils/EventBus.js';

export class TokenRenderer {
  constructor(scene, boardRenderer) {
    this.scene = scene;
    this.boardRenderer = boardRenderer;
    this.tokens = new Map(); // playerId -> token mesh
    this.animations = new Map(); // playerId -> animation data
    
    // Listen for movement events
    this.unsubscribeMove = eventBus.on('player:moved', (data) => this.animateMove(data));
  }

  // Create a token for a player
  createToken(player) {
    const tokenInfo = TOKENS[player.token];
    if (!tokenInfo) {
      console.error('Unknown token type:', player.token);
      return null;
    }

    // Create token mesh (simple geometric shapes for now)
    const tokenMesh = this.createTokenMesh(player.token, tokenInfo.color);
    tokenMesh.name = `token-${player.id}`;
    tokenMesh.userData = { playerId: player.id };

    // Position at starting position (GO)
    const position = this.boardRenderer.getSpacePosition(0);
    tokenMesh.position.copy(position);

    this.tokens.set(player.id, tokenMesh);
    this.scene.add(tokenMesh);

    // Place at the player's current space and spread multiple tokens apart
    this.setTokenPosition(player.id, player.position ?? 0);

    return tokenMesh;
  }

  // Create mesh based on token type
  createTokenMesh(tokenType, color) {
    let geometry;
    
    switch (tokenType) {
      case 'car':
        // Car shape (box)
        geometry = new THREE.BoxGeometry(0.3, 0.15, 0.2);
        break;
      
      case 'dog':
        // Dog shape (rounded box)
        geometry = new THREE.CapsuleGeometry(0.1, 0.15, 4, 8);
        break;
      
      case 'hat':
        // Top hat shape (cylinder)
        geometry = new THREE.CylinderGeometry(0.12, 0.15, 0.25, 16);
        break;
      
      case 'ship':
        // Ship shape (wedge)
        geometry = new THREE.ConeGeometry(0.15, 0.2, 4);
        break;
      
      case 'boot':
        // Boot shape (box)
        geometry = new THREE.BoxGeometry(0.15, 0.25, 0.2);
        break;
      
      case 'thimble':
        // Thimble shape (dome)
        geometry = new THREE.SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        break;
      
      case 'wheelbarrow':
        // Wheelbarrow (cone)
        geometry = new THREE.ConeGeometry(0.12, 0.2, 6);
        break;
      
      case 'iron':
        // Iron shape (wedge box)
        geometry = new THREE.BoxGeometry(0.2, 0.1, 0.15);
        break;
      
      default:
        // Default sphere
        geometry = new THREE.SphereGeometry(0.12, 16, 16);
    }

    // Material with metallic look
    const material = new THREE.MeshStandardMaterial({
      color: color,
      metalness: 0.8,
      roughness: 0.3
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    return mesh;
  }

  // Update token position instantly
  setTokenPosition(playerId, spaceIndex) {
    const token = this.tokens.get(playerId);
    if (!token) return;

    // Count tokens at this position for offset calculation
    const tokensAtSpace = this.getTokensAtSpace(spaceIndex);
    const tokenIndex = tokensAtSpace.length;
    
    const position = this.boardRenderer.getTokenPosition(spaceIndex, tokenIndex, tokenIndex + 1);
    token.position.copy(position);
    
    // Update other tokens at this space
    this.repositionTokensAtSpace(spaceIndex);
  }

  // Get all tokens at a specific space
  getTokensAtSpace(spaceIndex) {
    const tokensAtSpace = [];
    this.tokens.forEach((token, playerId) => {
      const spacePos = this.boardRenderer.getSpacePosition(spaceIndex);
      if (Math.abs(token.position.x - spacePos.x) < 0.5 && 
          Math.abs(token.position.z - spacePos.z) < 0.5) {
        tokensAtSpace.push({ playerId, token });
      }
    });
    return tokensAtSpace;
  }

  // Reposition all tokens at a space to avoid overlap
  repositionTokensAtSpace(spaceIndex) {
    const tokensAtSpace = this.getTokensAtSpace(spaceIndex);
    tokensAtSpace.forEach((item, index) => {
      const position = this.boardRenderer.getTokenPosition(spaceIndex, index, tokensAtSpace.length);
      item.token.position.x = position.x;
      item.token.position.z = position.z;
    });
  }

  // Animate token movement
  animateMove(data) {
    const { player, from, to, spaces } = data;
    const token = this.tokens.get(player.id);
    if (!token) return;

    // Create animation path (move through each space)
    const path = [];
    for (let i = 1; i <= spaces; i++) {
      const spaceIndex = (from + i) % 40;
      path.push(this.boardRenderer.getSpacePosition(spaceIndex));
    }

    // Start animation
    this.startMoveAnimation(player.id, path);
  }

  // Start movement animation along path
  startMoveAnimation(playerId, path) {
    const token = this.tokens.get(playerId);
    if (!token || path.length === 0) return;

    const animation = {
      path: path,
      currentStep: 0,
      progress: 0,
      speed: 3, // spaces per second
      startPos: token.position.clone()
    };

    this.animations.set(playerId, animation);
  }

  // Update animations (called from render loop)
  update(delta) {
    this.animations.forEach((anim, playerId) => {
      const token = this.tokens.get(playerId);
      if (!token) return;

      anim.progress += delta * anim.speed;

      if (anim.progress >= 1) {
        // Move to next step
        anim.currentStep++;
        anim.progress = 0;
        
        if (anim.currentStep >= anim.path.length) {
          // Animation complete
          const finalPos = anim.path[anim.path.length - 1];
          token.position.copy(finalPos);
          // Tidy tokens sharing the destination space into non-overlapping slots
          const spaceIndex = this.boardRenderer.getNearestSpaceIndex(finalPos.x, finalPos.z);
          this.animations.delete(playerId);
          this.repositionTokensAtSpace(spaceIndex);
          
          // Emit animation complete event
          eventBus.emit('token:moveComplete', { playerId });
          return;
        }
        
        // Emit a step event (used for footstep sounds)
        eventBus.emit('token:step', { playerId, step: anim.currentStep });
        
        anim.startPos = token.position.clone();
      }

      // Interpolate position
      const targetPos = anim.path[anim.currentStep];
      const t = this.easeInOutQuad(anim.progress);
      
      token.position.x = anim.startPos.x + (targetPos.x - anim.startPos.x) * t;
      token.position.z = anim.startPos.z + (targetPos.z - anim.startPos.z) * t;
      
      // Add hop effect
      token.position.y = 0.2 + Math.sin(anim.progress * Math.PI) * 0.2;
    });
  }

  // Easing function
  easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  // Force-complete any stalled animations (safety fallback)
  finishAllAnimations() {
    this.animations.forEach((anim, playerId) => {
      const token = this.tokens.get(playerId);
      if (token && anim.path.length > 0) {
        token.position.copy(anim.path[anim.path.length - 1]);
      }
      this.animations.delete(playerId);
    });
  }

  // True while at least one token walk is on screen (host roll or client
  // replay) - used to hold popups until the movement is visible
  hasActiveAnimations() {
    return this.animations.size > 0;
  }

  // Remove a token (when player goes bankrupt)
  removeToken(playerId) {
    const token = this.tokens.get(playerId);
    if (token) {
      this.scene.remove(token);
      token.geometry.dispose();
      token.material.dispose();
      this.tokens.delete(playerId);
    }
    this.animations.delete(playerId);
  }

  // Cleanup
  dispose() {
    if (this.unsubscribeMove) {
      this.unsubscribeMove();
      this.unsubscribeMove = null;
    }
    this.tokens.forEach((token) => {
      this.scene.remove(token);
      token.geometry.dispose();
      token.material.dispose();
    });
    this.tokens.clear();
    this.animations.clear();
  }
}

export default TokenRenderer;
