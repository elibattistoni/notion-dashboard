import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTypescript from "eslint-config-next/typescript"

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    // The production CSP blocks inline style attributes (lib/security.ts): style with classes or SVG attributes.
    // Catches an explicit style prop only, not one passed through a spread ({...props}); test/security-smoke.sh
    // checks the server-rendered HTML. A style React sets in the browser goes through element.style,
    // which the CSP allows.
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
  globalIgnores([
    ".next/**",
    "out/**",
    ".next-demo/**",
    "dist-pages/**",
    "coverage/**",
    "next-env.d.ts",
    "src-tauri/target/**",
    "src-tauri/gen/**",
    "spikes/**",
    "scripts/**",
  ]),
])
