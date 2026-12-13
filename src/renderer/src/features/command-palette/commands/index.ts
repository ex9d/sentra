import { Command } from "../stores/useCommandPaletteStore";
import {
  createAccountsCommands,
  createAccountSwitchCommands,
} from "./accountsCommands";
import { createActionsCommands } from "./actionsCommands";
import { createCatalogCommands } from "./catalogCommands";
import { createGamesCommands } from "./gamesCommands";
import { createNavigationCommands } from "./navigationCommands";
import { createProfilesCommands } from "./profilesCommands";
import { createSocialCommands } from "./socialCommands";
import { CommandCallbacks } from "./types";
import { createValuesCommands } from "./valuesCommands";
export const createAllCommands = (callbacks: CommandCallbacks): Command[] => {
  return [
    ...createNavigationCommands(callbacks),
    ...createAccountsCommands(callbacks),
    ...createAccountSwitchCommands(callbacks),
    ...createGamesCommands(callbacks),
    ...createProfilesCommands(callbacks),
    ...createSocialCommands(callbacks),
    ...createActionsCommands(callbacks),
    ...createValuesCommands(callbacks),
    ...createCatalogCommands(callbacks),
  ];
};
export * from "./accountsCommands";
export * from "./actionsCommands";
export * from "./catalogCommands";
export * from "./gamesCommands";
export * from "./navigationCommands";
export * from "./profilesCommands";
export * from "./socialCommands";
export * from "./types";
export * from "./valuesCommands";
