import { create } from "zustand";
import { devtools } from "zustand/middleware";
export type CommandStep = "search" | "select" | "input" | "results";
export interface CatalogResultItem {
  id: number;
  itemType: string;
  assetType?: number;
  name: string;
  description?: string | null;
  creatorName?: string;
  creatorTargetId?: number;
  creatorHasVerifiedBadge?: boolean;
  price?: number | null;
  lowestPrice?: number | null;
  lowestResalePrice?: number | null;
  priceStatus?: string;
  favoriteCount?: number;
  collectibleItemId?: string | null;
  totalQuantity?: number;
  hasResellers?: boolean;
  isOffSale?: boolean;
  imageUrl?: string;
}
export type SearchResultType =
  | "limited"
  | "catalog"
  | "user"
  | "game"
  | "command"
  | "player";
export interface LimitedSearchResult {
  type: "limited";
  id: number;
  name: string;
  acronym: string;
  rap: number;
  value: number | null;
  demand: number;
  demandLabel: string;
  trend: number;
  trendLabel: string;
  isProjected: boolean;
  isHyped: boolean;
  isRare: boolean;
  imageUrl?: string;
}
export interface CommandSearchResult {
  type: "command";
  command: Command;
}
export interface CatalogSearchResult {
  type: "catalog";
  id: number;
  name: string;
  description: string;
  assetTypeId: number;
  isLimited: boolean;
  isLimitedUnique: boolean;
  price: number;
  isForSale: boolean;
}
export interface PlayerSearchResult {
  type: "player";
  id: number;
  name: string;
  displayName: string;
  hasVerifiedBadge?: boolean;
  isFriend?: boolean;
  avatarUrl?: string;
}
export type UniversalSearchResult =
  | LimitedSearchResult
  | CommandSearchResult
  | CatalogSearchResult
  | PlayerSearchResult;
export interface Command {
  id: string;
  label: string;
  description?: string;
  icon: string;
  category:
    | "navigation"
    | "accounts"
    | "games"
    | "profiles"
    | "social"
    | "actions"
    | "values"
    | "catalog";
  keywords?: string[];
  requiresInput?: boolean;
  inputPlaceholder?: string;
  inputLabel?: string;
  showsResults?: boolean;
  action?: () => void | Promise<void>;
  onInputSubmit?: (value: string) => void | Promise<void>;
  onSearch?: (value: string) => Promise<CatalogResultItem[]>;
  onResultSelect?: (item: CatalogResultItem) => void;
}
interface CommandPaletteState {
  isOpen: boolean;
  step: CommandStep;
  query: string;
  selectedIndex: number;
  activeCommand: Command | null;
  inputValue: string;
  isLoading: boolean;
  recentCommands: string[];
  searchResults: CatalogResultItem[];
  resultSelectedIndex: number;
  universalResults: UniversalSearchResult[];
}
interface CommandPaletteActions {
  open: () => void;
  close: () => void;
  setQuery: (query: string) => void;
  setSelectedIndex: (index: number) => void;
  selectCommand: (command: Command) => void;
  setInputValue: (value: string) => void;
  submitInput: () => void;
  goBack: () => void;
  setLoading: (loading: boolean) => void;
  addRecentCommand: (commandId: string) => void;
  reset: () => void;
  setSearchResults: (results: CatalogResultItem[]) => void;
  setResultSelectedIndex: (index: number) => void;
  selectResult: (item: CatalogResultItem) => void;
  setUniversalResults: (results: UniversalSearchResult[]) => void;
  selectUniversalResult: (result: UniversalSearchResult) => void;
}
type CommandPaletteStore = CommandPaletteState & CommandPaletteActions;
const initialState: CommandPaletteState = {
  isOpen: false,
  step: "search",
  query: "",
  selectedIndex: 0,
  activeCommand: null,
  inputValue: "",
  isLoading: false,
  recentCommands: [],
  searchResults: [],
  resultSelectedIndex: 0,
  universalResults: [],
};
// A closed or replaced input cannot apply its late reply to the current palette.
let activeSubmission: symbol | undefined;

export const useCommandPaletteStore = create<CommandPaletteStore>()(
  devtools(
    (set, get) => ({
      ...initialState,
      open: () =>
        set(
          { isOpen: true, step: "search", query: "", selectedIndex: 0 },
          false,
          "open",
        ),
      close: () => {
        activeSubmission = undefined;
        set({ ...initialState }, false, "close");
      },
      setQuery: (query) => set({ query, selectedIndex: 0 }, false, "setQuery"),
      setSelectedIndex: (selectedIndex) =>
        set({ selectedIndex }, false, "setSelectedIndex"),
      selectCommand: (command) => {
        if (command.requiresInput) {
          activeSubmission = undefined;
          set(
            {
              step: "input",
              activeCommand: command,
              inputValue: "",
              query: "",
              isLoading: false,
            },
            false,
            "selectCommand:input",
          );
        } else if (command.action) {
          const { addRecentCommand, close } = get();
          addRecentCommand(command.id);
          close();
          command.action();
        }
      },
      setInputValue: (inputValue) =>
        set({ inputValue }, false, "setInputValue"),
      submitInput: async () => {
        const { isOpen, step, isLoading, activeCommand, inputValue } = get();
        const input = inputValue.trim();
        if (
          !isOpen ||
          step !== "input" ||
          isLoading ||
          !activeCommand ||
          !input
        )
          return;

        const search = activeCommand.showsResults
          ? activeCommand.onSearch
          : undefined;
        const submit = activeCommand.onInputSubmit;
        if (!search && !submit) return;

        const submission = Symbol();
        activeSubmission = submission;
        get().setLoading(true);
        try {
          if (search) {
            const results = await search(input);
            if (activeSubmission !== submission) return;
            get().addRecentCommand(activeCommand.id);
            set(
              {
                step: "results",
                searchResults: results,
                resultSelectedIndex: 0,
              },
              false,
              "submitInput:results",
            );
          } else if (submit) {
            await submit(input);
            if (activeSubmission !== submission) return;
            get().addRecentCommand(activeCommand.id);
          }
        } catch (error) {
          if (activeSubmission === submission) {
            console.error(search ? "Search failed:" : "Command failed:", error);
          }
        } finally {
          if (activeSubmission === submission) {
            activeSubmission = undefined;
            if (search) get().setLoading(false);
            else get().close();
          }
        }
      },
      goBack: () => {
        const { step } = get();
        if (step === "results") {
          set(
            {
              step: "input",
              searchResults: [],
              resultSelectedIndex: 0,
            },
            false,
            "goBack:toInput",
          );
        } else if (step === "input") {
          activeSubmission = undefined;
          set(
            {
              step: "search",
              isLoading: false,
              activeCommand: null,
              inputValue: "",
              searchResults: [],
              resultSelectedIndex: 0,
            },
            false,
            "goBack:toSearch",
          );
        } else if (step === "select") {
          set(
            {
              step: "search",
              query: "",
            },
            false,
            "goBack:toSearch",
          );
        }
      },
      setLoading: (isLoading) => set({ isLoading }, false, "setLoading"),
      addRecentCommand: (commandId) => {
        const { recentCommands } = get();
        const filtered = recentCommands.filter((id) => id !== commandId);
        const updated = [commandId, ...filtered].slice(0, 5);
        set({ recentCommands: updated }, false, "addRecentCommand");
      },
      reset: () => {
        activeSubmission = undefined;
        set({ ...initialState }, false, "reset");
      },
      setSearchResults: (searchResults) =>
        set({ searchResults }, false, "setSearchResults"),
      setResultSelectedIndex: (resultSelectedIndex) =>
        set({ resultSelectedIndex }, false, "setResultSelectedIndex"),
      selectResult: (item) => {
        const { activeCommand, close } = get();
        if (activeCommand?.onResultSelect) {
          activeCommand.onResultSelect(item);
        }
        close();
      },
      setUniversalResults: (universalResults) =>
        set({ universalResults }, false, "setUniversalResults"),
      selectUniversalResult: (result) => {
        const { close, selectCommand } = get();
        if (result.type === "command") {
          selectCommand(result.command);
        } else if (result.type === "limited") {
          close();
        }
      },
    }),
    { name: "CommandPaletteStore" },
  ),
);
export const useCommandPaletteOpen = () =>
  useCommandPaletteStore((s) => s.isOpen);
export const useCommandPaletteStep = () =>
  useCommandPaletteStore((s) => s.step);
export const useCommandPaletteQuery = () =>
  useCommandPaletteStore((s) => s.query);
export const useCommandPaletteSelectedIndex = () =>
  useCommandPaletteStore((s) => s.selectedIndex);
export const useCommandPaletteActiveCommand = () =>
  useCommandPaletteStore((s) => s.activeCommand);
export const useCommandPaletteInputValue = () =>
  useCommandPaletteStore((s) => s.inputValue);
export const useCommandPaletteLoading = () =>
  useCommandPaletteStore((s) => s.isLoading);
export const useCommandPaletteRecentCommands = () =>
  useCommandPaletteStore((s) => s.recentCommands);
export const useCommandPaletteSearchResults = () =>
  useCommandPaletteStore((s) => s.searchResults);
export const useCommandPaletteResultSelectedIndex = () =>
  useCommandPaletteStore((s) => s.resultSelectedIndex);
export const useCommandPaletteUniversalResults = () =>
  useCommandPaletteStore((s) => s.universalResults);
export const useCommandPaletteClose = () =>
  useCommandPaletteStore((s) => s.close);
export const useCommandPaletteSetQuery = () =>
  useCommandPaletteStore((s) => s.setQuery);
export const useCommandPaletteSetSelectedIndex = () =>
  useCommandPaletteStore((s) => s.setSelectedIndex);
export const useCommandPaletteSelectCommand = () =>
  useCommandPaletteStore((s) => s.selectCommand);
export const useCommandPaletteSetInputValue = () =>
  useCommandPaletteStore((s) => s.setInputValue);
export const useCommandPaletteSubmitInput = () =>
  useCommandPaletteStore((s) => s.submitInput);
export const useCommandPaletteGoBack = () =>
  useCommandPaletteStore((s) => s.goBack);
export const useCommandPaletteSetResultSelectedIndex = () =>
  useCommandPaletteStore((s) => s.setResultSelectedIndex);
export const useCommandPaletteSelectResult = () =>
  useCommandPaletteStore((s) => s.selectResult);
export const useCommandPaletteSetUniversalResults = () =>
  useCommandPaletteStore((s) => s.setUniversalResults);
export const useCommandPaletteSelectUniversalResult = () =>
  useCommandPaletteStore((s) => s.selectUniversalResult);
