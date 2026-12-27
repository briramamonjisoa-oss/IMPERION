"use strict";

const TECH_TREE = Object.freeze([
  { id: "agricultural_rotation", name: "Rotation des cultures", era: "Antiquité", description: "Améliore les rendements agricoles et la sécurité alimentaire.", cost: { food: 100, wood: 40 }, durationSeconds: 180, prerequisites: [], unlocks: [], productionBonus: { food: 0.15 } },
  { id: "masonry", name: "Maçonnerie avancée", era: "Antiquité", description: "Développe les techniques de construction et les fortifications.", cost: { wood: 90, stone: 100 }, durationSeconds: 240, prerequisites: ["agricultural_rotation"], unlocks: ["stone_wall", "watchtower"], productionBonus: {} },
  { id: "iron_working", name: "Métallurgie du fer", era: "Antiquité", description: "Permet la fabrication d'équipements militaires et d'outils renforcés.", cost: { food: 80, wood: 60, iron: 35 }, durationSeconds: 300, prerequisites: ["agricultural_rotation"], unlocks: ["siege"], productionBonus: { iron: 0.2 } },
  { id: "feudal_organization", name: "Organisation féodale", era: "Moyen Âge", description: "Structure l'administration et la mobilisation des territoires.", cost: { food: 150, wood: 100, gold: 60 }, durationSeconds: 420, prerequisites: ["masonry", "iron_working"], unlocks: ["fortress"], productionBonus: {} },
  { id: "mechanical_engineering", name: "Ingénierie mécanique", era: "Moyen Âge", description: "Améliore les machines de siège et les infrastructures.", cost: { wood: 140, stone: 120, iron: 80 }, durationSeconds: 480, prerequisites: ["feudal_organization"], unlocks: [], productionBonus: { stone: 0.1, iron: 0.1 } },
  { id: "printing_press", name: "Imprimerie", era: "Renaissance", description: "Accélère la diffusion des connaissances et l'organisation scientifique.", cost: { wood: 160, gold: 120 }, durationSeconds: 600, prerequisites: ["mechanical_engineering"], unlocks: [], productionBonus: {} },
  { id: "scientific_method", name: "Méthode scientifique", era: "Renaissance", description: "Pose les bases de la recherche moderne.", cost: { food: 180, gold: 180, iron: 60 }, durationSeconds: 720, prerequisites: ["printing_press"], unlocks: [], productionBonus: {} },
  { id: "steam_power", name: "Machine à vapeur", era: "Révolution industrielle", description: "Industrialise la production et les transports.", cost: { coal: 100, iron: 160, gold: 180 }, durationSeconds: 900, prerequisites: ["scientific_method"], unlocks: ["oil_well"], productionBonus: { wood: 0.15, iron: 0.2, coal: 0.25 } },
  { id: "industrial_chemistry", name: "Chimie industrielle", era: "Révolution industrielle", description: "Améliore les procédés de transformation et les matériaux.", cost: { coal: 140, iron: 120, gold: 220 }, durationSeconds: 1020, prerequisites: ["steam_power"], unlocks: ["artillery"], productionBonus: {} },
  { id: "electrification", name: "Électrification", era: "Ère moderne", description: "Accroît l'efficacité générale des infrastructures.", cost: { oil: 80, iron: 180, gold: 300 }, durationSeconds: 1200, prerequisites: ["industrial_chemistry"], unlocks: [], productionBonus: { food: 0.1, wood: 0.1, stone: 0.1, iron: 0.1, gold: 0.1 } },
  { id: "motorization", name: "Motorisation", era: "Ère moderne", description: "Modernise la mobilité et la logistique.", cost: { oil: 140, iron: 220, gold: 360 }, durationSeconds: 1320, prerequisites: ["electrification"], unlocks: [], productionBonus: {} },
  { id: "flight", name: "Aviation", era: "Ère moderne", description: "Développe les aéronefs, les bases aériennes et les opérations de reconnaissance et de combat.", cost: { oil: 180, iron: 240, gold: 420 }, durationSeconds: 1500, prerequisites: ["motorization"], unlocks: ["airbase", "fighter", "bomber", "helicopter"], productionBonus: {} },
  { id: "jet_propulsion", name: "Propulsion à réaction", era: "Ère contemporaine", description: "Permet la conception de chasseurs à réaction et de bombardiers stratégiques.", cost: { oil: 260, iron: 320, gold: 620 }, durationSeconds: 1800, prerequisites: ["flight", "industrial_chemistry"], unlocks: ["jet_fighter", "strategic_bomber"], productionBonus: {} },
  { id: "drone_warfare", name: "Systèmes aériens autonomes", era: "Ère contemporaine", description: "Développe les drones de reconnaissance et de frappe.", cost: { oil: 240, iron: 280, gold: 700 }, durationSeconds: 1740, prerequisites: ["flight", "computing"], unlocks: ["drone"], productionBonus: {} },
  { id: "computing", name: "Informatique", era: "Ère contemporaine", description: "Automatise la planification et l'administration.", cost: { oil: 180, iron: 240, gold: 500 }, durationSeconds: 1500, prerequisites: ["motorization"], unlocks: [], productionBonus: {} },
  { id: "advanced_materials", name: "Matériaux avancés", era: "Ère contemporaine", description: "Développe les matériaux de haute performance.", cost: { oil: 220, iron: 300, gold: 600 }, durationSeconds: 1680, prerequisites: ["computing"], unlocks: [], productionBonus: { iron: 0.15 } },
  { id: "artificial_intelligence", name: "Intelligence artificielle", era: "Technologies du futur", description: "Optimise la production et la gestion à grande échelle.", cost: { oil: 300, iron: 360, gold: 900 }, durationSeconds: 1920, prerequisites: ["advanced_materials"], unlocks: [], productionBonus: { food: 0.15, wood: 0.15, stone: 0.15, iron: 0.15, coal: 0.15, oil: 0.15, gold: 0.15 } },
  { id: "fusion_energy", name: "Énergie de fusion", era: "Technologies du futur", description: "Ouvre une nouvelle génération énergétique.", cost: { oil: 400, iron: 500, gold: 1200 }, durationSeconds: 2400, prerequisites: ["artificial_intelligence"], unlocks: [], productionBonus: { coal: 0.25, oil: 0.25, gold: 0.2 } }
]);

const TECH_BY_ID = new Map(TECH_TREE.map(tech => [tech.id, tech]));

function getTech(techId) {
  return TECH_BY_ID.get(String(techId || "")) || null;
}

function isTechUnlocked(techId, completedTechIds = []) {
  const tech = getTech(techId);
  if (!tech) return false;
  const completed = new Set(completedTechIds);
  return tech.prerequisites.every(required => completed.has(required));
}

function calculateProductionMultiplier(completedTechIds = [], resource) {
  const completed = new Set(completedTechIds);
  let multiplier = 1;
  for (const tech of TECH_TREE) {
    if (completed.has(tech.id))
      multiplier += Math.max(0, Number(tech.productionBonus?.[resource] || 0));
  }
  return multiplier;
}

function selectAffordableResearch(completedTechIds = [], economy = {}) {
  for (const tech of TECH_TREE) {
    if (!isTechUnlocked(tech.id, completedTechIds) ||
        (completedTechIds || []).includes(tech.id))
      continue;
    const affordable = Object.entries(tech.cost).every(([resource, cost]) =>
      Number(economy[resource] || 0) >= cost
    );
    if (affordable) return tech;
  }
  return null;
}

function selectAIResearch(completedTechIds = [], economy = {}, personality = "balanced", atWar = false) {
  const candidates = TECH_TREE.filter(tech =>
    isTechUnlocked(tech.id, completedTechIds) &&
    !(completedTechIds || []).includes(tech.id) &&
    Object.entries(tech.cost).every(([resource, cost]) => Number(economy[resource] || 0) >= cost)
  );
  if (!candidates.length) return null;

  const priorities = {
    military: {
      iron_working: 100, masonry: 90, feudal_organization: 85,
      mechanical_engineering: 80, steam_power: 65, industrial_chemistry: 55
    },
    industrial: {
      masonry: 100, iron_working: 95, feudal_organization: 90,
      mechanical_engineering: 100, printing_press: 85, scientific_method: 80,
      steam_power: 100, industrial_chemistry: 90, electrification: 85,
      motorization: 80, flight: 90, jet_propulsion: 85, drone_warfare: 80, computing: 75, advanced_materials: 70,
      artificial_intelligence: 70, fusion_energy: 65
    }
  };
  const profile = priorities[personality] || {};
  const score = tech => {
    let value = Number(profile[tech.id] || 0);
    if (atWar && ["iron_working", "mechanical_engineering", "steam_power"].includes(tech.id))
      value += personality === "military" ? 45 : 15;
    return value;
  };
  return candidates.reduce((best, tech) => {
    if (!best || score(tech) > score(best)) return tech;
    return best;
  }, null);
}

function getCurrentEra(completedTechIds = []) {
  const completed = new Set(completedTechIds);
  let era = "Antiquité";
  for (const tech of TECH_TREE)
    if (completed.has(tech.id)) era = tech.era;
  return era;
}

module.exports = { TECH_TREE, getTech, isTechUnlocked, calculateProductionMultiplier, getCurrentEra, selectAffordableResearch, selectAIResearch };
