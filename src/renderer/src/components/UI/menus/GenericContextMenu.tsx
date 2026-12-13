import { AnimatePresence, motion } from "framer-motion";
import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
export interface ContextMenuItem {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  variant?: "default" | "danger";
  disabled?: boolean;
}
export interface ContextMenuSection {
  items: ContextMenuItem[];
}
interface GenericContextMenuProps {
  position: {
    x: number;
    y: number;
  } | null;
  sections: ContextMenuSection[];
  onClose: () => void;
  width?: number;
}
const GenericContextMenu: React.FC<GenericContextMenuProps> = ({
  position,
  sections,
  onClose,
  width = 200,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!position) return;
    triggerRef.current = document.activeElement as HTMLElement | null;
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
  }, [position]);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    if (position) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [position, onClose]);
  if (!position) return null;
  const menuHeight =
    sections.reduce((acc, section) => acc + section.items.length * 32 + 8, 0) +
    16;
  const x = Math.max(10, Math.min(position.x, window.innerWidth - width - 10));
  const y = Math.max(
    10,
    Math.min(position.y, window.innerHeight - menuHeight - 10),
  );
  return createPortal(
    <AnimatePresence>
      {position && (
        <motion.div
          ref={menuRef}
          role="menu"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
              triggerRef.current?.focus();
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
              return;
            const items = Array.from(
              menuRef.current?.querySelectorAll<HTMLButtonElement>(
                "button:not(:disabled)",
              ) ?? [],
            );
            if (!items.length) return;
            event.preventDefault();
            const current = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (current +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      items.length) %
                    items.length;
            items[next].focus();
          }}
          initial={{ opacity: 0, y: 4, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.98 }}
          transition={{ type: "spring", bounce: 0, duration: 0.2 }}
          className="fixed z-popover bg-[var(--color-surface)]/85 backdrop-blur-md border border-[var(--color-border-strong)] rounded-xl shadow-lg overflow-hidden"
          style={{
            top: y,
            left: x,
            width,
            maxHeight: Math.max(80, window.innerHeight - 20),
            overflowY: "auto",
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div className="p-1.5">
            {sections.map((section, sectionIndex) => (
              <React.Fragment key={sectionIndex}>
                {sectionIndex > 0 && (
                  <div className="h-px bg-[var(--color-border)] my-1" />
                )}
                {section.items.map((item, itemIndex) => (
                  <button
                    key={itemIndex}
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={() => {
                      item.onClick();
                      onClose();
                      triggerRef.current?.focus();
                    }}
                    className={`pressable w-full text-left px-2 py-1.5 text-2xs flex items-center gap-2 rounded-md transition-colors ${
                      item.variant === "danger"
                        ? "text-red-400 hover:bg-red-500/10 hover:text-red-300"
                        : "text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)]"
                    }`}
                  >
                    {item.icon}
                    <span className="font-medium">{item.label}</span>
                  </button>
                ))}
              </React.Fragment>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
};
export default GenericContextMenu;
