import { motion } from "framer-motion";
import { LucideIcon } from "lucide-react";
import { useMotionDuration } from "../../../lib/motion";
import { cn } from "../../../lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "../display/Tooltip";
interface SidebarItemProps {
  icon: LucideIcon;
  label: string;
  isActive: boolean;
  isCollapsed: boolean;
  onClick: () => void;
  count?: number;
  disableLayoutAnimation?: boolean;
}
const SidebarItem = ({
  icon: Icon,
  label,
  isActive,
  isCollapsed,
  onClick,
  count,
  disableLayoutAnimation = false,
}: SidebarItemProps) => {
  const motionDuration = useMotionDuration();
  const shouldAnimateLayout = !disableLayoutAnimation && !isCollapsed;
  const layoutProp = shouldAnimateLayout ? "position" : false;
  const layoutTransition = shouldAnimateLayout
    ? { layout: { duration: motionDuration(0.18) } }
    : undefined;
  const content = (
    <motion.button
      type="button"
      layout={layoutProp}
      transition={layoutTransition}
      onClick={onClick}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "relative group w-full flex items-center h-10 mb-0.5 rounded-lg mx-2 transition-all duration-200",
        isCollapsed ? "justify-center px-0 w-auto mx-2" : "px-3 gap-3",
        isActive
          ? "text-[var(--color-text-primary)]"
          : "text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]",
      )}
      style={
        isCollapsed
          ? { width: "calc(100% - 16px)" }
          : { width: "calc(100% - 16px)" }
      }
    >
      {isActive &&
        (shouldAnimateLayout ? (
          <motion.span
            layoutId="sidebar-active-surface"
            className="absolute inset-0 rounded-lg bg-[rgba(var(--accent-color-rgb),0.1)] shadow-[inset_0_0_0_1px_rgba(var(--accent-color-rgb),0.15)]"
            transition={{ type: "spring", bounce: 0, duration: 0.32 }}
          />
        ) : (
          <span className="absolute inset-0 rounded-lg bg-[rgba(var(--accent-color-rgb),0.1)] shadow-[inset_0_0_0_1px_rgba(var(--accent-color-rgb),0.15)]" />
        ))}
      {isActive && (
        <motion.div
          className={cn(
            "absolute top-1/2 -translate-y-1/2 bg-[var(--accent-color)]",
            isCollapsed
              ? "left-[6px] w-[3px] h-5 rounded-full"
              : "left-0 w-[3px] h-5 rounded-r-full",
          )}
          initial={{ opacity: 0, scaleY: 0.5 }}
          animate={{ opacity: 1, scaleY: 1 }}
          exit={{ opacity: 0, scaleY: 0.5 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        />
      )}

      <motion.div
        animate={{ scale: isActive ? 1.08 : 1 }}
        whileHover={{ scale: isActive ? 1.14 : 1.06 }}
        whileTap={{ scale: 0.94 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 shrink-0"
      >
        <Icon
          size={18}
          strokeWidth={isActive ? 2.25 : 1.85}
          className={cn(
            "transition-colors duration-200",
            isActive ? "text-[var(--accent-color-text)] accent-glow-icon" : "",
          )}
        />
      </motion.div>

      <span
        className={cn(
          "font-medium text-sm whitespace-nowrap overflow-hidden transition-all duration-200 origin-left relative z-10 flex items-center gap-2",
          isActive && "text-gradient-accent",
          isCollapsed ? "opacity-0 w-0" : "opacity-100 w-auto",
        )}
      >
        {label}
        {count !== undefined && !isCollapsed && (
          <span className="text-xs font-normal text-[var(--color-text-muted)] bg-[var(--color-surface-muted)] px-1.5 py-0.5 rounded-md border border-[var(--color-border)]">
            {count}
          </span>
        )}
      </span>
    </motion.button>
  );
  if (isCollapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{content}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          {label}
          {count !== undefined && ` (${count})`}
        </TooltipContent>
      </Tooltip>
    );
  }
  return content;
};
export default SidebarItem;
