// Our own SKILL.md for each template skill, written into a template bot's home.
import type { BotTemplateSkill } from '../../shared/bots/bot-templates'
import { SKILL as bugReproduction } from './bot-template-skills/bug-reproduction'
import { SKILL as ciFailureTriage } from './bot-template-skills/ci-failure-triage'
import { SKILL as dependencyUpgrade } from './bot-template-skills/dependency-upgrade'
import { SKILL as feedbackThemes } from './bot-template-skills/feedback-themes'
import { SKILL as incidentTimeline } from './bot-template-skills/incident-timeline'
import { SKILL as issueTriage } from './bot-template-skills/issue-triage'
import { SKILL as prReviewChecklist } from './bot-template-skills/pr-review-checklist'
import { SKILL as releaseNotesStyle } from './bot-template-skills/release-notes-style'
import { SKILL as releaseReadiness } from './bot-template-skills/release-readiness'
import { SKILL as securityChecklist } from './bot-template-skills/security-checklist'
import { SKILL as specFormat } from './bot-template-skills/spec-format'
import { SKILL as statusBrief } from './bot-template-skills/status-brief'
import { SKILL as workspaceHygiene } from './bot-template-skills/workspace-hygiene'
import { applyMesBrand } from '../../shared/branding/mes-brand'

export const BOT_TEMPLATE_SKILL_TEXT: Record<BotTemplateSkill, string> = {
  'bug-reproduction': applyMesBrand(bugReproduction),
  'ci-failure-triage': applyMesBrand(ciFailureTriage),
  'dependency-upgrade': applyMesBrand(dependencyUpgrade),
  'feedback-themes': applyMesBrand(feedbackThemes),
  'incident-timeline': applyMesBrand(incidentTimeline),
  'issue-triage': applyMesBrand(issueTriage),
  'pr-review-checklist': applyMesBrand(prReviewChecklist),
  'release-notes-style': applyMesBrand(releaseNotesStyle),
  'release-readiness': applyMesBrand(releaseReadiness),
  'security-checklist': applyMesBrand(securityChecklist),
  'spec-format': applyMesBrand(specFormat),
  'status-brief': applyMesBrand(statusBrief),
  'workspace-hygiene': applyMesBrand(workspaceHygiene)
}
