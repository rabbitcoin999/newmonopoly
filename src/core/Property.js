// Property management

import { BOARD_SPACES, SPACE_TYPES, getColorGroupProperties } from './Board.js';

export class PropertyManager {
  constructor() {
    // Track property ownership and improvements
    // Key: position, Value: { owner: playerId, houses: 0-5 (5 = hotel), mortgaged: false }
    this.properties = new Map();
    
    // Initialize all purchasable properties
    BOARD_SPACES.forEach(space => {
      if (space.type === SPACE_TYPES.PROPERTY || 
          space.type === SPACE_TYPES.RAILROAD || 
          space.type === SPACE_TYPES.UTILITY) {
        this.properties.set(space.position, {
          owner: null,
          houses: 0,
          mortgaged: false
        });
      }
    });
    
    // Track available houses and hotels
    this.availableHouses = 32;
    this.availableHotels = 12;
  }

  // Get property data at position
  getProperty(position) {
    return this.properties.get(position);
  }

  // Get space data from board
  getSpaceData(position) {
    return BOARD_SPACES[position];
  }

  // Check if property is owned
  isOwned(position) {
    const prop = this.properties.get(position);
    return prop && prop.owner !== null;
  }

  // Get owner of property
  getOwner(position) {
    const prop = this.properties.get(position);
    return prop ? prop.owner : null;
  }

  // Set owner of property
  setOwner(position, playerId) {
    const prop = this.properties.get(position);
    if (prop) {
      prop.owner = playerId;
    }
  }

  // Check if property is mortgaged
  isMortgaged(position) {
    const prop = this.properties.get(position);
    return prop && prop.mortgaged;
  }

  // Mortgage a property.
  // Official rule: a property may not be mortgaged while ANY property in
  // its color group has buildings (houses/hotel).
  mortgage(position) {
    const prop = this.properties.get(position);
    if (prop && !prop.mortgaged && prop.houses === 0 && !this.groupHasBuildings(position)) {
      prop.mortgaged = true;
      const space = this.getSpaceData(position);
      return space.mortgage; // Return mortgage value
    }
    return 0;
  }

  // True when any property in this position's color group has buildings.
  // Railroads and utilities have no buildings, so they are always clear.
  groupHasBuildings(position) {
    const space = this.getSpaceData(position);
    if (!space.colorGroup) return false;
    return getColorGroupProperties(space.colorGroup).some(
      groupSpace => (this.properties.get(groupSpace.position)?.houses || 0) > 0
    );
  }

  // Whether the property can be mortgaged right now (owner checked separately)
  canMortgage(position) {
    const prop = this.properties.get(position);
    return !!prop && !prop.mortgaged && prop.houses === 0 && !this.groupHasBuildings(position);
  }

  // Unmortgage a property
  unmortgage(position) {
    const prop = this.properties.get(position);
    if (prop && prop.mortgaged) {
      prop.mortgaged = false;
      const space = this.getSpaceData(position);
      return Math.floor(space.mortgage * 1.1); // 10% interest
    }
    return 0;
  }

  // Get number of houses on property
  getHouses(position) {
    const prop = this.properties.get(position);
    return prop ? prop.houses : 0;
  }

  // Check if player owns complete color group
  ownsColorGroup(playerId, colorGroup) {
    const groupProperties = getColorGroupProperties(colorGroup);
    return groupProperties.every(space => {
      const prop = this.properties.get(space.position);
      return prop && prop.owner === playerId;
    });
  }

  // Count properties owned by player in color group
  countOwnedInColorGroup(playerId, colorGroup) {
    const groupProperties = getColorGroupProperties(colorGroup);
    return groupProperties.filter(space => {
      const prop = this.properties.get(space.position);
      return prop && prop.owner === playerId;
    }).length;
  }

  // Add house to property
  addHouse(position) {
    const prop = this.properties.get(position);
    const space = this.getSpaceData(position);
    
    if (!prop || space.type !== SPACE_TYPES.PROPERTY) return false;
    if (prop.mortgaged) return false;
    if (prop.houses >= 5) return false; // Already has hotel
    
    // Check if building evenly
    if (!this.canBuildHouseEvenly(position, prop.owner)) return false;
    
    if (prop.houses === 4) {
      // Converting to hotel
      if (this.availableHotels <= 0) return false;
      this.availableHouses += 4; // Return houses to bank
      this.availableHotels--;
      prop.houses = 5;
    } else {
      if (this.availableHouses <= 0) return false;
      this.availableHouses--;
      prop.houses++;
    }
    
    return true;
  }

  // Remove house from property
  removeHouse(position) {
    const prop = this.properties.get(position);
    if (!prop || prop.houses <= 0) return false;
    
    // Check if selling evenly
    if (!this.canSellHouseEvenly(position, prop.owner)) return false;
    
    if (prop.houses === 5) {
      // Converting from hotel
      if (this.availableHouses < 4) return false; // Need 4 houses to downgrade
      this.availableHotels++;
      this.availableHouses -= 4;
      prop.houses = 4;
    } else {
      this.availableHouses++;
      prop.houses--;
    }
    
    return true;
  }

  // Housing shortage: a hotel can only be broken down into 4 houses, so with
  // fewer than 4 left in the bank the whole color group has to be sold at once
  needsGroupSale(position) {
    return this.getHouses(position) === 5 && this.availableHouses < 4;
  }

  // Building levels standing in this position's color group (hotel = 5)
  getGroupBuildingLevels(position) {
    const { colorGroup } = this.getSpaceData(position);
    if (!colorGroup) return [];
    return getColorGroupProperties(colorGroup)
      .map(s => ({ position: s.position, levels: this.getHouses(s.position) }))
      .filter(s => s.levels > 0);
  }

  // Remove every building in the color group and return what was removed
  sellGroupBuildings(position) {
    const sold = this.getGroupBuildingLevels(position);
    for (const { position: pos, levels } of sold) {
      if (levels === 5) {
        this.availableHotels++;
      } else {
        this.availableHouses += levels;
      }
      this.properties.get(pos).houses = 0;
    }
    return sold;
  }

  // Check if can build house evenly (must build on lowest first)
  canBuildHouseEvenly(position, playerId) {
    const space = this.getSpaceData(position);
    if (!space.colorGroup) return false;
    
    if (!this.ownsColorGroup(playerId, space.colorGroup)) return false;
    
    const groupProperties = getColorGroupProperties(space.colorGroup);
    const thisHouses = this.getHouses(position);
    
    // Check that this property doesn't have more houses than any other in group
    for (const groupSpace of groupProperties) {
      if (groupSpace.position !== position) {
        const otherHouses = this.getHouses(groupSpace.position);
        if (thisHouses > otherHouses) return false;
      }
    }
    
    return true;
  }

  // Check if can sell house evenly (must sell from highest first)
  canSellHouseEvenly(position, playerId) {
    const space = this.getSpaceData(position);
    if (!space.colorGroup) return false;
    
    const groupProperties = getColorGroupProperties(space.colorGroup);
    const thisHouses = this.getHouses(position);
    
    // Check that this property has at least as many houses as others
    for (const groupSpace of groupProperties) {
      if (groupSpace.position !== position) {
        const otherHouses = this.getHouses(groupSpace.position);
        if (thisHouses < otherHouses) return false;
      }
    }
    
    return true;
  }

  // Calculate rent for a property
  calculateRent(position, diceTotal = 0, players = []) {
    const prop = this.properties.get(position);
    const space = this.getSpaceData(position);
    
    if (!prop || prop.owner === null || prop.mortgaged) return 0;
    
    switch (space.type) {
      case SPACE_TYPES.PROPERTY:
        return this.calculatePropertyRent(position, prop, space);
      
      case SPACE_TYPES.RAILROAD:
        return this.calculateRailroadRent(prop.owner);
      
      case SPACE_TYPES.UTILITY:
        return this.calculateUtilityRent(prop.owner, diceTotal);
      
      default:
        return 0;
    }
  }

  // Calculate rent for a standard property
  calculatePropertyRent(position, prop, space) {
    if (prop.houses > 0) {
      // Rent with houses/hotel
      return space.rent[prop.houses];
    } else if (this.ownsColorGroup(prop.owner, space.colorGroup)) {
      // Double rent for complete color group
      return space.rent[0] * 2;
    } else {
      // Base rent
      return space.rent[0];
    }
  }

  // Calculate railroad rent
  calculateRailroadRent(ownerId) {
    const railroads = [5, 15, 25, 35];
    let owned = 0;
    
    for (const pos of railroads) {
      const prop = this.properties.get(pos);
      if (prop && prop.owner === ownerId && !prop.mortgaged) {
        owned++;
      }
    }
    
    const rents = [0, 25, 50, 100, 200];
    return rents[owned];
  }

  // Calculate utility rent
  calculateUtilityRent(ownerId, diceTotal) {
    const utilities = [12, 28];
    let owned = 0;
    
    for (const pos of utilities) {
      const prop = this.properties.get(pos);
      if (prop && prop.owner === ownerId && !prop.mortgaged) {
        owned++;
      }
    }
    
    if (owned === 1) return diceTotal * 4;
    if (owned === 2) return diceTotal * 10;
    return 0;
  }

  // Get all properties owned by a player
  getPlayerProperties(playerId) {
    const owned = [];
    this.properties.forEach((prop, position) => {
      if (prop.owner === playerId) {
        owned.push({
          position,
          ...prop,
          ...this.getSpaceData(position)
        });
      }
    });
    return owned;
  }

  // Transfer all properties from one player to another (or bank)
  transferProperties(fromPlayerId, toPlayerId = null) {
    this.properties.forEach((prop, position) => {
      if (prop.owner === fromPlayerId) {
        prop.owner = toPlayerId;
        if (toPlayerId === null) {
          // If transferring to bank, remove houses
          if (prop.houses === 5) {
            this.availableHotels++;
          } else {
            this.availableHouses += prop.houses;
          }
          prop.houses = 0;
          prop.mortgaged = false;
        }
      }
    });
  }

  // Serialize for saving
  toJSON() {
    const data = {};
    this.properties.forEach((prop, position) => {
      data[position] = { ...prop };
    });
    return {
      properties: data,
      availableHouses: this.availableHouses,
      availableHotels: this.availableHotels
    };
  }

  // Load from saved data
  fromJSON(data) {
    this.availableHouses = data.availableHouses;
    this.availableHotels = data.availableHotels;
    Object.entries(data.properties).forEach(([position, prop]) => {
      this.properties.set(parseInt(position), { ...prop });
    });
  }
}

export default PropertyManager;
