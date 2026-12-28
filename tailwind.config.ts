import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    container: {
      center: true,
      padding: "1rem",
      screens: { "2xl": "1280px" },
    },
    extend: {
      colors: {
        // Black primary + green accent (matches the emerald veg dot + ADD
        // button used across the customer surfaces). Token names are kept
        // (brand.green / brand.gold / accent.lime) so the legacy class
        // surface across the codebase still resolves; the values are
        // remapped to the new palette.
        brand: {
          green: "#1B1B1B",
          "green-dark": "#000000",
          "green-light": "#3A3A3A",
          gold: "#059669",
          "gold-light": "#10B981",
          cream: "#F1FBF6",
        },
        accent: {
          lime: "#059669",
          "lime-dark": "#047857",
          "lime-soft": "#D1FAE5",
          ink: "#0A0A0A",
          "ink-soft": "#1A1A1A",
        },
        success: "#16a34a",
        warning: "#d97706",
        danger: "#dc2626",
        border: "#e5e7eb",
        input: "#e5e7eb",
        ring: "#059669",
        background: "#ffffff",
        foreground: "#111827",
        muted: { DEFAULT: "#f9fafb", foreground: "#6b7280" },
      },
      fontFamily: {
        sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      borderRadius: {
        lg: "12px",
        md: "10px",
        sm: "8px",
      },
      keyframes: {
        "accordion-down": { from: { height: "0" }, to: { height: "var(--radix-accordion-content-height)" } },
        "accordion-up": { from: { height: "var(--radix-accordion-content-height)" }, to: { height: "0" } },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
