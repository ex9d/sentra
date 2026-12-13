import { api } from "@renderer/api";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/UI/dialogs/Dialog";
import { SkeletonSquareGrid } from "@renderer/components/UI/display/SkeletonGrid";
import { EmptyState } from "@renderer/components/UI/feedback/EmptyState";
import {
  useUserExperienceBadges as useExperienceBadges,
  useUserCollections,
  useUserGroups,
  useUserProfilePlatform,
  useUserRobloxBadges,
  useUserWearing as useUserWearingItems,
} from "@renderer/hooks/queries";
import { Account } from "@renderer/types";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Box, Copy, Loader2, Package, Shirt } from "lucide-react";
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { BadgesSection } from "./components/BadgesSection";
import { CollectionsSection } from "./components/CollectionsSection";
import { ExpandedAvatarModal } from "./components/ExpandedAvatarModal";
import { FriendsSection } from "./components/FriendsSection";
import { GroupsSection } from "./components/GroupsSection";
import { ItemTagBadges } from "./components/ItemTagBadges";
import { ProfileFloatingToolbar } from "./components/ProfileFloatingToolbar";
import { ProfileHeader } from "./components/ProfileHeader";
import { ProfileStatsBento } from "./components/ProfileStatsBento";
import { TruncatedTextWithTooltip } from "./components/TruncatedTextWithTooltip";
import { useFriendStatuses } from "./hooks/useFriendStatuses";
import { useProfileData } from "./hooks/useProfileData";
import { useUserProfileOutfits } from "./hooks/useUserProfileOutfits";
const UserListModal = lazy(
  () => import("@renderer/components/Modals/UserListModal"),
);
const AccessoryDetailsModal = lazy(
  () => import("@renderer/features/avatar/Modals/AccessoryDetailsModal"),
);
const PlayerInventorySheet = lazy(
  () => import("@renderer/features/inventory/Modals/PlayerInventorySheet"),
);
const GroupDetailsModal = lazy(
  () => import("@renderer/features/groups/Modals/GroupDetailsModal"),
);
export interface ProfileViewProps {
  userId: string | number;
  requestCookie: string;
  accountUserId?: string | number;
  privacyMode?: boolean;
  initialData?: {
    displayName?: string;
    username?: string;
    avatarUrl?: string;
    status?: any;
    notes?: string;
    joinDate?: string;
    placeVisits?: number;
    friendCount?: number;
    followerCount?: number;
    followingCount?: number;
    isPremium?: boolean;
    isAdmin?: boolean;
    totalFavorites?: number;
    concurrentPlayers?: number;
    groupMemberCount?: number;
  };
  isOwnAccount?: boolean;
  onClose?: () => void;
  showCloseButton?: boolean;
  onSelectProfile?: (userId: number) => void;
  onJoinGame?: (
    placeId: number | string,
    jobId?: string,
    userId?: number | string,
  ) => void;
}
const UserProfileView: React.FC<ProfileViewProps> = ({
  userId,
  requestCookie,
  accountUserId,
  privacyMode,
  initialData,
  isOwnAccount,
  onClose,
  showCloseButton = false,
  onSelectProfile,
  onJoinGame,
}) => {
  const [isWearingOpen, setIsWearingOpen] = useState(false);
  const [isOutfitsOpen, setIsOutfitsOpen] = useState(false);
  const [selectedAccessory, setSelectedAccessory] = useState<{
    id: number;
    name: string;
    imageUrl: string;
  } | null>(null);
  const [isAvatarExpanded, setIsAvatarExpanded] = useState(false);
  const [userListModal, setUserListModal] = useState<{
    isOpen: boolean;
    type: "friends" | "followers" | "following";
    title: string;
  }>({
    isOpen: false,
    type: "friends",
    title: "",
  });
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [isInventoryOpen, setIsInventoryOpen] = useState(false);
  const [selectedOutfit, setSelectedOutfit] = useState<{
    id: number;
    name: string;
    imageUrl: string;
  } | null>(null);
  const [outfitDetails, setOutfitDetails] = useState<{
    assets: Array<{
      id: number;
      name: string;
      imageUrl: string;
    }>;
  } | null>(null);
  const [outfitDetailsLoading, setOutfitDetailsLoading] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const userIdNum = typeof userId === "string" ? parseInt(userId) : userId;
  const accountUserIdNum =
    typeof accountUserId === "string"
      ? parseInt(accountUserId)
      : typeof accountUserId === "number"
        ? accountUserId
        : null;
  const blurIdentity =
    !!privacyMode && accountUserIdNum != null && accountUserIdNum === userIdNum;
  const { profile } = useProfileData({
    userId: userIdNum,
    requestCookie,
    initialData,
  });
  const { sortedFriends } = useFriendStatuses(userIdNum, requestCookie);
  const { data: profilePlatform } = useUserProfilePlatform(
    userIdNum,
    requestCookie,
  );
  const { data: groups = [], isLoading: isLoadingGroups } =
    useUserGroups(userIdNum);
  const { data: collections = [], isLoading: isLoadingCollections } =
    useUserCollections(userIdNum, requestCookie);
  const { data: robloxBadges = [], isLoading: isLoadingRobloxBadges } =
    useUserRobloxBadges(userIdNum, requestCookie);
  const { data: experienceBadges = [], isLoading: isLoadingExperienceBadges } =
    useExperienceBadges(userIdNum, requestCookie);
  const { data: wearingItems = [], isLoading: wearingLoading } =
    useUserWearingItems(userIdNum, requestCookie, isWearingOpen);
  const { data: outfits = [], isLoading: outfitsLoading } =
    useUserProfileOutfits(userIdNum, requestCookie, isOutfitsOpen);
  const pastUsernames = profilePlatform?.nameHistory ?? [];
  const profileWithGroupCount = useMemo(
    () => ({
      ...profile,
      groupMemberCount: groups.length || profile.groupMemberCount || 0,
    }),
    [profile, groups.length],
  );
  const loading =
    isLoadingGroups ||
    isLoadingCollections ||
    isLoadingRobloxBadges ||
    isLoadingExperienceBadges;
  const rawDescription = profile.notes?.trim() || "";
  const hasRawDescription = rawDescription.length > 0;
  useEffect(() => {
    setContextMenu(null);
  }, [userId]);
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  }, []);
  const handleCopyUserId = useCallback(() => {
    if (blurIdentity) return;
    navigator.clipboard.writeText(userId.toString());
    setContextMenu(null);
  }, [userId, blurIdentity]);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        contextMenuRef.current &&
        !contextMenuRef.current.contains(event.target as Node)
      ) {
        setContextMenu(null);
      }
    };
    if (contextMenu) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [contextMenu]);
  return (
    <div
      className="relative flex flex-col w-full h-full bg-[var(--color-surface)] overflow-hidden font-sans"
      onContextMenu={handleContextMenu}
    >
      <div className="flex-1 overflow-y-auto scrollbar-thin p-6">
        <div className="max-w-[1400px] mx-auto space-y-6">
          <ProfileHeader
            userId={userIdNum}
            profile={profileWithGroupCount}
            cookie={requestCookie}
            showCloseButton={showCloseButton}
            onClose={onClose}
            onAvatarClick={() => setIsAvatarExpanded(true)}
            blurIdentity={blurIdentity}
            onSocialStatClick={(type) => {
              const titles = {
                friends: "Friends",
                followers: "Followers",
                following: "Following",
              };
              setUserListModal({ isOpen: true, type, title: titles[type] });
            }}
            hasRawDescription={hasRawDescription}
            rawDescription={rawDescription}
            onJoinGame={onJoinGame}
          />

          <div className="space-y-6">
            <ProfileStatsBento
              profile={profileWithGroupCount}
              userId={userIdNum}
              pastUsernames={pastUsernames}
            />

            <FriendsSection
              friends={sortedFriends as any}
              isLoading={loading}
              friendCount={profile.friendCount ?? sortedFriends.length}
              onViewAll={() =>
                setUserListModal({
                  isOpen: true,
                  type: "friends",
                  title: "Friends",
                })
              }
              onSelectProfile={onSelectProfile}
            />

            <GroupsSection
              groups={groups}
              isLoading={isLoadingGroups}
              groupMemberCount={profileWithGroupCount.groupMemberCount}
              onSelectGroup={(groupId) => setSelectedGroupId(groupId)}
            />

            <CollectionsSection
              collections={collections}
              isLoading={isLoadingCollections}
              onItemClick={setSelectedAccessory}
              onViewAllClick={() => setIsInventoryOpen(true)}
            />

            <BadgesSection
              robloxBadges={robloxBadges}
              experienceBadges={experienceBadges}
              isLoadingRobloxBadges={isLoadingRobloxBadges}
              isLoadingExperienceBadges={isLoadingExperienceBadges}
            />
          </div>
        </div>
      </div>

      <ProfileFloatingToolbar
        onWearingClick={() => setIsWearingOpen(true)}
        onOutfitsClick={() => setIsOutfitsOpen(true)}
        onInventoryClick={() => setIsInventoryOpen(true)}
        onCopyIdClick={blurIdentity ? undefined : handleCopyUserId}
      />

      <Dialog isOpen={isWearingOpen} onClose={() => setIsWearingOpen(false)}>
        <DialogContent className="max-w-3xl bg-[var(--color-surface-strong)] border border-[var(--color-border)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 pl-0">
              <div className="p-2 bg-[var(--color-surface-hover)] rounded-lg border border-[var(--color-border-subtle)]">
                <Shirt
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              </div>
              <div className="flex flex-col">
                <span>Currently Wearing</span>
                {!wearingLoading && wearingItems.length > 0 && (
                  <span className="text-xs font-normal text-[var(--color-text-muted)]">
                    {wearingItems.length} items equipped
                  </span>
                )}
              </div>
            </DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogBody>
            <AnimatePresence mode="wait">
              {wearingLoading ? (
                <SkeletonSquareGrid
                  count={10}
                  className="max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin"
                />
              ) : wearingItems.length > 0 ? (
                <motion.div
                  key="items"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3 max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin"
                >
                  {wearingItems.map((item, index) => (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: 0.2,
                        delay: Math.min(index * 0.02, 0.3),
                      }}
                      className="group relative aspect-square bg-[var(--color-surface-hover)] border border-[var(--color-border)] rounded-xl overflow-hidden cursor-pointer transition-all duration-200 hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-strong)] hover:shadow-lg"
                      onClick={() =>
                        setSelectedAccessory({
                          id: item.id,
                          name: item.name,
                          imageUrl: item.imageUrl,
                        })
                      }
                    >
                      <ItemTagBadges assetId={item.id} />
                      <div className="w-full h-full p-3 flex items-center justify-center">
                        <img
                          loading="lazy"
                          decoding="async"
                          src={item.imageUrl}
                          alt={item.name}
                          className="w-full h-full object-contain drop-shadow-md transform group-hover:scale-105 transition-transform duration-200"
                        />
                      </div>

                      <div className="absolute inset-x-0 bottom-0 z-20">
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background:
                              "linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.8) 100%)",
                          }}
                        />
                        <div className="relative px-2 py-2">
                          <TruncatedTextWithTooltip
                            text={item.name}
                            className="text-xs font-medium text-[var(--color-text-primary)] line-clamp-1 group-hover:text-[var(--color-text-primary)] transition-colors"
                          />
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>
              ) : (
                <EmptyState
                  icon={Shirt}
                  title="No items found"
                  description="This user isn't wearing any items"
                />
              )}
            </AnimatePresence>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog isOpen={isOutfitsOpen} onClose={() => setIsOutfitsOpen(false)}>
        <DialogContent className="max-w-3xl bg-[var(--color-surface-strong)] border border-[var(--color-border)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 pl-0">
              <div className="p-2 bg-[var(--color-surface-hover)] rounded-lg border border-[var(--color-border-subtle)]">
                <Package
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              </div>
              <div className="flex flex-col">
                <span>Outfits</span>
                {!outfitsLoading && outfits.length > 0 && (
                  <span className="text-xs font-normal text-[var(--color-text-muted)]">
                    {outfits.length} saved outfits
                  </span>
                )}
              </div>
            </DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogBody>
            <AnimatePresence mode="wait">
              {outfitsLoading ? (
                <SkeletonSquareGrid
                  count={10}
                  className="max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin"
                />
              ) : outfits.length > 0 ? (
                <motion.div
                  key="outfits"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3 max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin"
                >
                  {outfits.map((outfit, index) => (
                    <motion.div
                      key={outfit.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: 0.2,
                        delay: Math.min(index * 0.02, 0.3),
                      }}
                      className="group relative aspect-square bg-[var(--color-surface-hover)] border border-[var(--color-border)] rounded-xl overflow-hidden cursor-pointer transition-all duration-200 hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-strong)] hover:shadow-lg"
                      onClick={async () => {
                        setSelectedOutfit({
                          id: outfit.id,
                          name: outfit.name,
                          imageUrl: outfit.imageUrl,
                        });
                        setOutfitDetailsLoading(true);
                        setOutfitDetails(null);
                        try {
                          const details = await api.getOutfitDetails(
                            requestCookie,
                            outfit.id,
                          );
                          if (details && details.assets) {
                            const assetIds = details.assets.map(
                              (a: any) => a.id,
                            );
                            const thumbnails = await api.getBatchThumbnails(
                              assetIds,
                              "Asset",
                            );
                            const thumbMap = new Map(
                              thumbnails.data.map((t: any) => [
                                t.targetId,
                                t.imageUrl,
                              ]),
                            );
                            setOutfitDetails({
                              assets: details.assets.map((asset: any) => ({
                                id: asset.id,
                                name: asset.name,
                                imageUrl: thumbMap.get(asset.id) || "",
                              })),
                            });
                          }
                        } catch (err) {
                          console.error("Failed to load outfit details:", err);
                        } finally {
                          setOutfitDetailsLoading(false);
                        }
                      }}
                    >
                      <div className="w-full h-full p-3 flex items-center justify-center">
                        {outfit.imageUrl ? (
                          <img
                            loading="lazy"
                            decoding="async"
                            src={outfit.imageUrl}
                            alt={outfit.name}
                            className="w-full h-full object-contain drop-shadow-md transform group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-2 text-[var(--color-text-muted)]">
                            <Package size={28} />
                            <span className="text-xs">No preview</span>
                          </div>
                        )}
                      </div>

                      <div className="absolute inset-x-0 bottom-0 z-20">
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background:
                              "linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.85) 100%)",
                          }}
                        />
                        <div className="relative px-2 py-2">
                          <TruncatedTextWithTooltip
                            text={outfit.name}
                            className="text-xs font-medium text-[var(--color-text-primary)] line-clamp-1 group-hover:text-[var(--color-text-primary)] transition-colors"
                          />
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>
              ) : (
                <EmptyState
                  icon={Package}
                  title="No outfits found"
                  description="This user hasn't saved any outfits"
                />
              )}
            </AnimatePresence>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog
        isOpen={!!selectedOutfit}
        onClose={() => {
          setSelectedOutfit(null);
          setOutfitDetails(null);
        }}
      >
        <DialogContent className="max-w-3xl bg-[var(--color-surface-strong)] border border-[var(--color-border)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 pl-0">
              <button
                onClick={() => {
                  setSelectedOutfit(null);
                  setOutfitDetails(null);
                }}
                className="p-2 bg-[var(--color-surface-hover)] rounded-lg border border-[var(--color-border-subtle)] hover:bg-[var(--color-surface-muted)] transition-colors"
              >
                <ArrowLeft
                  size={20}
                  className="text-[var(--color-text-secondary)]"
                />
              </button>
              <div className="flex flex-col">
                <span className="line-clamp-1">
                  {selectedOutfit?.name || "Outfit"}
                </span>
                {!outfitDetailsLoading && outfitDetails && (
                  <span className="text-xs font-normal text-[var(--color-text-muted)]">
                    {outfitDetails.assets.length} items
                  </span>
                )}
              </div>
            </DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogBody>
            <AnimatePresence mode="wait">
              {outfitDetailsLoading ? (
                <div className="flex items-center justify-center py-16">
                  <Loader2
                    size={24}
                    className="text-[var(--color-text-muted)] animate-spin"
                  />
                </div>
              ) : outfitDetails && outfitDetails.assets.length > 0 ? (
                <motion.div
                  key="outfit-assets"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                  className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3 max-h-[60vh] overflow-y-auto pr-2 scrollbar-thin"
                >
                  {outfitDetails.assets.map((item, index) => (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{
                        duration: 0.2,
                        delay: Math.min(index * 0.02, 0.3),
                      }}
                      className="group relative aspect-square bg-[var(--color-surface-hover)] border border-[var(--color-border)] rounded-xl overflow-hidden cursor-pointer transition-all duration-200 hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-strong)] hover:shadow-lg"
                      onClick={() =>
                        setSelectedAccessory({
                          id: item.id,
                          name: item.name,
                          imageUrl: item.imageUrl,
                        })
                      }
                    >
                      <ItemTagBadges assetId={item.id} />
                      <div className="w-full h-full p-3 flex items-center justify-center">
                        <img
                          loading="lazy"
                          decoding="async"
                          src={item.imageUrl}
                          alt={item.name}
                          className="w-full h-full object-contain drop-shadow-md transform group-hover:scale-105 transition-transform duration-200"
                        />
                      </div>
                      <div className="absolute inset-x-0 bottom-0 z-20">
                        <div
                          className="absolute inset-0 pointer-events-none"
                          style={{
                            background:
                              "linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.8) 100%)",
                          }}
                        />
                        <div className="relative px-2 py-2">
                          <TruncatedTextWithTooltip
                            text={item.name}
                            className="text-xs font-medium text-[var(--color-text-primary)] line-clamp-1 group-hover:text-[var(--color-text-primary)] transition-colors"
                          />
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </motion.div>
              ) : (
                <EmptyState
                  icon={Package}
                  title="No items in outfit"
                  description="This outfit doesn't contain any accessories"
                />
              )}
            </AnimatePresence>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Suspense fallback={null}>
        <UserListModal
          isOpen={userListModal.isOpen}
          onClose={() =>
            setUserListModal((prev) => ({ ...prev, isOpen: false }))
          }
          title={userListModal.title}
          type={userListModal.type}
          userId={userId}
          requestCookie={requestCookie}
          onSelectUser={(id) => {
            setUserListModal((prev) => ({ ...prev, isOpen: false }));
            onSelectProfile?.(id);
          }}
        />
      </Suspense>

      <Suspense fallback={null}>
        <AccessoryDetailsModal
          isOpen={!!selectedAccessory}
          onClose={() => setSelectedAccessory(null)}
          assetId={selectedAccessory?.id || null}
          account={
            {
              cookie: requestCookie,
              userId: accountUserId || (isOwnAccount ? userId : undefined),
            } as Account
          }
          initialData={
            selectedAccessory
              ? {
                  name: selectedAccessory.name,
                  imageUrl: selectedAccessory.imageUrl,
                }
              : undefined
          }
        />
      </Suspense>

      <ExpandedAvatarModal
        isOpen={isAvatarExpanded}
        onClose={() => setIsAvatarExpanded(false)}
        userId={userIdNum}
        profile={profile}
        cookie={requestCookie}
      />

      {contextMenu &&
        createPortal(
          <AnimatePresence>
            <motion.div
              ref={contextMenuRef}
              initial={{ opacity: 0, y: 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.95 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="fixed z-popover w-52 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl shadow-2xl overflow-hidden"
              style={{
                top: Math.min(contextMenu.y, window.innerHeight - 220),
                left: Math.min(contextMenu.x, window.innerWidth - 220),
              }}
            >
              <div className="p-1.5">
                <button
                  onClick={() => {
                    setIsWearingOpen(true);
                    setContextMenu(null);
                  }}
                  className="pressable w-full text-left px-3 py-2.5 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] flex items-center gap-2.5 rounded-lg transition-colors"
                >
                  <Shirt size={16} />
                  <span className="font-medium">Currently Wearing</span>
                </button>
                <button
                  onClick={() => {
                    setIsOutfitsOpen(true);
                    setContextMenu(null);
                  }}
                  className="pressable w-full text-left px-3 py-2.5 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] flex items-center gap-2.5 rounded-lg transition-colors"
                >
                  <Package size={16} />
                  <span className="font-medium">View Outfits</span>
                </button>
                <button
                  onClick={() => {
                    setIsInventoryOpen(true);
                    setContextMenu(null);
                  }}
                  className="pressable w-full text-left px-3 py-2.5 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] flex items-center gap-2.5 rounded-lg transition-colors"
                >
                  <Box size={16} />
                  <span className="font-medium">View Inventory</span>
                </button>
                <div className="h-px bg-[var(--color-border)] my-1" />
                <button
                  onClick={handleCopyUserId}
                  className="pressable w-full text-left px-3 py-2.5 text-sm text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] flex items-center justify-between gap-2.5 rounded-lg transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Copy size={16} />
                    <span className="font-medium">Copy User ID</span>
                  </span>
                  <span
                    className="text-xs text-[var(--color-text-muted)] font-mono"
                    style={blurIdentity ? { filter: "blur(16px)" } : undefined}
                  >
                    {userIdNum}
                  </span>
                </button>
                <div className="h-px bg-[var(--color-border)] my-1" />
                {!blurIdentity && (
                  <div className="px-3 py-2 text-xs text-[var(--color-text-muted)] font-mono">
                    {userId}
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>,
          document.body,
        )}

      <Suspense fallback={null}>
        <PlayerInventorySheet
          isOpen={isInventoryOpen}
          onClose={() => setIsInventoryOpen(false)}
          userId={userIdNum}
          username={profile?.username || profile?.displayName || String(userId)}
          cookie={requestCookie}
        />
      </Suspense>

      <Suspense fallback={null}>
        <GroupDetailsModal
          isOpen={!!selectedGroupId}
          onClose={() => setSelectedGroupId(null)}
          groupId={selectedGroupId}
          selectedAccount={{ cookie: requestCookie } as Account}
          userRole={groups.find((g) => g.group.id === selectedGroupId)?.role}
          onViewProfile={onSelectProfile}
        />
      </Suspense>
    </div>
  );
};
export default UserProfileView;
