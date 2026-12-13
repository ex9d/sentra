import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@renderer/components/UI/display/Tooltip";
import { RobuxIcon } from "@renderer/components/UI/icons/RobuxIcon";
import { useHorizontalScroll } from "@renderer/hooks/useHorizontalScroll";
import { cn } from "@renderer/lib/utils";
import { formatNumber } from "@renderer/utils/numberUtils";
import { RecommendationItem } from "@shared/ipc-schemas/avatar";
import {
  ChevronLeft,
  ChevronRight,
  Package,
  Sparkles,
  Star,
} from "lucide-react";
import React, { useState } from "react";
const RecommendationCard: React.FC<{
  item: RecommendationItem;
  imageUrl?: string;
  onClick?: () => void;
}> = ({ item, imageUrl, onClick }) => {
  const [imageLoaded, setImageLoaded] = useState(false);
  const isLimitedItem = item.isLimited || item.isLimitedUnique;
  const isLimitedUnique = item.isLimitedUnique;
  let displayPrice: string | number = "Off Sale";
  if (isLimitedItem && item.lowestResalePrice && item.lowestResalePrice > 0) {
    displayPrice = item.lowestResalePrice;
  } else if (isLimitedItem && item.lowestPrice && item.lowestPrice > 0) {
    displayPrice = item.lowestPrice;
  } else if (item.price != null) {
    if (item.price === 0 && !isLimitedItem) {
      displayPrice = "Free";
    } else if (item.price > 0) {
      displayPrice = item.price;
    }
  }
  const isOffSale = displayPrice === "Off Sale";
  const formattedPrice =
    typeof displayPrice === "number"
      ? formatNumber(displayPrice)
      : displayPrice;
  return (
    <div
      className="flex-shrink-0 w-[160px] bg-[var(--color-surface)]/40 border border-[var(--color-border)]/50 rounded-xl overflow-hidden cursor-pointer hover:bg-[var(--color-surface-hover)]/60 hover:border-[var(--color-border-strong)] hover:shadow-lg hover:-translate-y-1 transition-all duration-300 group"
      onClick={onClick}
    >
      <div className="w-full aspect-square relative overflow-hidden bg-[var(--color-surface-hover)]/40 p-2">
        <div className="w-full h-full relative overflow-hidden bg-[var(--color-surface-hover)]/30 rounded-lg">
          <div className="absolute top-2 left-2 flex flex-col gap-1.5 z-10">
            {isLimitedUnique && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center justify-center w-7 h-7 rounded-full bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 hover:bg-yellow-500/20 backdrop-blur-md transition-all hover:scale-105 shadow-sm cursor-default">
                    <Sparkles
                      size={13}
                      strokeWidth={2.5}
                      className="shrink-0"
                    />
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right" className="font-bold text-xs">
                  Limited Unique
                </TooltipContent>
              </Tooltip>
            )}
            {isLimitedItem && !isLimitedUnique && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center justify-center w-7 h-7 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 backdrop-blur-md transition-all hover:scale-105 shadow-sm cursor-default">
                    <Sparkles
                      size={13}
                      strokeWidth={2.5}
                      className="shrink-0"
                    />
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right" className="font-bold text-xs">
                  Limited
                </TooltipContent>
              </Tooltip>
            )}
          </div>

          {imageUrl ? (
            <>
              {!imageLoaded && (
                <div className="absolute inset-0 bg-[var(--color-surface-hover)]/30 animate-pulse" />
              )}
              <img
                loading="lazy"
                decoding="async"
                src={imageUrl}
                alt={item.name}
                onLoad={() => setImageLoaded(true)}
                className={`w-full h-full object-contain transition-all duration-500 group-hover:scale-110 ${imageLoaded ? "opacity-100" : "opacity-0"}`}
              />
            </>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[var(--color-text-muted)]">
              <Package size={28} />
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5 border-t border-[var(--color-border)]/50 bg-[var(--color-surface)]/30 p-2.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <h3 className="font-medium text-sm text-[var(--color-text-primary)] truncate">
              {item.name}
            </h3>
          </TooltipTrigger>
          <TooltipContent>{item.name}</TooltipContent>
        </Tooltip>

        <div className="flex items-center justify-between">
          <div
            className={`flex items-center gap-1 font-bold text-sm ${
              isOffSale
                ? "text-[var(--color-text-muted)]"
                : "text-[var(--color-text-primary)]"
            }`}
          >
            {!isOffSale && displayPrice !== "Free" && (
              <RobuxIcon className="w-3.5 h-3.5 text-[var(--color-text-primary)]" />
            )}
            <span className={displayPrice === "Free" ? "text-emerald-400" : ""}>
              {formattedPrice}
            </span>
          </div>

          {item.favoriteCount !== undefined && item.favoriteCount > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              <Star size={12} className="text-[var(--color-text-muted)]" />
              <span className="text-3xs font-mono text-[var(--color-text-muted)]">
                {formatNumber(item.favoriteCount)}
              </span>
            </div>
          )}
        </div>

        <div className="text-2xs text-[var(--color-text-muted)] truncate">
          {item.creatorName}
        </div>
      </div>
    </div>
  );
};
interface RecommendationsListProps {
  recommendations: RecommendationItem[];
  recommendationThumbnails: Map<number, string>;
  onItemClick: (item: RecommendationItem) => void;
}
export const RecommendationsList: React.FC<RecommendationsListProps> = ({
  recommendations,
  recommendationThumbnails,
  onItemClick,
}) => {
  const {
    scrollRef: carouselRef,
    canScrollLeft,
    canScrollRight,
    scroll: scrollCarousel,
  } = useHorizontalScroll([recommendations]);
  if (recommendations.length === 0) return null;
  return (
    <TooltipProvider>
      <div className="pt-6 border-t border-[var(--color-border)]">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-medium text-[var(--color-text-primary)]">
            Recommended Items
          </h3>
          <div className="flex items-center gap-1">
            <button
              onClick={() => scrollCarousel("left")}
              disabled={!canScrollLeft}
              className={cn(
                "p-1.5 rounded-lg transition-all",
                canScrollLeft
                  ? "bg-[var(--color-surface-hover)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]"
                  : "bg-[var(--color-surface)] text-[var(--color-text-muted)] cursor-not-allowed",
              )}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => scrollCarousel("right")}
              disabled={!canScrollRight}
              className={cn(
                "p-1.5 rounded-lg transition-all",
                canScrollRight
                  ? "bg-[var(--color-surface-hover)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]"
                  : "bg-[var(--color-surface)] text-[var(--color-text-muted)] cursor-not-allowed",
              )}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <div
          ref={carouselRef}
          className="flex gap-3 overflow-x-auto overflow-y-visible scrollbar-none scroll-smooth py-2 -my-2"
          style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
        >
          {recommendations.map((item) => (
            <RecommendationCard
              key={item.id}
              item={item}
              imageUrl={recommendationThumbnails.get(item.id)}
              onClick={() => onItemClick(item)}
            />
          ))}
        </div>
      </div>
    </TooltipProvider>
  );
};
