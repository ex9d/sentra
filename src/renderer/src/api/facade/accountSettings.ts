import * as S from "@shared/ipc-schemas/accountSettings";
import { z } from "zod";
import { callApi } from "../call";
const updateResultSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  challenge: z.any().optional(),
  verificationToken: z.string().optional(),
});
export const accountSettingsApi = {
  getAccountSettingsJson: (cookie: string) =>
    callApi("get_account_settings_json", S.accountSettingsJsonSchema, cookie),
  getUserSettingsAndOptions: (cookie: string) =>
    callApi(
      "get_user_settings_and_options",
      S.userSettingsAndOptionsSchema,
      cookie,
    ),
  getCombinedAccountSettings: (cookie: string) =>
    callApi(
      "get_combined_account_settings",
      S.combinedAccountSettingsSchema,
      cookie,
    ),
  getThemeTypes: (cookie: string) =>
    callApi("get_theme_types", z.array(z.string()), cookie),
  updateInventoryPrivacy: (cookie: string, privacyLevel: S.PrivacyLevel) =>
    callApi(
      "update_inventory_privacy",
      updateResultSchema,
      cookie,
      privacyLevel,
    ),
  updateTradePrivacy: (cookie: string, tradePrivacy: S.TradePrivacy) =>
    callApi("update_trade_privacy", updateResultSchema, cookie, tradePrivacy),
  updateTradeValue: (cookie: string, tradeValue: S.TradeValue) =>
    callApi("update_trade_value", updateResultSchema, cookie, tradeValue),
  updateAppChatPrivacy: (cookie: string, appChatPrivacy: S.PrivacyLevel) =>
    callApi(
      "update_app_chat_privacy",
      updateResultSchema,
      cookie,
      appChatPrivacy,
    ),
  updateGameChatPrivacy: (cookie: string, gameChatPrivacy: S.PrivacyLevel) =>
    callApi(
      "update_game_chat_privacy",
      updateResultSchema,
      cookie,
      gameChatPrivacy,
    ),
  updatePrivacy: (cookie: string, phoneDiscovery: S.PrivacyLevel) =>
    callApi("update_privacy", updateResultSchema, cookie, phoneDiscovery),
  updateTheme: (cookie: string, userId: number, themeType: string) =>
    callApi("update_theme", updateResultSchema, cookie, userId, themeType),
  updateContentRestriction: (
    cookie: string,
    level: S.ContentRestrictionLevel,
  ) => callApi("update_content_restriction", updateResultSchema, cookie, level),
  updateOnlineStatusPrivacy: (cookie: string, privacy: S.OnlineStatusPrivacy) =>
    callApi(
      "update_online_status_privacy",
      updateResultSchema,
      cookie,
      privacy,
    ),
  updateWhoCanJoinMeInExperiences: (cookie: string, privacy: S.PrivacyLevel) =>
    callApi(
      "update_who_can_join_me_in_experiences",
      updateResultSchema,
      cookie,
      privacy,
    ),
  updateUserSetting: (cookie: string, key: string, value: string) =>
    callApi("update_user_setting", updateResultSchema, cookie, key, value),
  updateEmail: (
    cookie: string,
    email: string,
    metadata?: string,
    id?: string,
    type?: string,
  ) =>
    callApi(
      "update_email",
      updateResultSchema,
      cookie,
      email,
      metadata,
      id,
      type,
    ),
  updateUsername: (
    cookie: string,
    userId: number,
    username: string,
    metadata?: string,
    id?: string,
    type?: string,
  ) =>
    callApi(
      "update_username",
      updateResultSchema,
      cookie,
      userId,
      username,
      metadata,
      id,
      type,
    ),
  toggleTwoStep: (
    cookie: string,
    userId: number,
    enable: boolean,
    metadata?: string,
    id?: string,
    type?: string,
  ) =>
    callApi(
      "toggle_twostep",
      updateResultSchema,
      cookie,
      userId,
      enable,
      metadata,
      id,
      type,
    ),
  verifyChallenge: (
    cookie: string,
    id: string,
    type: string,
    metadata: string,
    code: string,
  ) =>
    callApi(
      "verify_challenge",
      updateResultSchema,
      cookie,
      id,
      type,
      metadata,
      code,
    ),
  sendVerificationEmail: (cookie: string, freeItem?: boolean) =>
    callApi("send_verification_email", updateResultSchema, cookie, freeItem),
  redeemPromoCode: (cookie: string, code: string) =>
    callApi("redeem_promo_code", S.redeemPromoCodeResponseSchema, cookie, code),
  getDescription: (cookie: string) =>
    callApi("get_description", S.descriptionResponseSchema, cookie),
  updateDescription: (cookie: string, description: string) =>
    callApi("update_description", updateResultSchema, cookie, description),
  getGender: (cookie: string) =>
    callApi("get_gender", S.genderResponseSchema, cookie),
  updateGender: (cookie: string, gender: string) =>
    callApi("update_gender", updateResultSchema, cookie, gender),
  getBirthdate: (cookie: string) =>
    callApi("get_birthdate", S.birthdateResponseSchema, cookie),
  updateBirthdate: (
    cookie: string,
    birthMonth: number,
    birthDay: number,
    birthYear: number,
  ) =>
    callApi(
      "update_birthdate",
      updateResultSchema,
      cookie,
      birthMonth,
      birthDay,
      birthYear,
    ),
  getPromotionChannels: (cookie: string) =>
    callApi(
      "get_promotion_channels",
      S.promotionChannelsResponseSchema,
      cookie,
    ),
  updatePromotionChannels: (
    cookie: string,
    channels: {
      facebook?: string;
      twitter?: string;
      youtube?: string;
      twitch?: string;
      promotionChannelsVisibilityPrivacy?: string;
    },
  ) =>
    callApi("update_promotion_channels", updateResultSchema, cookie, channels),
  getAccountStanding: (cookie: string) =>
    callApi("get_account_standing", S.accountStandingResponseSchema, cookie),
  setPinEnabled: (cookie: string, action: "lock" | "unlock", pin?: string) =>
    callApi("set_pin_enabled", updateResultSchema, cookie, action, pin),
  updateSuperSafePrivacyMode: (cookie: string, enabled: boolean) =>
    callApi(
      "update_super_safe_privacy_mode",
      updateResultSchema,
      cookie,
      enabled,
    ),
};
