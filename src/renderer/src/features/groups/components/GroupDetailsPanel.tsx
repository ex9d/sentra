import { api } from "@renderer/api";
import { Button } from "@renderer/components/UI/buttons/Button";
import AlertDialog from "@renderer/components/UI/dialogs/AlertDialog";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@renderer/components/UI/display/Avatar";
import { Card } from "@renderer/components/UI/display/Card";
import { CatalogItemCard } from "@renderer/components/UI/display/CatalogItemCard";
import { EmptyState } from "@renderer/components/UI/feedback/EmptyState";
import { ErrorMessage } from "@renderer/components/UI/feedback/ErrorMessage";
import VerifiedIcon from "@renderer/components/UI/icons/VerifiedIcon";
import { Input } from "@renderer/components/UI/inputs/Input";
import CustomDropdown from "@renderer/components/UI/menus/CustomDropdown";
import { Tabs } from "@renderer/components/UI/navigation/Tabs";
import { useNotification } from "@renderer/features/system/stores/useSnackbarStore";
import { useHorizontalScroll } from "@renderer/hooks/useHorizontalScroll";
import { Account } from "@renderer/types";
import { formatRelativeDate } from "@renderer/utils/dateUtils";
import { formatNumber } from "@renderer/utils/numberUtils";
import type {
  GroupMember,
  GroupRoleMember,
  GroupStoreResponse,
  GroupWallPost,
} from "@shared/ipc-schemas/games";
import { queryKeys } from "@shared/queryKeys";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Gamepad2,
  Info,
  Link as LinkIcon,
  LogOut,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  TrendingUp,
  Twitter,
  Users,
  X,
  Youtube,
} from "lucide-react";
import type { ChangeEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useBatchUserAvatars,
  useGroupDetails,
  useGroupGames,
  useGroupMembers,
  useGroupRoles,
  useGroupSocialLinks,
  useGroupStore,
  useGroupWallPosts,
  useLeaveGroup,
  type GroupGame,
  type GroupRole,
  type GroupSocialLink,
} from "../api/useGroups";
const SocialIcon = ({ type }: { type: string }) => {
  const iconProps = { size: 16 };
  switch (type.toLowerCase()) {
    case "twitter":
      return <Twitter {...iconProps} />;
    case "discord":
      return <MessageCircle {...iconProps} />;
    case "youtube":
      return <Youtube {...iconProps} />;
    default:
      return <LinkIcon {...iconProps} />;
  }
};
interface GameCardProps {
  game: GroupGame;
}
const GameCard = ({ game }: GameCardProps) => {
  const handleOpenGame = () => {
    if (game.rootPlace?.id) {
      window.open(
        `https://www.roblox.com/games/${game.rootPlace.id}`,
        "_blank",
      );
    }
  };
  return (
    <Card
      className="flex items-center gap-3 p-3 bg-[var(--color-surface)]/50 border-[var(--color-border)] hover:border-[var(--color-border-strong)] transition-all cursor-pointer group"
      onClick={handleOpenGame}
    >
      <div className="w-16 h-16 rounded-lg overflow-hidden bg-[var(--color-surface-hover)] shrink-0">
        {game.thumbnailUrl ? (
          <img
            loading="lazy"
            decoding="async"
            src={game.thumbnailUrl}
            alt={game.name}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[var(--color-text-muted)]">
            <Gamepad2 size={24} />
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <h4 className="font-medium text-[var(--color-text-primary)] truncate text-sm group-hover:text-[var(--accent-color-text)] transition-colors">
          {game.name}
        </h4>
        {game.placeVisits !== undefined && (
          <div className="flex items-center gap-1 text-xs text-[var(--color-text-muted)] mt-0.5">
            <TrendingUp size={12} />
            <span>{formatNumber(game.placeVisits)} visits</span>
          </div>
        )}
      </div>
      <ExternalLink
        size={16}
        className="text-[var(--color-text-muted)] group-hover:text-[var(--color-text-secondary)] transition-colors shrink-0"
      />
    </Card>
  );
};
const MemberAvatar = ({
  member,
  thumbnail = "",
  index = 0,
  onClick,
}: {
  member: GroupMember | GroupRoleMember;
  thumbnail?: string;
  index?: number;
  onClick?: () => void;
}) => {
  const username = "user" in member ? member.user.username : member.username;
  const displayName =
    "user" in member ? member.user.displayName : member.displayName;
  const hasVerifiedBadge =
    "user" in member ? member.user.hasVerifiedBadge : member.hasVerifiedBadge;
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
      className="group w-28 flex flex-col items-center gap-2 cursor-pointer shrink-0"
      onClick={onClick}
    >
      <div className="relative w-24 h-24 rounded-full bg-[var(--color-surface-hover)] shadow-md ring-2 ring-transparent group-hover:ring-neutral-700 transition-all overflow-hidden">
        {thumbnail && (
          <img
            loading="lazy"
            decoding="async"
            src={thumbnail}
            alt={displayName}
            className="w-full h-full object-cover rounded-full group-hover:scale-105 transition-transform duration-300"
          />
        )}
      </div>
      <div className="text-center w-full">
        <div
          className={`text-sm font-bold truncate flex items-center justify-center gap-1 ${hasVerifiedBadge ? "text-[#3385ff]" : "text-[var(--color-text-primary)]"}`}
        >
          <span className="truncate">{displayName}</span>
          {hasVerifiedBadge && (
            <VerifiedIcon width={12} height={12} className="shrink-0" />
          )}
        </div>
        <div className="text-xs font-medium text-[var(--color-text-muted)] truncate mt-0.5">
          @{username}
        </div>
      </div>
    </motion.div>
  );
};
interface MembersSectionProps {
  members: (GroupMember | GroupRoleMember)[];
  membersLoading: boolean;
  sortedRoles: GroupRole[];
  selectedRoleId: string | null;
  setSelectedRoleId: (value: string | null) => void;
  memberThumbnails: Record<number, string>;
  onViewProfile?: (userId: number) => void;
}
const MembersSection = ({
  members,
  membersLoading,
  sortedRoles,
  selectedRoleId,
  setSelectedRoleId,
  memberThumbnails,
  onViewProfile,
}: MembersSectionProps) => {
  const { scrollRef, canScrollLeft, canScrollRight, scroll } =
    useHorizontalScroll([members]);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-lg font-bold text-[var(--color-text-primary)]">
          Members
        </h3>
        <CustomDropdown
          options={[
            { value: "all", label: "All Members" },
            ...sortedRoles.map((role) => ({
              value: role.id.toString(),
              label: role.name,
              subLabel: role.memberCount
                ? formatNumber(role.memberCount)
                : undefined,
            })),
          ]}
          value={selectedRoleId || "all"}
          onChange={(val: string) =>
            setSelectedRoleId(val === "all" ? null : val)
          }
          placeholder="Filter by Role"
          className="w-48"
        />
      </div>

      <div className="relative flex items-center">
        <AnimatePresence>
          {canScrollLeft && (
            <motion.button
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ duration: 0.15 }}
              onClick={() => scroll("left")}
              className="absolute -left-3 z-20 w-10 h-10 flex items-center justify-center bg-[var(--color-surface-hover)] hover:bg-[var(--color-surface-hover)] rounded-full shadow-lg transition-colors border border-[var(--color-border-strong)]"
              aria-label="Scroll left"
            >
              <ChevronLeft
                size={24}
                className="text-[var(--color-text-primary)]"
              />
            </motion.button>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {canScrollRight && (
            <motion.button
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ duration: 0.15 }}
              onClick={() => scroll("right")}
              className="absolute -right-3 z-20 w-10 h-10 flex items-center justify-center bg-[var(--color-surface-hover)] hover:bg-[var(--color-surface-hover)] rounded-full shadow-lg transition-colors border border-[var(--color-border-strong)]"
              aria-label="Scroll right"
            >
              <ChevronRight
                size={24}
                className="text-[var(--color-text-primary)]"
              />
            </motion.button>
          )}
        </AnimatePresence>

        <div
          ref={scrollRef}
          className="overflow-x-auto pt-2 pb-4 scrollbar-hide"
        >
          <div className="flex gap-4">
            {membersLoading ? (
              [1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="w-28 space-y-2 flex flex-col items-center shrink-0"
                >
                  <div className="w-24 h-24 rounded-full bg-[var(--color-surface-hover)] animate-pulse" />
                  <div className="h-4 w-16 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                  <div className="h-3 w-12 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                </div>
              ))
            ) : members.length > 0 ? (
              members.map((member, i) => {
                const memberId =
                  "user" in member ? member.user.userId : member.userId;
                return (
                  <MemberAvatar
                    key={`${memberId}-${i}`}
                    member={member}
                    thumbnail={memberThumbnails[memberId] || ""}
                    index={i}
                    onClick={
                      memberId ? () => onViewProfile?.(memberId) : undefined
                    }
                  />
                );
              })
            ) : (
              <div className="text-[var(--color-text-muted)] text-sm py-4">
                No members found.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
const WallPost = ({
  post,
  thumbnail = "",
  onViewProfile,
}: {
  post: GroupWallPost;
  thumbnail?: string;
  onViewProfile?: (userId: number) => void;
}) => {
  if (!post.poster) return null;
  const handlePosterClick = () => {
    if (post.poster?.user?.userId && onViewProfile) {
      onViewProfile(post.poster.user.userId);
    }
  };
  return (
    <div className="flex gap-4 p-4 bg-[var(--color-surface)]/30 rounded-xl border border-[var(--color-border)]/50">
      <Avatar
        className="w-10 h-10 rounded-full border border-[var(--color-border-strong)] shrink-0 cursor-pointer hover:ring-2 hover:ring-neutral-600 transition-all"
        onClick={handlePosterClick}
      >
        <AvatarImage src={thumbnail} alt={post.poster.user.username} />
        <AvatarFallback>
          {post.poster.user.username.slice(0, 2).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <span
              className={`font-semibold text-sm inline-flex items-center gap-1 cursor-pointer hover:underline ${post.poster.user.hasVerifiedBadge ? "text-[#3385ff]" : "text-[var(--color-text-primary)]"}`}
              onClick={handlePosterClick}
            >
              {post.poster.user.displayName}
              {post.poster.user.hasVerifiedBadge && (
                <VerifiedIcon width={12} height={12} className="shrink-0" />
              )}
            </span>
            <span
              className="text-xs text-[var(--color-text-muted)] cursor-pointer hover:text-[var(--color-text-secondary)]"
              onClick={handlePosterClick}
            >
              @{post.poster.user.username}
            </span>
            {post.poster.role && (
              <span className="text-3xs px-1.5 py-0.5 rounded bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)] border border-[var(--color-border-strong)]">
                {post.poster.role.name}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--color-text-muted)]">
              {formatRelativeDate(post.created)}
            </span>
            <button className="text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] transition-colors">
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>
        <p className="text-sm text-[var(--color-text-secondary)] whitespace-pre-wrap leading-relaxed">
          {post.body}
        </p>
      </div>
    </div>
  );
};
export interface GroupDetailsPanelProps {
  groupId: number | null;
  selectedAccount: Account | null;
  pendingAccounts?: Account[];
  isPending?: boolean;
  userRole?: {
    name: string;
    rank: number;
  };
  onViewProfile?: (userId: number) => void;
  onStoreItemSelect?: (item: {
    id: number;
    name: string;
    imageUrl?: string;
  }) => void;
  emptyStateMessage?: string;
  showActions?: boolean;
  tabLayoutId?: string;
}
export const GroupDetailsPanel = ({
  groupId,
  selectedAccount,
  pendingAccounts,
  isPending,
  userRole,
  onViewProfile,
  onStoreItemSelect,
  emptyStateMessage = "Select a group",
  showActions = true,
  tabLayoutId = "groupDetailsTabIndicator",
}: GroupDetailsPanelProps) => {
  const { showNotification } = useNotification();
  const queryClient = useQueryClient();
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [activeDetailsTab, setActiveDetailsTab] = useState<"about" | "store">(
    "about",
  );
  const [storeSearchQuery, setStoreSearchQuery] = useState("");
  const [debouncedStoreSearch, setDebouncedStoreSearch] = useState("");
  const [leaveGroupConfirmOpen, setLeaveGroupConfirmOpen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedStoreSearch(storeSearchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [storeSearchQuery]);
  const fetchedStoreIdsRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    setSelectedRoleId(null);
    setActiveDetailsTab("about");
    setStoreSearchQuery("");
    setDebouncedStoreSearch("");
    setStoreThumbnails({});
    fetchedStoreIdsRef.current.clear();
  }, [groupId]);
  const {
    data: details,
    isLoading: detailsLoading,
    error: detailsError,
  } = useGroupDetails(groupId, selectedAccount?.cookie);
  const { data: rolesData } = useGroupRoles(groupId);
  const { data: games = [] } = useGroupGames(groupId);
  const { data: socialLinks = [] } = useGroupSocialLinks(
    selectedAccount,
    groupId,
  );
  const {
    data: wallPostsData,
    isLoading: wallLoading,
    error: wallError,
  } = useGroupWallPosts(groupId);
  const { data: membersData, isLoading: membersLoading } = useGroupMembers(
    groupId,
    selectedRoleId ? parseInt(selectedRoleId, 10) : undefined,
  );
  const {
    data: storeData,
    isLoading: storeLoading,
    fetchNextPage: fetchNextStorePage,
    hasNextPage: hasNextStorePage,
    isFetchingNextPage: isFetchingNextStorePage,
  } = useGroupStore(
    activeDetailsTab === "store" ? groupId : null,
    debouncedStoreSearch || undefined,
    selectedAccount?.cookie,
  );
  const storeItems = useMemo(() => {
    if (!storeData?.pages) return [];
    return storeData.pages.flatMap((page: GroupStoreResponse) => page.data);
  }, [storeData]);
  const [storeThumbnails, setStoreThumbnails] = useState<
    Record<number, string>
  >({});
  useEffect(() => {
    if (storeItems.length === 0) return;
    const itemsToFetch = storeItems.filter(
      (item: GroupStoreResponse["data"][0]) =>
        !fetchedStoreIdsRef.current.has(item.id),
    );
    if (itemsToFetch.length === 0) return;
    itemsToFetch.forEach((item) => fetchedStoreIdsRef.current.add(item.id));
    api
      .getCatalogThumbnails(
        itemsToFetch.map((item: GroupStoreResponse["data"][0]) => ({
          id: item.id,
          itemType: item.itemType,
        })),
      )
      .then((thumbnails: Record<string, string>) => {
        setStoreThumbnails((prev) => ({
          ...prev,
          ...Object.fromEntries(
            Object.entries(thumbnails).map(([k, v]) => [parseInt(k, 10), v]),
          ),
        }));
      })
      .catch(() => {});
  }, [storeItems]);
  const leaveGroupMutation = useLeaveGroup(selectedAccount);
  const [isCancelling, setIsCancelling] = useState(false);
  const [thumbnailUrl, setThumbnailUrl] = useState<string>("");
  useEffect(() => {
    if (!groupId) return;
    let cancelled = false;
    api
      .getGroupThumbnails([groupId])
      .then((thumbnails: Record<number, string>) => {
        if (!cancelled) setThumbnailUrl(thumbnails[groupId] || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [groupId]);
  const roles = rolesData?.roles || [];
  const sortedRoles = [...roles].sort((a, b) => b.rank - a.rank);
  const wallPosts = useMemo(
    () => wallPostsData?.data ?? [],
    [wallPostsData?.data],
  );
  const members = useMemo(() => membersData?.data ?? [], [membersData?.data]);
  const memberUserIds = useMemo(() => {
    return members
      .map((member: GroupMember | GroupRoleMember) =>
        "user" in member ? member.user.userId : member.userId,
      )
      .filter((id): id is number => !!id);
  }, [members]);
  const wallPostUserIds = useMemo(() => {
    const posterIds = wallPosts
      .map((post: GroupWallPost) => post.poster?.user?.userId)
      .filter((id): id is number => !!id);
    return [...new Set(posterIds)];
  }, [wallPosts]);
  const shoutUserId = details?.shout?.poster?.userId;
  const ownerUserId = details?.owner?.userId;
  const shoutPosterUserId = details?.shout?.poster?.userId;
  const { data: memberThumbnails = {} } = useBatchUserAvatars(memberUserIds);
  const { data: wallPostThumbnails = {} } =
    useBatchUserAvatars(wallPostUserIds);
  const { data: shoutThumbnailData = {} } = useBatchUserAvatars(
    shoutUserId ? [shoutUserId] : [],
  );
  const shoutThumbnail = shoutUserId
    ? shoutThumbnailData[shoutUserId] || ""
    : "";
  const handleCancelRequest = async () => {
    if (!groupId) return;
    const accountsToCancel: Account[] = pendingAccounts?.length
      ? pendingAccounts
      : selectedAccount
        ? [selectedAccount]
        : [];
    if (accountsToCancel.length === 0) {
      showNotification("No account available to cancel request", "error");
      return;
    }
    try {
      setIsCancelling(true);
      await Promise.all(
        accountsToCancel
          .filter(
            (
              acc,
            ): acc is Account & {
              cookie: string;
            } => !!acc.cookie,
          )
          .map((acc) => api.cancelPendingGroupRequest(acc.cookie, groupId)),
      );
      accountsToCancel.forEach((acc) => {
        queryClient.invalidateQueries({
          queryKey: queryKeys.groups.pending(acc.id),
        });
        if (acc.userId) {
          queryClient.invalidateQueries({
            queryKey: queryKeys.groups.userGroups(parseInt(acc.userId)),
          });
        }
      });
      showNotification("Cancelled group join request", "success");
    } catch (_error) {
      showNotification("Failed to cancel request", "error");
    } finally {
      setIsCancelling(false);
    }
  };
  const handleLeaveGroup = () => {
    setLeaveGroupConfirmOpen(true);
  };
  return (
    <>
      <AlertDialog
        isOpen={leaveGroupConfirmOpen}
        onClose={() => setLeaveGroupConfirmOpen(false)}
        title="Leave Group"
        message="Are you sure you want to leave this group? You may need an invitation to rejoin."
        type="confirm"
        confirmText="Leave"
        cancelText="Cancel"
        onConfirm={async () => {
          if (!groupId) return;
          try {
            await leaveGroupMutation.mutateAsync(groupId);
            showNotification("Left group successfully", "success");
          } catch (_error) {
            showNotification("Failed to leave group", "error");
          }
        }}
        isDangerous
      />
      <div className="flex-1 overflow-y-auto scrollbar-thin relative">
        <AnimatePresence mode="wait">
          {!groupId ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex-1 flex items-center justify-center h-full"
            >
              <EmptyState
                icon={Users}
                title={emptyStateMessage}
                description="Choose a group from the sidebar to view its details"
                variant="minimal"
              />
            </motion.div>
          ) : detailsLoading ? (
            <motion.div
              key="loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="p-8 space-y-8 max-w-5xl mx-auto w-full"
            >
              <div className="flex items-start gap-4">
                <div className="w-32 h-32 rounded-2xl bg-[var(--color-surface-hover)] animate-pulse" />
                <div className="flex-1 space-y-3 pt-2">
                  <div className="h-8 w-64 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                  <div className="h-4 w-48 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                  <div className="flex gap-2 pt-2">
                    <div className="h-8 w-24 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                    <div className="h-8 w-24 bg-[var(--color-surface-hover)] rounded animate-pulse" />
                  </div>
                </div>
              </div>
              <div className="h-12 bg-[var(--color-surface-hover)] rounded-lg animate-pulse" />
              <div className="space-y-4">
                <div className="h-32 bg-[var(--color-surface-hover)] rounded-xl animate-pulse" />
                <div className="h-48 bg-[var(--color-surface-hover)] rounded-xl animate-pulse" />
              </div>
            </motion.div>
          ) : detailsError || !details ? (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex-1 flex items-center justify-center p-6 h-full"
            >
              <ErrorMessage
                message="Failed to load group details"
                onRetry={() =>
                  queryClient.invalidateQueries({
                    queryKey: queryKeys.groups.details(groupId),
                  })
                }
              />
            </motion.div>
          ) : (
            <motion.div
              key={groupId}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.2 }}
              className="p-8 space-y-8 max-w-5xl mx-auto"
            >
              <div className="relative">
                <div className="flex flex-col md:flex-row gap-6 items-start">
                  <Avatar className="w-32 h-32 rounded-2xl border-4 border-[var(--color-border)] shadow-xl shrink-0 bg-[var(--color-surface-hover)]">
                    <AvatarImage src={thumbnailUrl} alt={details.name} />
                    <AvatarFallback className="rounded-2xl bg-[var(--color-surface-hover)] text-[var(--color-text-secondary)] text-3xl">
                      {details.name.slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>

                  <div className="flex-1 min-w-0 space-y-4">
                    <div>
                      <div className="flex items-center gap-3 flex-wrap mb-1">
                        <h2 className="text-3xl font-bold text-[var(--color-text-primary)] tracking-tight">
                          {details.name}
                        </h2>
                        {details.hasVerifiedBadge && (
                          <VerifiedIcon width={24} height={24} />
                        )}
                        {showActions && (
                          <div className="flex items-center gap-2 ml-auto">
                            {isPending ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="gap-2 text-yellow-400 border-yellow-500/30 hover:bg-yellow-500/10"
                                onClick={handleCancelRequest}
                                disabled={isCancelling}
                              >
                                <X size={14} />
                                <span className="hidden sm:inline">
                                  {isCancelling
                                    ? "Cancelling..."
                                    : "Cancel Request"}
                                </span>
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="gap-2 text-red-400 border-red-500/30 hover:bg-red-500/10"
                                onClick={handleLeaveGroup}
                                disabled={leaveGroupMutation.isPending}
                              >
                                <LogOut size={14} />
                                <span className="hidden sm:inline">
                                  {leaveGroupMutation.isPending
                                    ? "Leaving..."
                                    : "Leave Group"}
                                </span>
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      {details.owner && (
                        <p className="text-sm text-[var(--color-text-secondary)] flex items-center gap-1">
                          By{" "}
                          <span
                            className={`font-medium hover:underline cursor-pointer inline-flex items-center gap-1 ${details.owner.hasVerifiedBadge ? "text-[#3385ff]" : "text-[var(--color-text-primary)]"}`}
                            onClick={
                              ownerUserId
                                ? () => onViewProfile?.(ownerUserId)
                                : undefined
                            }
                          >
                            {details.owner.displayName ||
                              details.owner.username}
                            {details.owner.hasVerifiedBadge && (
                              <VerifiedIcon
                                width={14}
                                height={14}
                                className="shrink-0"
                              />
                            )}
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-4 text-sm">
                      <div className="px-3 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center gap-2">
                        <Users
                          size={14}
                          className="text-[var(--color-text-secondary)]"
                        />
                        <span className="font-medium text-[var(--color-text-primary)]">
                          {details.memberCount
                            ? formatNumber(details.memberCount)
                            : "0"}
                        </span>
                        <span className="text-[var(--color-text-muted)]">
                          Members
                        </span>
                      </div>

                      {userRole && !isPending && (
                        <div className="px-3 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center gap-2">
                          <Shield
                            size={14}
                            className="text-[var(--color-text-secondary)]"
                          />
                          <span className="text-[var(--color-text-muted)]">
                            Rank:
                          </span>
                          <span className="font-medium text-[var(--color-text-primary)]">
                            {userRole.name}
                          </span>
                        </div>
                      )}

                      {isPending && (
                        <div className="px-3 py-1.5 rounded-lg bg-yellow-500/10 border border-yellow-500/20 flex items-center gap-2 text-yellow-500">
                          <Clock size={14} />
                          <span className="font-medium">Pending Approval</span>
                        </div>
                      )}
                    </div>

                    {details.description && (
                      <p className="text-sm text-[var(--color-text-secondary)] leading-relaxed max-w-3xl line-clamp-3">
                        {details.description}
                      </p>
                    )}

                    {socialLinks.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {socialLinks.map((link: GroupSocialLink) => (
                          <a
                            key={link.id}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--color-surface)] border border-[var(--color-border)] hover:bg-[var(--color-surface-hover)] text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors"
                          >
                            <SocialIcon type={link.type} />
                            <span>{link.title}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <Tabs
                tabs={[
                  { id: "about", label: "About", icon: Info },
                  { id: "store", label: "Store", icon: ShoppingBag },
                ]}
                activeTab={activeDetailsTab}
                onTabChange={(id: string) =>
                  setActiveDetailsTab(id as "about" | "store")
                }
                layoutId={tabLayoutId}
                className="mb-6"
              />

              {activeDetailsTab === "about" ? (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-8"
                >
                  {details.shout &&
                    details.shout.body &&
                    details.shout.body.trim() && (
                      <div className="space-y-2">
                        <h3 className="text-lg font-bold text-[var(--color-text-primary)]">
                          Shout
                        </h3>
                        <Card className="p-5 bg-[var(--color-surface)]/50 border-[var(--color-border)] relative overflow-hidden">
                          <div className="flex gap-4">
                            <Avatar
                              className="w-12 h-12 rounded-full border border-[var(--color-border-strong)] shrink-0 cursor-pointer hover:ring-2 hover:ring-neutral-600 transition-all"
                              onClick={
                                shoutPosterUserId
                                  ? () => onViewProfile?.(shoutPosterUserId)
                                  : undefined
                              }
                            >
                              <AvatarImage
                                src={shoutThumbnail}
                                alt={details.shout.poster?.username}
                              />
                              <AvatarFallback>
                                {details.shout.poster?.username
                                  ?.slice(0, 2)
                                  .toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="flex-1 space-y-1">
                              <div className="flex items-center justify-between">
                                <span
                                  className={`font-semibold inline-flex items-center gap-1 cursor-pointer hover:underline ${details.shout.poster?.hasVerifiedBadge ? "text-[#3385ff]" : "text-[var(--color-text-primary)]"}`}
                                  onClick={
                                    shoutPosterUserId
                                      ? () => onViewProfile?.(shoutPosterUserId)
                                      : undefined
                                  }
                                >
                                  {details.shout.poster?.displayName}
                                  {details.shout.poster?.hasVerifiedBadge && (
                                    <VerifiedIcon
                                      width={14}
                                      height={14}
                                      className="shrink-0"
                                    />
                                  )}
                                </span>
                                <span className="text-xs text-[var(--color-text-muted)]">
                                  {formatRelativeDate(details.shout.updated)}
                                </span>
                              </div>
                              <p className="text-[var(--color-text-secondary)] whitespace-pre-wrap">
                                {details.shout.body}
                              </p>
                            </div>
                          </div>
                        </Card>
                      </div>
                    )}

                  <MembersSection
                    members={members}
                    membersLoading={membersLoading}
                    sortedRoles={sortedRoles}
                    selectedRoleId={selectedRoleId}
                    setSelectedRoleId={setSelectedRoleId}
                    memberThumbnails={memberThumbnails}
                    onViewProfile={onViewProfile}
                  />

                  {!wallError && (
                    <div className="space-y-4">
                      <h3 className="text-lg font-bold text-[var(--color-text-primary)]">
                        Wall
                      </h3>

                      <div className="relative">
                        <textarea
                          placeholder="Say something..."
                          className="w-full bg-[var(--color-surface)]/50 border border-[var(--color-border)] rounded-xl p-4 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:outline-none focus:border-[var(--color-border-strong)] resize-none h-24"
                        />
                        <div className="absolute bottom-4 right-3">
                          <Button size="sm" className="h-8 px-4">
                            Post
                          </Button>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {wallLoading ? (
                          [1, 2, 3].map((i) => (
                            <div
                              key={i}
                              className="h-24 bg-[var(--color-surface)]/30 rounded-xl border border-[var(--color-border)]/50 animate-pulse"
                            />
                          ))
                        ) : wallPosts.length > 0 ? (
                          wallPosts.map((post: GroupWallPost) => (
                            <WallPost
                              key={post.id}
                              post={post}
                              thumbnail={
                                post.poster?.user?.userId
                                  ? wallPostThumbnails[
                                      post.poster.user.userId
                                    ] || ""
                                  : ""
                              }
                              onViewProfile={onViewProfile}
                            />
                          ))
                        ) : (
                          <div className="text-center py-8 text-[var(--color-text-muted)]">
                            No wall posts yet
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {games.length > 0 && (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-lg font-bold text-[var(--color-text-primary)]">
                          Games
                        </h3>
                        <span className="text-xs text-[var(--color-text-muted)]">
                          {games.length} games
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {games.slice(0, 6).map((game: GroupGame) => (
                          <GameCard key={game.id} game={game} />
                        ))}
                      </div>
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-6"
                >
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                      <Search
                        size={16}
                        className="text-[var(--color-text-muted)]"
                      />
                    </div>
                    <Input
                      type="text"
                      placeholder="Search store items..."
                      value={storeSearchQuery}
                      onChange={(e: ChangeEvent<HTMLInputElement>) =>
                        setStoreSearchQuery(e.target.value)
                      }
                      className="pl-11 h-10 text-sm bg-[var(--color-surface)]/50 border-[var(--color-border)]"
                    />
                  </div>

                  {storeLoading && storeItems.length === 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
                        <div
                          key={i}
                          className="aspect-square rounded-xl bg-[var(--color-surface)]/50 border border-[var(--color-border)] animate-pulse"
                        />
                      ))}
                    </div>
                  ) : storeItems.length > 0 ? (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                        {storeItems.map(
                          (
                            item: GroupStoreResponse["data"][0],
                            index: number,
                          ) => {
                            const handleItemClick = () => {
                              if (onStoreItemSelect) {
                                onStoreItemSelect({
                                  id: item.id,
                                  name: item.name,
                                  imageUrl: storeThumbnails[item.id],
                                });
                                return;
                              }
                              if (
                                item.creatorType === "User" &&
                                item.creatorTargetId &&
                                onViewProfile
                              ) {
                                onViewProfile(item.creatorTargetId);
                              } else {
                                window.open(
                                  `https://www.roblox.com/users/${item.creatorTargetId}/profile`,
                                  "_blank",
                                );
                              }
                            };
                            return (
                              <CatalogItemCard
                                key={item.id}
                                item={item}
                                thumbnailUrl={storeThumbnails[item.id]}
                                index={index}
                                onClick={handleItemClick}
                                onCreatorClick={
                                  item.creatorType === "User" &&
                                  item.creatorTargetId
                                    ? (creatorId) => onViewProfile?.(creatorId)
                                    : undefined
                                }
                                isCompact
                              />
                            );
                          },
                        )}
                      </div>

                      {hasNextStorePage && (
                        <div className="flex justify-center pt-4">
                          <Button
                            variant="outline"
                            onClick={() => fetchNextStorePage()}
                            disabled={isFetchingNextStorePage}
                            className="gap-2"
                          >
                            {isFetchingNextStorePage ? (
                              <>
                                <RefreshCw size={14} className="animate-spin" />
                                Loading...
                              </>
                            ) : (
                              "Load More"
                            )}
                          </Button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex-1 flex items-center justify-center py-16">
                      <EmptyState
                        icon={ShoppingBag}
                        title={
                          debouncedStoreSearch
                            ? "No items found"
                            : "No store items"
                        }
                        description={
                          debouncedStoreSearch
                            ? "Try a different search term"
                            : "This group has no items in their store"
                        }
                        variant="minimal"
                      />
                    </div>
                  )}
                </motion.div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
};
export default GroupDetailsPanel;
