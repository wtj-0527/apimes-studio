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
import { applyMesAgentBrand } from '../../shared/branding/mes-brand'

export const BOT_TEMPLATE_SKILL_TEXT: Record<BotTemplateSkill, string> = {
  'bug-reproduction': applyMesAgentBrand(bugReproduction),
  'ci-failure-triage': applyMesAgentBrand(ciFailureTriage),
  'dependency-upgrade': applyMesAgentBrand(dependencyUpgrade),
  'feedback-themes': applyMesAgentBrand(feedbackThemes),
  'incident-timeline': applyMesAgentBrand(incidentTimeline),
  'issue-triage': applyMesAgentBrand(issueTriage),
  'pr-review-checklist': applyMesAgentBrand(prReviewChecklist),
  'release-notes-style': applyMesAgentBrand(releaseNotesStyle),
  'release-readiness': applyMesAgentBrand(releaseReadiness),
  'security-checklist': applyMesAgentBrand(securityChecklist),
  'spec-format': applyMesAgentBrand(specFormat),
  'status-brief': applyMesAgentBrand(statusBrief),
  'workspace-hygiene': applyMesAgentBrand(workspaceHygiene)
}
