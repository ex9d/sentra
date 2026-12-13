import VerifiedIcon from "@renderer/components/UI/icons/VerifiedIcon";
import { cn } from "@renderer/lib/utils";
import { linkify } from "@renderer/utils/linkify";
import { SalesItem } from "@renderer/utils/salesData";
import {
  AssetDetails,
  RecommendationItem,
  ResellerItem,
} from "@shared/ipc-schemas/avatar";
import { Flame, Music, Sparkles, Star, TrendingUp, User } from "lucide-react";
import React from "react";
import { AssetPricing } from "./AssetPricing";
import { AssetStats } from "./AssetStats";
import { RecommendationsList } from "./RecommendationsList";
import { ResellersList } from "./UserLists";
const SOUND_HAT_IDS = [24114402, 305888394, 24112667, 33070696];
const AssetMetadata: React.FC<{
  details: AssetDetails;
  creatorAvatarUrl: string | null;
  onCreatorClick?: () => void;
}> = ({ details, creatorAvatarUrl, onCreatorClick }) => (
  <div>
    <div className="flex items-center gap-2 text-[var(--color-text-secondary)] min-w-0">
      {creatorAvatarUrl ? (
        <img
          loading="lazy"
          decoding="async"
          src={creatorAvatarUrl}
          alt={details.creatorName}
          className={cn(
            "w-7 h-7 rounded-full shrink-0 object-cover",
            details.creatorType === "User" &&
              "cursor-pointer hover:ring-2 hover:ring-[var(--focus-ring)] transition-all",
          )}
          onClick={onCreatorClick}
        />
      ) : (
        <User size={16} className="shrink-0" />
      )}
      <span className="truncate">
        Created by{" "}
        <span
          className={cn(
            "inline-flex items-center gap-1 font-semibold",
            details.creatorHasVerifiedBadge
              ? "text-[#3385ff]"
              : "text-[var(--color-text-primary)]",
            details.creatorType === "User" && "hover:underline cursor-pointer",
          )}
          onClick={onCreatorClick}
        >
          <span className="truncate">{details.creatorName}</span>
          {details.creatorHasVerifiedBadge && (
            <VerifiedIcon width={14} height={14} className="shrink-0" />
          )}
        </span>
      </span>
      {details.creatorType === "Group" && (
        <span className="px-1.5 py-0.5 text-3xs bg-[var(--color-surface-hover)] rounded text-[var(--color-text-secondary)] shrink-0">
          GROUP
        </span>
      )}
    </div>
  </div>
);
const AssetDescription: React.FC<{
  description: string | null | undefined;
}> = ({ description }) => (
  <div className="space-y-2">
    <h3 className="text-sm font-medium text-[var(--color-text-primary)]">
      Description
    </h3>
    <div className="p-4 bg-[var(--color-surface)]/30 border border-[var(--color-border)]/50 rounded-xl text-sm text-[var(--color-text-secondary)] whitespace-pre-wrap leading-relaxed max-h-[200px] overflow-y-auto scrollbar-thin">
      {description ? linkify(description) : "No description available."}
    </div>
  </div>
);
interface AssetInfoTabProps {
  details: AssetDetails;
  currentAssetId: number | null;
  creatorAvatarUrl: string | null;
  salesData: SalesItem | null;
  rolimonsItem: any;
  recommendations: RecommendationItem[];
  recommendationThumbnails: Map<number, string>;
  resellers: ResellerItem[];
  resellersLoading: boolean;
  resellerAvatars: Map<number, string>;
  purchasingReseller: string | null;
  onBuyReseller: (reseller: ResellerItem) => void;
  onLoadMoreResellers: () => void;
  onCreatorClick: () => void;
  onRecommendationClick: (item: RecommendationItem) => void;
  onPurchaseSuccess?: (details: AssetDetails, price: number | string) => void;
  onPurchaseError?: (error: string) => void;
  cookie?: string;
  userId?: string;
}
export const AssetInfoTab: React.FC<AssetInfoTabProps> = ({
  details,
  currentAssetId,
  creatorAvatarUrl,
  salesData,
  rolimonsItem,
  recommendations,
  recommendationThumbnails,
  resellers,
  resellersLoading,
  resellerAvatars,
  purchasingReseller,
  onBuyReseller,
  onLoadMoreResellers,
  onCreatorClick,
  onRecommendationClick,
  onPurchaseSuccess,
  onPurchaseError,
  cookie,
  userId,
}) => {
  const isLimited = details.isLimited || details.isLimitedUnique;
  return (
    <>
      <div className="flex flex-col gap-2">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)]">
              {details.name}
            </h1>
            <div className="flex flex-wrap gap-2 items-center">
              {details.isLimited && !details.isLimitedUnique && (
                <span className="px-2 py-1 bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <Sparkles size={10} /> Limited
                </span>
              )}
              {details.isLimitedUnique && (
                <span className="px-2 py-1 bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <Sparkles size={10} /> Limited U
                </span>
              )}
              {rolimonsItem?.isProjected && (
                <span className="px-2 py-1 bg-red-500/10 text-red-400 border border-red-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <TrendingUp size={10} /> Projected
                </span>
              )}
              {rolimonsItem?.isHyped && (
                <span className="px-2 py-1 bg-orange-500/10 text-orange-400 border border-orange-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <Flame size={10} /> Hyped
                </span>
              )}
              {rolimonsItem?.isRare && (
                <span className="px-2 py-1 bg-pink-500/10 text-pink-400 border border-pink-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <Star size={10} /> Rare
                </span>
              )}
              {currentAssetId && SOUND_HAT_IDS.includes(currentAssetId) && (
                <span className="px-2 py-1 bg-cyan-500/10 text-cyan-500 border border-cyan-500/20 rounded text-xs font-medium flex items-center gap-1">
                  <Music size={10} /> Sound Hat
                </span>
              )}
              {details.isPBR && (
                <span className="px-2 py-1 bg-purple-500/10 text-purple-500 border border-purple-500/20 rounded text-xs font-medium">
                  PBR
                </span>
              )}
              {details.itemStatus?.includes("New") && (
                <span className="px-2 py-1 bg-blue-500/10 text-blue-500 border border-blue-500/20 rounded text-xs font-medium">
                  New
                </span>
              )}
              {details.itemStatus?.includes("Sale") && (
                <span className="px-2 py-1 bg-red-500/10 text-red-500 border border-red-500/20 rounded text-xs font-medium">
                  Sale
                </span>
              )}
            </div>
          </div>
        </div>

        <AssetMetadata
          details={details}
          creatorAvatarUrl={creatorAvatarUrl}
          onCreatorClick={onCreatorClick}
        />
      </div>

      <AssetPricing
        details={details}
        onPurchaseSuccess={onPurchaseSuccess}
        onPurchaseError={onPurchaseError}
        cookie={cookie}
        userId={userId}
      />

      <AssetDescription description={details.description} />

      <AssetStats details={details} salesData={salesData} />

      {isLimited && (
        <ResellersList
          resellers={resellers}
          resellersLoading={resellersLoading}
          resellerAvatars={resellerAvatars}
          purchasingReseller={purchasingReseller}
          onBuy={onBuyReseller}
          onLoadMore={onLoadMoreResellers}
        />
      )}

      <RecommendationsList
        recommendations={recommendations}
        recommendationThumbnails={recommendationThumbnails}
        onItemClick={onRecommendationClick}
      />
    </>
  );
};
