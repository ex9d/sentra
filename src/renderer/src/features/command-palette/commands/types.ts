import { ModalType } from "../../../stores/useUIStore";
import { Account, JoinMethod, TabId } from "../../../types";
import { CatalogResultItem, Command } from "../stores/useCommandPaletteStore";
export interface CommandCallbacks {
  setActiveTab: (tab: TabId) => void;
  openModal: (modal: ModalType) => void;
  setSelectedIds: (ids: Set<string>) => void;
  showNotification: (
    message: string,
    type: "success" | "error" | "info",
  ) => void;
  onViewProfile: (userId: string) => void;
  onLaunchGame: (method: JoinMethod, target: string) => void;
  onViewAccessory: (item: CatalogResultItem) => void;
  getSelectedAccount: () => Account | null;
  getContextAccount: () => Account | null;
  getAccounts: () => Account[];
  onCopyCookie: (id: string) => Promise<void>;
  onRemoveAccount: (id: string) => void;
}
export type CommandFactory = (callbacks: CommandCallbacks) => Command[];
