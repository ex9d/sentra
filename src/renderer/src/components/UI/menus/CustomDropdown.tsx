import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMotionDuration } from "../../../lib/motion";
export interface DropdownOption {
  value: string;
  label: string;
  labelNode?: React.ReactNode;
  subLabel?: string;
  subLabelNode?: React.ReactNode;
  icon?: React.ReactNode;
}
interface CustomDropdownProps {
  options: DropdownOption[];
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  isLoading?: boolean;
  disabled?: boolean;
  /** Accessible name for the trigger when no visible <label> is associated. */
  ariaLabel?: string;
}
const CustomDropdown: React.FC<CustomDropdownProps> = ({
  options,
  value,
  onChange,
  placeholder = "Select...",
  className = "",
  buttonClassName,
  isLoading = false,
  disabled = false,
  ariaLabel,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const menuId = React.useId();
  const motionDuration = useMotionDuration();
  const [menuPosition, setMenuPosition] = useState({
    top: 0,
    left: 0,
    width: 0,
  });
  const [menuRadius, setMenuRadius] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const isOutsideDropdown =
        dropdownRef.current && !dropdownRef.current.contains(target);
      const isOutsideMenu =
        menuRef.current && !menuRef.current.contains(target);
      if (isOutsideDropdown && (isOutsideMenu || !menuRef.current)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);
  useEffect(() => {
    if (isOpen && dropdownRef.current && menuRef.current) {
      const computed = window.getComputedStyle(dropdownRef.current);
      const menuRadiusValue = computed.getPropertyValue("--menu-radius").trim();
      setMenuRadius(menuRadiusValue || null);
      const rect = dropdownRef.current.getBoundingClientRect();
      const menuWidth = Math.max(rect.width, 200);
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      let left = rect.left;
      let top = rect.bottom + 8;
      if (left + menuWidth > viewportWidth - 16) {
        left = Math.max(16, rect.right - menuWidth);
      }
      const menuHeight = Math.min(
        menuRef.current.scrollHeight + 12,
        viewportHeight * 0.75,
      );
      if (top + menuHeight > viewportHeight - 16) {
        top = Math.max(16, rect.top - menuHeight - 8);
      }
      setMenuPosition({ top, left, width: rect.width });
    }
  }, [isOpen]);
  const selectedOption = options.find((opt) => opt.value === value);
  const openMenu = (index?: number) => {
    if (disabled || isLoading) return;
    const selectedIndex = options.findIndex((opt) => opt.value === value);
    setIsOpen(true);
    setActiveIndex(
      index ?? (selectedIndex >= 0 ? selectedIndex : options.length ? 0 : -1),
    );
  };
  const closeMenu = () => {
    setIsOpen(false);
    setActiveIndex(-1);
  };
  const commitActive = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    closeMenu();
  };
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || isLoading) return;
    const lastIndex = options.length - 1;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!isOpen) openMenu();
        else setActiveIndex((index) => (index >= lastIndex ? 0 : index + 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!isOpen) openMenu(lastIndex);
        else setActiveIndex((index) => (index <= 0 ? lastIndex : index - 1));
        break;
      case "Home":
        if (!isOpen) return;
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        if (!isOpen) return;
        event.preventDefault();
        setActiveIndex(lastIndex);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (isOpen) commitActive(activeIndex);
        else openMenu();
        break;
      case "Escape":
        if (isOpen) {
          event.preventDefault();
          closeMenu();
        }
        break;
      case "Tab":
        if (isOpen) closeMenu();
        break;
    }
  };
  const defaultButtonClasses = `h-8 px-2.5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-[var(--control-radius)] text-[13px] transition-all hover:border-[var(--color-border-strong)] focus:outline-none focus:ring-1 focus:ring-[var(--accent-color)] focus:border-[var(--accent-color)] shadow-sm ${
    isOpen
      ? "border-[var(--accent-color)] ring-1 ring-[var(--accent-color)]"
      : ""
  }`;
  const menuElement = (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          ref={menuRef}
          role="listbox"
          id={menuId}
          aria-activedescendant={
            activeIndex >= 0 ? `${menuId}-option-${activeIndex}` : undefined
          }
          initial={{ opacity: 0, y: 8, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.95 }}
          transition={{ duration: motionDuration(0.15), ease: "easeOut" }}
          className="fixed bg-[var(--color-surface)] border border-[var(--color-border)] rounded-[var(--menu-radius)] shadow-2xl z-popover overflow-hidden"
          style={{
            top: menuPosition.top,
            left: menuPosition.left,
            minWidth: menuPosition.width,
            maxWidth: "min(300px, calc(100vw - 32px))",
            borderRadius: menuRadius || "var(--menu-radius)",
            ...(menuRadius
              ? ({
                  ["--menu-radius" as any]: menuRadius,
                } as React.CSSProperties)
              : {}),
          }}
        >
          <div className="p-1 max-h-60 overflow-y-auto scrollbar-thin">
            {options.map((option, index) => (
              <button
                type="button"
                key={option.value}
                role="option"
                id={`${menuId}-option-${index}`}
                aria-selected={value === option.value}
                tabIndex={-1}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => {
                  onChange(option.value);
                  setIsOpen(false);
                  setActiveIndex(-1);
                }}
                className={`w-full text-left px-2 py-1.5 text-2xs flex items-center justify-between rounded-[calc(var(--menu-radius)-4px)] transition-colors ${
                  value === option.value
                    ? "bg-[var(--accent-color)]/10 text-[var(--accent-color-text)]"
                    : "text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                } ${activeIndex === index ? "bg-[var(--color-surface-hover)]" : ""}`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {option.icon && (
                    <span className="shrink-0">{option.icon}</span>
                  )}
                  <div className="flex flex-col items-start min-w-0 flex-1 overflow-hidden">
                    <span className="font-medium truncate w-full">
                      {option.labelNode ?? option.label}
                    </span>
                    {(option.subLabelNode || option.subLabel) && (
                      <span
                        className={`text-xs truncate w-full ${value === option.value ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-muted)]/80"}`}
                      >
                        {option.subLabelNode ?? option.subLabel}
                      </span>
                    )}
                  </div>
                </div>
                {value === option.value && (
                  <Check
                    size={14}
                    className="shrink-0 ml-2 text-[var(--color-text-muted)]"
                  />
                )}
              </button>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      {ariaLabel && (
        <span id={`${menuId}-label`} className="sr-only">
          {ariaLabel}
        </span>
      )}
      <button
        type="button"
        onClick={() => (isOpen ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
        disabled={disabled || isLoading}
        // Reference the field label *and* the current value so the accessible
        // name reads like "Default installation Custom Player" instead of
        // hiding the selected label from assistive tech.
        aria-labelledby={
          ariaLabel ? `${menuId}-label ${menuId}-value` : undefined
        }
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        className={`pressable w-full flex items-center justify-between ${buttonClassName || defaultButtonClasses} ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
        style={{ borderRadius: "var(--control-radius)" }}
      >
        <div
          id={`${menuId}-value`}
          className="flex items-center gap-2 truncate pr-4"
        >
          {isLoading ? (
            <Loader2
              size={14}
              className="animate-spin text-[var(--color-text-muted)]"
            />
          ) : selectedOption ? (
            <div className="flex items-center gap-2 truncate">
              {selectedOption.icon && (
                <span className="shrink-0">{selectedOption.icon}</span>
              )}
              <span className="text-[var(--color-text-primary)] font-bold truncate">
                {selectedOption.labelNode ?? selectedOption.label}
              </span>
            </div>
          ) : (
            <span className="text-[var(--color-text-muted)]">
              {placeholder}
            </span>
          )}
        </div>
        <ChevronDown
          size={16}
          className={`text-[var(--color-text-muted)] shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {createPortal(menuElement, document.body)}
    </div>
  );
};
export default CustomDropdown;
