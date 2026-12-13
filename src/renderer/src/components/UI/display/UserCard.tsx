import { Button } from "@renderer/components/UI/buttons/Button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@renderer/components/UI/display/Tooltip";
import { RobuxIcon } from "@renderer/components/UI/icons/RobuxIcon";
import VerifiedIcon from "@renderer/components/UI/icons/VerifiedIcon";
import { cn } from "@renderer/lib/utils";
import { formatDate, formatDateTime } from "@renderer/utils/dateUtils";
import { Loader2, User } from "lucide-react";
import React from "react";
interface BaseUserCardProps {
  name: string;
  avatarUrl?: string;
  userId?: number | string;
  onClick?: () => void;
  className?: string;
}
interface OwnerCardProps extends BaseUserCardProps {
  variant: "owner";
  serialNumber?: number | null;
  ownedSince?: string;
}
interface ResellerCardProps extends BaseUserCardProps {
  variant: "reseller";
  serialNumber?: number | null;
  price: number;
  hasVerifiedBadge?: boolean;
  isPurchasing?: boolean;
  onBuy?: () => void;
}
export type UserCardProps = OwnerCardProps | ResellerCardProps;
export const UserCard: React.FC<UserCardProps> = (props) => {
  const { name, avatarUrl, userId, onClick, className, variant } = props;
  return (
    <div
      className={cn(
        "flex-shrink-0 w-[140px] bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 flex flex-col gap-2 hover:border-[var(--color-border-strong)] transition-all group",
        onClick && "cursor-pointer",
        className,
      )}
      onClick={onClick}
    >
      <div className="flex items-center gap-2">
        <div className="w-8 h-8 rounded-full bg-[var(--color-surface-hover)] overflow-hidden flex-shrink-0">
          {avatarUrl ? (
            <img
              loading="lazy"
              decoding="async"
              src={avatarUrl}
              alt={name}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <User size={14} className="text-[var(--color-text-muted)]" />
            </div>
          )}
        </div>
        <div className="flex flex-col min-w-0 flex-1">
          <div
            className="font-medium text-xs text-[var(--color-text-primary)] truncate flex items-center gap-1"
            title={name}
          >
            {name}
            {variant === "reseller" && props.hasVerifiedBadge && (
              <VerifiedIcon width={10} height={10} className="flex-shrink-0" />
            )}
          </div>
          {props.serialNumber !== null && props.serialNumber !== undefined && (
            <div
              className={cn(
                "text-3xs font-medium",
                variant === "owner"
                  ? "text-amber-500"
                  : "text-[var(--color-text-muted)]",
              )}
            >
              #{props.serialNumber.toLocaleString()}
            </div>
          )}
        </div>
      </div>

      {variant === "owner" && props.ownedSince && (
        <div className="flex items-center justify-between mt-1 pt-2 border-t border-[var(--color-border)]">
          <Tooltip>
            <TooltipTrigger asChild>
              <div className="text-3xs text-[var(--color-text-muted)] truncate cursor-help">
                {formatDate(props.ownedSince)}
              </div>
            </TooltipTrigger>
            <TooltipContent>
              <div className="text-xs">
                <div>Owned since: {formatDateTime(props.ownedSince)}</div>
                {userId && (
                  <div className="text-[var(--color-text-secondary)]">
                    ID: {userId}
                  </div>
                )}
              </div>
            </TooltipContent>
          </Tooltip>
        </div>
      )}

      {variant === "reseller" && (
        <div className="flex flex-col gap-2 mt-1 pt-2 border-t border-[var(--color-border)]">
          <div className="text-xs font-semibold text-emerald-400 flex items-center justify-between gap-1">
            <span className="flex items-center gap-1">
              {props.price.toLocaleString()}
              <RobuxIcon className="w-3 h-3" />
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-3xs w-full hover:bg-emerald-500 hover:text-[var(--color-text-primary)] hover:border-emerald-500 transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              props.onBuy?.();
            }}
            disabled={props.isPurchasing}
          >
            {props.isPurchasing ? (
              <Loader2 size={10} className="animate-spin" />
            ) : (
              "Buy"
            )}
          </Button>
        </div>
      )}
    </div>
  );
};
