import * as S from "@shared/ipc-schemas";
import { callApi } from "../call";
export const rolimonsApi = {
  getRolimonsItemDetails: () =>
    callApi("get_rolimons_item_details", S.rolimonsItemDetailsSchema),
  getRolimonsPlayer: (userId: number) =>
    callApi("get_rolimons_player", S.rolimonsPlayerSchema, userId),
  getRolimonsItemPage: (itemId: number) =>
    callApi("get_rolimons_item_page", S.rolimonsItemPageSchema, itemId),
};
