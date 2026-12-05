import { defineConfig, globalIgnores } from "eslint/config"
import nextVitals from "eslint-config-next/core-web-vitals"
import nextTypescript from "eslint-config-next/typescript"

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  // spikes/ and scripts/ are standalone Node packages with their own package.json.
  globalIgnores([
    ".next/**",
    "out/**",
    ".next-demo/**",
    "dist-pages/**",
    "coverage/**",
    "next-env.d.ts",
    "spikes/**",
    "scripts/**",
  ]),
])
