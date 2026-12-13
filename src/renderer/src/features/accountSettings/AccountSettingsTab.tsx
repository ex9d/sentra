import { api } from "@renderer/api";
import { RequestError } from "@renderer/api/transport";
import { useNotification } from "@renderer/system/stores/useSnackbarStore";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  Bell,
  Cake,
  Calendar,
  CheckCircle,
  CheckCircle2,
  Clock,
  Crown,
  Edit2,
  Eye,
  FileText,
  Gamepad2,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  Palette,
  RefreshCw,
  Settings2,
  Share2,
  Shield,
  ShoppingCart,
  User,
  Users,
  X,
  XCircle,
} from "lucide-react";
import React, { useState } from "react";
import type {
  ContentRestrictionLevel,
  OnlineStatusPrivacy,
  PrivacyLevel,
  TradePrivacy,
  TradeValue,
} from "../../../../shared/ipc-schemas/accountSettings";
import Skeleton from "../../components/UI/display/Skeleton";
import CustomDropdown, {
  DropdownOption,
} from "../../components/UI/menus/CustomDropdown";
import { cn } from "../../lib/utils";
import { Account } from "../../types";
interface AccountSettingsTabProps {
  account: Account | null;
  privacyMode?: boolean;
}
type SettingsSection =
  | "account"
  | "privacy"
  | "communication"
  | "security"
  | "standing";
const PRIVACY_OPTIONS: DropdownOption[] = [
  { value: "NoOne", label: "No One" },
  { value: "Friends", label: "Friends" },
  { value: "FriendsAndFollowing", label: "Friends & Following" },
  {
    value: "FriendsFollowingAndFollowers",
    label: "Friends, Following & Followers",
  },
  { value: "AllAuthenticatedUsers", label: "All Logged-in Users" },
  { value: "AllUsers", label: "Everyone" },
];
const TRADE_PRIVACY_OPTIONS: DropdownOption[] = [
  { value: "NoOne", label: "No One" },
  { value: "Friends", label: "Friends" },
  { value: "All", label: "Everyone" },
];
const TRADE_VALUE_OPTIONS: DropdownOption[] = [
  { value: "None", label: "None" },
  { value: "Low", label: "Low" },
  { value: "Medium", label: "Medium" },
  { value: "High", label: "High" },
];
const THEME_OPTIONS: DropdownOption[] = [
  { value: "Dark", label: "Dark" },
  { value: "Light", label: "Light" },
];
const CONTENT_RESTRICTION_OPTIONS: DropdownOption[] = [
  { value: "NoRestrictions", label: "No Restrictions (13+/17+)" },
  { value: "Teen", label: "Teen (13+)" },
  { value: "PreTeen", label: "Pre-Teen (9+)" },
  { value: "Child", label: "Child (All Ages)" },
];
const PHONE_DISCOVERABILITY_OPTIONS: DropdownOption[] = [
  { value: "NoOne", label: "No One" },
  { value: "AllUsers", label: "Everyone" },
];
const ONLINE_STATUS_PRIVACY_OPTIONS: DropdownOption[] = [
  { value: "NoOne", label: "No One" },
  { value: "Friends", label: "Friends" },
  {
    value: "FriendsFollowingAndFollowers",
    label: "Friends, Following & Followers",
  },
  { value: "AllUsers", label: "Everyone" },
];
const formatDays = (days: number): string => {
  const years = Math.floor(days / 365);
  const remainingDays = days % 365;
  if (years > 0) {
    return `${years} year${years > 1 ? "s" : ""}, ${remainingDays} days`;
  }
  return `${days} days`;
};
const formatTimeWindow = (startMinutes: number, endMinutes: number): string => {
  const formatTime = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    const period = hours >= 12 ? "PM" : "AM";
    const displayHours = hours % 12 || 12;
    return `${displayHours}:${mins.toString().padStart(2, "0")} ${period}`;
  };
  return `${formatTime(startMinutes)} - ${formatTime(endMinutes)}`;
};
const SettingBadge: React.FC<{
  enabled: boolean;
  label?: string;
}> = ({ enabled, label }) => (
  <span
    className={cn(
      "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-sm font-medium",
      enabled
        ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
        : "bg-[var(--color-surface-hover)]/50 text-[var(--color-text-muted)] border border-[var(--color-border-strong)]/50",
    )}
  >
    {enabled ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
    {label || (enabled ? "Enabled" : "Disabled")}
  </span>
);
const SettingValue: React.FC<{
  value: string;
  variant?: "default" | "accent";
  blur?: boolean;
}> = ({ value, variant = "default", blur }) => (
  <span
    className={cn(
      "text-sm font-medium",
      variant === "accent"
        ? "text-[var(--accent-color-text)]"
        : "text-[var(--color-text-primary)]",
    )}
    style={blur ? { filter: "blur(16px)" } : undefined}
  >
    {value.replace(/([A-Z])/g, " $1").trim()}
  </span>
);
const SettingCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}> = ({ icon, title, description, children, className }) => (
  <div
    className={cn(
      "p-4 bg-[var(--color-surface-strong)] rounded-[var(--radius-xl)] border border-[var(--color-border)]/50 hover:border-[var(--color-border-strong)]/50 transition-colors [--card-radius:var(--radius-xl)] [--card-gap:0.5rem] [--control-radius:calc(var(--card-radius)_-_var(--card-gap))]",
      className,
    )}
  >
    <div className="flex items-start gap-3">
      <div className="p-2 rounded-lg bg-[var(--accent-color)]/10 text-[var(--accent-color-text)]">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="text-sm font-medium text-[var(--color-text-primary)]">
          {title}
        </h4>
        {description && (
          <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
            {description}
          </p>
        )}
        <div className="space-y-3 mt-3">{children}</div>
      </div>
    </div>
  </div>
);
const SettingRow: React.FC<{
  label: string;
  children: React.ReactNode;
}> = ({ label, children }) => (
  <div className="flex items-center justify-between py-1.5 border-b border-[var(--color-border)]/30 last:border-0">
    <span className="text-sm text-[var(--color-text-secondary)]">{label}</span>
    <div className="flex items-center gap-2">{children}</div>
  </div>
);
const ToggleSwitch: React.FC<{
  enabled: boolean;
  onClick: () => void;
  disabled?: boolean;
}> = ({ enabled, onClick, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    className={cn(
      "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50 disabled:cursor-not-allowed",
      enabled ? "bg-[var(--accent-color)]" : "bg-[var(--color-surface-hover)]",
    )}
  >
    <span className="sr-only">Toggle setting</span>
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out",
        enabled ? "translate-x-4" : "translate-x-0",
      )}
    />
  </button>
);
const AccountSettingsTab: React.FC<AccountSettingsTabProps> = ({
  account,
  privacyMode,
}) => {
  const [activeSection, setActiveSection] =
    useState<SettingsSection>("account");
  const [editingDescription, setEditingDescription] = useState<string | null>(
    null,
  );
  const [editingEmail, setEditingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [editingUsername, setEditingUsername] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [twoFaChallenge, setTwoFaChallenge] = useState<{
    id: string;
    type: string;
    metadata: string;
    action: "email" | "username" | "twostep";
    actionPayload: any;
  } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [pinChallenge, setPinChallenge] = useState<{
    action: "lock" | "unlock";
  } | null>(null);
  const [pinCode, setPinCode] = useState("");
  const queryClient = useQueryClient();
  const { showNotification } = useNotification();
  const {
    data: combinedSettings,
    isLoading,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["combined-account-settings", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getCombinedAccountSettings(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
    retry: (count, error) =>
      !(
        error instanceof RequestError &&
        [401, 403].includes(error.statusCode ?? 0)
      ) && count < 2,
    gcTime: 1000 * 60 * 2,
  });
  const accountSettings = combinedSettings?.accountSettings;
  const userSettings = combinedSettings?.userSettings;
  React.useEffect(() => {
    const cleanupTimer = setInterval(() => {
      queryClient.removeQueries({
        queryKey: ["combined-account-settings"],
        stale: true,
      });
      queryClient.removeQueries({ queryKey: ["description"], stale: true });
      queryClient.removeQueries({ queryKey: ["gender"], stale: true });
      queryClient.removeQueries({ queryKey: ["birthdate"], stale: true });
      queryClient.removeQueries({
        queryKey: ["promotion-channels"],
        stale: true,
      });
    }, 60000);
    return () => clearInterval(cleanupTimer);
  }, [queryClient]);
  const capturedAccountId = account?.id;
  const updateInventoryPrivacy = useMutation({
    mutationFn: async (privacy: PrivacyLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateInventoryPrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update inventory privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateTradePrivacy = useMutation({
    mutationFn: async (privacy: TradePrivacy) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateTradePrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update trade privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateTradeValue = useMutation({
    mutationFn: async (value: TradeValue) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateTradeValue(account.cookie, value);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update trade value");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateAppChatPrivacy = useMutation({
    mutationFn: async (privacy: PrivacyLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateAppChatPrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update app chat privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateGameChatPrivacy = useMutation({
    mutationFn: async (privacy: PrivacyLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateGameChatPrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update game chat privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updatePhoneDiscovery = useMutation({
    mutationFn: async (privacy: PrivacyLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updatePrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateOnlineStatusPrivacy = useMutation({
    mutationFn: async (privacy: OnlineStatusPrivacy) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateOnlineStatusPrivacy(account.cookie, privacy);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update online status privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateWhoCanJoinMeInExperiences = useMutation({
    mutationFn: async (privacy: PrivacyLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateWhoCanJoinMeInExperiences(
        account.cookie,
        privacy,
      );
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update join privacy");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
    onError: (error: Error) => {
      console.error("Failed to update who can join me:", error);
      showNotification(
        `Failed to update privacy setting: ${error.message}`,
        "error",
      );
    },
  });
  const updateTheme = useMutation({
    mutationFn: async (themeType: string) => {
      if (!account?.cookie || !accountSettings?.UserId)
        throw new Error("No cookie or userId");
      return api.updateTheme(account.cookie, accountSettings.UserId, themeType);
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateContentRestrictionMutation = useMutation({
    mutationFn: async (level: ContentRestrictionLevel) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.updateContentRestriction(account.cookie, level);
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const updateUserSetting = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateUserSetting(account.cookie, key, value);
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update setting");
      return res;
    },
    onSuccess: async () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
  });
  const sendVerificationEmail = useMutation({
    mutationFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.sendVerificationEmail(account.cookie, false);
    },
  });
  const updateEmailMutation = useMutation({
    mutationFn: async ({
      email,
      metadata,
      id,
      type,
    }: {
      email: string;
      metadata?: string;
      id?: string;
      type?: string;
    }) => {
      if (!account?.cookie) throw new Error("No cookie");
      const res = await api.updateEmail(
        account.cookie,
        email,
        metadata,
        id,
        type,
      );
      if (res?.challenge) return res;
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update email");
      return res;
    },
    onSuccess: async (res, vars) => {
      if ((res as any)?.challenge) {
        const c = (res as any).challenge;
        setTwoFaChallenge({
          id: c.id,
          type: c.type,
          metadata: c.metadata || "",
          action: "email",
          actionPayload: { email: vars.email },
        });
        return;
      }
      setEditingEmail(false);
      setNewEmail("");
      await queryClient.invalidateQueries({
        queryKey: ["combined-account-settings", account?.id],
      });
      showNotification("Email updated successfully", "success");
    },
    onError: (err: any) => {
      showNotification(
        `Failed to update email: ${err?.message || err}`,
        "error",
      );
    },
  });
  const updateUsernameMutation = useMutation({
    mutationFn: async ({
      username,
      metadata,
      id,
      type,
    }: {
      username: string;
      metadata?: string;
      id?: string;
      type?: string;
    }) => {
      if (!account?.cookie || !account?.id) throw new Error("No cookie");
      const res = await api.updateUsername(
        account.cookie,
        Number(account.id),
        username,
        metadata,
        id,
        type,
      );
      if ((res as any)?.challenge) return res;
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to update username");
      return res;
    },
    onSuccess: async (res, vars) => {
      if ((res as any)?.challenge) {
        const c = (res as any).challenge;
        setTwoFaChallenge({
          id: c.id,
          type: c.type,
          metadata: c.metadata || "",
          action: "username",
          actionPayload: { username: vars.username },
        });
        return;
      }
      setEditingUsername(false);
      setNewUsername("");
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
      showNotification("Username updated successfully", "success");
    },
    onError: (err: any) => {
      showNotification(
        `Failed to update username: ${err?.message || err}`,
        "error",
      );
    },
  });
  const toggleTwoStepMutation = useMutation({
    mutationFn: async ({
      enable,
      metadata,
      id,
      type,
    }: {
      enable: boolean;
      metadata?: string;
      id?: string;
      type?: string;
    }) => {
      if (!account?.cookie || !account?.id) throw new Error("No cookie");
      const res = await api.toggleTwoStep(
        account.cookie,
        Number(account.id),
        enable,
        metadata,
        id,
        type,
      );
      if ((res as any)?.challenge) return res;
      if (!res || !res.success)
        throw new Error(res?.error || "Failed to toggle 2FA");
      return res;
    },
    onSuccess: async (res, vars) => {
      if ((res as any)?.challenge) {
        const c = (res as any).challenge;
        setTwoFaChallenge({
          id: c.id,
          type: c.type,
          metadata: c.metadata || "",
          action: "twostep",
          actionPayload: { enable: vars.enable },
        });
        return;
      }
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
      showNotification(
        `2-Step Verification ${vars.enable ? "enabled" : "disabled"}`,
        "success",
      );
    },
    onError: (err: any) => {
      showNotification(`Failed to toggle 2FA: ${err?.message || err}`, "error");
    },
  });
  const verifyChallengeMutation = useMutation({
    mutationFn: async ({
      id,
      type,
      metadata,
      code,
    }: {
      id: string;
      type: string;
      metadata: string;
      code: string;
    }) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.verifyChallenge(account.cookie, id, type, metadata, code);
    },
    onSuccess: async (res) => {
      if (!res.success) {
        showNotification(res.error || "Invalid code", "error");
        return;
      }
      if (!twoFaChallenge) return;
      const { action, actionPayload, id, type, metadata } = twoFaChallenge;
      const verifiedMeta = res.verificationToken
        ? btoa(JSON.stringify({ verificationToken: res.verificationToken }))
        : metadata;
      setTwoFaChallenge(null);
      setTwoFaCode("");
      if (action === "email")
        updateEmailMutation.mutate({
          email: actionPayload.email,
          metadata: verifiedMeta,
          id,
          type,
        });
      else if (action === "username")
        updateUsernameMutation.mutate({
          username: actionPayload.username,
          metadata: verifiedMeta,
          id,
          type,
        });
      else if (action === "twostep")
        toggleTwoStepMutation.mutate({
          enable: actionPayload.enable,
          metadata: verifiedMeta,
          id,
          type,
        });
    },
    onError: (err: any) => {
      showNotification(`Verification failed: ${err?.message || err}`, "error");
    },
  });
  const setPinEnabledMutation = useMutation({
    mutationFn: async ({
      action,
      pin,
    }: {
      action: "lock" | "unlock";
      pin?: string;
    }) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.setPinEnabled(account.cookie, action, pin);
    },
    onSuccess: async (res) => {
      if (!res.success) {
        showNotification(res.error || "Failed to update PIN", "error");
        return;
      }
      showNotification(
        `Account PIN ${pinChallenge?.action === "lock" ? "locked" : "unlocked"}`,
        "success",
      );
      setPinChallenge(null);
      setPinCode("");
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
    onError: (err: any) => {
      showNotification(`Failed to update PIN: ${err?.message || err}`, "error");
    },
  });
  const updateSuperSafePrivacyModeMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.updateSuperSafePrivacyMode(account.cookie, enabled);
    },
    onSuccess: async (res, enabled) => {
      if (!res.success) {
        showNotification(
          res.error || "Failed to update Super Safe Privacy Mode",
          "error",
        );
        return;
      }
      showNotification(
        `Super Safe Privacy Mode ${enabled ? "enabled" : "disabled"}`,
        "success",
      );
      if (capturedAccountId && account?.id === capturedAccountId) {
        await queryClient.invalidateQueries({
          queryKey: ["combined-account-settings", capturedAccountId],
        });
      }
    },
    onError: (err: any) => {
      showNotification(
        `Failed to update Super Safe Privacy Mode: ${err?.message || err}`,
        "error",
      );
    },
  });
  const manageSessionsMutation = useMutation({
    mutationFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.openBrowserWithAccount(
        account.id,
        "https://www.roblox.com/my/account#!/security",
      );
    },
    onSuccess: () => {
      showNotification(
        "Manage and sign out sessions in the Roblox security window",
        "info",
      );
    },
    onError: (err: any) => {
      showNotification(
        `Could not open Roblox security settings: ${err?.message || err}`,
        "error",
      );
    },
  });
  const { data: descriptionData } = useQuery({
    queryKey: ["description", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getDescription(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
  });
  const updateDescription = useMutation({
    mutationFn: async (description: string) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.updateDescription(account.cookie, description);
    },
    onSuccess: () => {
      setEditingDescription(null);
      if (capturedAccountId && account?.id === capturedAccountId) {
        queryClient.invalidateQueries({
          queryKey: ["description", capturedAccountId],
        });
      }
    },
  });
  const { data: genderData } = useQuery({
    queryKey: ["gender", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getGender(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
  });
  const updateGender = useMutation({
    mutationFn: async (gender: string) => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.updateGender(account.cookie, gender);
    },
    onSuccess: () => {
      if (capturedAccountId && account?.id === capturedAccountId) {
        queryClient.invalidateQueries({
          queryKey: ["gender", capturedAccountId],
        });
      }
    },
  });
  const { data: birthdateData } = useQuery({
    queryKey: ["birthdate", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getBirthdate(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
  });
  const { data: promotionChannelsData } = useQuery({
    queryKey: ["promotion-channels", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getPromotionChannels(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
  });
  const { data: accountStandingData, isLoading: standingLoading } = useQuery({
    queryKey: ["account-standing", account?.id],
    queryFn: async () => {
      if (!account?.cookie) throw new Error("No cookie");
      return api.getAccountStanding(account.cookie);
    },
    enabled: !!account?.cookie,
    staleTime: 1000 * 60 * 5,
  });
  const formatBirthdate = (
    month: number,
    day: number,
    year: number,
  ): string => {
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  };
  const sections: {
    id: SettingsSection;
    label: string;
    icon: React.ReactNode;
  }[] = [
    { id: "account", label: "Account", icon: <User size={16} /> },
    { id: "privacy", label: "Privacy", icon: <Eye size={16} /> },
    {
      id: "communication",
      label: "Communication",
      icon: <MessageSquare size={16} />,
    },
    { id: "security", label: "Security", icon: <Shield size={16} /> },
    { id: "standing", label: "Standing", icon: <Activity size={16} /> },
  ];
  const sectionIndex = sections.findIndex((s) => s.id === activeSection);
  if (!account) {
    return (
      <div className="flex flex-col h-full bg-[var(--color-app-bg)]">
        <div className="shrink-0 h-[72px] bg-[var(--color-surface-strong)] border-b border-[var(--color-border)] flex items-center px-6">
          <h2 className="text-xl font-bold text-[var(--color-text-primary)]">
            Account Settings
          </h2>
        </div>
        <div className="flex-1 flex items-center justify-center text-[var(--color-text-muted)]">
          <p>Select an account to view settings</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col h-full bg-[var(--color-surface)] text-[var(--color-text-secondary)]">
      <div className="shrink-0 h-[72px] bg-[var(--color-surface-strong)] border-b border-[var(--color-border)] flex items-center justify-between px-6">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-[var(--color-text-primary)]">
            Account Settings
          </h2>
          {accountSettings && (
            <div className="flex items-center gap-2">
              {accountSettings.IsPremium && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-sm font-medium bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  <Crown size={12} />
                  Premium
                </span>
              )}
              {accountSettings.IsAdmin && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-sm font-medium bg-red-500/15 text-red-400 border border-red-500/30">
                  <Shield size={12} />
                  Admin
                </span>
              )}
            </div>
          )}
        </div>
        <div className="text-sm text-[var(--color-text-secondary)]">
          {accountSettings && (
            <span
              className={`flex items-center gap-2 ${privacyMode ? "privacy-blur" : ""}`}
            >
              <User size={14} />@{accountSettings.Name}
            </span>
          )}
        </div>
      </div>

      <div className="shrink-0 border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="max-w-4xl mx-auto">
          <div className="relative flex">
            <motion.div
              className="absolute bottom-0 h-0.5 bg-[var(--accent-color)] z-20"
              initial={false}
              animate={{
                left: `${sectionIndex * 20}%`,
                width: "20%",
              }}
              transition={{ type: "spring", stiffness: 500, damping: 35 }}
            />

            {sections.map((section) => (
              <button
                key={section.id}
                onClick={() => setActiveSection(section.id)}
                className={cn(
                  "flex-1 py-4 text-sm font-medium transition-colors flex items-center justify-center gap-2 relative z-10 hover:bg-[var(--color-surface-hover)]",
                  activeSection === section.id
                    ? "text-[var(--color-text-primary)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]",
                )}
              >
                {section.icon}
                {section.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-8 scrollbar-thin">
        <div className="max-w-4xl mx-auto pb-8">
          {isLoading && (
            <div className="space-y-4">
              {[...Array(4)].map((_, i) => (
                <Skeleton key={i} className="h-32 w-full rounded-xl" />
              ))}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400"
            >
              <p className="text-sm font-medium">
                Failed to load account settings
              </p>
              <p className="text-sm mt-1 opacity-70">
                {(error as Error).message}
              </p>
              {error instanceof RequestError &&
                [401, 403].includes(error.statusCode ?? 0) && (
                  <p className="text-sm mt-2">
                    Roblox rejected this session. Sign in again from Accounts,
                    then retry. A security challenge may require verification on
                    Roblox.
                  </p>
                )}
              <button
                type="button"
                disabled={isFetching}
                onClick={() => {
                  void refetch();
                }}
                className="mt-3 flex items-center gap-2 rounded-lg border border-red-500/30 px-3 py-2 text-sm disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={isFetching ? "animate-spin" : ""}
                />
                {isFetching ? "Retrying…" : "Retry account settings"}
              </button>
            </div>
          )}

          {accountSettings && userSettings && (
            <>
              {activeSection === "account" && (
                <div className="space-y-4 animate-panel-in">
                  <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">
                    Account Information
                  </h3>
                  <p className="text-sm text-[var(--color-text-secondary)] mb-6">
                    Your Roblox account details and settings.
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <SettingCard
                      icon={<User size={18} />}
                      title="Profile"
                      description="Your account identity"
                    >
                      <SettingRow label="Username">
                        {!editingUsername ? (
                          <div className="flex items-center gap-2">
                            <SettingValue
                              value={accountSettings.Name}
                              variant="accent"
                              blur={privacyMode}
                            />
                            <button
                              onClick={() => {
                                setEditingUsername(true);
                                setNewUsername(accountSettings.Name || "");
                              }}
                              className="p-1 rounded text-[var(--color-text-muted)] hover:text-[var(--accent-color-text)] hover:bg-[var(--accent-color)]/10 transition-colors"
                              title="Change username"
                            >
                              <Edit2 size={12} />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <div className="relative">
                              <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                <Edit2
                                  size={12}
                                  className="text-[var(--color-text-muted)]"
                                />
                              </div>
                              <input
                                value={newUsername}
                                onChange={(e) => setNewUsername(e.target.value)}
                                placeholder="new_username"
                                className="pl-7 pr-2 py-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-hover)] text-xs text-[var(--color-text-primary)] w-36 focus:outline-none focus:border-[var(--accent-color)]/60 transition-colors"
                                autoFocus
                              />
                            </div>
                            <button
                              onClick={() =>
                                updateUsernameMutation.mutate({
                                  username: newUsername,
                                })
                              }
                              disabled={
                                updateUsernameMutation.isPending ||
                                !newUsername.trim()
                              }
                              className="px-3 py-1.5 bg-[var(--accent-color)] text-[var(--accent-color-foreground)] text-xs font-semibold rounded-full hover:opacity-90 disabled:opacity-50 transition-opacity"
                            >
                              {updateUsernameMutation.isPending
                                ? "Saving..."
                                : "Save"}
                            </button>
                            <button
                              onClick={() => {
                                setEditingUsername(false);
                                setNewUsername("");
                              }}
                              className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded-full transition-colors"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        )}
                      </SettingRow>
                      <SettingRow label="Display Name">
                        <SettingValue
                          value={accountSettings.DisplayName}
                          blur={privacyMode}
                        />
                      </SettingRow>
                      <SettingRow label="User ID">
                        <span
                          className="text-sm text-[var(--color-text-secondary)] font-mono"
                          style={
                            privacyMode ? { filter: "blur(16px)" } : undefined
                          }
                        >
                          {accountSettings.UserId}
                        </span>
                      </SettingRow>
                      <SettingRow label="Age Bracket">
                        <SettingBadge
                          enabled={accountSettings.UserAbove13}
                          label={
                            accountSettings.UserAbove13
                              ? "13+ (Teen/Adult)"
                              : "Under 13 (Child)"
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<FileText size={18} />}
                      title="Description"
                      description="Your profile bio"
                    >
                      <div className="space-y-2">
                        <textarea
                          value={
                            editingDescription ??
                            descriptionData?.description ??
                            ""
                          }
                          onChange={(e) =>
                            setEditingDescription(e.target.value)
                          }
                          placeholder="Enter your profile description..."
                          className="w-full h-20 px-3 py-2 text-sm bg-[var(--color-surface-hover)]/50 border border-[var(--color-border-strong)]/50 rounded-[var(--control-radius)] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:border-[var(--accent-color)]/50 resize-none"
                        />
                        <div className="flex items-center gap-2">
                          {editingDescription !== null &&
                            editingDescription !==
                              (descriptionData?.description ?? "") && (
                              <>
                                <button
                                  onClick={() =>
                                    updateDescription.mutate(editingDescription)
                                  }
                                  disabled={updateDescription.isPending}
                                  className="text-sm px-3 py-1.5 bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] rounded-[var(--control-radius)] hover:bg-[var(--accent-color)]/30 transition-colors disabled:opacity-50"
                                >
                                  {updateDescription.isPending
                                    ? "Saving..."
                                    : "Save"}
                                </button>
                                <button
                                  onClick={() => setEditingDescription(null)}
                                  disabled={updateDescription.isPending}
                                  className="text-sm px-3 py-1.5 bg-[var(--color-surface-hover)]/50 text-[var(--color-text-secondary)] rounded-[var(--control-radius)] hover:bg-[var(--color-surface-hover)]/70 transition-colors disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          {updateDescription.isSuccess &&
                            editingDescription === null && (
                              <span className="text-sm text-emerald-400">
                                Saved!
                              </span>
                            )}
                        </div>
                        {updateDescription.isError && (
                          <p className="text-sm text-red-400">
                            Failed to update description
                          </p>
                        )}
                      </div>
                    </SettingCard>

                    <SettingCard
                      icon={<Cake size={18} />}
                      title="Personal Info"
                      description="Your gender and birthdate"
                    >
                      <SettingRow label="Gender">
                        <CustomDropdown
                          value={String(genderData?.gender || 1)}
                          options={[
                            { value: "1", label: "Not Specified" },
                            { value: "2", label: "Male" },
                            { value: "3", label: "Female" },
                          ]}
                          onChange={(v) => updateGender.mutate(v)}
                          isLoading={updateGender.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Birthdate">
                        {birthdateData ? (
                          <span className="text-sm text-[var(--color-text-secondary)]">
                            {formatBirthdate(
                              birthdateData.birthMonth,
                              birthdateData.birthDay,
                              birthdateData.birthYear,
                            )}
                          </span>
                        ) : (
                          <span className="text-sm text-[var(--color-text-muted)]">
                            Not set
                          </span>
                        )}
                      </SettingRow>
                      <SettingRow label="Birthdate Locked">
                        <SettingBadge
                          enabled={accountSettings.IsBirthdateLocked}
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Mail size={18} />}
                      title="Contact Information"
                      description="Email and phone settings"
                    >
                      <SettingRow label="Email">
                        {!editingEmail ? (
                          <>
                            <span
                              className={`text-sm text-[var(--color-text-secondary)] ${privacyMode ? "privacy-blur" : ""}`}
                            >
                              {accountSettings.UserEmail ? (
                                accountSettings.UserEmail
                              ) : (
                                <span className="text-[var(--color-text-muted)]">
                                  Not set
                                </span>
                              )}
                            </span>
                            {accountSettings.IsUpdateEmailSectionShown && (
                              <button
                                onClick={() => setEditingEmail(true)}
                                className="text-sm px-2 py-1 bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] rounded-[var(--control-radius)] hover:bg-[var(--accent-color)]/30 transition-colors"
                              >
                                Change
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="flex items-center gap-1">
                            <div className="relative">
                              <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                <Mail
                                  size={12}
                                  className="text-[var(--color-text-muted)]"
                                />
                              </div>
                              <input
                                value={newEmail}
                                onChange={(e) => setNewEmail(e.target.value)}
                                placeholder="name@example.com"
                                className="pl-7 pr-2 py-1.5 rounded-full border border-[var(--color-border)] bg-[var(--color-surface-hover)] text-xs text-[var(--color-text-primary)] w-48 focus:outline-none focus:border-[var(--accent-color)]/60 transition-colors"
                                autoFocus
                              />
                            </div>
                            <button
                              onClick={() =>
                                updateEmailMutation.mutate({ email: newEmail })
                              }
                              disabled={
                                updateEmailMutation.isPending ||
                                !newEmail.trim()
                              }
                              className="px-3 py-1.5 bg-[var(--accent-color)] text-[var(--accent-color-foreground)] text-xs font-semibold rounded-full hover:opacity-90 disabled:opacity-50 transition-opacity"
                            >
                              {updateEmailMutation.isPending
                                ? "Saving..."
                                : "Save"}
                            </button>
                            <button
                              onClick={() => {
                                setEditingEmail(false);
                                setNewEmail("");
                              }}
                              className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded-full transition-colors"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        )}
                      </SettingRow>
                      <SettingRow label="Email Verified">
                        <div className="flex items-center gap-2">
                          <SettingBadge
                            enabled={accountSettings.IsEmailVerified}
                            label={
                              accountSettings.IsEmailVerified
                                ? "Verified"
                                : "Not Verified"
                            }
                          />
                          {!accountSettings.IsEmailVerified &&
                            accountSettings.IsEmailOnFile && (
                              <button
                                onClick={() => sendVerificationEmail.mutate()}
                                disabled={sendVerificationEmail.isPending}
                                className="text-sm px-2 py-1 bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] rounded-[var(--control-radius)] hover:bg-[var(--accent-color)]/30 transition-colors"
                              >
                                {sendVerificationEmail.isPending
                                  ? "Sending..."
                                  : "Send Email"}
                              </button>
                            )}
                        </div>
                      </SettingRow>
                      <SettingRow label="Phone Feature">
                        <SettingBadge
                          enabled={accountSettings.IsPhoneFeatureEnabled}
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Calendar size={18} />}
                      title="Account Age"
                      description="How long you've been on Roblox"
                    >
                      <SettingRow label="Account Age">
                        <SettingValue
                          value={formatDays(accountSettings.AccountAgeInDays)}
                        />
                      </SettingRow>
                      <SettingRow label="Previous Usernames">
                        <div className="flex flex-wrap gap-1 max-w-[200px] justify-end">
                          {accountSettings.PreviousUserNames.split(", ")
                            .filter(Boolean)
                            .slice(0, 3)
                            .map((name, i) => (
                              <span
                                key={i}
                                className="text-sm px-1.5 py-0.5 bg-[var(--color-surface-hover)] rounded text-[var(--color-text-secondary)]"
                              >
                                {name}
                              </span>
                            ))}
                          {!accountSettings.PreviousUserNames && (
                            <span className="text-sm text-[var(--color-text-muted)]">
                              None
                            </span>
                          )}
                        </div>
                      </SettingRow>
                      <SettingRow label="Robux for Username Change">
                        <span className="text-sm text-[var(--color-text-secondary)] font-mono">
                          {accountSettings.RobuxRemainingForUsernameChange} R$
                        </span>
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Palette size={18} />}
                      title="Preferences"
                      description="Display and theme settings"
                    >
                      <SettingRow label="Theme">
                        <CustomDropdown
                          value={userSettings.themeType?.currentValue || "Dark"}
                          options={THEME_OPTIONS}
                          onChange={(v) => updateTheme.mutate(v)}
                          isLoading={updateTheme.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Content Age Restriction">
                        <CustomDropdown
                          value={
                            userSettings.contentAgeRestriction?.currentValue ||
                            "NoRestrictions"
                          }
                          options={CONTENT_RESTRICTION_OPTIONS}
                          onChange={(v) =>
                            updateContentRestrictionMutation.mutate(
                              v as ContentRestrictionLevel,
                            )
                          }
                          isLoading={updateContentRestrictionMutation.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Display Names">
                        <SettingBadge
                          enabled={accountSettings.IsDisplayNamesEnabled}
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Share2 size={18} />}
                      title="Social Links"
                      description="Your promotion channels"
                    >
                      <SettingRow label="Facebook">
                        <span className="text-sm text-[var(--color-text-secondary)] truncate max-w-[150px]">
                          {promotionChannelsData?.facebook || "Not set"}
                        </span>
                      </SettingRow>
                      <SettingRow label="Twitter/X">
                        <span className="text-sm text-[var(--color-text-secondary)] truncate max-w-[150px]">
                          {promotionChannelsData?.twitter || "Not set"}
                        </span>
                      </SettingRow>
                      <SettingRow label="YouTube">
                        <span className="text-sm text-[var(--color-text-secondary)] truncate max-w-[150px]">
                          {promotionChannelsData?.youtube || "Not set"}
                        </span>
                      </SettingRow>
                      <SettingRow label="Twitch">
                        <span className="text-sm text-[var(--color-text-secondary)] truncate max-w-[150px]">
                          {promotionChannelsData?.twitch || "Not set"}
                        </span>
                      </SettingRow>
                      <SettingRow label="Visibility">
                        <span className="text-sm text-[var(--color-text-secondary)]">
                          {promotionChannelsData?.promotionChannelsVisibilityPrivacy
                            ?.replace(/([A-Z])/g, " $1")
                            .trim() || "Not set"}
                        </span>
                      </SettingRow>
                    </SettingCard>
                  </div>
                </div>
              )}

              {activeSection === "privacy" && (
                <div className="space-y-4 animate-panel-in">
                  <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">
                    Privacy Settings
                  </h3>
                  <p className="text-sm text-[var(--color-text-secondary)] mb-6">
                    Control who can see your information and interact with you.
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <SettingCard
                      icon={<Eye size={18} />}
                      title="Visibility"
                      description="Who can see your activity"
                    >
                      <SettingRow label="Inventory">
                        <CustomDropdown
                          value={
                            userSettings.whoCanSeeMyInventory?.currentValue ||
                            "NoOne"
                          }
                          options={PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateInventoryPrivacy.mutate(v as PrivacyLevel)
                          }
                          isLoading={updateInventoryPrivacy.isPending}
                          disabled={!accountSettings.CanHideInventory}
                        />
                      </SettingRow>
                      <SettingRow label="Online Status">
                        <CustomDropdown
                          value={
                            userSettings.whoCanSeeMyOnlineStatus
                              ?.currentValue || "Friends"
                          }
                          options={ONLINE_STATUS_PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateOnlineStatusPrivacy.mutate(
                              v as OnlineStatusPrivacy,
                            )
                          }
                          isLoading={updateOnlineStatusPrivacy.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Who can join me?">
                        <CustomDropdown
                          value={
                            userSettings.whoCanJoinMeInExperiences
                              ?.currentValue || "Friends"
                          }
                          options={PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateWhoCanJoinMeInExperiences.mutate(
                              v as PrivacyLevel,
                            )
                          }
                          isLoading={updateWhoCanJoinMeInExperiences.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Social Networks">
                        <SettingValue
                          value={
                            userSettings.whoCanSeeMySocialNetworks
                              ?.currentValue || "NoOne"
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Users size={18} />}
                      title="Social"
                      description="Friend and activity settings"
                    >
                      <SettingRow label="Phone Discoverability">
                        <CustomDropdown
                          value={
                            userSettings.phoneNumberDiscoverability
                              ?.currentValue === "Discoverable" ||
                            userSettings.phoneNumberDiscoverability
                              ?.currentValue === "AllUsers"
                              ? "AllUsers"
                              : "NoOne"
                          }
                          options={PHONE_DISCOVERABILITY_OPTIONS}
                          onChange={(v) =>
                            updatePhoneDiscovery.mutate(v as PrivacyLevel)
                          }
                          isLoading={updatePhoneDiscovery.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Friend Suggestions">
                        <SettingBadge
                          enabled={
                            userSettings.friendSuggestions?.currentValue ===
                            "Enabled"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Update Friends About Activity">
                        <SettingBadge
                          enabled={
                            userSettings.updateFriendsAboutMyActivity
                              ?.currentValue === "Yes"
                          }
                          label={
                            userSettings.updateFriendsAboutMyActivity
                              ?.currentValue === "Yes"
                              ? "Yes"
                              : "No"
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Gamepad2 size={18} />}
                      title="Experiences"
                      description="Who can join you in games"
                    >
                      <SettingRow label="Join Me">
                        <SettingValue
                          value={
                            userSettings.whoCanJoinMeInExperiences
                              ?.currentValue || "Friends"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Private Server Privacy">
                        <SettingValue
                          value={
                            userSettings.privateServerPrivacy?.currentValue ||
                            "AllUsers"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Party Invite (1:1)">
                        <SettingValue
                          value={
                            userSettings.whoCanOneOnOnePartyWithMe
                              ?.currentValue || "Friends"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Group Party">
                        <SettingValue
                          value={
                            userSettings.whoCanGroupPartyWithMe?.currentValue ||
                            "Friends"
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<ShoppingCart size={18} />}
                      title="Trading"
                      description="Trade and commerce settings"
                    >
                      <SettingRow label="Can Trade">
                        <SettingBadge enabled={accountSettings.CanTrade} />
                      </SettingRow>
                      <SettingRow label="Who Can Trade">
                        <CustomDropdown
                          value={
                            userSettings.whoCanTradeWithMe?.currentValue ||
                            "NoOne"
                          }
                          options={TRADE_PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateTradePrivacy.mutate(v as TradePrivacy)
                          }
                          isLoading={updateTradePrivacy.isPending}
                          disabled={!accountSettings.CanTrade}
                        />
                      </SettingRow>
                      <SettingRow label="Trade Quality Filter">
                        <CustomDropdown
                          value={
                            userSettings.tradeQualityFilter?.currentValue ||
                            "None"
                          }
                          options={TRADE_VALUE_OPTIONS}
                          onChange={(v) =>
                            updateTradeValue.mutate(v as TradeValue)
                          }
                          isLoading={updateTradeValue.isPending}
                          disabled={!accountSettings.CanTrade}
                        />
                      </SettingRow>
                      <SettingRow label="Purchases">
                        <SettingBadge
                          enabled={
                            userSettings.enablePurchases?.currentValue ===
                            "Enabled"
                          }
                        />
                      </SettingRow>
                    </SettingCard>
                  </div>
                </div>
              )}

              {activeSection === "communication" && (
                <div className="space-y-4 animate-panel-in">
                  <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">
                    Communication Settings
                  </h3>
                  <p className="text-sm text-[var(--color-text-secondary)] mb-6">
                    Manage chat, notifications, and messaging preferences.
                  </p>

                  <div className="flex flex-col gap-4 max-w-2xl">
                    <SettingCard
                      icon={<MessageSquare size={18} />}
                      title="Chat Settings"
                      description="In-game and app chat"
                    >
                      <SettingRow label="App Chat">
                        <CustomDropdown
                          value={
                            userSettings.whoCanChatWithMeInApp?.currentValue ||
                            "Friends"
                          }
                          options={PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateAppChatPrivacy.mutate(v as PrivacyLevel)
                          }
                          isLoading={updateAppChatPrivacy.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Game Chat">
                        <CustomDropdown
                          value={
                            userSettings.whoCanChatWithMeInExperiences
                              ?.currentValue || "AllUsers"
                          }
                          options={PRIVACY_OPTIONS}
                          onChange={(v) =>
                            updateGameChatPrivacy.mutate(v as PrivacyLevel)
                          }
                          isLoading={updateGameChatPrivacy.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Whisper Chat">
                        <SettingValue
                          value={
                            userSettings.whoCanWhisperChatWithMeInExperiences
                              ?.currentValue || "AllUsers"
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Bell size={18} />}
                      title="Notifications"
                      description="How you receive updates"
                    >
                      <SettingRow label="Group Notifications">
                        <ToggleSwitch
                          enabled={
                            userSettings.allowEnableGroupNotifications
                              ?.currentValue === "Allowed"
                          }
                          onClick={() => {
                            const cur =
                              userSettings.allowEnableGroupNotifications
                                ?.currentValue;
                            updateUserSetting.mutate({
                              key: "allowEnableGroupNotifications",
                              value:
                                cur === "Allowed" ? "NotAllowed" : "Allowed",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Email Notifications">
                        <ToggleSwitch
                          enabled={
                            userSettings.allowEnableEmailNotifications
                              ?.currentValue === "Allowed"
                          }
                          onClick={() => {
                            const cur =
                              userSettings.allowEnableEmailNotifications
                                ?.currentValue;
                            updateUserSetting.mutate({
                              key: "allowEnableEmailNotifications",
                              value:
                                cur === "Allowed" ? "NotAllowed" : "Allowed",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Push Notifications">
                        <ToggleSwitch
                          enabled={
                            userSettings.allowEnablePushNotifications
                              ?.currentValue === "Allowed"
                          }
                          onClick={() => {
                            const cur =
                              userSettings.allowEnablePushNotifications
                                ?.currentValue;
                            updateUserSetting.mutate({
                              key: "allowEnablePushNotifications",
                              value:
                                cur === "Allowed" ? "NotAllowed" : "Allowed",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Experience Notifications">
                        <ToggleSwitch
                          enabled={
                            userSettings.allowEnableExperienceNotifications
                              ?.currentValue === "Allowed"
                          }
                          onClick={() => {
                            const cur =
                              userSettings.allowEnableExperienceNotifications
                                ?.currentValue;
                            updateUserSetting.mutate({
                              key: "allowEnableExperienceNotifications",
                              value:
                                cur === "Allowed" ? "NotAllowed" : "Allowed",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                      <SettingRow label="Marketing Emails">
                        <ToggleSwitch
                          enabled={
                            userSettings.allowMarketingEmailNotifications
                              ?.currentValue === "Enabled"
                          }
                          onClick={() => {
                            const cur =
                              userSettings.allowMarketingEmailNotifications
                                ?.currentValue;
                            updateUserSetting.mutate({
                              key: "allowMarketingEmailNotifications",
                              value: cur === "Enabled" ? "Disabled" : "Enabled",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Clock size={18} />}
                      title="Do Not Disturb"
                      description="Quiet hours settings"
                    >
                      <SettingRow label="Status">
                        <ToggleSwitch
                          enabled={
                            userSettings.doNotDisturb?.currentValue ===
                            "Enabled"
                          }
                          onClick={() => {
                            const cur = userSettings.doNotDisturb?.currentValue;
                            updateUserSetting.mutate({
                              key: "doNotDisturb",
                              value: cur === "Enabled" ? "Disabled" : "Enabled",
                            });
                          }}
                          disabled={updateUserSetting.isPending}
                        />
                      </SettingRow>
                      {userSettings.doNotDisturbTimeWindow && (
                        <SettingRow label="Time Window">
                          <span className="text-sm text-[var(--color-text-secondary)]">
                            {formatTimeWindow(
                              userSettings.doNotDisturbTimeWindow.currentValue
                                .startTimeMinutes,
                              userSettings.doNotDisturbTimeWindow.currentValue
                                .endTimeMinutes,
                            )}
                          </span>
                        </SettingRow>
                      )}
                    </SettingCard>
                  </div>
                </div>
              )}

              {activeSection === "security" && (
                <div className="space-y-4 animate-panel-in">
                  <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-1">
                    Security Settings
                  </h3>
                  <p className="text-sm text-[var(--color-text-secondary)] mb-6">
                    Account security and verification status.
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <SettingCard
                      icon={<Shield size={18} />}
                      title="Two-Step Verification"
                      description="Enhanced account protection"
                    >
                      <SettingRow label="Status">
                        <SettingBadge
                          enabled={
                            accountSettings.MyAccountSecurityModel
                              .IsTwoStepEnabled
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Toggle Available">
                        <SettingBadge
                          enabled={accountSettings.IsTwoStepToggleEnabled}
                        />
                      </SettingRow>
                      <SettingRow label="2FA for Password Change">
                        <SettingBadge
                          enabled={
                            accountSettings.ChangePasswordRequiresTwoStepVerification
                          }
                        />
                      </SettingRow>
                      <SettingRow label="2FA for Email Change">
                        <SettingBadge
                          enabled={
                            accountSettings.ChangeEmailRequiresTwoStepVerification
                          }
                        />
                      </SettingRow>
                      {accountSettings.IsTwoStepToggleEnabled && (
                        <SettingRow label="Toggle 2FA">
                          <button
                            onClick={() =>
                              toggleTwoStepMutation.mutate({
                                enable:
                                  !accountSettings.MyAccountSecurityModel
                                    .IsTwoStepEnabled,
                              })
                            }
                            disabled={toggleTwoStepMutation.isPending}
                            className={cn(
                              "text-sm px-3 py-1.5 rounded-[var(--control-radius)] transition-colors disabled:opacity-50 font-medium",
                              accountSettings.MyAccountSecurityModel
                                .IsTwoStepEnabled
                                ? "bg-red-500/20 text-red-400 hover:bg-red-500/30"
                                : "bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] hover:bg-[var(--accent-color)]/30",
                            )}
                          >
                            {toggleTwoStepMutation.isPending
                              ? "Updating..."
                              : accountSettings.MyAccountSecurityModel
                                    .IsTwoStepEnabled
                                ? "Disable 2FA"
                                : "Enable 2FA"}
                          </button>
                        </SettingRow>
                      )}
                    </SettingCard>

                    <SettingCard
                      icon={<Lock size={18} />}
                      title="Account Protection"
                      description="PIN and restrictions"
                    >
                      <SettingRow label="Account PIN">
                        <div className="flex items-center gap-2">
                          <SettingBadge
                            enabled={accountSettings.IsAccountPinEnabled}
                            label={
                              accountSettings.IsAccountPinEnabled
                                ? "Set"
                                : "Not Set"
                            }
                          />
                          <button
                            onClick={() =>
                              setPinChallenge({
                                action: accountSettings.IsAccountPinEnabled
                                  ? "unlock"
                                  : "lock",
                              })
                            }
                            className={cn(
                              "text-xs px-2 py-1 rounded-[var(--control-radius)] font-medium transition-colors",
                              accountSettings.IsAccountPinEnabled
                                ? "bg-red-500/10 text-red-400 hover:bg-red-500/20"
                                : "bg-[var(--accent-color)]/20 text-[var(--accent-color-text)] hover:bg-[var(--accent-color)]/30",
                            )}
                          >
                            {accountSettings.IsAccountPinEnabled
                              ? "Unlock PIN"
                              : "Lock PIN"}
                          </button>
                        </div>
                      </SettingRow>
                      <SettingRow label="Account Restrictions">
                        <SettingBadge
                          enabled={
                            accountSettings.IsAccountRestrictionsFeatureEnabled
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Parental Spend Controls">
                        <SettingBadge
                          enabled={
                            accountSettings.IsParentalSpendControlsEnabled
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Super Safe Privacy Mode">
                        <ToggleSwitch
                          enabled={accountSettings.UseSuperSafePrivacyMode}
                          onClick={() =>
                            updateSuperSafePrivacyModeMutation.mutate(
                              !accountSettings.UseSuperSafePrivacyMode,
                            )
                          }
                          disabled={
                            updateSuperSafePrivacyModeMutation.isPending
                          }
                        />
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Globe size={18} />}
                      title="Session Information"
                      description="Current session details"
                    >
                      <SettingRow label="IP Address">
                        <span
                          className={`text-sm text-[var(--color-text-secondary)] font-mono ${privacyMode ? "privacy-blur" : ""}`}
                        >
                          {accountSettings.ClientIpAddress}
                        </span>
                      </SettingRow>
                      <SettingRow label="Valid Password">
                        <SettingBadge
                          enabled={accountSettings.HasValidPasswordSet}
                        />
                      </SettingRow>
                      <SettingRow label="Bound Auth Token">
                        <SettingBadge
                          enabled={
                            userSettings.boundAuthTokenValidation
                              ?.currentValue === "Enabled"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Sign Out All Sessions">
                        <button
                          onClick={() => manageSessionsMutation.mutate()}
                          title="Open Roblox Security to review and sign out sessions"
                          disabled={manageSessionsMutation.isPending}
                          className="text-sm px-3 py-1.5 bg-red-500/10 text-red-400 hover:bg-red-500/20 rounded-[var(--control-radius)] transition-colors disabled:opacity-50 font-medium"
                        >
                          {manageSessionsMutation.isPending
                            ? "Opening..."
                            : "Sign Out"}
                        </button>
                      </SettingRow>
                    </SettingCard>

                    <SettingCard
                      icon={<Settings2 size={18} />}
                      title="Permissions"
                      description="Third-party and data settings"
                    >
                      <SettingRow label="Third-Party Apps">
                        <SettingBadge
                          enabled={
                            userSettings.allowThirdPartyAppPermissions
                              ?.currentValue === "Enabled"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Voice Data Usage">
                        <SettingBadge
                          enabled={
                            userSettings.allowVoiceDataUsage?.currentValue ===
                            "Enabled"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Facial Age Estimation">
                        <SettingBadge
                          enabled={
                            userSettings.allowFacialAgeEstimation
                              ?.currentValue === "Enabled"
                          }
                        />
                      </SettingRow>
                      <SettingRow label="Fast Track">
                        <SettingBadge
                          enabled={accountSettings.IsFastTrackAccessible}
                        />
                      </SettingRow>
                    </SettingCard>
                  </div>
                </div>
              )}

              {activeSection === "standing" && (
                <div className="space-y-4 animate-panel-in">
                  <div className="flex items-center gap-2 mb-2">
                    <Activity
                      size={20}
                      className="text-[var(--accent-color-text)]"
                    />
                    <h2 className="text-xl font-bold text-[var(--color-text-primary)]">
                      Account Standing
                    </h2>
                  </div>

                  {standingLoading ? (
                    <div className="flex justify-center p-8">
                      <div className="w-8 h-8 rounded-full border-2 border-[var(--accent-color)] border-t-transparent animate-spin" />
                    </div>
                  ) : accountStandingData ? (
                    <div className="space-y-4">
                      <SettingCard
                        icon={<Activity size={18} />}
                        title="Moderation Status"
                      >
                        <SettingRow label="Status">
                          <div className="flex items-center gap-2">
                            {accountStandingData.statusInfo?.status ===
                            "all_good" ? (
                              <CheckCircle
                                size={16}
                                className="text-green-500"
                              />
                            ) : accountStandingData.statusInfo?.status ===
                              "critical" ? (
                              <AlertTriangle
                                size={16}
                                className="text-red-500"
                              />
                            ) : (
                              <AlertTriangle
                                size={16}
                                className="text-yellow-500"
                              />
                            )}
                            <span
                              className={cn(
                                "text-sm font-medium",
                                accountStandingData.statusInfo?.status ===
                                  "critical"
                                  ? "text-red-500"
                                  : "text-[var(--color-text-primary)]",
                              )}
                            >
                              {accountStandingData.statusInfo?.status ||
                                "Unknown"}
                            </span>
                          </div>
                        </SettingRow>
                        {accountStandingData.statusInfo?.statusDescription && (
                          <SettingRow label="Description">
                            <span className="text-sm font-medium text-[var(--color-text-secondary)]">
                              {accountStandingData.statusInfo.statusDescription}
                            </span>
                          </SettingRow>
                        )}
                        {accountStandingData.worstPlatformIntervention && (
                          <SettingRow label="Platform Intervention">
                            <span className="text-sm font-medium text-[var(--color-text-secondary)]">
                              {JSON.stringify(
                                accountStandingData.worstPlatformIntervention,
                              )}
                            </span>
                          </SettingRow>
                        )}
                      </SettingCard>
                    </div>
                  ) : (
                    <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-lg text-red-500 text-sm flex items-center justify-center">
                      Failed to load account standing data.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {twoFaChallenge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-fade-in">
          <div className="bg-[var(--color-surface)]/90 backdrop-blur-xl border border-[var(--color-border-strong)] rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4 animate-pop-in">
            <div className="flex flex-col items-center text-center mb-6">
              <div className="w-12 h-12 rounded-full bg-[var(--accent-color)]/15 flex items-center justify-center mb-3 shadow-[0_0_20px_rgba(var(--accent-color-rgb),0.15)]">
                <KeyRound
                  size={24}
                  className="text-[var(--accent-color-text)]"
                />
              </div>
              <h3 className="text-xl font-bold text-[var(--color-text-primary)]">
                Verification Required
              </h3>
              <p className="text-sm text-[var(--color-text-muted)] mt-1">
                Roblox requires a 6-digit{" "}
                {twoFaChallenge.type === "twostepverification"
                  ? "authenticator"
                  : "email"}{" "}
                code to continue.
              </p>
            </div>

            <div className="flex justify-center gap-2 mb-6">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <input
                  key={index}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={twoFaCode[index] || ""}
                  onChange={(e) => {
                    const char = e.target.value.replace(/\D/g, "");
                    const newCode = twoFaCode.split("");
                    newCode[index] = char;
                    const finalCode = newCode.join("").slice(0, 6);
                    setTwoFaCode(finalCode);
                    if (char && index < 5) {
                      const nextInput = document.getElementById(
                        `twofa-${index + 1}`,
                      );
                      if (nextInput) nextInput.focus();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Backspace" &&
                      !twoFaCode[index] &&
                      index > 0
                    ) {
                      const prevInput = document.getElementById(
                        `twofa-${index - 1}`,
                      );
                      if (prevInput) prevInput.focus();
                    } else if (e.key === "Enter" && twoFaCode.length >= 6) {
                      verifyChallengeMutation.mutate({
                        id: twoFaChallenge.id,
                        type: twoFaChallenge.type,
                        metadata: twoFaChallenge.metadata,
                        code: twoFaCode,
                      });
                    }
                  }}
                  id={`twofa-${index}`}
                  className="w-10 h-12 text-center text-xl font-bold rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--accent-color)]/60 focus:bg-[var(--color-surface)] transition-all shadow-inner"
                />
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setTwoFaChallenge(null);
                  setTwoFaCode("");
                }}
                className="flex-1 py-2.5 rounded-xl border border-[var(--color-border)] text-sm font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  verifyChallengeMutation.mutate({
                    id: twoFaChallenge.id,
                    type: twoFaChallenge.type,
                    metadata: twoFaChallenge.metadata,
                    code: twoFaCode,
                  })
                }
                disabled={
                  verifyChallengeMutation.isPending || twoFaCode.length < 6
                }
                className="flex-1 py-2.5 rounded-xl bg-[var(--accent-color)] text-[var(--accent-color-foreground)] text-sm font-bold hover:brightness-110 disabled:opacity-50 transition-all shadow-[0_0_15px_rgba(var(--accent-color-rgb),0.2)]"
              >
                {verifyChallengeMutation.isPending ? "Verifying..." : "Verify"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pinChallenge && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-md animate-fade-in">
          <div className="bg-[var(--color-surface)]/90 backdrop-blur-xl border border-[var(--color-border-strong)] rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4 animate-pop-in">
            <div className="flex flex-col items-center text-center mb-6">
              <div className="w-12 h-12 rounded-full bg-[var(--accent-color)]/15 flex items-center justify-center mb-3 shadow-[0_0_20px_rgba(var(--accent-color-rgb),0.15)]">
                <Lock size={24} className="text-[var(--accent-color-text)]" />
              </div>
              <h3 className="text-xl font-bold text-[var(--color-text-primary)]">
                Account PIN
              </h3>
              <p className="text-sm text-[var(--color-text-muted)] mt-1">
                Enter your 4-digit Account PIN to{" "}
                {pinChallenge.action === "lock" ? "lock" : "unlock"} this
                setting.
              </p>
            </div>

            <div className="flex justify-center gap-3 mb-6">
              {[0, 1, 2, 3].map((index) => (
                <input
                  key={index}
                  type="password"
                  inputMode="numeric"
                  maxLength={1}
                  value={pinCode[index] || ""}
                  onChange={(e) => {
                    const char = e.target.value.replace(/\D/g, "");
                    const newCode = pinCode.split("");
                    newCode[index] = char;
                    const finalCode = newCode.join("").slice(0, 4);
                    setPinCode(finalCode);
                    if (char && index < 3) {
                      const nextInput = document.getElementById(
                        `pin-${index + 1}`,
                      );
                      if (nextInput) nextInput.focus();
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Backspace" && !pinCode[index] && index > 0) {
                      const prevInput = document.getElementById(
                        `pin-${index - 1}`,
                      );
                      if (prevInput) prevInput.focus();
                    }
                  }}
                  id={`pin-${index}`}
                  className="w-12 h-14 text-center text-2xl font-bold rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] focus:outline-none focus:border-[var(--accent-color)]/60 focus:bg-[var(--color-surface)] transition-all shadow-inner"
                />
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setPinChallenge(null);
                  setPinCode("");
                }}
                className="flex-1 py-2.5 rounded-xl border border-[var(--color-border)] text-sm font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setPinEnabledMutation.mutate({
                    action: pinChallenge.action,
                    pin: pinCode,
                  });
                }}
                disabled={pinCode.length < 4 || setPinEnabledMutation.isPending}
                className="flex-1 py-2.5 rounded-xl bg-[var(--accent-color)] text-[var(--accent-color-foreground)] text-sm font-bold hover:brightness-110 disabled:opacity-50 transition-all shadow-[0_0_15px_rgba(var(--accent-color-rgb),0.2)]"
              >
                {setPinEnabledMutation.isPending ? "Saving..." : "Continue"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default AccountSettingsTab;
