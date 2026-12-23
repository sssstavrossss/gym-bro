// The kind of each food, recipe and logged entry. The server picks it from the name, or the person does by hand;
// the app only draws it (lib/icons.ts).

/** The kinds in the picker's grid order, then Other. */
export const FOOD_ICONS = [
  { key: "meat", label: "Meat" },
  { key: "veg", label: "Vegetables" },
  { key: "sweet", label: "Sweets and snacks" },
  { key: "dish", label: "Dishes" },
  { key: "grain", label: "Grains" },
  { key: "bread", label: "Bread" },
  { key: "fruit", label: "Fruit and berries" },
  { key: "fish", label: "Fish and seafood" },
  { key: "milk", label: "Milk and yoghurt" },
  { key: "poultry", label: "Chicken and turkey" },
  { key: "sauce", label: "Sauces and spices" },
  { key: "drink", label: "Drinks" },
  { key: "nut", label: "Nuts and seeds" },
  { key: "fat", label: "Oils and butter" },
  { key: "cheese", label: "Cheese" },
  { key: "alcohol", label: "Beer and wine" },
  { key: "hot", label: "Coffee and tea" },
  { key: "protein", label: "Protein and shakes" },
  { key: "egg", label: "Eggs" },
  { key: "other", label: "Other" },
] as const;

export type FoodIconKey = (typeof FOOD_ICONS)[number]["key"];

/** A server key as this app knows it. Rows kept on the phone from before icons have none. */
export function foodIconKey(key: string | null | undefined): FoodIconKey {
  return FOOD_ICONS.find((icon) => icon.key === key)?.key ?? "other";
}

/** The ICONS name to draw for a server key. Other is the knife and fork. */
export function foodIconName(key: string | null | undefined): string {
  const known = foodIconKey(key);
  return known === "other" ? "food" : `food-${known}`;
}

export function foodIconLabel(key: string | null | undefined): string {
  const known = foodIconKey(key);
  return FOOD_ICONS.find((icon) => icon.key === known)!.label;
}
