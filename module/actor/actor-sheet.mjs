import { abilityBonus, isGunWeapon, isWarriorClass } from "../rules/weapon-damage.mjs";
import { resolveAttackingClass, rollWeaponDamage } from "../rules/weapon-roll.mjs";
import { playerInitiativeModifier, recordPlayerInitiative } from "../combat/side-initiative.mjs";
import { isDoubleStomp, isNaturalPower, rememberMagicPowerRoll, rollDoubleStompDamage, rollNaturalPower, rollSpecialSpellDamage, specialDamageBands, trackNaturalPowerSpending } from "../rules/spell-damage.mjs";
import { isExhaustiveSucking, regenerationSpellData, requestRegenerationSpell, resolveExhaustiveSucking } from "../rules/spell-effects.mjs";
import { rollDeathCheck } from "../rules/death-check.mjs";
import { criticalFailureHTML, markCriticalFailure } from "../rules/critical-failure.mjs";
import { recoveryPowerTableHTML } from "../rules/recovery-items.mjs";
import { characterHPMaximum } from "../rules/resources.mjs";
import { featureDefenseModifier } from "../rules/feature-defense.mjs";
import {
  classTypeForSlug,
  isArtificerClass,
  isWizardClass,
  normalizeNameForDedup,
  resolveClassSlug
} from "../rules/slugs.mjs";
import { format, localize } from "../i18n.mjs";

export class SW25ActorSheet extends ActorSheet {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["sw25", "sheet", "actor"],
      width: 980,
      height: 780,
      left: 64,
      top: 52,
      minWidth: 860,
      minHeight: 640,
      resizable: true,
      scrollY: [
        ".class-paper-list",
        ".weapon-table",
        ".defense-table",
        ".feat-list",
        ".magic-list",
        ".inventory-lines",
        ".language-list",
        ".work-skills-list",
        ".class-feature-list"
      ],
      dragDrop: [{ dragSelector:"[data-item-id]", dropSelector:".sw25-official-sheet" }]
    });
  }

  get template() {
    return "systems/sword-world-25/templates/actor/character-sheet.hbs";
  }

  async getData(options = {}) {
    const context = await super.getData(options);
    context.actor = this.actor;
    context.system = this.actor.system;

    const savedSheetStyle = String(this.actor.getFlag("sword-world-25", "sheetStyle") ?? "paper").toLowerCase();
    context.sheetStyle = ["paper", "adventurer"].includes(savedSheetStyle) ? savedSheetStyle : "paper";
    context.isPaperStyle = context.sheetStyle === "paper";
    context.isAdventurerStyle = context.sheetStyle === "adventurer";

    const savedPortraitSource = String(this.actor.getFlag("sword-world-25", "portraitSource") ?? "portrait").toLowerCase();
    context.portraitSource = savedPortraitSource === "token" ? "token" : "portrait";
    context.usingTokenImage = context.portraitSource === "token";
    context.profileImage = context.usingTokenImage
      ? String(this.actor.prototypeToken?.texture?.src || this.actor.img)
      : String(this.actor.img);
    context.profileImagePath = context.usingTokenImage ? "prototypeToken.texture.src" : "img";
    context.profileImageLabel = context.usingTokenImage
      ? localize("SW25.Portrait.Token", "Token")
      : localize("SW25.Portrait.Portrait", "Portrait");

    const soulscars = Number(this.actor.system.soulscars ?? 0);
    context.soulscarCircles = Array.from({ length: 5 }, (_, index) => ({
      value: index + 1,
      active: index < soulscars
    }));

    const byType = type => [...this.actor.items]
      .filter(item => item.type === type)
      .sort((a, b) => a.name.localeCompare(b.name));

    context.races = byType("race");
    context.race = context.races[0] ?? null;
    context.classes = byType("class").sort((a, b) =>
      Number(b.system.level ?? 0) - Number(a.system.level ?? 0) || a.name.localeCompare(b.name)
    );
    context.feats = byType("feat");
    context.racialAbilities = byType("ability").filter(item => item.system.source === "racial");
    context.classAbilities = byType("ability").filter(item => item.system.source === "class");
    context.weapons = byType("weapon");
    context.armour = byType("armour");
    context.skills = byType("skill");
    context.spells = byType("spell");
    context.favouriteSpells = context.spells.filter(item => Boolean(item.system.favourite));
    const groupSpellsByLevel = spells => {
      const levels = new Map();
      for (const spell of spells) {
        const level = Math.max(0, Number(spell.system.level ?? 0));
        if (!levels.has(level)) levels.set(level, []);
        levels.get(level).push(spell);
      }
      return [...levels.entries()]
        .sort(([a], [b]) => a - b)
        .map(([level, items]) => ({ level, label: format("SW25.Common.LevelValue", { level }, `Level ${level}`), items }));
    };
    context.favouriteSpellLevels = groupSpellsByLevel(context.favouriteSpells);
    context.equipment = byType("equipment");
    const correctedClassName = name => /^abyss gaer$/i.test(String(name ?? "").trim()) ? "Abyss Gazer" : String(name ?? "");
    const legacyClassUpdates = this.actor.isOwner ? [...this.actor.items].flatMap(item => {
      const update = { _id:item.id };
      let changed = false;
      if (item.type === "class" && correctedClassName(item.name) !== item.name) {
        update.name = correctedClassName(item.name);
        changed = true;
      }
      for (const field of ["className", "school"]) {
        const current = String(item.system?.[field] ?? "");
        const corrected = correctedClassName(current);
        if (corrected !== current) {
          update[`system.${field}`] = corrected;
          changed = true;
        }
      }
      return changed ? [update] : [];
    }) : [];
    if (legacyClassUpdates.length) await this.actor.updateEmbeddedDocuments("Item", legacyClassUpdates, { render:false });
    for (const item of context.classes) item.sheetDisplayName = correctedClassName(item.name);
    context.additionalItems = [...context.classAbilities, ...context.spells, ...context.feats];
    context.equippedGear = [...context.weapons, ...context.armour, ...context.equipment]
      .filter(item => item.system.equipped);
    context.equippedWeapons = context.weapons.filter(item => item.system.equipped);

    const system = this.actor.system;

    const base = system.abilityBases ?? {};
    const adj = system.abilityAdjustments ?? {};
    const score = (baseName, letter) =>
      Number(base[baseName] ?? 0) +
      Number(adj[letter]?.growth ?? 0) +
      Number(adj[letter]?.correction ?? 0) +
      Number(adj[letter]?.temporary ?? 0);

    const xpCosts = {
      A: [0, 1000, 2000, 3500, 5000, 7000, 9500, 12500, 16500, 21500, 27500, 35000, 44000, 54500, 66500, 80000, 95000, 125000],
      B: [0, 500, 1500, 2500, 4000, 5500, 7500, 10000, 13000, 17000, 22000, 28000, 35500, 44500, 55000, 67000, 80500, 105500]
    };

    const classTypeLabels = {
      warrior: localize("SW25.Class.Types.Warrior", "Warrior"),
      wizard: localize("SW25.Class.Types.Wizard", "Wizard"),
      other: localize("SW25.Class.Types.Other", "Other")
    };
    for (const item of context.classes) {
      const category = String(item.system.category ?? "A").toUpperCase() === "B" ? "B" : "A";
      const level = Math.max(0, Math.min(17, Number(item.system.level ?? 0)));
      item.xpCost = xpCosts[category][level] ?? 0;
      const classSlug = resolveClassSlug(item);
      item.displayClassType = classTypeForSlug(classSlug) || String(item.system.classType ?? "").replace(/-type Class/i, "").trim() || "Other";
      item.displayClassTypeLabel = classTypeLabels[item.displayClassType.toLowerCase()] || item.displayClassType;
    }

    const featureSections = {
      alchemist: [{ key: "evocation", label: localize("SW25.ClassTab.Sections.Evocations", "Evocations"), prefix: "evocation:" }],
      bard: [
        { key: "spellsong", label: localize("SW25.ClassTab.Sections.Spellsongs", "Spellsongs"), prefix: "spellsong:" },
        { key: "finale", label: localize("SW25.ClassTab.Sections.Finales", "Finales"), prefix: "finale:" }
      ],
      "dark-hunter": [{ key: "weaving", label: localize("SW25.ClassTab.Sections.EssenceWeavings", "Essence Weavings"), prefix: "weaving:" }],
      enhancer: [{ key: "technique", label: localize("SW25.ClassTab.Sections.Techniques", "Techniques"), prefix: "technique:" }],
      geomancer: [{ key: "aspect", label: localize("SW25.ClassTab.Sections.Aspects", "Aspects"), prefix: "aspect:" }],
      heritor: [{ key: "infusion", label: localize("SW25.ClassTab.Sections.Infusions", "Infusions"), prefix: "infusion:" }],
      rider: [{ key: "stunt", label: localize("SW25.ClassTab.Sections.Stunts", "Stunts"), prefix: "stunt:" }],
      tactician: [
        { key: "stratagem", label: localize("SW25.ClassTab.Sections.Stratagems", "Stratagems"), prefix: "stratagem:" },
        { key: "maneuver", label: localize("SW25.ClassTab.Sections.Maneuvers", "Maneuvers"), prefix: "maneuver:" }
      ]
    };
    const excludedOtherTabs = new Set(["ranger", "sage", "scout"]);
    const importedFeatures = [...context.spells, ...context.classAbilities];
    context.classTabs = context.classes.flatMap(classItem => {
      const displayName = correctedClassName(classItem.name);
      const slugKey = resolveClassSlug(classItem);
      const nameKey = normalizeNameForDedup(displayName);
      const type = String(classItem.displayClassType).trim().toLowerCase();
      if (type === "warrior" || (type === "other" && excludedOtherTabs.has(slugKey))) return [];
      let sections = type === "wizard" ? [{ key: "spell", label: localize("SW25.ClassTab.Sections.Spells", "Spells"), prefix: "spell:" }] : featureSections[slugKey];
      if (!sections && type === "other") sections = [{ key: "ability", label: localize("SW25.ClassTab.Sections.ClassAbilities", "Class Abilities"), prefix: "" }];
      if (!sections) return [];
      return [{
        id: `class-${classItem.id}`,
        label: displayName,
        pageClass: `class-page-${(slugKey || nameKey).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
        sections: sections.map(section => ({
          ...section,
          classId: classItem.id,
          className: displayName,
          items: importedFeatures.filter(item => {
            const itemClassId = String(item.system.classId || "");
            const itemClassLabel = String(item.system.className || item.system.school || "");
            const matchesClass = itemClassId === classItem.id || (!itemClassId && (
              (slugKey && resolveClassSlug({ type: "class", name: itemClassLabel }) === slugKey) ||
              (nameKey && normalizeNameForDedup(itemClassLabel) === nameKey)
            ));
            return matchesClass && String(item.system.featureType || (item.type === "spell" ? "spell" : "ability")).toLowerCase() === section.key;
          }).map(item => {
            const featureType = String(item.system.featureType || "").toLowerCase();
            const edgeCost = String(item.system.metadata || "").match(/(?:^|\n)Edge Cost:\s*([^\n]+)/i)?.[1]?.trim();
            item.classFeatureCost = ["stratagem", "maneuver"].includes(featureType) ? (edgeCost || item.system.cost || localize("SW25.Common.None", "None")) : item.system.cost;
            return item;
          })
        }))
      }];
    });
    for (const tab of context.classTabs) {
      for (const section of tab.sections) {
        if (section.key === "spell") section.levelGroups = groupSpellsByLevel(section.items);
      }
    }

    const spentXP = context.classes.reduce((total, item) => total + Number(item.xpCost ?? 0), 0);
    const totalXP = Number(system.xp?.total ?? 0);

    const abilities = {
      dexterity: score("skill", "a"),
      agility: score("skill", "b"),
      strength: score("body", "c"),
      vitality: score("body", "d"),
      intelligence: score("mind", "e"),
      spirit: score("mind", "f")
    };
    const bonuses = Object.fromEntries(Object.entries(abilities).map(([key, value]) => [key, Math.floor(Number(value) / 6)]));

    context.calculated = {
      adventurerLevel: context.classes.reduce(
        (highest, item) => Math.max(highest, Number(item.system.level ?? 0)), 0
      ),
      totalXP,
      spentXP,
      remainingXP: totalXP - spentXP,
      abilities,
      bonuses,
      normalMove: abilities.agility,
      fullMove: abilities.agility * 3
    };

    const classLevel = (...slugs) => context.classes
      .filter(item => slugs.includes(resolveClassSlug(item)))
      .reduce((highest, item) => Math.max(highest, Number(item.system.level ?? 0)), 0);
    context.classLevels = {
      fighter: classLevel("fighter"),
      fencer: classLevel("fencer"),
      martialArtist: classLevel("martial-artist"),
      marksman: classLevel("marksman"),
      scout: classLevel("scout"),
      tactician: classLevel("tactician"),
      rider: classLevel("rider"),
      sage: classLevel("sage")
    };

    context.classChoices = context.classes.map(item => ({
      value: item.id,
      label: format("SW25.Common.ClassOption", { name: item.sheetDisplayName || item.name, level: Number(item.system.level ?? 0) }, `${item.sheetDisplayName || item.name} (Lv ${Number(item.system.level ?? 0)})`)
    }));
    context.defenseClassChoices = context.classChoices.map(c => ({...c, selected:c.value === String(system.combat?.defenseClassId ?? "")}));
    context.offenseClassChoices = context.classes
      .filter(isWarriorClass)
      .map(item => ({
        value: item.id,
        label: format("SW25.Common.ClassOption", { name: item.name, level: Number(item.system.level ?? 0) }, `${item.name} (Lv ${Number(item.system.level ?? 0)})`),
        selected: item.id === String(system.combat?.offenseClassId ?? "")
      }));
    const wizardClasses = context.classes.filter(item => String(item.displayClassType || item.system.classType || "").toLowerCase().includes("wizard"));
    const selectedMagicClassId = String(system.combat?.magicClassId || wizardClasses[0]?.id || "");
    context.magicClassChoices = wizardClasses.map(item => ({
      value: item.id,
      label: format("SW25.Common.ClassOption", { name: item.name, level: Number(item.system.level ?? 0) }, `${item.name} (Lv ${Number(item.system.level ?? 0)})`),
      selected: item.id === selectedMagicClassId
    }));
    const selectedClassLevel = id => Number(this.actor.items.get(id)?.system.level ?? 0);
    const adventurer = context.calculated.adventurerLevel;
    const formulaHP = characterHPMaximum(system, context.classes);
    context.calculated.hpMax = formulaHP;
    if (this.actor.isOwner && Number(system.hp?.max ?? 0) !== formulaHP) {
      await this.actor.update({ "system.hp.max":formulaHP }, { render:false });
    }
    context.calculated.mpMax = context.classes
      .filter(isWizardClass)
      .reduce((sum, item) => sum + Number(item.system.level ?? 0) * 3, 0) + abilities.spirit;
    context.calculated.sageLevel = context.classLevels.sage;
    context.calculated.riderLevel = context.classLevels.rider;
    context.calculated.monsterKnowledgeClassLevel = Math.max(context.calculated.sageLevel, context.calculated.riderLevel);
    context.calculated.scoutLevel = context.classLevels.scout;
    context.calculated.tacticianLevel = context.classLevels.tactician;
    context.calculated.initiativeClassLevel = Math.max(context.calculated.scoutLevel, context.calculated.tacticianLevel);
    context.calculated.monsterKnowledgeBonus = Number(system.combat?.monsterKnowledgeBonus ?? 0);
    context.calculated.initiativeBonus = Number(system.combat?.initiativeBonus ?? 0);
    context.calculated.monsterKnowledge = (
      context.calculated.monsterKnowledgeClassLevel > 0
        ? context.calculated.monsterKnowledgeClassLevel + bonuses.intelligence
        : 0
    ) + context.calculated.monsterKnowledgeBonus;
    context.calculated.initiative = playerInitiativeModifier(
      context.calculated.scoutLevel,
      context.calculated.tacticianLevel,
      bonuses.agility,
      context.calculated.initiativeBonus
    );
    context.calculated.fortitude = adventurer + bonuses.vitality;
    context.calculated.willpower = adventurer + bonuses.spirit;
    const equippedArmour = context.armour.filter(item => item.system.equipped);
    const defensiveFeatures = [...context.feats, ...context.racialAbilities, ...context.classAbilities];
    context.calculated.featureDefense = defensiveFeatures.reduce((sum, item) => sum + featureDefenseModifier(item), 0);
    context.calculated.defense = equippedArmour.reduce((sum,item)=>sum+Number(item.system.defence ?? 0),0) + context.calculated.featureDefense;
    context.calculated.magicalDefense = equippedArmour.reduce((sum,item)=>sum+Number(item.system.magicalDefence ?? 0),0);
    context.calculated.armourEvasion = equippedArmour.reduce((sum,item)=>sum+Number(item.system.evasion ?? 0),0);
    context.calculated.defenseClassLevel = selectedClassLevel(system.combat?.defenseClassId);
    const offenseClass = this.actor.items.get(system.combat?.offenseClassId);
    context.calculated.offenseClassLevel = isWarriorClass(offenseClass) ? this._classLevel(offenseClass) : 0;
    context.calculated.situationalEvasion = Number(system.combat?.situationalEvasion ?? 0);
    context.calculated.evasion = context.calculated.defenseClassLevel + bonuses.agility + context.calculated.situationalEvasion + context.calculated.armourEvasion;
    context.calculated.accuracyMod = Number(system.combat?.accuracyMod ?? 0);
    context.calculated.accuracy = context.calculated.offenseClassLevel + bonuses.dexterity + context.calculated.accuracyMod;
    context.calculated.magicPower = Number(this.actor.items.get(selectedMagicClassId)?.system.level ?? 0) + bonuses.intelligence;
    for (const tab of context.classTabs) {
      const classItem = context.classes.find(item => `class-${item.id}` === tab.id);
      const slugKey = resolveClassSlug(classItem);
      tab.classId = classItem?.id || "";
      tab.classLevel = Number(classItem?.system.level ?? 0);
      tab.isWizard = tab.sections.some(section => section.key === "spell");
      tab.magicPower = tab.classLevel + bonuses.intelligence;
      tab.isGeomancer = slugKey === "geomancer";
      tab.isAlchemist = slugKey === "alchemist";
      tab.isBard = slugKey === "bard";
      tab.isDarkHunter = slugKey === "dark-hunter";
      tab.isTactician = slugKey === "tactician";
      tab.mentalPower = tab.classLevel + bonuses.spirit;
      if (tab.isAlchemist) {
        const colors = [
          ["red", localize("SW25.ClassTab.Colors.Red", "Red")],
          ["green", localize("SW25.ClassTab.Colors.Green", "Green")],
          ["blue", localize("SW25.ClassTab.Colors.Blue", "Blue")],
          ["white", localize("SW25.ClassTab.Colors.White", "White")],
          ["gold", localize("SW25.ClassTab.Colors.Gold", "Gold")]
        ];
        const ranks = [["b", "B"], ["a", "A"], ["s", "S"], ["ss", "SS"]];
        tab.materialCardRows = colors.map(([color, label]) => ({
          label,
          cells: ranks.map(([rankKey, rankLabel]) => ({
            rankLabel,
            path: `system.classResources.alchemist.cards.${color}.${rankKey}`,
            value: Number(system.classResources?.alchemist?.cards?.[color]?.[rankKey] ?? 0)
          }))
        }));
      }
    }
    context.accessoryRows = [
      ["head", localize("SW25.Accessories.Slots.Head", "Head")],
      ["face", localize("SW25.Accessories.Slots.Face", "Face")],
      ["ears", localize("SW25.Accessories.Slots.Ears", "Ears")],
      ["neck", localize("SW25.Accessories.Slots.Neck", "Neck")],
      ["back", localize("SW25.Accessories.Slots.Back", "Back")],
      ["rightHand", localize("SW25.Accessories.Slots.RightHand", "Right Hand")],
      ["leftHand", localize("SW25.Accessories.Slots.LeftHand", "Left Hand")],
      ["waist", localize("SW25.Accessories.Slots.Waist", "Waist")],
      ["feet", localize("SW25.Accessories.Slots.Feet", "Feet")],
      ["other", localize("SW25.Accessories.Slots.Other", "Other")]
    ].map(([key,label])=>({key,label,value:system.accessories?.[key] ?? ""}));

    context.officialAbilities = [
      { group: localize("SW25.Abilities.Groups.Skill", "Skill"), baseKey: "skill", base: Number(base.skill ?? 0), abilities: [
        { key: "a", name: localize("SW25.Abilities.Names.Dexterity", "Dexterity"), score: abilities.dexterity, bonus: bonuses.dexterity, growth: Number(adj.a?.growth ?? 0), correction: Number(adj.a?.correction ?? 0), temporary: Number(adj.a?.temporary ?? 0) },
        { key: "b", name: localize("SW25.Abilities.Names.Agility", "Agility"), score: abilities.agility, bonus: bonuses.agility, growth: Number(adj.b?.growth ?? 0), correction: Number(adj.b?.correction ?? 0), temporary: Number(adj.b?.temporary ?? 0) }
      ]},
      { group: localize("SW25.Abilities.Groups.Body", "Body"), baseKey: "body", base: Number(base.body ?? 0), abilities: [
        { key: "c", name: localize("SW25.Abilities.Names.Strength", "Strength"), score: abilities.strength, bonus: bonuses.strength, growth: Number(adj.c?.growth ?? 0), correction: Number(adj.c?.correction ?? 0), temporary: Number(adj.c?.temporary ?? 0) },
        { key: "d", name: localize("SW25.Abilities.Names.Vitality", "Vitality"), score: abilities.vitality, bonus: bonuses.vitality, growth: Number(adj.d?.growth ?? 0), correction: Number(adj.d?.correction ?? 0), temporary: Number(adj.d?.temporary ?? 0) }
      ]},
      { group: localize("SW25.Abilities.Groups.Mind", "Mind"), baseKey: "mind", base: Number(base.mind ?? 0), abilities: [
        { key: "e", name: localize("SW25.Abilities.Names.Intelligence", "Intelligence"), score: abilities.intelligence, bonus: bonuses.intelligence, growth: Number(adj.e?.growth ?? 0), correction: Number(adj.e?.correction ?? 0), temporary: Number(adj.e?.temporary ?? 0) },
        { key: "f", name: localize("SW25.Abilities.Names.Spirit", "Spirit"), score: abilities.spirit, bonus: bonuses.spirit, growth: Number(adj.f?.growth ?? 0), correction: Number(adj.f?.correction ?? 0), temporary: Number(adj.f?.temporary ?? 0) }
      ]}
    ];

    const savedLanguages = Array.isArray(system.languages) ? system.languages : [];
    const languageCatalog = ["Trade Common","Dwarven","Elvish","Grassrunner","Regional Dialect","Magitech","Dragonic","Lykant","Sylvan","Ancient Celestial","Daemonic","Barbaric","Miakisian","Arcana","Shadow","Soleilian","Giantish","Drakish","Youma","Centaurian","Vulcan","Androscorpion","Lycanthrope","Lizardman"];
    context.languageCatalog = languageCatalog;
    const languageEntry = raw => {
      const cleaned = String(raw ?? "").replace(/\s*\((?:speak|read) only\)\s*/ig, "").trim();
      const canonical = languageCatalog.find(name => name.toLowerCase() === cleaned.toLowerCase()) || cleaned;
      const speakOnly = /speak only/i.test(String(raw)) || ["sylvan","daemonic","youma"].includes(canonical.toLowerCase());
      const readOnly = /read only/i.test(String(raw)) || canonical.toLowerCase() === "ancient celestial";
      return { name: canonical, talk: !readOnly, read: !speakOnly };
    };
    const importedText = String(context.race?.system.languages ?? "");
    const importedNames = languageCatalog.filter(name => {
      const pattern = new RegExp(`(?:^|[^A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^A-Za-z])`, "i");
      return pattern.test(importedText);
    });
    const languageOverride = Boolean(system.languagesInitialized);
    context.languages = languageOverride ? savedLanguages : importedNames.map(languageEntry);
    this._sheetLanguages = foundry.utils.deepClone(context.languages);
    context.consumables = [...context.equipment, ...context.weapons].filter(item => item.system.consumable);
    context.inventoryItems = [
      ...context.equipment,
      ...context.weapons.filter(item => item.system.inventoryPrimary !== false),
      ...context.armour
    ].filter(item => !item.system.consumable);
    for (const item of context.inventoryItems) {
      item.displayTypeLabel = localize(`SW25.ItemTypes.${item.type}`, item.type);
    }
    const automaticFailures = Array.isArray(system.automaticFailures) ? system.automaticFailures : [];
    const legacyAutomaticFailureCount = automaticFailures.filter(Boolean).length;
    context.automaticFailureCount = automaticFailures.length
      ? Math.max(Number(system.automaticFailureCount ?? 0) || 0, legacyAutomaticFailureCount)
      : Number(system.automaticFailureCount ?? 0) || 0;
    const abilityLabels = {
      dexterity: localize("SW25.Abilities.Names.Dexterity", "Dexterity"),
      agility: localize("SW25.Abilities.Names.Agility", "Agility"),
      strength: localize("SW25.Abilities.Names.Strength", "Strength"),
      vitality: localize("SW25.Abilities.Names.Vitality", "Vitality"),
      intelligence: localize("SW25.Abilities.Names.Intelligence", "Intelligence"),
      spirit: localize("SW25.Abilities.Names.Spirit", "Spirit")
    };
    const workSkills = Array.isArray(system.workSkills) ? system.workSkills : [];
    context.workSkills = workSkills.map((skill, skillIndex) => ({
      ...skill,
      skillIndex,
      expanded: this._expandedWorkSkills?.has(skill.id),
      checks: (Array.isArray(skill.checks) ? skill.checks : []).map((check, checkIndex) => ({
        ...check,
        checkIndex,
        expanded: this._expandedWorkChecks?.has(`${skill.id}:${check.id}`),
        abilityOptions: ["dexterity", "agility", "strength", "vitality", "intelligence", "spirit"].map(ability => ({
          value: ability,
          label: `${abilityLabels[ability]} (${Number(bonuses[ability] ?? 0) >= 0 ? "+" : ""}${Number(bonuses[ability] ?? 0)})`,
          selected: ability === check.ability
        }))
      }))
    }));

    const skillTimeLabels = {
      "Instant": localize("SW25.Skills.Times.Instant", "Instant"),
      "10 sec": localize("SW25.Skills.Times.10sec", "10 sec"),
      "1 min": localize("SW25.Skills.Times.1min", "1 min"),
      "10 min": localize("SW25.Skills.Times.10min", "10 min"),
      "1 hour": localize("SW25.Skills.Times.1hour", "1 hour")
    };
    const skillNameKeyMap = {
      "Concealment": "SW25.Skills.Names.Concealment",
      "Disable": "SW25.Skills.Names.Disable",
      "Disable*": "SW25.Skills.Names.DisableStar",
      "Disguise": "SW25.Skills.Names.Disguise",
      "First Aid": "SW25.Skills.Names.FirstAid",
      "Pickpocket": "SW25.Skills.Names.Pickpocket",
      "Set Trap": "SW25.Skills.Names.SetTrap",
      "Set Trap*": "SW25.Skills.Names.SetTrapStar",
      "Acrobatics": "SW25.Skills.Names.Acrobatics",
      "Climb": "SW25.Skills.Names.Climb",
      "Follow": "SW25.Skills.Names.Follow",
      "Stealth": "SW25.Skills.Names.Stealth",
      "Jump": "SW25.Skills.Names.Jump",
      "Ride": "SW25.Skills.Names.Ride",
      "Swim": "SW25.Skills.Names.Swim",
      "Swim (Combat)": "SW25.Skills.Names.SwimCombat",
      "Tumble": "SW25.Skills.Names.Tumble",
      "Strength": "SW25.Skills.Names.Strength",
      "Appraisal": "SW25.Skills.Names.Appraisal",
      "Archaeology": "SW25.Skills.Names.Archaeology",
      "Cartography": "SW25.Skills.Names.Cartography",
      "Cartography*": "SW25.Skills.Names.CartographyStar",
      "Evade Trap": "SW25.Skills.Names.EvadeTrap",
      "Evade Trap*": "SW25.Skills.Names.EvadeTrapStar",
      "Evocation": "SW25.Skills.Names.Evocation",
      "Herbology": "SW25.Skills.Names.Herbology",
      "Insight": "SW25.Skills.Names.Insight",
      "Investigation": "SW25.Skills.Names.Investigation",
      "Knowledge": "SW25.Skills.Names.Knowledge",
      "Listen": "SW25.Skills.Names.Listen",
      "Medicine": "SW25.Skills.Names.Medicine",
      "Perception": "SW25.Skills.Names.Perception",
      "Perception*": "SW25.Skills.Names.PerceptionStar",
      "Reference": "SW25.Skills.Names.Reference",
      "Search": "SW25.Skills.Names.Search",
      "Search*": "SW25.Skills.Names.SearchStar",
      "Sense Danger": "SW25.Skills.Names.SenseDanger",
      "Track": "SW25.Skills.Names.Track",
      "Weakness": "SW25.Skills.Names.Weakness",
      "Weather": "SW25.Skills.Names.Weather",
      "Performance": "SW25.Skills.Names.Performance"
    };
    const genericSkill = (name, time, ability, fixedClassName = "", fixedLevel = "", displayName = name) => {
      const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + ability;
      const savedClassId = system.skillClasses?.[key];
      const classId = savedClassId !== undefined ? String(savedClassId) : (fixedClassName === "Adventurer" ? "adventurer" : "");
      const workSkillId = classId.startsWith("work:") ? classId.slice(5) : "";
      const workSkill = workSkillId ? workSkills.find(skill => skill.id === workSkillId) : null;
      const level = workSkill ? Number(workSkill.level ?? 0) : (classId === "adventurer" ? context.calculated.adventurerLevel : selectedClassLevel(classId));
      const options = [
        { value: "", label: "—", selected: !classId },
        { value: "adventurer", label: localize("SW25.Skills.Adventurer", "Adventurer"), selected: classId === "adventurer" },
        ...context.classes.map(item => ({ value: item.id, label: item.name, selected: item.id === classId })),
        ...workSkills.map(skill => ({
          value: `work:${skill.id}`,
          label: format("SW25.Skills.WorkPrefix", { name: skill.name }, `Work: ${skill.name}`),
          selected: `work:${skill.id}` === classId
        }))
      ];
      const effectiveLevel = savedClassId !== undefined ? level : (fixedLevel || level);
      const localizedName = skillNameKeyMap[displayName] ? localize(skillNameKeyMap[displayName], displayName) : displayName;
      const localizedTime = skillTimeLabels[time] ?? time;
      return { name: localizedName, time: localizedTime, ability, key, classId, level: effectiveLevel, mod: Number(bonuses[ability] ?? 0) + Number(effectiveLevel), options };
    };
    context.skillsByAbility = {
      dexterity: [
        genericSkill("Concealment", "1 min", "dexterity"),
        genericSkill("Disable", "1 min", "dexterity", "", "", "Disable*"),
        genericSkill("Disguise", "10 min", "dexterity"),
        genericSkill("First Aid", "10 min", "dexterity"),
        genericSkill("Pickpocket", "10 sec", "dexterity"),
        genericSkill("Set Trap", "10 min", "dexterity", "", "", "Set Trap*")
      ],
      agility: [
        genericSkill("Acrobatics", "1 min", "agility"),
        genericSkill("Climb", "1 min", "agility"),
        genericSkill("Follow", "10 min", "agility"),
        genericSkill("Stealth", "1 min", "agility"),
        genericSkill("Jump", "10 sec", "agility", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Ride", "1 min", "agility", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Swim", "1 min", "agility", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Swim (Combat)", "10 sec", "agility", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Tumble", "Instant", "agility")
      ],
      strength: [
        genericSkill("Climb", "1 min", "strength", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Strength", "10 sec", "strength", "Adventurer", context.calculated.adventurerLevel)
      ],
      intelligence: [
        genericSkill("Appraisal", "10 min", "intelligence"),
        genericSkill("Archaeology", "10 min", "intelligence"),
        genericSkill("Cartography", "10 min", "intelligence", "", "", "Cartography*"),
        genericSkill("Evade Trap", "Instant", "intelligence", "", "", "Evade Trap*"),
        genericSkill("Evocation", "Instant", "intelligence"),
        genericSkill("Herbology", "1 min", "intelligence"),
        genericSkill("Insight", "10 sec", "intelligence", "Adventurer", context.calculated.adventurerLevel),
        genericSkill("Investigation", "1 hour", "intelligence"),
        genericSkill("Knowledge", "Instant", "intelligence"),
        genericSkill("Listen", "10 sec", "intelligence"),
        genericSkill("Medicine", "10 min", "intelligence"),
        genericSkill("Perception", "Instant", "intelligence", "", "", "Perception*"),
        genericSkill("Reference", "10 min", "intelligence"),
        genericSkill("Search", "10 min", "intelligence", "", "", "Search*"),
        genericSkill("Sense Danger", "Instant", "intelligence"),
        genericSkill("Track", "1 min", "intelligence"),
        genericSkill("Weakness", "Instant", "intelligence"),
        genericSkill("Weather", "1 min", "intelligence")
      ],
      spirit: [genericSkill("Performance", "Instant", "spirit")]
    };

    if (this._peekCanvas === undefined) {
      try {
        this._peekCanvas = localStorage.getItem("sw25.peekCanvas") === "true";
      } catch {
        this._peekCanvas = false;
      }
    }
    context.isPeekCanvas = Boolean(this._peekCanvas);

    this._sheetCalculated = context.calculated;
    return context;
  }

  activateListeners(html) {
    super.activateListeners(html);
    html.find('[data-action="roll-weapon"]').on("click", this._onRollWeapon.bind(this));
    html.find('[data-action="delete-weapon"]').on("click", this._onDeleteWeapon.bind(this));


    const setActiveTab = tabName => {
      const targetTab = html.find(`.tab-button[data-tab="${tabName}"]`).length ? tabName : "overview";
      html.find(".tab-button").removeClass("active");
      html.find(".sheet-tab").removeClass("active");
      html.find(`.tab-button[data-tab="${targetTab}"]`).addClass("active");
      html.find(`.sheet-tab[data-tab-panel="${targetTab}"]`).addClass("active");
      this._activeTab = targetTab;
    };

    setActiveTab(this._activeTab ?? "overview");

    html.find(".tab-button").on("click", event => {
      event.preventDefault();
      setActiveTab(event.currentTarget.dataset.tab);
    });

    const syncPeekClass = enabled => {
      this.element?.toggleClass("sw25-peek-canvas", enabled);
      html.toggleClass("sw25-peek-canvas", enabled);
      html.find("[data-action='toggle-peek']")
        .toggleClass("active", enabled)
        .attr("aria-pressed", enabled ? "true" : "false");
    };
    syncPeekClass(Boolean(this._peekCanvas));

    html.find("[data-action='toggle-peek']").on("click", event => {
      event.preventDefault();
      this._peekCanvas = !this._peekCanvas;
      try {
        localStorage.setItem("sw25.peekCanvas", this._peekCanvas ? "true" : "false");
      } catch {
        // Ignore storage restrictions.
      }
      syncPeekClass(Boolean(this._peekCanvas));
    });

    html.find("[data-action='set-sheet-style']").on("change", async event => {
      const style = String(event.currentTarget.value || "paper").toLowerCase();
      await this.actor.setFlag("sword-world-25", "sheetStyle", style === "adventurer" ? "adventurer" : "paper");
      this.render(false);
    });

    html.find("[data-action='toggle-portrait-source']").on("change", async event => {
      const source = event.currentTarget.checked ? "token" : "portrait";
      await this.actor.setFlag("sword-world-25", "portraitSource", source);
      this.render(false);
    });

    html.find("[data-action='rest']").on("click", async event => {
      event.preventDefault();
      const hours = Number(event.currentTarget.dataset.hours);
      if (![3, 6].includes(hours)) return;
      const hpMax = Math.max(0, Number(this._sheetCalculated?.hpMax ?? this.actor.system.hp?.max ?? 0));
      const mpMax = Math.max(0, Number(this._sheetCalculated?.mpMax ?? this.actor.system.mp?.max ?? 0));
      const currentHP = Number(this.actor.system.hp?.value ?? 0);
      const currentMP = Number(this.actor.system.mp?.value ?? 0);
      const hpRecovered = Math.ceil(hpMax * (hours === 3 ? 0.1 : 0.2));
      const mpRecovered = hours === 3 ? Math.ceil(mpMax / 2) : mpMax;
      const nextHP = Math.min(hpMax, currentHP + hpRecovered);
      const nextMP = Math.min(mpMax, currentMP + mpRecovered);
      await this.actor.update({ "system.hp.value":nextHP, "system.mp.value":nextMP });
      ui.notifications.info(format("SW25.Notifications.RestCompleted", {
        name: this.actor.name,
        hours,
        hp: Math.max(0, nextHP - currentHP),
        mp: Math.max(0, nextMP - currentMP)
      }, `${this.actor.name} completes a ${hours}-hour rest and recovers ${Math.max(0, nextHP - currentHP)} HP and ${Math.max(0, nextMP - currentMP)} MP.`));
    });

    html.find("[data-action='roll-death-check']").on("click", event => {
      event.preventDefault();
      return rollDeathCheck(this.actor);
    });

    html.find("[data-action='toggle-race']").on("click", event => {
      event.preventDefault();
      const panel = html.find(".race-character-panel");
      const expanded = panel.toggleClass("expanded").hasClass("expanded");
      panel.find("[data-action='toggle-race'] i").toggleClass("fa-chevron-right", !expanded).toggleClass("fa-chevron-down", expanded);
      this._raceExpanded = expanded;
    });

    html.find("[data-action='import-class-feature']").on("click", async event => {
      event.preventDefault();
      const button = event.currentTarget;
      await game.sw25.importer.openClassFeature(this.actor, {
        classId: button.dataset.classId,
        className: button.dataset.className,
        featureType: button.dataset.featureType,
        featureLabel: button.dataset.featureLabel,
        prefix: button.dataset.prefix
      });
    });

    html.find("[data-action='bulk-import-spells']").on("click", async event => {
      event.preventDefault();
      const button = event.currentTarget;
      await game.sw25.importer.openSpellList(this.actor, {
        classId:button.dataset.classId,
        className:button.dataset.className
      });
    });

    html.find("[data-action='add-class-feature-manually']").on("click", async event => {
      event.preventDefault();
      const button = event.currentTarget;
      await this._openManualClassFeatureDialog({
        classId: button.dataset.classId,
        className: button.dataset.className,
        featureType: button.dataset.featureType,
        featureLabel: button.dataset.featureLabel
      });
    });

    html.find("[data-action='increase-all-qi']").on("click", async event => {
      event.preventDefault();
      const qi = this.actor.system.classResources?.geomancer ?? {};
      await this.actor.update({
        "system.classResources.geomancer.heavenly": Number(qi.heavenly ?? 0) + 1,
        "system.classResources.geomancer.earthly": Number(qi.earthly ?? 0) + 1,
        "system.classResources.geomancer.spirit": Number(qi.spirit ?? 0) + 1
      });
    });

    html.find("[data-action='increase-edge']").on("click", async event => {
      event.preventDefault();
      const edge = Number(this.actor.system.classResources?.tactician?.edge ?? 0);
      await this.actor.update({ "system.classResources.tactician.edge": edge + 1 });
    });

    html.find("[data-action='increase-rhythm']").on("click", async event => {
      event.preventDefault();
      const rhythm = event.currentTarget.dataset.rhythm;
      if (!["uplifting", "calming", "enchanting"].includes(rhythm)) return;
      const current = Number(this.actor.system.classResources?.bard?.[rhythm] ?? 0);
      await this.actor.update({ [`system.classResources.bard.${rhythm}`]: current + 1 });
    });

    html.find("[data-action='reset-qi']").on("click", async event => {
      event.preventDefault();
      await this.actor.update({
        "system.classResources.geomancer.heavenly": 0,
        "system.classResources.geomancer.earthly": 0,
        "system.classResources.geomancer.spirit": 0
      });
    });

    html.find("[data-action='post-class-feature']").on("click", this._onPostClassFeature.bind(this));
    html.find("[data-action='toggle-spell-favourite']").on("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const spell = this.actor.items.get(itemId);
      if (!spell || spell.type !== "spell") return;
      await spell.update({ "system.favourite":!Boolean(spell.system.favourite) });
    });

    const clonedWorkSkills = () => foundry.utils.deepClone(Array.isArray(this.actor.system.workSkills) ? this.actor.system.workSkills : []);
    this._expandedWorkSkills ??= new Set();
    this._expandedWorkChecks ??= new Set();
    html.find("[data-action='add-work-skill']").on("click", async event => {
      event.preventDefault();
      const skills = clonedWorkSkills();
      skills.push({ id: foundry.utils.randomID(), name: localize("SW25.WorkSkills.NewSkill", "New Work Skill"), level: 1, xp: 0, description: "", checks: [] });
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='delete-work-skill']").on("click", async event => {
      event.preventDefault();
      const skills = clonedWorkSkills();
      skills.splice(Number(event.currentTarget.dataset.skillIndex), 1);
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='edit-work-skill']").on("change", async event => {
      const skills = clonedWorkSkills();
      const skill = skills[Number(event.currentTarget.dataset.skillIndex)];
      if (!skill) return;
      const field = event.currentTarget.dataset.field;
      skill[field] = event.currentTarget.type === "number" ? Number(event.currentTarget.value || 0) : String(event.currentTarget.value || "");
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='toggle-work-skill']").on("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const entry = event.currentTarget.closest(".work-skill-entry");
      const id = entry?.dataset.workSkillId;
      const expanded = entry?.classList.toggle("expanded");
      if (id) expanded ? this._expandedWorkSkills.add(id) : this._expandedWorkSkills.delete(id);
    });
    html.find("[data-action='add-work-check']").on("click", async event => {
      event.preventDefault();
      const skills = clonedWorkSkills();
      const skill = skills[Number(event.currentTarget.dataset.skillIndex)];
      if (!skill) return;
      if (!Array.isArray(skill.checks)) skill.checks = [];
      skill.checks.push({ id: foundry.utils.randomID(), name: localize("SW25.WorkSkills.NewCheck", "New Check"), time: localize("SW25.Skills.Times.Instant", "Instant"), ability: "intelligence", description: "" });
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='delete-work-check']").on("click", async event => {
      event.preventDefault();
      const skills = clonedWorkSkills();
      const skill = skills[Number(event.currentTarget.dataset.skillIndex)];
      if (!skill?.checks) return;
      skill.checks.splice(Number(event.currentTarget.dataset.checkIndex), 1);
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='edit-work-check']").on("change", async event => {
      const skills = clonedWorkSkills();
      const check = skills[Number(event.currentTarget.dataset.skillIndex)]?.checks?.[Number(event.currentTarget.dataset.checkIndex)];
      if (!check) return;
      check[event.currentTarget.dataset.field] = String(event.currentTarget.value || "");
      await this.actor.update({ "system.workSkills": skills });
    });
    html.find("[data-action='toggle-work-check']").on("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const entry = event.currentTarget.closest(".work-check-entry");
      const key = entry?.dataset.workCheckKey;
      const expanded = entry?.classList.toggle("expanded");
      if (key) expanded ? this._expandedWorkChecks.add(key) : this._expandedWorkChecks.delete(key);
    });
    html.find("[data-action='roll-work-check']").on("click", async event => {
      event.preventDefault();
      const skill = this.actor.system.workSkills?.[Number(event.currentTarget.dataset.skillIndex)];
      const check = skill?.checks?.[Number(event.currentTarget.dataset.checkIndex)];
      if (!skill || !check) return;
      const modifier = Number(skill.level ?? 0) + Number(this._sheetCalculated?.bonuses?.[check.ability] ?? 0);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const criticalFailure = await markCriticalFailure(this.actor, roll);
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `${format("SW25.WorkSkills.RollFlavor", { skill: skill.name, check: check.name, time: check.time || localize("SW25.Skills.Times.Instant", "Instant") }, `${skill.name}: ${check.name} (${check.time || "Instant"})`)}${criticalFailure ? criticalFailureHTML() : ""}` });
    });

    html.find("[data-action='edit-language']").on("change", async event => {
      const index = Number(event.currentTarget.dataset.index);
      const field = event.currentTarget.dataset.field;
      const list = foundry.utils.deepClone(Array.isArray(this.actor.system.languages) ? this.actor.system.languages : []);
      if (!list[index]) return;
      list[index][field] = event.currentTarget.type === "checkbox" ? event.currentTarget.checked : String(event.currentTarget.value || "");
      await this.actor.update({"system.languages": list, "system.languagesInitialized": true});
    });

    html.find("[data-action='edit-automatic-failures']").on("change", async event => {
      const count = Math.max(0, Number(event.currentTarget.value) || 0);
      await this.actor.update({ "system.automaticFailureCount":count, "system.automaticFailures":[] });
    });

    html.find("[data-action='adjust-currency']").on("change", async event => {
      const field = event.currentTarget.dataset.currency;
      if (!["gamels", "debt"].includes(field)) return;
      const raw = String(event.currentTarget.value || "").trim().replace(/,/g, "");
      if (!/^[+-]?\d+$/.test(raw)) {
        event.currentTarget.value = "";
        return ui.notifications.warn(localize("SW25.Notifications.CurrencyWholeNumber", "Enter a whole-number adjustment such as +100 or -100."));
      }
      const current = Number(this.actor.system.currency?.[field] ?? 0);
      await this.actor.update({ [`system.currency.${field}`]: current + Number(raw) });
      event.currentTarget.value = "";
    });

    html.find("[data-action='remove-language']").on("click", async event => {
      event.preventDefault();
      const index = Number(event.currentTarget.dataset.index);
      const stored = Array.isArray(this.actor.system.languages) && this.actor.system.languages.length
        ? this.actor.system.languages
        : (this._sheetLanguages ?? []);
      const list = foundry.utils.deepClone(stored);
      if (index < 0 || index >= list.length) return;
      list.splice(index, 1);
      await this.actor.update({"system.languages": list, "system.languagesInitialized": true});
    });

    html.find("[data-action='select-skill-class']").on("change", async event => {
      await this.actor.update({ [`system.skillClasses.${event.currentTarget.dataset.skillKey}`]: event.currentTarget.value });
    });

    html.find("[data-action='select-defense-class']").on("change", async event => this.actor.update({"system.combat.defenseClassId":event.currentTarget.value}));
    html.find("[data-action='select-offense-class']").on("change", async event => this.actor.update({"system.combat.offenseClassId":event.currentTarget.value}));
    html.find("[data-action='select-magic-class']").on("change", async event => this.actor.update({"system.combat.magicClassId":event.currentTarget.value}));

    html.find("[data-action='add-class']").on("click", async event => { event.preventDefault(); await this._openAddClassDialog(); });
    html.find("[data-action='import-accessory']").on("click", async event => {
      event.preventDefault();
      await this._importUrlWithNotice("http://sw25.wikidot.com/items:accessories");
    });
    html.find("[data-action='add-inventory']").on("click", async event => { event.preventDefault(); await this._openAddInventoryDialog(); });
    html.find("[data-action='add-language']").on("click", async event => { event.preventDefault(); await this._openAddLanguageDialog(); });
    html.find("[data-action='add-armour']").on("click", async event => { event.preventDefault(); await this._openArmourDialog(); });
    html.find("[data-action='toggle-armour']").on("click", event => { event.preventDefault(); $(event.currentTarget).closest('.armour-entry').toggleClass('expanded'); });
    html.find("[data-action='toggle-armour-equipped']").on("change", async event => {
      const itemId = event.currentTarget.closest('.armour-entry')?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (!item) return;
      await item.update({"system.equipped": event.currentTarget.checked});
    });
    html.find("[data-action='delete-armour']").on("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest('.armour-entry')?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (!item) return;
      const confirmed = await Dialog.confirm({
        title: localize("SW25.Dialogs.DeleteArmour", "Delete Armour"),
        content: `<p>${format("SW25.Dialogs.DeleteConfirm", { name: `<strong>${foundry.utils.escapeHTML(item.name)}</strong>` }, `Delete <strong>${foundry.utils.escapeHTML(item.name)}</strong>?`)}</p>`
      });
      if (confirmed) await item.delete();
    });
    html.find("[data-action='add-weapon']").on("click", async event => { event.preventDefault(); await this._openWeaponDialog(); });
    html.find("[data-action='add-feat']").on("click", async event => { event.preventDefault(); await this._openFeatDialog(); });
    html.find("[data-action='add-additional']").on("click", async event => { event.preventDefault(); await this._openAdditionalDialog(); });
    html.find("[data-action='import-race']").on("click", async event => { event.preventDefault(); await this._openRaceImportDialog(); });
    html.find("[data-action='edit-race-name']").on("change", async event => {
      const name = String(event.currentTarget.value || "").trim();
      const race = [...this.actor.items].find(i => i.type === "race");
      if (race) await race.update({name});
      else if (name) await this.actor.createEmbeddedDocuments("Item", [{name,type:"race"}]);
    });
    html.find("[data-direct-path]").on("change", async event => {
      const path = event.currentTarget.dataset.directPath;
      let value = event.currentTarget.value;
      if (event.currentTarget.type === "number") value = Number(value || 0);
      await this.actor.update({[path]: value});
    });
    html.find("[data-action='toggle-feat']").on("click", event => event.currentTarget.closest(".feat-entry")?.classList.toggle("expanded"));

    html.find("[data-action='post-item']").on("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (!item) return;
      const escape = value => foundry.utils.escapeHTML(String(value ?? "")).replace(/\n/g, "<br>");
      const description = item.system.summary || item.system.description || item.system.notes || "";
      const featDetails = item.type === "feat"
        ? `<p><strong>${localize("SW25.CombatCard.FeatPrerequisite", "Prerequisite")}:</strong> ${escape(item.system.prerequisite || "—")} &nbsp; <strong>${localize("SW25.CombatCard.FeatUse", "Use")}:</strong> ${escape(item.system.use || "—")}</p>`
        : `<p><strong>${localize("SW25.CombatCard.ItemType", "Type")}:</strong> ${escape(localize(`SW25.ItemTypes.${item.type}`, item.type))} &nbsp; <strong>${localize("SW25.CombatCard.ItemQuantity", "Quantity")}:</strong> ${Math.max(0, Number(item.system.quantity ?? 1))}</p>`;
      const recoveryControls = recoveryPowerTableHTML(item, this.actor);
      await ChatMessage.create({
        speaker:ChatMessage.getSpeaker({ actor:this.actor }),
        content:`<div class="sw25-chat-card"><h3>${escape(item.name)}</h3>${featDetails}${description ? `<p>${escape(description)}</p>` : ""}${recoveryControls}</div>`
      });
    });

    html.find("[data-action='edit-class-level']").on("change", async event => {
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (item) await item.update({"system.level": Number(event.currentTarget.value || 0)});
    });

    html.find("[data-action='delete-class']").on("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (!item || item.type !== "class") return;
      const confirmed = await Dialog.confirm({
        title: localize("SW25.Dialogs.DeleteClass", "Delete Class"),
        content: `<p>${format("SW25.Dialogs.DeleteConfirm", { name: `<strong>${foundry.utils.escapeHTML(item.name)}</strong>` }, `Delete <strong>${foundry.utils.escapeHTML(item.name)}</strong>?`)}</p>`
      });
      if (confirmed) await item.delete();
    });

    html.find("[data-action='edit-item']").on("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      this.actor.items.get(itemId)?.sheet.render(true);
    });

    html.find("[data-action='roll-skill']").on("click", async event => {
      event.preventDefault();
      const modifier = Number(event.currentTarget.dataset.mod ?? 0);
      const skillName = event.currentTarget.closest(".skill-line")?.querySelector(".skill-name-roll")?.textContent?.trim() || localize("SW25.ItemTypes.skill", "Skill");
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const criticalFailure = await markCriticalFailure(this.actor, roll);
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `${format("SW25.CombatCard.CheckFlavors.Skill", { skill: skillName }, `${skillName} Check`)}${criticalFailure ? criticalFailureHTML() : ""}` });
    });

    html.find("[data-action='roll-check']").on("click", async event => {
      event.preventDefault();
      const check = event.currentTarget.dataset.check;
      const labels = {
        accuracy: localize("SW25.CombatCard.CheckFlavors.Accuracy", "Accuracy Check"),
        evasion: localize("SW25.CombatCard.CheckFlavors.Evasion", "Evasion Check"),
        initiative: localize("SW25.CombatCard.CheckFlavors.Initiative", "Initiative Check"),
        magicPower: localize("SW25.CombatCard.CheckFlavors.MagicPower", "Magic Power Check"),
        fortitude: localize("SW25.CombatCard.CheckFlavors.Fortitude", "Fortitude Check"),
        willpower: localize("SW25.CombatCard.CheckFlavors.Willpower", "Willpower Check"),
        monsterKnowledge: localize("SW25.CombatCard.CheckFlavors.MonsterKnowledge", "Monster Knowledge Check")
      };
      const dynamic = {
        monsterKnowledge: this._sheetCalculated?.monsterKnowledge, initiative: this._sheetCalculated?.initiative,
        fortitude: this._sheetCalculated?.fortitude, willpower: this._sheetCalculated?.willpower,
        evasion: this._sheetCalculated?.evasion, accuracy: this._sheetCalculated?.accuracy, magicPower: this._sheetCalculated?.magicPower
      };
      const modifier = Number(dynamic[check] ?? this.actor.system.combat?.[check] ?? 0);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const criticalFailure = await markCriticalFailure(this.actor, roll);
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: `${labels[check] ?? localize("SW25.CombatCard.CheckFlavors.Generic", "Check")}${criticalFailure ? criticalFailureHTML() : ""}`
      });
      if (check === "magicPower") await rememberMagicPowerRoll(this.actor, roll, this.actor.system.combat?.magicClassId || "");
      if (check === "initiative") await recordPlayerInitiative(this.actor, roll.total);
    });

    html.find("[data-action='roll-class-magic-power']").on("click", async event => {
      event.preventDefault();
      const classItem = this.actor.items.get(event.currentTarget.dataset.classId);
      if (!classItem) return ui.notifications.warn(localize("SW25.Notifications.ClassNotFound", "The casting class could not be found."));
      const modifier = this._classLevel(classItem) + abilityBonus(this.actor.system, "intelligence");
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const criticalFailure = await markCriticalFailure(this.actor, roll);
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `${format("SW25.CombatCard.CheckFlavors.ClassMagicPower", { name: classItem.name }, `${classItem.name} Magic Power`)}${criticalFailure ? criticalFailureHTML() : ""}` });
      await rememberMagicPowerRoll(this.actor, roll, classItem.id);
    });

    html.find("[data-action='post-weapon']").on("click", async event => {
      event.preventDefault();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const weapon = this.actor.items.get(itemId);
      if (!weapon) return;
      const formula = weapon.system.damageFormula || "2d6";
      const gun = isGunWeapon(weapon);
      const content = `
        <div class="sw25-chat-card" data-actor-id="${this.actor.id}" data-item-id="${weapon.id}">
          <h3>${foundry.utils.escapeHTML(weapon.name)}</h3>
          <p><strong>${localize("SW25.CombatCard.WeaponUsage", "Usage")}:</strong> ${foundry.utils.escapeHTML(weapon.system.usage || "—")}</p>
          <p><strong>${localize("SW25.CombatCard.WeaponAccuracy", "Accuracy")}:</strong> ${Number(weapon.system.accuracy ?? 0)} &nbsp; <strong>${localize("SW25.CombatCard.WeaponPower", "Power")}:</strong> ${Number(weapon.system.power ?? 0)} &nbsp; <strong>${localize("SW25.CombatCard.WeaponCritical", "Critical")}:</strong> ${Number(weapon.system.critical ?? 10)}</p>
          ${gun
            ? `<p><strong>${localize("SW25.CombatCard.DamageCalculationLabel", "Damage")}:</strong> ${localize("SW25.CombatCard.BulletSpellDamageNote", "Determined by the bullet spell.")}</p>`
            : `<p><strong>${localize("SW25.CombatCard.DamageFormulaLabel", "Damage Formula")}:</strong> ${foundry.utils.escapeHTML(formula)}</p>
               <button type="button" data-sw25-chat-action="roll-weapon-damage"><i class="fas fa-dice-d6"></i> ${localize("SW25.CombatCard.RollDamage", "Roll Damage")}</button>`}
        </div>`;
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content
      });
    });

    html.find("[data-action='cast-spell']").on("click", async event => {
      event.preventDefault();
      const spell = this.actor.items.get(event.currentTarget.closest("[data-item-id]")?.dataset.itemId);
      if (!spell) return;
      const spellClassLabel = String(spell.system.className || spell.system.school || "");
      const spellClassSlug = resolveClassSlug({ type: "class", name: spellClassLabel });
      const castingClass = this.actor.items.get(spell.system.classId) || [...this.actor.items].find(item =>
        item.type === "class" && (
          normalizeNameForDedup(item.name) === normalizeNameForDedup(spellClassLabel) ||
          (spellClassSlug && resolveClassSlug(item) === spellClassSlug)
        )
      ) || this.actor.items.get(this.actor.system.combat?.magicClassId);
      if (!castingClass) return ui.notifications.warn(format("SW25.Notifications.SpellNoClass", { spell: spell.name }, `${spell.name} is not assigned to a casting class.`));

      const doubleStomp = isDoubleStomp(spell);
      const doubleStompTargets = doubleStomp ? [...game.user.targets] : [];
      if (doubleStomp && (doubleStompTargets.length !== 2 || doubleStompTargets.some(token => !token.actor))) {
        return ui.notifications.warn(localize("SW25.Notifications.DoubleStompTargets", "Target exactly two characters before casting Double Stomp."));
      }

      const regenerationSpell = regenerationSpellData(spell);
      const selectedTargets = regenerationSpell ? [...game.user.targets] : [];
      if (regenerationSpell && selectedTargets.length !== 1) return ui.notifications.warn(format("SW25.Notifications.TargetOneForSpell", { spell: spell.name }, `Target exactly one character before casting ${spell.name}.`));
      const regenerationTarget = selectedTargets[0]?.actor;
      if (regenerationSpell && regenerationTarget?.type !== "character") return ui.notifications.warn(format("SW25.Notifications.SpellRequiresCharacter", { spell: spell.name }, `${spell.name} requires a character target.`));
      const targetInCombat = regenerationSpell && [...(game.combat?.combatants || [])].some(combatant => combatant.actor?.uuid === regenerationTarget.uuid || combatant.actor?.id === regenerationTarget.id);
      if (regenerationSpell && !targetInCombat) return ui.notifications.warn(format("SW25.Notifications.TargetNotInCombat", { spell: spell.name }, `The ${spell.name} target must be in the active combat encounter.`));
      if (regenerationSpell && !regenerationTarget.isOwner && !game.users.activeGM) return ui.notifications.error(localize("SW25.Notifications.ActiveGMRequiredTarget", "An active GM is required to affect that target."));

      const hasSpecialDamage = specialDamageBands(spell).length > 0;
      const exhaustiveSucking = isExhaustiveSucking(spell);
      const needsPreviousMagicPower = hasSpecialDamage || exhaustiveSucking;
      const previousMagicPower = needsPreviousMagicPower ? this.actor.getFlag("sword-world-25", "lastMagicPowerRoll") : null;
      if (needsPreviousMagicPower && (!previousMagicPower || previousMagicPower.criticalFailure || (previousMagicPower.classId && String(previousMagicPower.classId) !== String(castingClass.id)))) {
        return ui.notifications.warn(format("SW25.Notifications.RollMagicPowerBeforeSpell", { className: castingClass.name, spell: spell.name }, `Roll ${castingClass.name} Magic Power before casting ${spell.name}.`));
      }

      const cost = Math.max(0, Number(spell.system.mpCost ?? 0));
      const currentMP = Number(this.actor.system.mp?.value ?? 0);
      if (currentMP < cost) return ui.notifications.warn(format("SW25.Notifications.NotEnoughMP", { actor: this.actor.name, spell: spell.name }, `${this.actor.name} does not have enough MP to cast ${spell.name}.`));
      if (this.isEditable) {
        await this.actor.update({ "system.mp.value": currentMP - cost });
        await trackNaturalPowerSpending(this.actor, cost, spell);
      }

      const escape = value => foundry.utils.escapeHTML(String(value || "")).replace(/\n/g, "<br>");
      const magicPower = this._classLevel(castingClass) + abilityBonus(this.actor.system, "intelligence");
      const naturalPower = isNaturalPower(spell);
      const powerResult = spell.system.hasPowerTable && !naturalPower
        ? `<button type="button" data-sw25-chat-action="roll-spell-damage" data-actor-id="${this.actor.id}" data-item-id="${spell.id}" data-class-id="${castingClass.id}"><i class="fas fa-dice-d6"></i> ${localize("SW25.CombatCard.RollDamage", "Roll Damage")}</button>`
        : "";

      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `<div class="sw25-chat-card spell-card"><h3>${escape(spell.name)}</h3><p><strong>${format("SW25.CombatCard.MagicPowerLabel", { name: escape(castingClass.name) }, `${escape(castingClass.name)} Magic Power`)}:</strong> ${magicPower} &nbsp; <strong>${localize("SW25.CombatCard.MPShort", "MP")}:</strong> ${cost}</p>${spell.system.metadata ? `<p>${escape(spell.system.metadata)}</p>` : ""}${spell.system.description ? `<p>${escape(spell.system.description)}</p>` : ""}${powerResult}<p><em>${format("SW25.CombatCard.SpendsMP", { name: escape(this.actor.name), cost }, `${escape(this.actor.name)} spends ${cost} MP.`)}</em></p></div>`
      });
      if (hasSpecialDamage && !doubleStomp) await rollSpecialSpellDamage({ actor:this.actor, spell, castingClass });
      if (doubleStomp) await rollDoubleStompDamage({ actor:this.actor, spell, castingClass, targets:doubleStompTargets });
      if (naturalPower) await rollNaturalPower({ actor:this.actor, spell });
      if (regenerationSpell) await requestRegenerationSpell({ target:regenerationTarget, caster:this.actor, spell });
      if (exhaustiveSucking) await resolveExhaustiveSucking({ actor:this.actor, spell, castingClass });
    });

    html.find("[data-action='cast-spell-legacy']").on("click", async event => {
      event.preventDefault();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const spell = this.actor.items.get(itemId);
      if (!spell) return;

      const cost = Math.max(0, Number(spell.system.mpCost ?? 0));
      const currentMP = Number(this.actor.system.mp?.value ?? 0);
      if (currentMP < cost) {
        ui.notifications.warn(format("SW25.Notifications.NotEnoughMP", { actor: this.actor.name, spell: spell.name }, `${this.actor.name} does not have enough MP to cast ${spell.name}.`));
        return;
      }

      if (this.isEditable) {
        await this.actor.update({ "system.mp.value": currentMP - cost });
        await trackNaturalPowerSpending(this.actor, cost, spell);
      }

      const description = foundry.utils.escapeHTML(spell.system.description || "").replace(/\n/g, "<br>");
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `
          <div class="sw25-chat-card spell-card">
            <h3>${foundry.utils.escapeHTML(spell.name)}</h3>
            <p><strong>${localize("SW25.CombatCard.SchoolLabel", "School")}:</strong> ${foundry.utils.escapeHTML(spell.system.school || "—")} &nbsp; <strong>${localize("SW25.CombatCard.LevelShort", "Level")}:</strong> ${Number(spell.system.level ?? 0)} &nbsp; <strong>${localize("SW25.CombatCard.MPShort", "MP")}:</strong> ${cost}</p>
            ${description ? `<p>${description}</p>` : ""}
            <p><em>${format("SW25.CombatCard.SpendsMP", { name: foundry.utils.escapeHTML(this.actor.name), cost }, `${this.actor.name} spends ${cost} MP.`)}</em></p>
          </div>`
      });
    });

    if (!this.isEditable) return;

    html.find("[data-action='set-soulscars']").on("click", async event => {
      event.preventDefault();
      const selected = Number(event.currentTarget.dataset.value);
      const current = Number(this.actor.system.soulscars ?? 0);
      const next = selected === current ? selected - 1 : selected;
      await this.actor.update({ "system.soulscars": Math.max(0, next) });
    });

    html.find("[data-action='create-item']").on("click", async event => {
      event.preventDefault();
      const type = event.currentTarget.dataset.type;
      const source = event.currentTarget.dataset.source;
      const labels = {
        class: localize("SW25.ItemTypes.class", "Class"),
        feat: localize("SW25.ItemTypes.feat", "Feat"),
        ability: localize("SW25.ItemTypes.ability", "Ability"),
        weapon: localize("SW25.ItemTypes.weapon", "Weapon"),
        armour: localize("SW25.ItemTypes.armour", "Armour"),
        skill: localize("SW25.ItemTypes.skill", "Skill"),
        spell: localize("SW25.ItemTypes.spell", "Spell"),
        equipment: localize("SW25.ItemTypes.equipment", "Equipment")
      };
      const data = { name: format("SW25.Dialogs.NewNamedItem", { label: labels[type] ?? localize("SW25.Dialogs.NewItem", "Item") }, `New ${labels[type] ?? "Item"}`), type };
      if (type === "ability" && source) data.system = { source };
      const [item] = await this.actor.createEmbeddedDocuments("Item", [data]);
      item?.sheet.render(true);
    });

    html.find("[data-action='delete-item']").on("click", async event => {
      event.preventDefault();
      event.stopPropagation();
      const itemId = event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
      const item = this.actor.items.get(itemId);
      if (!item) return;
      const confirmed = await Dialog.confirm({
        title: format("SW25.Dialogs.DeleteItemTitle", { name: item.name }, `Delete ${item.name}?`),
        content: `<p>${format("SW25.Dialogs.DeleteItemFromChar", { name: `<strong>${foundry.utils.escapeHTML(item.name)}</strong>` }, `Delete <strong>${item.name}</strong> from this character?`)}</p>`
      });
      if (confirmed) await item.delete();
    });
  }

  async _importUrlWithNotice(url) {
    if (!url) return null;
    try {
      const result = await game.sw25.importer.importUrl(url, this.actor);
      const label = game.sw25.importer.describeImportResult?.(result) || "";
      if (label && !Array.isArray(result)) {
        ui.notifications.info(format("SW25.Notifications.MonsterImported", { name: label }, `Imported ${label}.`));
      }
      return result;
    } catch (error) {
      console.error("Sword World 2.5 | Import failed", error);
      ui.notifications.error(error.message || localize("SW25.Notifications.PageImportFailed", "The page could not be imported."));
      return null;
    }
  }

  async _openAddClassDialog() {
    const content = `<form><div class="form-group"><label>${localize("SW25.Common.Name", "Name")}</label><input name="name"></div><div class="form-group"><label>${localize("SW25.Dialogs.CostType", "Cost Type")}</label><select name="category"><option>A</option><option>B</option></select></div><div class="form-group"><label>${localize("SW25.Dialogs.ClassType", "Class Type")}</label><select name="classType"><option value="Warrior">${localize("SW25.Class.Types.Warrior", "Warrior")}</option><option value="Wizard">${localize("SW25.Class.Types.Wizard", "Wizard")}</option><option value="Other">${localize("SW25.Class.Types.Other", "Other")}</option></select></div><div class="form-group"><label>${localize("SW25.Common.Level", "Level")}</label><input type="number" name="level" value="1" min="0"></div><hr><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/class:artificer"></div></form>`;
    new Dialog({title:localize("SW25.Dialogs.AddClass", "Add Class"),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>{await this.actor.createEmbeddedDocuments("Item",[{name:String(h.find('[name=name]').val()||localize("SW25.Dialogs.NewClass", "New Class")),type:'class',system:{category:h.find('[name=category]').val(),classType:h.find('[name=classType]').val(),level:Number(h.find('[name=level]').val()||1)}}]);}},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}}}).render(true);
  }

  async _openAddInventoryDialog() {
    const content=`<form><div class="form-group"><label>${localize("SW25.Common.Name", "Name")}</label><input name="name"></div><div class="form-group"><label>${localize("SW25.Common.Type", "Type")}</label><select name="type"><option value="weapon">${localize("SW25.ItemTypes.weapon", "Weapon")}</option><option value="armour">${localize("SW25.ItemTypes.armour", "Armour")}</option><option value="equipment" selected>${localize("SW25.ItemTypes.equipment", "Equipment")}</option></select></div><div class="form-group"><label>${localize("SW25.Common.Quantity", "Quantity")}</label><input type="number" name="quantity" value="1" min="1"></div><label><input type="checkbox" name="consumable"> ${localize("SW25.ItemSheet.Consumable", "Consumable")}</label><hr><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/items:adventure-tools-consumable"></div></form>`;
    new Dialog({title:localize("SW25.Dialogs.AddInventory", "Add Inventory Item"),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>{const type=h.find('[name=type]').val(); await this.actor.createEmbeddedDocuments("Item",[{name:String(h.find('[name=name]').val()||localize("SW25.Dialogs.NewItem", "New Item")),type,system:{quantity:Number(h.find('[name=quantity]').val()||1),consumable:h.find('[name=consumable]').is(':checked')}}]);}},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}}}).render(true);
  }

  async _openAddLanguageDialog() {
    const languages = ["Trade Common","Dwarven","Elvish","Grassrunner","Regional Dialect","Magitech","Dragonic","Lykant","Sylvan","Ancient Celestial","Daemonic","Barbaric","Miakisian","Arcana","Shadow","Soleilian","Giantish","Drakish","Youma","Centaurian","Vulcan","Androscorpion","Lycanthrope","Lizardman"];
    const options = languages.map(name => `<option value="${name}">${name}</option>`).join("");
    const content=`<form><div class="form-group"><label>${localize("SW25.Dialogs.Language", "Language")}</label><select name="name">${options}</select></div><label><input type="checkbox" name="talk" checked> ${localize("SW25.Languages.Talk", "Talk")}</label><label><input type="checkbox" name="read" checked> ${localize("SW25.Languages.Read", "Read")}</label></form>`;
    new Dialog({title:localize("SW25.Dialogs.AddLanguage", "Add Language"),content,buttons:{add:{label:localize("SW25.Common.Add", "Add"),callback:async h=>{const list=Array.isArray(this.actor.system.languages)?foundry.utils.deepClone(this.actor.system.languages):[]; const name=String(h.find('[name=name]').val()||'Trade Common'); const speakOnly=["Sylvan","Daemonic","Youma"].includes(name); const readOnly=name==="Ancient Celestial"; list.push({name,talk:readOnly?false:h.find('[name=talk]').is(':checked'),read:speakOnly?false:h.find('[name=read]').is(':checked')}); await this.actor.update({'system.languages':list,'system.languagesInitialized':true});}}}}).render(true);
  }

  async _openSimpleItemDialog(type,label,example) {
    const content=`<form><div class="form-group"><label>${format("SW25.Dialogs.LabelName", { label }, `${label} Name`)}</label><input name="name"></div><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="${example}"></div></form>`;
    new Dialog({title:format("SW25.Dialogs.AddSimpleItem", { label }, `Add ${label}`),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>this.actor.createEmbeddedDocuments('Item',[{name:String(h.find('[name=name]').val()||format("SW25.Dialogs.NewNamedItem", { label }, `New ${label}`)),type}])},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url){try{await game.sw25.importer.importUrl(url,this.actor);}catch(e){ui.notifications.warn(format("SW25.Notifications.ImportNamedItemUnsupported", { label }, `${label} importing will be fleshed out later; add it manually for now.`));}}}}}}).render(true);
  }


  async _onDeleteWeapon(event) {
    event.preventDefault();
    event.stopPropagation();

    const itemId =
      event.currentTarget.closest("[data-item-id]")?.dataset.itemId;
    const weapon = this.actor.items.get(itemId);
    if (!weapon || weapon.type !== "weapon") return;

    const confirmed = await Dialog.confirm({
      title: format("SW25.Dialogs.DeleteWeaponTitle", { name: weapon.name }, `Delete ${weapon.name}?`),
      content:
        `<p>${format("SW25.Dialogs.DeleteWeaponFromActor", { name: `<strong>${foundry.utils.escapeHTML(weapon.name)}</strong>`, actor: foundry.utils.escapeHTML(this.actor.name) }, `Delete <strong>${foundry.utils.escapeHTML(weapon.name)}</strong> from ${foundry.utils.escapeHTML(this.actor.name)}?`)}</p>` +
        `<p>${localize("SW25.Dialogs.DeleteWeaponCopyNote", "This removes only this character's copy of the weapon.")}</p>`
    });

    if (confirmed) {
      await weapon.delete();
      ui.notifications.info(format("SW25.Notifications.DeleteWeaponSuccess", { name: weapon.name }, `${weapon.name} was deleted.`));
    }
  }

  _abilityModifier(key) {
    return abilityBonus(this.actor.system, key === "int" ? "intelligence" : "strength");
  }

  _classLevel(item) {
    return Number(
      item?.system?.level ??
      item?.system?.classLevel ??
      item?.system?.value ??
      0
    ) || 0;
  }

  _warriorClasses() {
    return this.actor.items.filter(isWarriorClass);
  }

  _artificerClass() {
    return this.actor.items.find(isArtificerClass);
  }

  async _openManualClassFeatureDialog(options = {}) {
    const label = options.featureLabel || localize("SW25.CombatCard.ClassFeatureDefault", "Class Feature");
    const isSpell = options.featureType === "spell";
    const content = `<form><div class="form-group"><label>${localize("SW25.Common.Name", "Name")}</label><input name="name" autofocus></div><div class="form-group"><label>${localize("SW25.ClassTab.Requirement", "Requirement")}</label><input name="requirement"></div><div class="form-group"><label>${localize("SW25.ClassTab.Cost", "Cost")}</label><input name="cost" placeholder="${isSpell ? "MP 0" : localize("SW25.Common.None", "None")}"></div>${isSpell ? `<div class="form-group"><label>${localize("SW25.ItemSheet.MPCost", "MP Cost")}</label><input type="number" name="mpCost" value="0" min="0"></div>` : ""}<div class="form-group"><label>${localize("SW25.Dialogs.ImportedDetailsStats", "Imported Details / Statistics")}</label><textarea name="metadata"></textarea></div><div class="form-group"><label>${localize("SW25.Dialogs.Effect", "Effect")}</label><textarea name="description"></textarea></div></form>`;
    return new Promise(resolve => new Dialog({
      title: format("SW25.Dialogs.AddClassFeature", { label }, `Add ${label}`),
      content,
      buttons: {
        add: {
          label: format("SW25.Dialogs.AddClassFeature", { label }, `Add ${label}`),
          callback: async html => {
            const name = String(html.find('[name="name"]').val() || format("SW25.CombatCard.ClassFeatureNew", { label }, `New ${label}`)).trim();
            const cost = String(html.find('[name="cost"]').val() || "").trim();
            const system = {
              source: "class", classId: options.classId || "", className: options.className || "",
              featureType: options.featureType || "ability", requirement: String(html.find('[name="requirement"]').val() || ""),
              cost, mpCost: isSpell ? Number(html.find('[name="mpCost"]').val() || 0) : 0,
              school: options.className || "", metadata: String(html.find('[name="metadata"]').val() || ""),
              description: String(html.find('[name="description"]').val() || ""), sourceUrl: ""
            };
            const [item] = await this.actor.createEmbeddedDocuments("Item", [{ name, type: isSpell ? "spell" : "ability", system }]);
            resolve(item);
          }
        },
        cancel: { label: localize("SW25.Common.Cancel", "Cancel"), callback: () => resolve(null) }
      }, default: "add", close: () => resolve(null)
    }).render(true));
  }

  async _onPostClassFeature(event) {
    event.preventDefault();
    const item = this.actor.items.get(event.currentTarget.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    const featureType = String(item.system.featureType || "ability").toLowerCase();
    const storedResources = item.system.resourceData ?? {};
    const metadata = String(item.system.metadata || "");
    const labelled = label => metadata.match(new RegExp(`(?:^|\\n)${label}:\\s*([^\\n]+)`, "i"))?.[1]?.trim() || "";
    const rhythmValues = value => ({
      uplifting: Number(String(value).match(/⮭\s*(\d+)/)?.[1] || 0),
      calming: Number(String(value).match(/⮯\s*(\d+)/)?.[1] || 0),
      enchanting: Number(String(value).match(/♡\s*(\d+)/)?.[1] || 0)
    });
    const costText = String(item.system.cost || "");
    const qiMatch = costText.match(/^(Heavenly|Earthly|Spirit)\s+Qi\s+(\d+)(?:\s*-\s*(\d+))?/i);
    const cardsText = labelled("Cards?") || costText;
    const resources = {
      ...storedResources,
      baseRhythm: storedResources.baseRhythm ?? rhythmValues(labelled("Base Rhythm")),
      rhythmCost: storedResources.rhythmCost ?? rhythmValues(labelled("Rhythm Cost") || costText),
      qiType: storedResources.qiType || String(qiMatch?.[1] || "").toLowerCase(),
      qiMin: Number(storedResources.qiMin ?? qiMatch?.[2] ?? 0),
      qiMax: Number(storedResources.qiMax ?? qiMatch?.[3] ?? qiMatch?.[2] ?? 0),
      hpCost: storedResources.hpCost || (/^\s*(?:\d+d|\d+)\s*HP\s*$/i.test(costText) ? costText.replace(/\s*HP\s*$/i, "") : ""),
      cardCount: Number(storedResources.cardCount ?? cardsText.match(/x\s*(\d+)/i)?.[1] ?? 1),
      suggestedCardColor: storedResources.suggestedCardColor || String(cardsText.match(/Red|Green|Blue|White|Gold/i)?.[0] || "").toLowerCase(),
      edgeAccumulation: Number(storedResources.edgeAccumulation ?? labelled("Edge Accumulation").match(/[+-]?\d+/)?.[0] ?? 0),
      edgeCost: Number(storedResources.edgeCost ?? labelled("Edge Cost").match(/\d+/)?.[0] ?? 0)
    };
    const updates = {};
    const notices = [];

    if (featureType === "aspect") {
      const qiType = String(resources.qiType || "").toLowerCase();
      const qiLabels = {
        heavenly: localize("SW25.ClassTab.HeavenlyQi", "Heavenly Qi"),
        earthly: localize("SW25.ClassTab.EarthlyQi", "Earthly Qi"),
        spirit: localize("SW25.ClassTab.SpiritQi", "Spirit Qi")
      };
      const qiLabel = qiLabels[qiType] || qiType;
      const min = Number(resources.qiMin ?? 0);
      const max = Number(resources.qiMax ?? min);
      if (qiType && max > 0) {
        let amount = min;
        if (max > min) {
          amount = await new Promise(resolve => new Dialog({
            title: format("SW25.Dialogs.QiCostTitle", { name: item.name }, `${item.name}: Qi Cost`),
            content: `<form><div class="form-group"><label>${format("SW25.Dialogs.QiRangeLabel", { qi: qiLabel, min, max }, `${qiLabel} (${min}-${max})`)}</label><input type="number" name="amount" value="${min}" min="${min}" max="${max}"></div></form>`,
            buttons: {
              use: { label: localize("SW25.Dialogs.UseAspect", "Use Aspect"), callback: html => resolve(Math.min(max, Math.max(min, Number(html.find('[name="amount"]').val()) || min))) },
              cancel: { label: localize("SW25.Common.Cancel", "Cancel"), callback: () => resolve(null) }
            },
            default: "use", close: () => resolve(null)
          }).render(true));
          if (amount === null) return;
        }
        const current = Number(this.actor.system.classResources?.geomancer?.[qiType] ?? 0);
        if (current < amount) return ui.notifications.warn(format("SW25.Notifications.NotEnoughQi", { qi: qiLabel, name: item.name }, `Not enough ${qiType} Qi to use ${item.name}.`));
        updates[`system.classResources.geomancer.${qiType}`] = current - amount;
        notices.push(format("SW25.CombatCard.FeatureNotices.QiSpent", { amount, qi: qiLabel }, `${amount} ${qiLabel} spent`));
      }
    }

    if (featureType === "evocation") {
      const count = Math.max(1, Number(resources.cardCount ?? 1));
      const suggested = String(resources.suggestedCardColor || "green");
      const colorLabels = {
        red: localize("SW25.ClassTab.Colors.Red", "Red"),
        green: localize("SW25.ClassTab.Colors.Green", "Green"),
        blue: localize("SW25.ClassTab.Colors.Blue", "Blue"),
        white: localize("SW25.ClassTab.Colors.White", "White"),
        gold: localize("SW25.ClassTab.Colors.Gold", "Gold")
      };
      const selection = await new Promise(resolve => new Dialog({
        title: format("SW25.Dialogs.MaterialCardTitle", { name: item.name }, `${item.name}: Material Card`),
        content: `<form><div class="form-group"><label>${localize("SW25.ClassTab.Colour", "Colour")}</label><select name="colour">${["red","green","blue","white","gold"].map(color => `<option value="${color}" ${color === suggested ? "selected" : ""}>${colorLabels[color] ?? color}</option>`).join("")}</select></div><div class="form-group"><label>${localize("SW25.Dialogs.RankLabel", "Rank")}</label><select name="rank">${["b","a","s","ss"].map(rank => `<option value="${rank}">${format("SW25.Dialogs.RankOption", { rank: rank.toUpperCase() }, `${rank.toUpperCase()}-Rank`)}</option>`).join("")}</select></div><p>${format(count === 1 ? "SW25.Dialogs.CardWillBeSpent" : "SW25.Dialogs.CardsWillBeSpent", { count }, `${count} card${count === 1 ? "" : "s"} will be spent.`)}</p></form>`,
        buttons: {
          use: { label: localize("SW25.Dialogs.UseEvocation", "Use Evocation"), callback: html => resolve({ colour: String(html.find('[name="colour"]').val()), rank: String(html.find('[name="rank"]').val()) }) },
          cancel: { label: localize("SW25.Common.Cancel", "Cancel"), callback: () => resolve(null) }
        }, default: "use", close: () => resolve(null)
      }).render(true));
      if (!selection) return;
      const current = Number(this.actor.system.classResources?.alchemist?.cards?.[selection.colour]?.[selection.rank] ?? 0);
      const colorLabel = colorLabels[selection.colour] ?? selection.colour;
      const rankUpper = selection.rank.toUpperCase();
      if (current < count) return ui.notifications.warn(format("SW25.Notifications.NotEnoughCards", { color: colorLabel, rank: rankUpper }, `Not enough ${selection.colour} ${rankUpper}-Rank cards.`));
      updates[`system.classResources.alchemist.cards.${selection.colour}.${selection.rank}`] = current - count;
      notices.push(format(count === 1 ? "SW25.CombatCard.FeatureNotices.CardSpent" : "SW25.CombatCard.FeatureNotices.CardsSpent", { count, color: colorLabel, rank: rankUpper }, `${count} ${colorLabel} ${rankUpper}-Rank card${count === 1 ? "" : "s"} spent`));
    }

    if (featureType === "spellsong" || featureType === "finale") {
      const source = featureType === "spellsong" ? resources.baseRhythm : resources.rhythmCost;
      const rhythm = this.actor.system.classResources?.bard ?? {};
      const labels = {
        uplifting: localize("SW25.ClassTab.Uplifting", "Uplifting"),
        calming: localize("SW25.ClassTab.Calming", "Calming"),
        enchanting: localize("SW25.ClassTab.Enchanting", "Enchanting")
      };
      const symbols = { uplifting: "⮭", calming: "⮯", enchanting: "♡" };
      for (const key of Object.keys(labels)) {
        const amount = Number(source?.[key] ?? 0);
        if (!amount) continue;
        const current = Number(rhythm[key] ?? 0);
        if (featureType === "finale" && current < amount) return ui.notifications.warn(format("SW25.Notifications.NotEnoughRhythm", { rhythm: labels[key], name: item.name }, `Not enough ${labels[key]} Rhythm for ${item.name}.`));
        updates[`system.classResources.bard.${key}`] = featureType === "spellsong" ? current + amount : current - amount;
        notices.push(format(featureType === "spellsong" ? "SW25.CombatCard.FeatureNotices.RhythmGained" : "SW25.CombatCard.FeatureNotices.RhythmSpent", { symbol: symbols[key], amount }, `${symbols[key]}${amount} ${featureType === "spellsong" ? "gained" : "spent"}`));
      }
    }

    if (featureType === "weaving" && resources.hpCost) {
      const costText = String(resources.hpCost).toLowerCase();
      const rollFormula = /^\d+d$/i.test(costText) ? `${costText}6` : costText;
      const hpRoll = /d/.test(costText) ? await new Roll(rollFormula).evaluate() : null;
      const hpCost = hpRoll ? Number(hpRoll.total ?? 0) : Number(costText) || 0;
      const currentHP = Number(this.actor.system.hp?.value ?? 0);
      updates["system.hp.value"] = currentHP - hpCost;
      notices.push(`${format("SW25.CombatCard.FeatureNotices.HPSpent", { amount: hpCost }, `${hpCost} HP spent`)}${hpRoll ? ` (${costText})` : ""}`);
    }

    if (featureType === "technique") {
      const currentMP = Number(this.actor.system.mp?.value ?? 0);
      if (currentMP < 3) return ui.notifications.warn(format("SW25.Notifications.NotEnoughMPForFeature", { name: item.name }, `Not enough MP to use ${item.name}.`));
      updates["system.mp.value"] = currentMP - 3;
      notices.push(format("SW25.CombatCard.FeatureNotices.MPSpent", { amount: 3 }, "3 MP spent"));
    }

    if (featureType === "stratagem" || featureType === "maneuver") {
      const current = Number(this.actor.system.classResources?.tactician?.edge ?? 0);
      const gain = featureType === "stratagem" ? Number(resources.edgeAccumulation ?? 0) : 0;
      const cost = featureType === "maneuver" ? Number(resources.edgeCost ?? 0) : 0;
      if (current < cost) return ui.notifications.warn(format("SW25.Notifications.NotEnoughEdge", { name: item.name }, `Not enough Edge to use ${item.name}.`));
      updates["system.classResources.tactician.edge"] = current - cost + gain;
      if (gain) notices.push(format("SW25.CombatCard.FeatureNotices.EdgeGained", { amount: gain }, `${gain} Edge gained`));
      if (cost) notices.push(format("SW25.CombatCard.FeatureNotices.EdgeSpent", { amount: cost }, `${cost} Edge spent`));
    }

    if (Object.keys(updates).length) await this.actor.update(updates);
    const escape = value => foundry.utils.escapeHTML(String(value || "")).replace(/\n/g, "<br>");
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: `<div class="sw25-chat-card class-feature-card"><h3>${escape(item.name)}</h3>${item.system.metadata ? `<p>${escape(item.system.metadata)}</p>` : ""}${item.system.description ? `<p>${escape(item.system.description)}</p>` : ""}${notices.length ? `<p><em>${escape(notices.join("; "))}</em></p>` : ""}</div>`
    });
  }

  async _onRollWeapon(event) {
    event.preventDefault();
    const row = event.currentTarget.closest("[data-item-id]");
    const weapon = this.actor.items.get(row?.dataset.itemId);
    if (!weapon) return;
    if (isGunWeapon(weapon)) {
      ui.notifications.info(format("SW25.Notifications.GunDamageViaBulletSpell", { name: weapon.name }, `${weapon.name} damage is rolled through its bullet spell.`));
      return;
    }

    const attackingClass = resolveAttackingClass(this.actor, weapon);
    if (!attackingClass) {
      ui.notifications.warn(isGunWeapon(weapon)
        ? format("SW25.Notifications.WeaponRequiresArtificer", { weapon: weapon.name }, `${weapon.name} requires an Artificer class.`)
        : format("SW25.Notifications.WeaponRequiresWarrior", { weapon: weapon.name }, `${weapon.name} requires a selected warrior-type Attacking Class.`));
      return;
    }
    await rollWeaponDamage({ actor: this.actor, weapon, attackingClass });
  }

  async _openFeatDialog() {
    const content = `<form>
      <div class="form-group"><label>${localize("SW25.Common.Name", "Title")}</label><input name="name"></div>
      <div class="form-group"><label>${localize("SW25.Feats.Prerequisite", "Prerequisite")}</label><input name="prerequisite" placeholder="${localize("SW25.Common.None", "None")}"></div>
      <div class="form-group"><label>${localize("SW25.Feats.Use", "Use")}</label><input name="use" placeholder=""></div>
      <div class="form-group"><label>${localize("SW25.Feats.Summary", "Summary")}</label><textarea name="summary"></textarea></div>
      <hr>
      <div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/feat:dodge"></div>
    </form>`;

    new Dialog({
      title: localize("SW25.Dialogs.AddCombatFeat", "Add Combat Feat"),
      content,
      buttons: {
        manual: {
          label: localize("SW25.Common.AddManually", "Add Manually"),
          callback: async html => {
            const summary = String(html.find('[name="summary"]').val() || "");
            await this.actor.createEmbeddedDocuments("Item", [{
              name: String(html.find('[name="name"]').val() || localize("SW25.Dialogs.NewFeat", "New Feat")),
              type: "feat",
              system: {
                category: "combat",
                prerequisite: String(html.find('[name="prerequisite"]').val() || localize("SW25.Common.None", "None")),
                use: String(html.find('[name="use"]').val() || ""),
                summary,
                description: summary
              }
            }]);
          }
        },
        import: {
          label: localize("SW25.Common.ImportLink", "Import Link"),
          callback: async html => {
            const url = String(html.find('[name="url"]').val() || "").trim();
            if (url) await this._importUrlWithNotice(url);
          }
        }
      },
      default: "import"
    }).render(true);
  }

  async _openRaceImportDialog() {
    const content = `<form><div class="form-group"><label>${localize("SW25.Dialogs.RaceURL", "Race URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/race:tabbit"></div></form>`;
    new Dialog({title:localize("SW25.Dialogs.ImportRace", "Import Race"),content,buttons:{import:{label:localize("SW25.Common.Import", "Import"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}},default:"import"}).render(true);
  }

  async _openArmourDialog() {
    const content = `<form>
      <div class="form-group"><label>${localize("SW25.Dialogs.Armour", "Armour")}</label><input name="name"></div>
      <div class="form-group"><label>${localize("SW25.Defense.MinStrength", "Minimum Strength")}</label><input type="number" name="minStrength" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Defense.Evasion", "Evasion")}</label><input type="number" name="evasion" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Defense.Defense", "Defense")}</label><input type="number" name="defence" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Defense.MagicalDefense", "Magical Defense")}</label><input type="number" name="magicalDefence" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Common.Notes", "Notes")}</label><textarea name="description"></textarea></div>
      <hr><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/items:metal-armor"></div>
    </form>`;
    new Dialog({title:localize("SW25.Dialogs.AddArmour", "Add Armour"),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>this.actor.createEmbeddedDocuments("Item",[{name:String(h.find('[name=name]').val()||localize("SW25.Dialogs.NewArmour", "New Armour")),type:"armour",system:{minStrength:Number(h.find('[name=minStrength]').val()||0),evasion:Number(h.find('[name=evasion]').val()||0),defence:Number(h.find('[name=defence]').val()||0),magicalDefence:Number(h.find('[name=magicalDefence]').val()||0),description:String(h.find('[name=description]').val()||'')}}])},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}}}).render(true);
  }

  async _openWeaponDialog() {
    const content = `<form>
      <div class="form-group"><label>${localize("SW25.Common.Name", "Name")}</label><input name="name"></div>
      <div class="form-group"><label>${localize("SW25.Weapons.Stance", "Stance")}</label><select name="usage"><option>1H</option><option>2H</option></select></div>
      <div class="form-group"><label>${localize("SW25.Dialogs.Gun", "Gun")}</label><input type="checkbox" name="isGun"></div>
      <div class="form-group"><label>${localize("SW25.Defense.MinStrength", "Minimum Strength")}</label><input type="number" name="minStrength" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Weapons.Accuracy", "Accuracy")}</label><input type="number" name="accuracy" value="0"></div>
      <div class="form-group"><label>${localize("SW25.Weapons.Power", "Power")}</label><input type="number" name="power" value="0" min="0"></div>
      <div class="form-group"><label>${localize("SW25.Weapons.CritShort", "Critical")}</label><input type="number" name="critical" value="10"></div>
      <div class="form-group"><label>${localize("SW25.Weapons.AddDamage", "Additional Damage")}</label><input type="number" name="additionalDamage" value="0"></div>
      <hr><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/items:swords"></div>
    </form>`;
    new Dialog({title:localize("SW25.Dialogs.AddWeapon", "Add Weapon"),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>{const gun=h.find('[name=isGun]').is(':checked'); return this.actor.createEmbeddedDocuments("Item",[{name:String(h.find('[name=name]').val()||localize("SW25.Dialogs.NewWeapon", "New Weapon")),type:"weapon",system:{usage:String(h.find('[name=usage]').val()||'1H'),minStrength:Number(h.find('[name=minStrength]').val()||0),accuracy:Number(h.find('[name=accuracy]').val()||0),power:Number(h.find('[name=power]').val()||0),critical:Number(h.find('[name=critical]').val()||10),additionalDamage:Number(h.find('[name=additionalDamage]').val()||0),category:gun?'Gun':'',artificerPowered:gun}}]);}},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}}}).render(true);
  }

  async _openAdditionalDialog() {
    const content = `<form><div class="form-group"><label>${localize("SW25.Common.Type", "Type")}</label><select name="type"><option value="ability">${localize("SW25.ItemTypes.ability", "Ability")}</option><option value="spell">${localize("SW25.ItemTypes.spell", "Spell")}</option><option value="feat">${localize("SW25.ItemTypes.feat", "Feat")}</option></select></div><div class="form-group"><label>${localize("SW25.Common.Name", "Title")}</label><input name="name"></div><div class="form-group"><label>${localize("SW25.Common.Description", "Description")}</label><textarea name="description"></textarea></div><hr><div class="form-group"><label>${localize("SW25.Common.ImportURL", "Import URL")}</label><input name="url" placeholder="http://sw25.wikidot.com/"></div></form>`;
    new Dialog({title:localize("SW25.Dialogs.AddAdditional", "Add Ability, Spell, or Feat"),content,buttons:{manual:{label:localize("SW25.Common.AddManually", "Add Manually"),callback:async h=>{const type=String(h.find('[name=type]').val()); const system={description:String(h.find('[name=description]').val()||'')}; if(type==='ability') system.source='class'; await this.actor.createEmbeddedDocuments('Item',[{name:String(h.find('[name=name]').val()||localize("SW25.Dialogs.NewEntry", "New Entry")),type,system}]);}},import:{label:localize("SW25.Common.ImportLink", "Import Link"),callback:async h=>{const url=String(h.find('[name=url]').val()||'').trim(); if(url) await this._importUrlWithNotice(url);}}}}).render(true);
  }

  async _onDropItem(event, data) {
    const fromDropData = Item.implementation?.fromDropData ?? Item.fromDropData;
    const source = await fromDropData.call(Item.implementation ?? Item, data);
    if (!source) return super._onDropItem(event, data);
    if (source.parent?.uuid === this.actor.uuid) return source;

    let move = false;
    if (source.parent?.documentName === "Actor") {
      const choice = await new Promise(resolve => new Dialog({
        title:format("SW25.Dialogs.TradeTitle", { name: source.name }, `Trade ${source.name}`),
        content:`<p>${format("SW25.Dialogs.TradePrompt", { item: `<strong>${foundry.utils.escapeHTML(source.name)}</strong>`, from: `<strong>${foundry.utils.escapeHTML(source.parent.name)}</strong>`, to: `<strong>${foundry.utils.escapeHTML(this.actor.name)}</strong>` }, `Transfer <strong>${foundry.utils.escapeHTML(source.name)}</strong> from <strong>${foundry.utils.escapeHTML(source.parent.name)}</strong> to <strong>${foundry.utils.escapeHTML(this.actor.name)}</strong>?`)}</p>`,
        buttons:{
          move:{ icon:'<i class="fas fa-right-left"></i>', label:localize("SW25.Common.Move", "Move"), callback:()=>resolve("move") },
          copy:{ icon:'<i class="fas fa-copy"></i>', label:localize("SW25.Common.Copy", "Copy"), callback:()=>resolve("copy") },
          cancel:{ label:localize("SW25.Common.Cancel", "Cancel"), callback:()=>resolve(null) }
        },
        default:"move",
        close:()=>resolve(null)
      }).render(true));
      if (!choice) return null;
      move = choice === "move";
      if (move && !source.isOwner) {
        ui.notifications.warn(format("SW25.Notifications.TradeCannotRemove", { item: source.name, from: source.parent.name }, `You cannot remove ${source.name} from ${source.parent.name}; it will be copied instead.`));
        move = false;
      }
    }

    const itemData = source.toObject();
    delete itemData._id;
    const [created] = await this.actor.createEmbeddedDocuments("Item", [itemData]);
    if (move) await source.delete();
    ui.notifications.info(format(move ? "SW25.Notifications.TradeMoved" : "SW25.Notifications.TradeCopied", { item: source.name, to: this.actor.name }, `${source.name} was ${move ? "moved" : "copied"} to ${this.actor.name}.`));
    return created;
  }

}
