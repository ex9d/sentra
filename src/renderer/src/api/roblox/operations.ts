import { accountSettingsOperations } from "./modules/accountSettings/AccountSettingsOperations";
import { authOperations } from "./modules/auth/AuthOperations";
import { avatarOperations } from "./modules/avatar/AvatarOperations";
import { catalogOperations } from "./modules/catalog/CatalogOperations";
import { friendsOperations } from "./modules/friends/FriendOperations";
import { gamesOperations } from "./modules/games/GameOperations";
import { groupsOperations } from "./modules/groups/GroupOperations";
import { transactionsOperations } from "./modules/transactions/TransactionOperations";
import { usersOperations } from "./modules/users/UserOperations";
export const operations = {
  ...authOperations,
  ...usersOperations,
  ...avatarOperations,
  ...gamesOperations,
  ...friendsOperations,
  ...groupsOperations,
  ...accountSettingsOperations,
  ...transactionsOperations,
  ...catalogOperations,
};
