import type { Config } from "jest"
import nextJest from "next/jest.js"

const createJestConfig = nextJest({ dir: "./" })

const config: Config = {
  testPathIgnorePatterns: ["/node_modules/", "/spikes/", "/scripts/", "/src-tauri/"],
  modulePathIgnorePatterns: ["<rootDir>/src-tauri/target/"],
  coverageProvider: "v8",
  testEnvironment: "jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  // "server-only" throws outside a React Server Components build; in tests it is a no-op.
  moduleNameMapper: { "^server-only$": "<rootDir>/test/server-only.ts", "^@/(.*)$": "<rootDir>/$1" },
}

export default createJestConfig(config)
