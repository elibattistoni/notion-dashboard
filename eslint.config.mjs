import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTypescript from "eslint-config-next/typescript"

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    // The production CSP blocks inline style attributes (lib/security.ts): style with classes or SVG attributes.
    rules: {
      "react/forbid-dom-props": [
        "error",
        { forbid: [{ propName: "style", message: "Use classes or SVG attributes: the CSP blocks style attributes." }] },
      ],
      "react/forbid-component-props": [
        "error",
        { forbid: [{ propName: "style", message: "Use classes or SVG attributes: the CSP blocks style attributes." }] },
      ],
    },
  },
  // spikes/ and scripts/ are standalone Node packages with their own package.json.
  globalIgnores([".next/**", "out/**", ".next-demo/**", "coverage/**", "next-env.d.ts", "spikes/**", "scripts/**"]),
])
