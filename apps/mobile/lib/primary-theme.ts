import { createContext, useContext } from "react";
import { colors } from "./colors";

// Keep styles stable across background membership refreshes. Only primary
// actions and selection change, never financial colors or exported documents.
function primary(color: string) {
  return {
    color,
    text: { color },
    fill: { backgroundColor: color },
    border: { borderColor: color },
    solid: { backgroundColor: color, borderColor: color },
  };
}

export const standardPrimary = primary(colors.actionPrimary);
export const goldPrimary = primary(colors.goldBlack);
export const PrimaryTheme = createContext(standardPrimary);

export function usePrimary() {
  return useContext(PrimaryTheme);
}
