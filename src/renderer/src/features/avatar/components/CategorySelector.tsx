import { Button } from "@renderer/components/UI/buttons/Button";
import { cn } from "@renderer/lib/utils";
import type { LucideProps } from "lucide-react";
import React from "react";
import {
  CATEGORIES,
  CATEGORY_ICONS,
  type MainCategory,
} from "../utils/categoryUtils";
interface CategorySelectorProps {
  mainCategory: MainCategory;
  subCategory: string;
  onMainCategoryChange: (category: MainCategory) => void;
  onSubCategoryChange: (subCategory: string) => void;
}
export const CategorySelector: React.FC<CategorySelectorProps> = ({
  mainCategory,
  subCategory,
  onMainCategoryChange,
  onSubCategoryChange,
}) => {
  return (
    <>
      <div
        className="flex items-center gap-1 p-2 overflow-x-auto scrollbar-thin border-b border-[var(--color-border)]/50 scroll-smooth"
        onWheel={(e: React.WheelEvent<HTMLDivElement>) => {
          if (Math.abs(e.deltaY) > 0) {
            e.currentTarget.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }}
      >
        {(Object.keys(CATEGORIES) as MainCategory[]).map((category) => {
          const Icon = CATEGORY_ICONS[category] as React.FC<LucideProps>;
          const isActive = mainCategory === category;
          return (
            <Button
              key={category}
              variant={isActive ? "default" : "ghost"}
              onMouseDown={() => onMainCategoryChange(category)}
              className={cn(
                "gap-2 flex-shrink-0",
                !isActive &&
                  "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
              )}
            >
              <Icon size={16} />
              {category}
            </Button>
          );
        })}
      </div>

      <div
        className="flex items-center gap-2 px-4 py-3 overflow-x-auto scrollbar-thin bg-[var(--color-surface-muted)] scroll-smooth"
        onWheel={(e: React.WheelEvent<HTMLDivElement>) => {
          if (Math.abs(e.deltaY) > 0) {
            e.currentTarget.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }}
      >
        {CATEGORIES[mainCategory].map((sub) => (
          <Button
            key={sub}
            variant={subCategory === sub ? "default" : "ghost"}
            size="sm"
            onMouseDown={() => onSubCategoryChange(sub)}
            className={cn(
              "text-sm font-medium whitespace-nowrap transition-colors flex-shrink-0",
              subCategory !== sub &&
                "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
            )}
          >
            {sub}
          </Button>
        ))}
      </div>
    </>
  );
};
