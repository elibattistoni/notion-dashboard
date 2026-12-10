// The sidebar's stage filter: which projects it lists. Plain module (no React), so the rules are
// tested on their own; the button row and the saved choice are in components/dashboard/StageFilter.tsx.

import { STAGES, type Project, type Stage } from "./types"

export type StageFilterChoice = Stage | "all"

/** The default: only the projects being worked on. */
export const DEFAULT_STAGE_FILTER: StageFilterChoice = "active"

export const STAGE_FILTER_STORAGE_KEY = "project-stage-filter"

/** The choices in the order the buttons show them. */
export const STAGE_FILTER_CHOICES: readonly StageFilterChoice[] = [...STAGES, "all"]

/** A stored value as a choice, or null when it isn't one (a stage that no longer exists, junk). */
export function parseStageFilter(value: string | null): StageFilterChoice | null {
  return STAGE_FILTER_CHOICES.find(c => c === value) ?? null
}

/**
 * The projects the filter lists. A project without a stage counts as active. The filter is strict: the
 * open project of another stage isn't listed (its page stays open in the main area).
 */
export function filterByStage(projects: Project[], choice: StageFilterChoice): Project[] {
  if (choice === "all") return projects
  return projects.filter(p => (p.stage ?? "active") === choice)
}
