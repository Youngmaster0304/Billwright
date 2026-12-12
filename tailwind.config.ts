import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        surface: "#f4f5f7",
        panel: "#ffffff",
        ink: "#1c2430",
        muted: "#5d6b7c",
        line: "#dce1e7",
        accent: "#1f4e8c",
        accentSoft: "#e8eef7",
        danger: "#a4232b",
        dangerSoft: "#fbeaea",
        success: "#1f6b45",
        successSoft: "#e6f2ec",
        warn: "#8a5a12",
        warnSoft: "#fbf1df",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      boxShadow: {
        panel: "0 1px 2px rgba(28, 36, 48, 0.06)",
      },
    },
  },
  plugins: [],
};

export default config;
