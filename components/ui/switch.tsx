"use client";

import * as React from "react";
import { cn } from "@/lib/cn";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  className?: string;
  "aria-label"?: string;
}

/**
 * Thin pill-style toggle. iOS/Android-feel — green on, gray off.
 * Used for "Available today" in admin/rider screens.
 */
export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ checked, onCheckedChange, disabled, size = "md", className, ...rest }, ref) => {
    const dims =
      size === "sm" ? "h-5 w-9" : "h-6 w-11";
    const knob =
      size === "sm" ? "h-4 w-4" : "h-5 w-5";
    const translateOn = size === "sm" ? "translate-x-4" : "translate-x-5";
    const translateOff = "translate-x-0.5";

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green/30 disabled:cursor-not-allowed disabled:opacity-50",
          dims,
          checked ? "bg-brand-green" : "bg-muted-foreground/30",
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-block transform rounded-full bg-white shadow transition-transform duration-150",
            knob,
            checked ? translateOn : translateOff,
          )}
        />
      </button>
    );
  },
);
Switch.displayName = "Switch";
