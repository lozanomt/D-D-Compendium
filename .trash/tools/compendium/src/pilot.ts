import type { Change } from "./index-builder.ts";
import { sha } from "./validation.ts";

// Gate 3 approval binds both the paths and the exact reviewed insertion plan.
// Aeromancer is in the reviewed scope but has no approved patch.
const paths = new Set([
  "Compendium/Creatures/Aboleth.md",
  "Compendium/Creatures/Ape.md",
  "Compendium/Creatures/Aarakocra Aeromancer.md",
  "Compendium/Spells/Level 3/Fireball.md",
  "Compendium/Items/Weapons/Martial Melee/Longsword.md",
  "Compendium/Items/Armor/Heavy/Plate Armor.md",
  "Compendium/Items/Magic Items/05) Legendary/Vorpal Sword/Vorpal Sword.md",
  "Compendium/Character Options/Feats/01) Origin Feats/Alert.md",
  "Compendium/Character Options/Classes/Fighter/Fighter.md",
  "Compendium/Character Options/Classes/Fighter/Champion/Champion.md",
  "Compendium/Character Options/Species/Elf.md",
  "Compendium/Character Options/Backgrounds/Acolyte.md",
  "Compendium/Rules/Conditions/Grappled.md",
]);
const reviewed = "350e5f4ad064625304d6806a8c0017c0875f5c3ed0de762d6164256e71d13875";

export function pilotChanges(changes: Change[], approval: string) {
  if (approval !== reviewed) throw Error("Gate 3 requires the reviewed plan digest");
  const selected = changes.filter(c => paths.has(c.file));
  if (selected.length && sha(JSON.stringify(selected)) !== reviewed)
    throw Error("Pilot inputs or patches differ from the reviewed plan");
  return selected;
}
