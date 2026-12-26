// The project checks lintProject runs after the per-file lint. Owner: WP0. Tracks fill in their
// own check file and set ready: true there; this list does not change.

import type { ProjectCheck } from "../project.js";
import { AGENT_CONFIG_CHECK } from "./agent-config.js";
import { CLAUDE_CONFIG_CHECK } from "./claude-config.js";
import { DRIFT_CHECK } from "./drift.js";
import { ENFORCEMENT_CHECK } from "./enforcement.js";
import { NESTED_CHECK } from "./nested.js";
import { PLUGIN_MANIFEST_CHECK } from "./plugin-manifest.js";
import { REVIEW_MD_CHECK } from "./review-md.js";
import { SKILLS_CHECK } from "./skills.js";
import { SKILL_TRIGGERS_CHECK } from "./skill-triggers.js";
import { SKILL_FIELDS_CHECK } from "./skill-fields.js";
import { SKILL_FILES_CHECK } from "./skill-files.js";
import { UNLOADED_CHECK } from "./unloaded.js";

export const PROJECT_CHECKS: readonly ProjectCheck[] = [DRIFT_CHECK, NESTED_CHECK, SKILLS_CHECK, AGENT_CONFIG_CHECK, SKILL_TRIGGERS_CHECK, CLAUDE_CONFIG_CHECK, UNLOADED_CHECK, SKILL_FILES_CHECK, REVIEW_MD_CHECK, SKILL_FIELDS_CHECK, PLUGIN_MANIFEST_CHECK, ENFORCEMENT_CHECK];
