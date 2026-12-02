import { createContext, useContext } from "react";
import type { CommandAction } from "./CommandPalette";

interface CommandContextValue {
  registerActions: (actions: CommandAction[]) => void;
  openPalette: () => void;
}

export const CommandContext = createContext<CommandContextValue>({
  registerActions: () => {},
  openPalette: () => {},
});

export function useCommandActions() {
  return useContext(CommandContext);
}
