import type { OperationMap } from "@renderer/api/operation";
import {
  contentRestrictionLevelValues,
  onlineStatusPrivacyValues,
  privacyLevelValues,
  tradePrivacyValues,
  tradeValueValues,
} from "@shared/ipc-schemas/accountSettings";
import { z } from "zod";
import { AccountSettingsService } from "./AccountSettingsService";
export const accountSettingsOperations = {
  get_account_settings_json: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getAccountSettingsJson(cookie);
    },
  },
  get_user_settings_and_options: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getUserSettingsAndOptions(cookie);
    },
  },
  get_combined_account_settings: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getCombinedSettings(cookie);
    },
  },
  get_theme_types: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getThemeTypes(cookie);
    },
  },
  update_inventory_privacy: {
    schema: z.tuple([z.string(), z.enum(privacyLevelValues)]),
    execute: async (cookie, privacyLevel) => {
      return AccountSettingsService.updateInventoryPrivacy(
        cookie,
        privacyLevel,
      );
    },
  },
  update_trade_privacy: {
    schema: z.tuple([z.string(), z.enum(tradePrivacyValues)]),
    execute: async (cookie, tradePrivacy) => {
      return AccountSettingsService.updateTradePrivacy(cookie, tradePrivacy);
    },
  },
  update_trade_value: {
    schema: z.tuple([z.string(), z.enum(tradeValueValues)]),
    execute: async (cookie, tradeValue) => {
      return AccountSettingsService.updateTradeValue(cookie, tradeValue);
    },
  },
  update_app_chat_privacy: {
    schema: z.tuple([z.string(), z.enum(privacyLevelValues)]),
    execute: async (cookie, appChatPrivacy) => {
      return AccountSettingsService.updateAppChatPrivacy(
        cookie,
        appChatPrivacy,
      );
    },
  },
  update_game_chat_privacy: {
    schema: z.tuple([z.string(), z.enum(privacyLevelValues)]),
    execute: async (cookie, gameChatPrivacy) => {
      return AccountSettingsService.updateGameChatPrivacy(
        cookie,
        gameChatPrivacy,
      );
    },
  },
  update_privacy: {
    schema: z.tuple([z.string(), z.enum(privacyLevelValues)]),
    execute: async (cookie, phoneDiscovery) => {
      return AccountSettingsService.updatePrivacy(cookie, phoneDiscovery);
    },
  },
  update_theme: {
    schema: z.tuple([z.string(), z.number(), z.string()]),
    execute: async (cookie, userId, themeType) => {
      return AccountSettingsService.updateTheme(cookie, userId, themeType);
    },
  },
  update_content_restriction: {
    schema: z.tuple([z.string(), z.enum(contentRestrictionLevelValues)]),
    execute: async (cookie, contentRestrictionLevel) => {
      return AccountSettingsService.updateContentRestriction(
        cookie,
        contentRestrictionLevel,
      );
    },
  },
  update_online_status_privacy: {
    schema: z.tuple([z.string(), z.enum(onlineStatusPrivacyValues)]),
    execute: async (cookie, onlineStatusPrivacy) => {
      return AccountSettingsService.updateOnlineStatusPrivacy(
        cookie,
        onlineStatusPrivacy,
      );
    },
  },
  update_who_can_join_me_in_experiences: {
    schema: z.tuple([z.string(), z.enum(privacyLevelValues)]),
    execute: async (cookie, whoCanJoinMeInExperiences) => {
      return AccountSettingsService.updateWhoCanJoinMeInExperiences(
        cookie,
        whoCanJoinMeInExperiences,
      );
    },
  },
  update_user_setting: {
    schema: z.tuple([z.string(), z.string(), z.string()]),
    execute: async (cookie, key, value) => {
      return AccountSettingsService.updateUserSetting(cookie, key, value);
    },
  },
  send_verification_email: {
    schema: z.tuple([z.string(), z.boolean().optional()]),
    execute: async (cookie, freeItem) => {
      return AccountSettingsService.sendVerificationEmail(
        cookie,
        freeItem ?? false,
      );
    },
  },
  update_email: {
    schema: z.tuple([
      z.string(),
      z.string(),
      z.string().optional(),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (cookie, email, metadata, id, type) => {
      return AccountSettingsService.updateEmail(
        cookie,
        email,
        metadata,
        id,
        type,
      );
    },
  },
  update_username: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.string(),
      z.string().optional(),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (cookie, userId, username, metadata, id, type) => {
      return AccountSettingsService.updateUsername(
        cookie,
        userId,
        username,
        metadata,
        id,
        type,
      );
    },
  },
  toggle_twostep: {
    schema: z.tuple([
      z.string(),
      z.number(),
      z.boolean(),
      z.string().optional(),
      z.string().optional(),
      z.string().optional(),
    ]),
    execute: async (cookie, userId, enable, metadata, id, type) => {
      return AccountSettingsService.toggleTwoStep(
        cookie,
        userId,
        enable,
        metadata,
        id,
        type,
      );
    },
  },
  verify_challenge: {
    schema: z.tuple([
      z.string(),
      z.string(),
      z.string(),
      z.string(),
      z.string(),
    ]),
    execute: async (cookie, id, type, metadata, code) => {
      return AccountSettingsService.verifyChallenge(
        cookie,
        id,
        type,
        metadata,
        code,
      );
    },
  },
  redeem_promo_code: {
    schema: z.tuple([z.string(), z.string()]),
    execute: async (cookie, code) => {
      return AccountSettingsService.redeemPromoCode(cookie, code);
    },
  },
  get_description: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getDescription(cookie);
    },
  },
  update_description: {
    schema: z.tuple([z.string(), z.string()]),
    execute: async (cookie, description) => {
      return AccountSettingsService.updateDescription(cookie, description);
    },
  },
  get_gender: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getGender(cookie);
    },
  },
  update_gender: {
    schema: z.tuple([z.string(), z.string()]),
    execute: async (cookie, gender) => {
      return AccountSettingsService.updateGender(cookie, gender);
    },
  },
  get_birthdate: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getBirthdate(cookie);
    },
  },
  update_birthdate: {
    schema: z.tuple([z.string(), z.number(), z.number(), z.number()]),
    execute: async (cookie, birthMonth, birthDay, birthYear) => {
      return AccountSettingsService.updateBirthdate(
        cookie,
        birthMonth,
        birthDay,
        birthYear,
      );
    },
  },
  get_promotion_channels: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getPromotionChannels(cookie);
    },
  },
  update_promotion_channels: {
    schema: z.tuple([
      z.string(),
      z.object({
        facebook: z.string().optional(),
        twitter: z.string().optional(),
        youtube: z.string().optional(),
        twitch: z.string().optional(),
        promotionChannelsVisibilityPrivacy: z.string().optional(),
      }),
    ]),
    execute: async (cookie, channels) => {
      return AccountSettingsService.updatePromotionChannels(cookie, channels);
    },
  },
  update_display_name: {
    schema: z.tuple([z.string(), z.number(), z.string()]),
    execute: async (cookie, userId, newDisplayName) => {
      return AccountSettingsService.updateDisplayName(
        cookie,
        userId,
        newDisplayName,
      );
    },
  },
  get_account_standing: {
    schema: z.tuple([z.string()]),
    execute: async (cookie) => {
      return AccountSettingsService.getAccountStanding(cookie);
    },
  },
  set_pin_enabled: {
    schema: z.tuple([
      z.string(),
      z.enum(["lock", "unlock"]),
      z.string().optional(),
    ]),
    execute: async (cookie, action, pin) => {
      return AccountSettingsService.setPinEnabled(cookie, action, pin);
    },
  },
  update_super_safe_privacy_mode: {
    schema: z.tuple([z.string(), z.boolean()]),
    execute: async (cookie, enabled) => {
      return AccountSettingsService.updateSuperSafePrivacyMode(cookie, enabled);
    },
  },
} satisfies OperationMap;
