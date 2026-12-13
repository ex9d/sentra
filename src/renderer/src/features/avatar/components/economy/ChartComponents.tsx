import { RobuxIcon } from "@renderer/components/UI/icons/RobuxIcon";
import { cn } from "@renderer/lib/utils";
import {
  BarChart3,
  ChevronDown,
  Download,
  Minus,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import React from "react";
import { DateRange, formatPercentChange, formatPrice } from "./index";
interface StatBadgeProps {
  label: string;
  value: string;
  color?: string;
  icon?: React.ReactNode;
}
export const StatBadge: React.FC<StatBadgeProps> = ({
  label,
  value,
  color = "text-[var(--color-text-secondary)]",
  icon,
}) => (
  <div className="flex flex-col items-center px-3 py-1.5 bg-[var(--color-surface-hover)]/30 rounded-lg">
    <span className="text-3xs text-[var(--color-text-muted)] uppercase tracking-wider">
      {label}
    </span>
    <span
      className={cn("text-sm font-semibold flex items-center gap-1", color)}
    >
      {icon}
      {value}
    </span>
  </div>
);
interface DateRangeButtonProps {
  range: DateRange;
  activeRange: DateRange;
  onClick: (range: DateRange) => void;
  accentColor: string;
}
export const DateRangeButton: React.FC<DateRangeButtonProps> = ({
  range,
  activeRange,
  onClick,
  accentColor,
}) => {
  const labels: Record<DateRange, string> = {
    "7d": "7D",
    "30d": "30D",
    "90d": "90D",
    "180d": "180D",
    "1y": "1Y",
    all: "All",
    custom: "Custom",
  };
  const isActive = activeRange === range;
  return (
    <button
      onClick={() => onClick(range)}
      className={cn(
        "px-2 py-1 text-xs rounded transition-colors",
        isActive
          ? "border"
          : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]",
      )}
      style={
        isActive
          ? {
              backgroundColor: `${accentColor}20`,
              color: accentColor,
              borderColor: `${accentColor}30`,
            }
          : undefined
      }
    >
      {labels[range]}
    </button>
  );
};
interface ChartSkeletonProps {
  height: number;
}
export const ChartSkeleton: React.FC<ChartSkeletonProps> = ({ height }) => (
  <div className="w-full overflow-hidden bg-[var(--color-surface)]/30 border border-[var(--color-border)]/50 rounded-xl p-4">
    <div className="mb-3 flex items-center justify-between">
      <div className="h-5 w-32 bg-[var(--color-surface-hover)] rounded animate-pulse" />
      <div className="flex items-center gap-2">
        <div className="h-6 w-20 bg-[var(--color-surface-hover)] rounded animate-pulse" />
        <div className="h-6 w-32 bg-[var(--color-surface-hover)] rounded animate-pulse" />
      </div>
    </div>
    <div
      className="w-full bg-[var(--color-surface-hover)]/30 rounded animate-pulse"
      style={{ height }}
    />
  </div>
);
interface ChartControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  showMovingAverage?: boolean;
  showMA: boolean;
  onToggleMA: () => void;
  movingAveragePeriod?: number;
  allowExport?: boolean;
  onExportPNG: () => void;
  onExportCSV: () => void;
}
export const ChartControls: React.FC<ChartControlsProps> = ({
  onZoomIn,
  onZoomOut,
  onResetView,
  showMovingAverage = false,
  showMA,
  onToggleMA,
  movingAveragePeriod = 7,
  allowExport = true,
  onExportPNG,
  onExportCSV,
}) => (
  <div className="flex items-center gap-1 border-r border-[var(--color-border-strong)] pr-2">
    {showMovingAverage && (
      <button
        onClick={onToggleMA}
        className={cn(
          "p-1.5 rounded transition-colors text-xs font-medium",
          showMA
            ? "bg-amber-500/20 text-amber-400"
            : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
        )}
        title={`${movingAveragePeriod}-day Moving Average`}
      >
        MA
      </button>
    )}

    <button
      onClick={onZoomIn}
      className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded transition-colors"
      title="Zoom In (+)"
    >
      <ZoomIn size={14} />
    </button>
    <button
      onClick={onZoomOut}
      className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded transition-colors"
      title="Zoom Out (-)"
    >
      <ZoomOut size={14} />
    </button>
    <button
      onClick={onResetView}
      className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded transition-colors"
      title="Reset View (R)"
    >
      <RotateCcw size={14} />
    </button>

    {allowExport && (
      <div className="relative group">
        <button
          className="p-1.5 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)] rounded transition-colors"
          title="Export"
        >
          <Download size={14} />
        </button>
        <div className="absolute right-0 top-full mt-1 py-1 bg-[var(--color-surface-hover)] border border-[var(--color-border-strong)] rounded-[var(--menu-radius)] shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50 min-w-[100px]">
          <button
            onClick={onExportPNG}
            className="w-full px-3 py-1.5 text-xs text-left text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
          >
            Export PNG
          </button>
          <button
            onClick={onExportCSV}
            className="w-full px-3 py-1.5 text-xs text-left text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
          >
            Export CSV
          </button>
        </div>
      </div>
    )}
  </div>
);
interface StatisticsPanelProps {
  statistics: {
    min: number;
    max: number;
    avg: number;
    change: number;
    volatility: number;
  };
}
export const StatisticsPanel: React.FC<StatisticsPanelProps> = ({
  statistics,
}) => (
  <div className="flex flex-wrap items-center gap-2 mb-3 pb-3 border-b border-[var(--color-border)]/50">
    <StatBadge label="Min" value={formatPrice(statistics.min)} />
    <StatBadge label="Max" value={formatPrice(statistics.max)} />
    <StatBadge label="Avg" value={formatPrice(statistics.avg)} />
    <StatBadge
      label="Change"
      value={formatPercentChange(statistics.change)}
      color={statistics.change >= 0 ? "text-emerald-400" : "text-red-400"}
      icon={
        statistics.change >= 0 ? (
          <TrendingUp size={12} />
        ) : statistics.change < 0 ? (
          <TrendingDown size={12} />
        ) : (
          <Minus size={12} />
        )
      }
    />
    <StatBadge
      label="Volatility"
      value={`${statistics.volatility.toFixed(1)}%`}
      color={
        statistics.volatility > 20
          ? "text-amber-400"
          : "text-[var(--color-text-secondary)]"
      }
    />
  </div>
);
interface ChartLegendProps {
  color: string;
  title: string;
  showMA: boolean;
  maDataLength: number;
  movingAveragePeriod: number;
}
export const ChartLegend: React.FC<ChartLegendProps> = ({
  color,
  title,
  showMA,
  maDataLength,
  movingAveragePeriod,
}) => {
  if (!showMA || maDataLength === 0) return null;
  return (
    <div className="mt-2 flex items-center gap-4 text-xs">
      <div className="flex items-center gap-1.5">
        <div className="w-3 h-0.5 rounded" style={{ backgroundColor: color }} />
        <span className="text-[var(--color-text-secondary)]">
          {title.replace(" History", "")}
        </span>
      </div>
      {showMA && maDataLength > 0 && (
        <div className="flex items-center gap-1.5">
          <div
            className="w-3 h-0.5 rounded bg-amber-500"
            style={{ borderStyle: "dashed" }}
          />
          <span className="text-[var(--color-text-secondary)]">
            {movingAveragePeriod}-day MA
          </span>
        </div>
      )}
    </div>
  );
};
interface ChartTooltipProps {
  visible: boolean;
  price: number;
  date: string;
  x: number;
  y: number;
  color: string;
  volume?: number;
  maValue?: number;
  containerWidth: number;
}
export const ChartTooltip: React.FC<ChartTooltipProps> = ({
  visible,
  price,
  date,
  x,
  y,
  color,
  volume,
  maValue,
  containerWidth,
}) => {
  if (!visible) return null;
  return (
    <div
      className="absolute z-50 pointer-events-none bg-[var(--color-surface)]/95 border border-[var(--color-border-strong)] rounded-lg px-3 py-2 shadow-xl backdrop-blur-sm"
      style={{
        left: Math.min(x + 12, containerWidth - 160),
        top: Math.max(y - 80, 60),
      }}
    >
      <div
        className="font-semibold text-sm flex items-center gap-1.5"
        style={{ color }}
      >
        {price.toLocaleString()}
        <RobuxIcon className="w-3.5 h-3.5" />
      </div>
      {maValue !== undefined && (
        <div className="text-amber-400 text-xs mt-0.5">
          MA: {formatPrice(maValue)}
        </div>
      )}
      {volume !== undefined && (
        <div className="text-[var(--color-text-secondary)] text-xs mt-0.5">
          Vol: {volume.toLocaleString()}
        </div>
      )}
      <div className="text-[var(--color-text-muted)] text-xs mt-1">{date}</div>
    </div>
  );
};
interface StatsToggleProps {
  showStats: boolean;
  onToggle: () => void;
}
export const StatsToggle: React.FC<StatsToggleProps> = ({
  showStats,
  onToggle,
}) => (
  <button
    onClick={onToggle}
    className={cn(
      "flex items-center gap-1 px-2 py-1 text-xs rounded transition-colors",
      showStats
        ? "bg-[var(--color-surface-hover)] text-[var(--color-text-primary)]"
        : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]",
    )}
  >
    <BarChart3 size={12} />
    Stats
    <ChevronDown
      size={10}
      className={cn("transition-transform", showStats && "rotate-180")}
    />
  </button>
);
