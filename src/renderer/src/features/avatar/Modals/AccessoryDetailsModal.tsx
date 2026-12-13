import { api } from "@renderer/api";
import UniversalProfileModal from "@renderer/components/Modals/UniversalProfileModal";
import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetHandle,
  SheetHeader,
  SheetTitle,
} from "@renderer/components/UI/dialogs/Sheet";
import { Tabs } from "@renderer/components/UI/navigation/Tabs";
import {
  useRolimonsData,
  useRolimonsItem,
  useRolimonsItemPage,
} from "@renderer/hooks/queries";
import { useNotification } from "@renderer/system/stores/useSnackbarStore";
import { Account } from "@renderer/types";
import { getSalesData, SalesItem } from "@renderer/utils/salesData";
import {
  AssetDetails,
  type MarketplaceItemType,
  RecommendationItem,
} from "@shared/ipc-schemas/avatar";
import { FileCode, Info, Sparkles, TrendingUp } from "lucide-react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAssetDetailsWithRecommendations } from "../api/useAssetDetailsQuery";
import { useAssetOwnersWithDetails } from "../api/useAssetOwnersQuery";
import { useAssetResellersWithPurchase } from "../api/useAssetResellersQuery";
import { useResaleDataQuery } from "../api/useResaleDataQuery";
import { AssetEconomyTab } from "../components/AssetEconomyTab";
import { AssetInfoTab } from "../components/AssetInfoTab";
import { AssetPreview } from "../components/AssetPreview";
import {
  PurchaseErrorDialog,
  PurchaseSuccessDialog,
} from "../components/AssetPricing";
import { ASSET_TYPES_WITH_3D_MODELS } from "../hooks/useAvatar3DManifest";
import { useTryOn } from "../hooks/useTryOn";
import AssetImageContextMenu from "../UI/AssetImageContextMenu";
import { AssetHierarchyModal } from "./AssetHierarchyModal";
interface AccessoryDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  assetId: number | null;
  itemType?: MarketplaceItemType;
  account: Account | null;
  initialData?: {
    name: string;
    imageUrl: string;
  };
}
const AccessoryDetailsModal: React.FC<AccessoryDetailsModalProps> = ({
  isOpen,
  onClose,
  assetId,
  itemType = "Asset",
  account,
  initialData,
}) => {
  const isBundle = itemType === "Bundle";
  const canUseAssetTools =
    !isBundle && Boolean(account?.cookie) && !account?.cookieInvalid;
  const [viewMode, setViewMode] = useState<"2d" | "3d">("3d");
  const [has3DView, setHas3DView] = useState<boolean>(true);
  const [currentAssetId, setCurrentAssetId] = useState<number | null>(assetId);
  const [currentImageUrl, setCurrentImageUrl] = useState<string | null>(
    initialData?.imageUrl || null,
  );
  const previewRequestGeneration = useRef(0);
  const [imageContextMenu, setImageContextMenu] = useState<{
    x: number;
    y: number;
    assetId: number;
    assetName: string;
    assetType?: number;
  } | null>(null);
  const { showNotification } = useNotification();
  const [salesData, setSalesData] = useState<SalesItem | null>(null);
  const [creatorAvatarUrl, setCreatorAvatarUrl] = useState<string | null>(null);
  const [showCreatorProfile, setShowCreatorProfile] = useState(false);
  const [creatorProfileId, setCreatorProfileId] = useState<
    string | number | null
  >(null);
  const [activeTab, setActiveTab] = useState<"info" | "economy">("info");
  const [purchaseSuccess, setPurchaseSuccess] = useState<{
    assetName: string;
    creatorName: string;
    price: number | string;
    thumbnailUrl: string;
  } | null>(null);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [showHierarchy, setShowHierarchy] = useState(false);
  const { isLoading: _rolimonsLoading } = useRolimonsData();
  const rolimonsItem = useRolimonsItem(isBundle ? null : currentAssetId);
  const {
    details,
    recommendations,
    recommendationThumbnails,
    isLoading,
    error,
    refetch: fetchDetails,
  } = useAssetDetailsWithRecommendations(
    currentAssetId,
    account?.cookie,
    isOpen,
    itemType,
  );
  const isLimited =
    details?.isLimited || details?.isLimitedUnique || !!rolimonsItem;
  const { data: rolimonsPageData, isLoading: rolimonsPageLoading } =
    useRolimonsItemPage(
      currentAssetId,
      isOpen && activeTab === "economy" && isLimited,
    );
  const {
    resellers,
    resellersLoading,
    resellerAvatars,
    purchasingReseller,
    handleBuyReseller,
    loadMoreResellers,
  } = useAssetResellersWithPurchase(
    details,
    account && account.cookie ? { cookie: account.cookie } : null,
  );
  const { owners, ownersLoading, ownerAvatars, ownerNames, loadMoreOwners } =
    useAssetOwnersWithDetails(
      details,
      currentAssetId,
      account && account.cookie ? { cookie: account.cookie } : null,
    );
  const {
    isTryingOn,
    tryOnLoading,
    tryOnImageUrl,
    tryOnManifestUrl,
    handleTryOn,
    handleRevertTryOn,
  } = useTryOn(isBundle ? null : currentAssetId, account);
  const isLimitedForResale = details?.isLimited || details?.isLimitedUnique;
  const { data: resaleData, isLoading: resaleDataLoading } = useResaleDataQuery(
    {
      assetId: currentAssetId,
      enabled:
        isOpen &&
        activeTab === "economy" &&
        !!isLimitedForResale &&
        !!currentAssetId,
    },
  );
  useEffect(() => {
    if (!isOpen || !assetId) return;
    setCurrentAssetId(assetId);
    setCurrentImageUrl(initialData?.imageUrl || null);
    setHas3DView(canUseAssetTools);
    setViewMode(canUseAssetTools ? "3d" : "2d");
    setActiveTab("info");
    setSalesData(null);
  }, [
    isOpen,
    assetId,
    itemType,
    isBundle,
    canUseAssetTools,
    initialData?.imageUrl,
  ]);
  useLayoutEffect(() => {
    // Invalidate before stale promises can update a newly selected item/account.
    previewRequestGeneration.current += 1;
    return () => {
      previewRequestGeneration.current += 1;
    };
  }, [
    isOpen,
    assetId,
    currentAssetId,
    itemType,
    account?.id,
    account?.cookie,
    initialData?.imageUrl,
  ]);
  useEffect(() => {
    const generation = ++previewRequestGeneration.current;
    const isCurrent = () => generation === previewRequestGeneration.current;
    const cleanup = () => {
      if (isCurrent()) previewRequestGeneration.current += 1;
    };
    const initialImage =
      currentAssetId === assetId ? initialData?.imageUrl || null : null;
    setCurrentImageUrl(initialImage);
    setSalesData(null);
    if (!isOpen || !currentAssetId) return cleanup;
    if (!isBundle) {
      void getSalesData(currentAssetId)
        .then((sales) => {
          if (isCurrent()) setSalesData(sales);
        })
        .catch(() => {
          if (isCurrent()) setSalesData(null);
        });
    }
    if (!initialImage) {
      const thumbnail = isBundle
        ? api
            .getCatalogThumbnails([{ id: currentAssetId, itemType }])
            .then((urls) => urls[currentAssetId])
        : api
            .getBatchThumbnails([currentAssetId])
            .then(({ data }) => data[0]?.imageUrl);
      void thumbnail
        .then((url) => {
          if (isCurrent()) setCurrentImageUrl(url || null);
        })
        .catch(() => {
          if (isCurrent()) setCurrentImageUrl(null);
        });
    }
    return cleanup;
  }, [
    isOpen,
    assetId,
    currentAssetId,
    itemType,
    isBundle,
    account?.id,
    account?.cookie,
    initialData?.imageUrl,
  ]);
  useEffect(() => {
    if (details?.AssetTypeId != null && canUseAssetTools) {
      setHas3DView(ASSET_TYPES_WITH_3D_MODELS.has(details.AssetTypeId));
    }
  }, [details?.AssetTypeId, canUseAssetTools]);
  useEffect(() => {
    if (!has3DView && viewMode === "3d") {
      setViewMode("2d");
    }
  }, [has3DView, viewMode]);
  useEffect(() => {
    if (!isOpen) {
      setViewMode("3d");
      setHas3DView(true);
      setCurrentAssetId(null);
      setCurrentImageUrl(null);
      setSalesData(null);
      setCreatorAvatarUrl(null);
      setActiveTab("info");
      setImageContextMenu(null);
      setShowCreatorProfile(false);
      setCreatorProfileId(null);
      setPurchaseSuccess(null);
      setPurchaseError(null);
      setShowHierarchy(false);
    }
  }, [isOpen]);
  useEffect(() => {
    if (details?.creatorType === "User" && details.creatorTargetId) {
      api
        .getAvatarUrl(String(details.creatorTargetId))
        .then((url: string) => setCreatorAvatarUrl(url))
        .catch(() => setCreatorAvatarUrl(null));
    } else {
      setCreatorAvatarUrl(null);
    }
  }, [details?.creatorTargetId, details?.creatorType]);
  const handleBuyResellerWithRefresh = async (reseller: any) => {
    await handleBuyReseller(reseller);
  };
  const handleImageContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isBundle && currentAssetId && details?.name) {
      setImageContextMenu({
        x: e.clientX,
        y: e.clientY,
        assetId: currentAssetId,
        assetName: details.name,
        assetType: details.AssetTypeId,
      });
    }
  };
  const handleDownloadObj = async (assetId: number, assetName: string) => {
    try {
      const result = await api.downloadAsset3D(assetId, "obj", assetName);
      if (!result?.success) {
        showNotification("Failed to download OBJ", "error");
        console.error("Failed to download OBJ");
      }
    } catch (err: any) {
      showNotification(
        `Failed to download OBJ: ${err.message || String(err)}`,
        "error",
      );
      console.error("Failed to download OBJ:", err);
    }
  };
  const handleDownloadTexture = async (assetId: number, assetName: string) => {
    try {
      const result = await api.downloadAsset3D(assetId, "texture", assetName);
      if (!result?.success) {
        showNotification("Failed to download texture", "error");
        console.error("Failed to download texture");
      }
    } catch (err: any) {
      showNotification(
        `Failed to download texture: ${err.message || String(err)}`,
        "error",
      );
      console.error("Failed to download texture:", err);
    }
  };
  const handleDownloadTemplate = async (assetId: number, assetName: string) => {
    try {
      const result = await api.downloadCatalogTemplate(
        assetId,
        assetName,
        account?.cookie,
      );
      if (!result.success) {
        showNotification(
          `Failed to download template: ${result.message}`,
          "error",
        );
        console.error("Failed to download template:", result.message);
      }
    } catch (err: any) {
      showNotification(
        `Failed to download template: ${err.message || String(err)}`,
        "error",
      );
      console.error("Failed to download template:", err);
    }
  };
  const handleRecommendationClick = (item: RecommendationItem) => {
    if (!isOpen || !item.id || item.id === currentAssetId) return;
    previewRequestGeneration.current += 1;
    setSalesData(null);
    setActiveTab("info");
    setPurchaseSuccess(null);
    setPurchaseError(null);
    setHas3DView(canUseAssetTools);
    setViewMode(canUseAssetTools ? "3d" : "2d");
    setCurrentAssetId(item.id);
    setCurrentImageUrl(null);
  };
  const getImageUrl = () => {
    if (currentImageUrl) return currentImageUrl;
    if (currentAssetId === assetId && initialData?.imageUrl)
      return initialData.imageUrl;
    return "";
  };
  const handlePurchaseSuccess = (
    purchasedDetails: AssetDetails,
    price: number | string,
  ) => {
    setPurchaseSuccess({
      assetName: purchasedDetails.name || "Unknown Asset",
      creatorName: purchasedDetails.creatorName || "Unknown Creator",
      price,
      thumbnailUrl: getImageUrl(),
    });
  };
  const handlePurchaseError = (error: string) => {
    setPurchaseError(error);
  };
  const handleOwnerClick = (
    userId: string | number,
    _displayName?: string,
    _avatarUrl?: string,
  ) => {
    setCreatorProfileId(userId);
  };
  return (
    <Sheet isOpen={isOpen} onClose={onClose}>
      <SheetContent className="h-full flex flex-col">
        <SheetHandle />

        <SheetHeader>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[var(--color-surface)] rounded-lg">
              <Sparkles
                className="text-[var(--color-text-secondary)]"
                size={20}
              />
            </div>
            <SheetTitle>
              {isBundle ? "Bundle Details" : "Accessory Details"}
            </SheetTitle>
          </div>
          <SheetClose />
        </SheetHeader>

        <SheetBody className="flex-1 overflow-y-auto scrollbar-thin">
          {isLoading && !details ? (
            <div className="p-8 flex items-center justify-center h-full">
              <div className="flex flex-col items-center gap-4">
                <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-[var(--color-text-muted)]">
                  Loading details...
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="p-8 flex flex-col items-center justify-center h-full text-center">
              <div className="w-12 h-12 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mb-4">
                <Info size={24} />
              </div>
              <h3 className="text-lg font-medium text-[var(--color-text-primary)] mb-2">
                Error Loading Asset
              </h3>
              <p className="text-[var(--color-text-secondary)] mb-4">{error}</p>
              <Button onClick={fetchDetails} variant="outline">
                Try Again
              </Button>
            </div>
          ) : details ? (
            <div className="flex flex-col h-full">
              <div className="flex flex-col lg:flex-row flex-1 min-h-0">
                <AssetPreview
                  viewMode={viewMode}
                  has3DView={has3DView}
                  canTryOn={canUseAssetTools}
                  currentAssetId={currentAssetId}
                  assetTypeId={details.AssetTypeId}
                  imageUrl={getImageUrl()}
                  assetName={details.name || "Unknown Asset"}
                  isTryingOn={isTryingOn}
                  tryOnImageUrl={tryOnImageUrl}
                  tryOnManifestUrl={tryOnManifestUrl}
                  tryOnLoading={tryOnLoading}
                  cookie={account?.cookie}
                  onViewModeChange={setViewMode}
                  on3DError={() => {
                    // The viewer displays transient errors and its Retry button.
                    // Only a known unsupported type removes the 3D option.
                    if (
                      details.AssetTypeId != null &&
                      !ASSET_TYPES_WITH_3D_MODELS.has(details.AssetTypeId)
                    ) {
                      setHas3DView(false);
                      setViewMode("2d");
                    }
                  }}
                  onContextMenu={handleImageContextMenu}
                  onTryOn={handleTryOn}
                  onRevertTryOn={handleRevertTryOn}
                />

                <div className="w-full lg:w-1/2 flex flex-col overflow-hidden bg-[var(--color-app-bg)]">
                  <Tabs
                    tabs={[
                      { id: "info", label: "Info", icon: Info },
                      {
                        id: "economy",
                        label: "Economy",
                        icon: TrendingUp,
                        hidden: !(details.isLimited || details.isLimitedUnique),
                      },
                    ]}
                    activeTab={activeTab}
                    onTabChange={(tabId) =>
                      setActiveTab(tabId as "info" | "economy")
                    }
                    layoutId="accessoryDetailsTabIndicator"
                    actions={
                      !isBundle && (
                        <button
                          onClick={() => setShowHierarchy(true)}
                          className="px-4 py-3 text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]/50 active:bg-[var(--color-surface)] transition-colors flex items-center gap-2"
                          title="View XML Hierarchy"
                        >
                          <FileCode size={16} />
                        </button>
                      )
                    }
                  />
                  <div className="flex-1 overflow-y-auto scrollbar-thin p-6 flex flex-col gap-6">
                    {activeTab === "info" ? (
                      <AssetInfoTab
                        details={details}
                        currentAssetId={currentAssetId}
                        creatorAvatarUrl={creatorAvatarUrl}
                        salesData={salesData}
                        rolimonsItem={rolimonsItem}
                        recommendations={recommendations}
                        recommendationThumbnails={recommendationThumbnails}
                        resellers={resellers}
                        resellersLoading={resellersLoading}
                        resellerAvatars={resellerAvatars}
                        purchasingReseller={purchasingReseller}
                        onBuyReseller={handleBuyResellerWithRefresh}
                        onLoadMoreResellers={loadMoreResellers}
                        onCreatorClick={() => {
                          if (
                            details.creatorType === "User" &&
                            details.creatorTargetId
                          ) {
                            setShowCreatorProfile(true);
                          }
                        }}
                        onRecommendationClick={handleRecommendationClick}
                        onPurchaseSuccess={handlePurchaseSuccess}
                        onPurchaseError={handlePurchaseError}
                        cookie={account?.cookie}
                        userId={account?.userId}
                      />
                    ) : (
                      <AssetEconomyTab
                        rolimonsItem={rolimonsItem}
                        resaleData={resaleData ?? null}
                        resaleDataLoading={resaleDataLoading}
                        rolimonsPageData={rolimonsPageData ?? null}
                        rolimonsPageLoading={rolimonsPageLoading}
                        owners={owners}
                        ownersLoading={ownersLoading}
                        ownerAvatars={ownerAvatars}
                        ownerNames={ownerNames}
                        onLoadMoreOwners={loadMoreOwners}
                        onOwnerClick={handleOwnerClick}
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-8 flex flex-col items-center justify-center h-full text-center">
              <div className="w-12 h-12 bg-yellow-500/10 text-yellow-500 rounded-full flex items-center justify-center mb-4">
                <Info size={24} />
              </div>
              <h3 className="text-lg font-medium text-[var(--color-text-primary)] mb-2">
                No Details Available
              </h3>
              <p className="text-[var(--color-text-secondary)] mb-4">
                Unable to fetch asset details. You may need to be logged in or
                have a valid Roblox cookie to view purchase information.
              </p>
            </div>
          )}

          <AssetImageContextMenu
            activeMenu={imageContextMenu}
            onClose={() => setImageContextMenu(null)}
            onDownloadObj={handleDownloadObj}
            onDownloadTexture={handleDownloadTexture}
            onDownloadTemplate={handleDownloadTemplate}
          />

          <AssetHierarchyModal
            isOpen={showHierarchy}
            onClose={() => setShowHierarchy(false)}
            assetId={currentAssetId}
            assetName={details?.name || "Asset"}
          />

          {showCreatorProfile &&
            details?.creatorType === "User" &&
            details.creatorTargetId &&
            details.creatorName && (
              <UniversalProfileModal
                isOpen={showCreatorProfile}
                onClose={() => setShowCreatorProfile(false)}
                userId={String(details.creatorTargetId)}
                selectedAccount={account}
                initialData={{
                  name: details.creatorName,
                  displayName: details.creatorName,
                  headshotUrl: creatorAvatarUrl || undefined,
                }}
              />
            )}

          {creatorProfileId && (
            <UniversalProfileModal
              isOpen={!!creatorProfileId}
              onClose={() => setCreatorProfileId(null)}
              userId={creatorProfileId}
              selectedAccount={account}
            />
          )}

          {purchaseSuccess && (
            <PurchaseSuccessDialog
              isOpen={!!purchaseSuccess}
              onClose={() => setPurchaseSuccess(null)}
              assetName={purchaseSuccess.assetName}
              creatorName={purchaseSuccess.creatorName}
              price={purchaseSuccess.price}
              thumbnailUrl={purchaseSuccess.thumbnailUrl}
            />
          )}

          <PurchaseErrorDialog
            isOpen={!!purchaseError}
            onClose={() => setPurchaseError(null)}
            errorMessage={purchaseError || ""}
          />
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
};
export default AccessoryDetailsModal;
