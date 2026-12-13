import { lootMatches, monsterDamageFormula } from "../importer/monster-parser.mjs";
import { beginMonsterInitiative } from "../combat/side-initiative.mjs";
import { damageApplicationButton } from "../combat/damage-application.mjs";
import { staticAccuracy } from "../combat/evasion-challenge.mjs";
import { criticalFailureHTML, markCriticalFailure } from "../rules/critical-failure.mjs";
import { localizeLanguageListText } from "../rules/languages.mjs";
import { format, localize } from "../i18n.mjs";

export class SW25MonsterSheet extends ActorSheet {
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["sw25", "sheet", "actor", "monster-sheet"],
      width: 850,
      height: 780,
      resizable: true,
      scrollY: [".monster-sheet-body"]
    });
  }

  get template() { return "systems/sword-world-25/templates/actor/monster-sheet.hbs"; }

  _getSubmitData(updateData = {}) {
    const data = super._getSubmitData(updateData);
    // Foundry V14 does not safely rebuild arrays from dotted form paths such as
    // system.combatStyles.0.damage. Reassemble each editable collection before
    // updating the Actor so editing one field cannot replace the array with an
    // object (which made every combat-stat row disappear on the next render).
    for (const collection of ["combatStyles", "uniqueSkills", "lootTable"]) {
      const prefix = `system.${collection}.`;
      const fields = Object.entries(data).filter(([key]) => key.startsWith(prefix));
      if (!fields.length) continue;
      const list = foundry.utils.deepClone(Array.isArray(this.actor.system[collection]) ? this.actor.system[collection] : []);
      for (const [key, value] of fields) {
        foundry.utils.setProperty(list, key.slice(prefix.length), value);
        delete data[key];
      }
      data[`system.${collection}`] = list;
    }
    return data;
  }

  async getData(options = {}) {
    const context = await super.getData(options);
    context.actor = this.actor;
    context.system = this.actor.system;
    context.isGM = game.user.isGM;
    context.canRead = game.user.isGM || Boolean(this.actor.system.revealed);
    context.combatStyles = (Array.isArray(this.actor.system.combatStyles) ? this.actor.system.combatStyles : []).map((entry, index) => ({ ...entry, index }));
    context.uniqueSkills = (Array.isArray(this.actor.system.uniqueSkills) ? this.actor.system.uniqueSkills : []).map((entry, index) => ({ ...entry, index }));
    context.lootTable = (Array.isArray(this.actor.system.lootTable) ? this.actor.system.lootTable : []).map((entry, index) => ({ ...entry, index }));
    const rawLanguages = String(this.actor.system.languages ?? "").trim();
    const localizedLanguages = localizeLanguageListText(rawLanguages);
    context.localizedLanguagesPreview = localizedLanguages && localizedLanguages !== rawLanguages ? localizedLanguages : "";
    return context;
  }

  activateListeners(html) {
    super.activateListeners(html);
    html.find("[data-action='import-monster']").on("click", event => {
      event.preventDefault();
      new Dialog({
        title: localize("SW25.Monster.ImportTitle", "Import Monster"),
        content: `<form><div class="form-group"><label>${localize("SW25.Monster.MonsterURL", "Monster URL")}</label><input type="url" name="url" value="${foundry.utils.escapeHTML(this.actor.system.sourceUrl || "http://sw25.wikidot.com/monster:goblin")}"></div></form>`,
        buttons: { import: { label: localize("SW25.Common.Import", "Import"), callback: async dialogHtml => {
          const url = String(dialogHtml.find("[name='url']").val() || "").trim();
          try { await game.sw25.importer.importUrl(url, this.actor); ui.notifications.info(format("SW25.Notifications.MonsterImported", { name: this.actor.name }, `Imported ${this.actor.name}.`)); }
          catch (error) { console.error("Sword World 2.5 | Monster import failed", error); ui.notifications.error(error.message || localize("SW25.Notifications.MonsterImportFailed", "Monster import failed.")); }
        } }, cancel: { label: localize("SW25.Common.Cancel", "Cancel") } },
        default: "import"
      }).render(true);
    });

    html.find("[data-action='roll-monster-damage']").on("click", async event => {
      event.preventDefault();
      const index = Number(event.currentTarget.dataset.index);
      const style = this.actor.system.combatStyles?.[index];
      if (!style) return;
      try {
        const roll = await new Roll(monsterDamageFormula(style.damage)).evaluate();
        const styleName = style.style || localize("SW25.Monster.DefaultAttack", "Attack");
        await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `<div>${format("SW25.Monster.DamageFlavor", { name: foundry.utils.escapeHTML(this.actor.name), style: foundry.utils.escapeHTML(styleName) }, `${foundry.utils.escapeHTML(this.actor.name)} — ${foundry.utils.escapeHTML(styleName)} Damage`)}${damageApplicationButton(roll.total, "physical")}</div>` });
      } catch (error) { ui.notifications.error(format("SW25.Notifications.InvalidMonsterDamageFormula", { formula: style.damage }, `Invalid monster damage formula: ${style.damage}`)); }
    });

    html.find("[data-action='roll-monster-accuracy']").on("click", async event => {
      event.preventDefault();
      const style = this.actor.system.combatStyles?.[Number(event.currentTarget.dataset.index)];
      if (!style) return;
      const modifier = Number(String(style.accuracy || "0").match(/-?\d+/)?.[0] || 0);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      const criticalFailure = await markCriticalFailure(this.actor, roll);
      const styleName = style.style || localize("SW25.Monster.DefaultAttack", "Attack");
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: `${format("SW25.Monster.AccuracyFlavor", { name: this.actor.name, style: styleName }, `${this.actor.name} — ${styleName} Accuracy`)}${criticalFailure ? criticalFailureHTML() : ""}` });
    });

    html.find("[data-action='call-monster-evasion']").on("click", async event => {
      event.preventDefault();
      const style = this.actor.system.combatStyles?.[Number(event.currentTarget.dataset.index)];
      if (!style) return;
      const target = staticAccuracy(style.accuracy);
      if (!Number.isFinite(target)) return ui.notifications.warn(localize("SW25.Notifications.MonsterNoStaticAccuracy", "This attack does not have a static Accuracy value in parentheses."));
      const attackName = style.style || localize("SW25.Monster.DefaultAttack", "Attack");
      await ChatMessage.create({
        speaker:ChatMessage.getSpeaker({ actor:this.actor }),
        content:`<div class="sw25-chat-card sw25-evasion-challenge"><h3>${foundry.utils.escapeHTML(this.actor.name)} — ${foundry.utils.escapeHTML(attackName)}</h3><p>${localize("SW25.Monster.EvasionRequired", "An Evasion Check is required.")}</p><button type="button" data-sw25-chat-action="roll-evasion-challenge"><i class="fas fa-shield-halved"></i> ${localize("SW25.Monster.RollEvasion", "Roll Evasion")}</button></div>`,
        flags:{ "sword-world-25":{ evasionChallenge:{ target, monsterName:this.actor.name, attackName } } }
      });
    });

    html.find("[data-action='roll-monster-initiative']").on("click", async event => {
      event.preventDefault();
      if (!game.user.isGM) return;
      const initiative = Number(this.actor.system.initiative ?? 0);
      await ChatMessage.create({ speaker:ChatMessage.getSpeaker({ actor:this.actor }), content:`<div class="sw25-chat-card"><h3>${format("SW25.Monster.SideInitiativeTitle", { name: foundry.utils.escapeHTML(this.actor.name) }, `${foundry.utils.escapeHTML(this.actor.name)} Side Initiative`)}</h3><p class="sw25-weapon-total"><strong>${initiative}</strong></p></div>` });
      await beginMonsterInitiative(this.actor, initiative);
    });

    html.find("[data-action='roll-monster-resistance']").on("click", async event => {
      event.preventDefault();
      const check = event.currentTarget.dataset.check;
      const labels = {
        fortitude: localize("SW25.Monster.Fortitude", "Fortitude"),
        willpower: localize("SW25.Monster.Willpower", "Willpower")
      };
      if (!labels[check]) return;
      const rawValue = String(this.actor.system[check] ?? "0");
      const modifier = Number(rawValue.match(/-?\d+/)?.[0] ?? 0);
      const roll = await new Roll(`2d6 + ${modifier}`).evaluate();
      await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: format("SW25.Monster.CheckFlavor", { name: this.actor.name, check: labels[check] }, `${this.actor.name} — ${labels[check]} Check`)
      });
    });

    html.find("[data-action='post-monster-skill']").on("click", async event => {
      event.preventDefault();
      const skill = this.actor.system.uniqueSkills?.[Number(event.currentTarget.dataset.index)];
      if (!skill) return;
      const escape = value => foundry.utils.escapeHTML(String(value || "")).replace(/\n/g, "<br>");
      await ChatMessage.create({
        speaker:ChatMessage.getSpeaker({ actor:this.actor }),
        content:`<div class="sw25-chat-card monster-ability-card"><h3>${escape(skill.title || localize("SW25.Monster.DefaultAbility", "Monster Ability"))}</h3>${skill.description ? `<p>${escape(skill.description)}</p>` : ""}</div>`
      });
    });

    html.find("[data-action='roll-monster-loot']").on("click", async event => {
      event.preventDefault();
      const roll = await new Roll("2d6").evaluate();
      const total = Number(roll.total || 0);
      const matches = (this.actor.system.lootTable || []).filter(entry => lootMatches(entry.roll, total));
      const rows = matches.length ? matches.map(entry => `<li><strong>${foundry.utils.escapeHTML(entry.roll)}:</strong> ${foundry.utils.escapeHTML(entry.loot)}</li>`).join("") : `<li>${localize("SW25.Monster.LootNothing", "Nothing")}</li>`;
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), content: `<div class="sw25-chat-card"><h3>${format("SW25.Monster.LootTitle", { name: foundry.utils.escapeHTML(this.actor.name) }, `${foundry.utils.escapeHTML(this.actor.name)} Loot`)}</h3><p><strong>${localize("SW25.Dialogs.Roll2d", "2d")}:</strong> ${total}</p><ul>${rows}</ul></div>`, rolls: [roll] });
    });

    html.find("[data-action='toggle-monster-reveal']").on("click", async event => {
      event.preventDefault();
      if (!game.user.isGM) return;
      const reveal = !Boolean(this.actor.system.revealed);
      const ownership = foundry.utils.deepClone(this.actor.ownership || {});
      ownership.default = reveal ? CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER : CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
      await this.actor.update({ "system.revealed": reveal, ownership });
      ui.notifications.info(reveal
        ? format("SW25.Notifications.MonsterRevealed", { name: this.actor.name }, `${this.actor.name} is now readable by players.`)
        : format("SW25.Notifications.MonsterHidden", { name: this.actor.name }, `${this.actor.name} is hidden from players.`));
    });

    const mutate = async (collection, callback) => {
      const list = foundry.utils.deepClone(Array.isArray(this.actor.system[collection]) ? this.actor.system[collection] : []);
      callback(list);
      await this.actor.update({ [`system.${collection}`]: list });
    };
    html.find("[data-action='add-monster-style']").on("click", event => { event.preventDefault(); return mutate("combatStyles", list => list.push({ style:localize("SW25.Monster.NewAttack", "New Attack"), accuracy:"0", damage:"2d", evasion:"0", defense:0, hp:{value:0,max:0}, mp:{value:0,max:0} })); });
    html.find("[data-action='delete-monster-style']").on("click", event => { event.preventDefault(); return mutate("combatStyles", list => list.splice(Number(event.currentTarget.dataset.index), 1)); });
    html.find("[data-action='add-monster-skill']").on("click", event => { event.preventDefault(); return mutate("uniqueSkills", list => list.push({ title:localize("SW25.Monster.NewAbility", "New Ability"), description:"" })); });
    html.find("[data-action='delete-monster-skill']").on("click", event => { event.preventDefault(); return mutate("uniqueSkills", list => list.splice(Number(event.currentTarget.dataset.index), 1)); });
    html.find("[data-action='add-monster-loot']").on("click", event => { event.preventDefault(); return mutate("lootTable", list => list.push({ roll:"2-12", loot:localize("SW25.Monster.NewLoot", "New Loot") })); });
    html.find("[data-action='delete-monster-loot']").on("click", event => { event.preventDefault(); return mutate("lootTable", list => list.splice(Number(event.currentTarget.dataset.index), 1)); });
  }
}
