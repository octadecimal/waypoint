import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sliceFields } from '../plans/plan-status.mjs';
import buildHashHelper from './build-hash.cjs';
import { capacityEvidence } from '../routing/capacity.mjs';
import {
  mergeRoutingPreferences,
  parseRoutingPreferences,
  PROJECT_PREFERENCES_FILE,
} from '../routing/preferences.mjs';
import { PROFILES } from '../routing/profiles.mjs';
import {
  describePoolIdentity,
  displayPoolName,
  mergeCapacityEvidence,
  normalizePoolId,
} from './capacity-store.mjs';
import {
  MILESTONE_KINDS,
  sanitizeMilestone,
  sanitizeMilestoneLabel,
  sanitizeOptionalEpochMs,
  sliceRefPattern,
} from './observations.mjs';
import { readPlanHistory } from './plan-history.mjs';
import { inspectLocalGitRoot, loadProjectPlans } from './plan-source.mjs';
import { canonicalPath } from './registry.mjs';
import { buildSliceSnapshot, computePlanCompletedAt, earliestIso } from './slice-browser.mjs';
import { inspectProjectWorktrees } from './worktrees.mjs';

const activeStates = new Set(['reserved', 'pending', 'started']);
const terminalStates = new Set(['completed', 'cancelled', 'failed']);
const assignmentStates = new Set([...activeStates, ...terminalStates]);
const sessionSources = new Set(['t3', 'claude-hook', 'antigravity-hook', 'codex-hook']);
const runtimeHookSources = new Set(['claude-hook', 'antigravity-hook', 'codex-hook']);
const sha256Pattern = /^[a-f0-9]{64}$/;
const ageLimit = 60 * 60_000;
const MIN_LEARNING_SAMPLES = 10;
const WILSON_Z_95 = 1.96;
const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === 'string' && value.trim() ? value : undefined;
const poolIds = value => list(value).filter(text).map(normalizePoolId);
const iso = value => Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? new Date(value).toISOString() : null;

const { readDashboardBuildInfo } = buildHashHelper;
let cachedBuildInfo;

function readBuildInfo() {
  if (cachedBuildInfo === undefined) {
    cachedBuildInfo = readDashboardBuildInfo();
  }
  return cachedBuildInfo;
}

function keyed(records, key) {
  return new Map(list(records).filter(record => text(record?.[key])).map(record => [record[key], record]));
}

const MILESTONE_ORDER = new Map(MILESTONE_KINDS.map((kind, index) => [kind, index]));
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/g;

function earliestEpochMs(a, b) {
  if (a !== undefined && b !== undefined) return Math.min(a, b);
  return a !== undefined ? a : b;
}

function defaultMilestoneLabel(kind, { prNumber = null, sliceRef = null, planTitle = null, planName = null } = {}) {
  let candidate;
  if (kind === 'pr-opened') {
    candidate = prNumber ? `PR #${prNumber} opened` : sliceRef ? `PR opened · ${sliceRef}` : 'PR opened';
  } else if (kind === 'ci-green') {
    candidate = prNumber ? `CI green · PR #${prNumber}` : sliceRef ? `CI green · ${sliceRef}` : 'CI green';
  } else if (kind === 'pr-merged') {
    candidate = prNumber ? `PR #${prNumber} merged` : sliceRef ? `${sliceRef} merged` : 'PR merged';
  } else {
    const cleanTitle = typeof planTitle === 'string'
      ? planTitle.replace(CONTROL_CHARS, '').trim().slice(0, 100)
      : '';
    const cleanName = typeof planName === 'string'
      ? planName.replace(CONTROL_CHARS, '').trim().slice(0, 100)
      : '';
    candidate = cleanTitle ? `${cleanTitle} finished` : cleanName ? `${cleanName} finished` : 'Plan finished';
  }
  const safe = sanitizeMilestoneLabel(candidate);
  if (safe !== undefined) return safe;
  return candidate.replace(CONTROL_CHARS, '').trim().slice(0, 120) || kind;
}

function deduplicateAndSortMilestones(rawMilestones) {
  const byExactKey = new Map();
  for (const milestone of rawMilestones) {
    const baseKey = JSON.stringify([
      milestone.kind,
      milestone.at,
      milestone.plan ?? '',
      milestone.sliceRef ?? '',
    ]);
    const exactKey = JSON.stringify([baseKey, milestone.prNumber ?? '']);
    if (byExactKey.has(exactKey)) continue;
    // If an identical event already exists without a prNumber and the new one has a prNumber, upgrade it.
    if (milestone.prNumber !== null) {
      const noPrKey = JSON.stringify([baseKey, '']);
      if (byExactKey.has(noPrKey)) {
        byExactKey.delete(noPrKey);
      }
    } else {
      // If an identical event with a prNumber already exists, skip the prNumber-less duplicate.
      const hasWithPr = [...byExactKey.values()].some(
        existing => existing.kind === milestone.kind
          && existing.at === milestone.at
          && existing.plan === milestone.plan
          && existing.sliceRef === milestone.sliceRef
          && existing.prNumber !== null,
      );
      if (hasWithPr) continue;
    }
    byExactKey.set(exactKey, milestone);
  }
  return [...byExactKey.values()].sort((a, b) => {
    const msDiff = Date.parse(a.at) - Date.parse(b.at);
    if (msDiff !== 0) return msDiff;
    const kindDiff = (MILESTONE_ORDER.get(a.kind) ?? 99) - (MILESTONE_ORDER.get(b.kind) ?? 99);
    if (kindDiff !== 0) return kindDiff;
    const planDiff = String(a.plan ?? '').localeCompare(String(b.plan ?? ''));
    if (planDiff !== 0) return planDiff;
    const sliceDiff = String(a.sliceRef ?? '').localeCompare(String(b.sliceRef ?? ''));
    if (sliceDiff !== 0) return sliceDiff;
    const prDiff = (a.prNumber ?? 0) - (b.prNumber ?? 0);
    if (prDiff !== 0) return prDiff;
    return String(a.label ?? '').localeCompare(String(b.label ?? ''));
  });
}

function projectPlans(entry, githubRepo, gitRoot, onPlans) {
  try {
    const { loaded, sources, historyAnchor } = loadProjectPlans(entry.path, { gitRoot });
    onPlans?.(loaded);
    if (!loaded) return { slices: null, sources };
    const declaredFields = sliceFields(loaded.indexText).fields;
    const history = historyAnchor?.commitOid
      ? readPlanHistory(entry.path, historyAnchor.commitOid, { fields: declaredFields })
      : null;
    const slices = buildSliceSnapshot(loaded, {
      project: entry.name,
      githubRepo: /^[\w-]+\/[\w.-]+$/.test(text(githubRepo) ?? '') ? githubRepo : undefined,
      history,
    });
    return { slices, sources, history };
  } catch {
    return { slices: null, sources: {}, history: null };
  }
}

function projectWorktrees(entry, gitRoot, onWorktree) {
  try {
    return inspectProjectWorktrees(entry?.path, { gitRoot, onWorktree });
  } catch {
    return { worktrees: [], sources: { worktrees: 'unavailable' } };
  }
}

function pendingDecision(input) {
  const title = text(input?.title);
  if (!title) return undefined;
  return { title, detail: text(input.detail), checklist: list(input.checklist).filter(text) };
}

function evidenceAt(value, now) {
  if (iso(value) === null || value > now) return 'unverified';
  return now - value >= ageLimit ? 'stale' : 'current';
}

function extractLearning(source) {
  const summary = text(source?.summary);
  if (!summary) return undefined;
  const detail = text(source?.detail);
  return detail ? { summary, detail } : { summary };
}

function validSha256(value) {
  return typeof value === 'string' && sha256Pattern.test(value) ? value : undefined;
}

function finiteTime(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function recordTier(record) {
  if (record.kind !== 'session') return 1;
  if (record.source === 't3') return 2;
  if (runtimeHookSources.has(record.source)) return 3;
  return 4;
}

function deduplicateRecords(latest, details, projectObservedAt, now) {
  const entries = latest.map(record => {
    const task = details.get(record.id) ?? record;
    const observedAt = finiteTime(record.observedAt) ?? finiteTime(projectObservedAt);
    const startedAt = finiteTime(task?.startedAt) ?? finiteTime(record.startedAt);
    const endedAt = finiteTime(task?.endedAt) ?? finiteTime(record.endedAt);
    return {
      record,
      tier: recordTier(record),
      active: activeStates.has(record.state),
      terminal: terminalStates.has(record.state),
      activityEvidence: evidenceAt(record.observedAt ?? projectObservedAt, now),
      observedAt,
      startedAt,
      endedAt,
      sessionKey: validSha256(record.sessionKey),
      worktreeKey: validSha256(record.worktreeKey),
    };
  });

  const survivors = [];
  const suppressed = new Set();
  for (let tier = 1; tier <= 4; tier += 1) {
    for (const lower of entries) {
      if (lower.tier !== tier) continue;
      if (lower.tier === 1) {
        survivors.push(lower);
        continue;
      }
      const isSuppressed = survivors.some(higher => {
        if (higher.tier >= lower.tier) return false;
        const higherActiveCurrent = higher.active && higher.activityEvidence === 'current';
        if (lower.sessionKey && higher.sessionKey && lower.sessionKey === higher.sessionKey) {
          if (higherActiveCurrent) return true;
          if (higher.terminal) {
            const higherEnd = higher.endedAt ?? higher.observedAt;
            const lowerStart = lower.startedAt ?? lower.observedAt;
            if (higherEnd !== undefined && lowerStart !== undefined && higherEnd >= lowerStart) {
              return true;
            }
          }
        }
        if (lower.worktreeKey && higher.worktreeKey && lower.worktreeKey === higher.worktreeKey) {
          if (higherActiveCurrent) return true;
        }
        return false;
      });
      if (isSuppressed) suppressed.add(lower.record);
      else survivors.push(lower);
    }
  }

  return latest.filter(record => !suppressed.has(record));
}

function describeProject(entry, source, now, { taskDetails, onPlans, onWorktree, remember }) {
  const gitRoot = remember('root', () => inspectLocalGitRoot(entry?.path));
  const { slices, sources: planSources, history } = remember('plans', () => (
    projectPlans(entry, source?.githubRepo, gitRoot, onPlans)));
  const { worktrees, sources: worktreeSources } = remember('worktrees', () => (
    projectWorktrees(entry, gitRoot, onWorktree)));
  const byRef = keyed(slices?.slices, 'ref');
  const planByName = new Map(list(slices?.plans).map(plan => [plan.name, plan]));
  const planBySlug = new Map(list(slices?.plans).map(plan => [plan.name.replace(/\.md$/, ''), plan]));
  const details = keyed(source?.tasks, 'id');
  const candidates = keyed(source?.candidates, 'routeId');
  const reasons = keyed(source?.decisions, 'id');
  const records = list(source?.assignments);
  const validRecords = records.filter(
    record => record && typeof record === 'object' && !Array.isArray(record)
      && text(record.id) && assignmentStates.has(record.state),
  );

  // Aggregate earliest verified startedAt and all validated prOpenedAt/ciGreenAt across ALL valid
  // attempts (including earlier failed/retried attempts for the same task ID).
  const taskTimestamps = new Map();
  const planAttemptStarts = new Map();
  const collectedMilestones = [];

  for (const record of validRecords) {
    const taskDetail = details.get(record.id);
    const prOpenedAt = earliestEpochMs(
      sanitizeOptionalEpochMs(record.prOpenedAt, now),
      sanitizeOptionalEpochMs(taskDetail?.prOpenedAt, now),
    );
    const ciGreenAt = earliestEpochMs(
      sanitizeOptionalEpochMs(record.ciGreenAt, now),
      sanitizeOptionalEpochMs(taskDetail?.ciGreenAt, now),
    );
    const existingMeta = taskTimestamps.get(record.id) ?? { prOpenedAt: undefined, ciGreenAt: undefined };
    existingMeta.prOpenedAt = earliestEpochMs(existingMeta.prOpenedAt, prOpenedAt);
    existingMeta.ciGreenAt = earliestEpochMs(existingMeta.ciGreenAt, ciGreenAt);
    taskTimestamps.set(record.id, existingMeta);

    if (record.kind === 'session') continue;

    const rawSliceRef = taskDetail?.sliceRef !== undefined ? taskDetail.sliceRef : record.sliceRef;
    const slice = byRef.get(rawSliceRef);
    const hasForeignSliceRef = rawSliceRef !== undefined && rawSliceRef !== null && !slice;

    const attemptStartedAt = earliestEpochMs(
      sanitizeOptionalEpochMs(record.startedAt, now),
      sanitizeOptionalEpochMs(taskDetail?.startedAt, now),
    );
    if (slice && attemptStartedAt !== undefined) {
      const startedIso = iso(attemptStartedAt);
      if (slice.state !== 'proposed') {
        slice.startedAt = earliestIso([slice.startedAt, startedIso]);
      }
      let starts = planAttemptStarts.get(slice.plan);
      if (!starts) {
        starts = [];
        planAttemptStarts.set(slice.plan, starts);
      }
      starts.push(startedIso);
    }

    if (!hasForeignSliceRef) {
      for (const candidatePrOpen of [
        sanitizeOptionalEpochMs(record.prOpenedAt, now),
        sanitizeOptionalEpochMs(taskDetail?.prOpenedAt, now),
      ]) {
        if (candidatePrOpen !== undefined) {
          collectedMilestones.push({
            kind: 'pr-opened',
            at: iso(candidatePrOpen),
            plan: slice?.plan ?? null,
            sliceRef: slice?.ref ?? null,
            prNumber: null,
            label: defaultMilestoneLabel('pr-opened', { sliceRef: slice?.ref ?? null }),
          });
        }
      }
      for (const candidateCiGreen of [
        sanitizeOptionalEpochMs(record.ciGreenAt, now),
        sanitizeOptionalEpochMs(taskDetail?.ciGreenAt, now),
      ]) {
        if (candidateCiGreen !== undefined) {
          collectedMilestones.push({
            kind: 'ci-green',
            at: iso(candidateCiGreen),
            plan: slice?.plan ?? null,
            sliceRef: slice?.ref ?? null,
            prNumber: null,
            label: defaultMilestoneLabel('ci-green', { sliceRef: slice?.ref ?? null }),
          });
        }
      }
    }
  }

  // Recompute plan startedAt and completedAt rollups after aggregating linked attempt starts,
  // and project verified pr-merged and plan-finished milestones.
  if (slices) {
    for (const slice of slices.slices) {
      if (slice.state === 'merged' && slice.mergedAt) {
        collectedMilestones.push({
          kind: 'pr-merged',
          at: slice.mergedAt,
          plan: slice.plan,
          sliceRef: slice.ref,
          prNumber: slice.mergePr ?? null,
          label: defaultMilestoneLabel('pr-merged', { prNumber: slice.mergePr, sliceRef: slice.ref }),
        });
      }
    }
    for (const plan of slices.plans) {
      const planSlices = slices.slices.filter(slice => slice.plan === plan.name);
      const planHist = history?.plans?.get(plan.name) ?? null;
      plan.startedAt = earliestIso([
        plan.startedAt,
        ...planSlices.flatMap(slice => [slice.authorizedAt, slice.startedAt]),
        ...(planAttemptStarts.get(plan.name) ?? []),
      ]);
      plan.completedAt = computePlanCompletedAt(plan.state, planSlices, planHist);
      if (plan.completedAt) {
        collectedMilestones.push({
          kind: 'plan-finished',
          at: plan.completedAt,
          plan: plan.name,
          sliceRef: null,
          prNumber: null,
          label: defaultMilestoneLabel('plan-finished', { planTitle: plan.title, planName: plan.name }),
        });
      }
    }
  }

  // Independently sanitize optional overlay milestones and drop foreign plan/slice references.
  for (const rawMilestone of list(source?.milestones)) {
    const clean = sanitizeMilestone(rawMilestone, now);
    if (!clean) continue;
    let resolvedPlan = null;
    let resolvedSliceRef = null;
    if (clean.sliceRef !== undefined) {
      const slice = byRef.get(clean.sliceRef);
      if (!slice) continue;
      if (clean.plan !== undefined) {
        const matchedPlan = planByName.get(clean.plan) ?? planBySlug.get(clean.plan);
        if (!matchedPlan || matchedPlan.name !== slice.plan) continue;
      }
      resolvedPlan = slice.plan;
      resolvedSliceRef = slice.ref;
    } else if (clean.plan !== undefined) {
      const matchedPlan = planByName.get(clean.plan) ?? planBySlug.get(clean.plan);
      if (!matchedPlan) continue;
      resolvedPlan = matchedPlan.name;
    } else if (clean.kind === 'plan-finished') {
      continue;
    }
    const prNumber = clean.prNumber ?? null;
    const planMeta = resolvedPlan ? planByName.get(resolvedPlan) : null;
    const label = clean.label ?? defaultMilestoneLabel(clean.kind, {
      prNumber,
      sliceRef: resolvedSliceRef,
      planTitle: planMeta?.title ?? null,
      planName: resolvedPlan,
    });
    collectedMilestones.push({
      kind: clean.kind,
      at: clean.at,
      plan: resolvedPlan,
      sliceRef: resolvedSliceRef,
      prNumber,
      label,
    });
  }

  const milestones = deduplicateAndSortMilestones(collectedMilestones);

  // The ledger is in attempt order. An old failed attempt no longer owns the task.
  const latest = [...keyed(records, 'id').values()].filter(record => assignmentStates.has(record.state));
  const current = deduplicateRecords(latest, details, source?.observedAt, now);
  const observedAt = iso(source?.observedAt);
  const projectEvidence = evidenceAt(source?.observedAt, now);
  const hasSessionRecord = records.some(record => record?.kind === 'session');
  const assignmentSource = !Array.isArray(source?.assignments) ? 'unavailable'
    : projectEvidence === 'stale' ? 'stale'
    : projectEvidence !== 'current' || source.assignmentsComplete === false || hasSessionRecord
        || records.some(record => !text(record?.id) || !assignmentStates.has(record.state))
        ? 'partial' : 'available';
  const tasks = current.map(record => {
    const task = details.get(record.id) ?? record;
    const candidate = candidates.get(record.routeId);
    const reason = reasons.get(record.id);
    const rawSliceRef = task?.sliceRef !== undefined ? task.sliceRef : record.sliceRef;
    const slice = byRef.get(rawSliceRef);
    const sliceRef = slice?.ref
      ?? (typeof rawSliceRef === 'string' && sliceRefPattern.test(rawSliceRef) ? rawSliceRef : undefined);
    const learning = extractLearning(task?.learning) ?? extractLearning(record.learning);
    const isSession = record.kind === 'session';
    const sessionSource = isSession && typeof record.source === 'string' && sessionSources.has(record.source)
      ? record.source : undefined;
    const preserved = taskTimestamps.get(record.id);
    const prOpenedAt = preserved?.prOpenedAt !== undefined ? iso(preserved.prOpenedAt) : undefined;
    const ciGreenAt = preserved?.ciGreenAt !== undefined ? iso(preserved.ciGreenAt) : undefined;
    return {
      ...(isSession ? { id: record.id, kind: 'session' } : {}),
      ...(taskDetails ? {
        id: record.id, attemptId: text(record.attemptId), note: text(record.note), noteAt: iso(record.noteAt) ?? undefined,
      } : {}),
      title: slice?.title ?? text(task?.title) ?? 'Assignment',
      sliceRef,
      status: record.state,
      active: activeStates.has(record.state),
      activityEvidence: evidenceAt(record.observedAt ?? source.observedAt, now),
      assignmentObservedAt: iso(record.observedAt) ?? undefined,
      startedAt: iso(task?.startedAt),
      endedAt: iso(task?.endedAt),
      ...(prOpenedAt ? { prOpenedAt } : {}),
      ...(ciGreenAt ? { ciGreenAt } : {}),
      harness: text(candidate?.harness) ?? text(record.harness),
      model: text(record.actualModelId) ?? text(record.modelId),
      subscription: text(task?.subscription) ?? text(record.subscription),
      role: isSession ? 'Session' : record.kind === 'plan' ? 'Planning' : record.kind === 'review' ? 'Review' : 'Implementation',
      ...(sessionSource ? { source: sessionSource } : {}),
      rationale: text(task?.rationale) ?? text(record.rationale)
        ?? (reason?.routeId === record.routeId ? text(reason?.reason?.code) : undefined),
      learning,
      poolIds: poolIds(record.poolIds),
    };
  });
  const progress = slices && {
    completed: slices.slices.filter(slice => slice.state === 'merged').length, total: slices.slices.length,
    inProgress: slices.slices.filter(slice => slice.state === 'in progress').length,
  };
  return {
    project: {
      id: entry.id, name: entry.name, tasks, progress,
      activeCount: {
        coverage: assignmentSource === 'available' ? 'complete' : 'incomplete',
        verified: tasks.filter(task => task.active && task.activityEvidence === 'current').length,
      },
      decision: pendingDecision(source?.decision),
      sources: {
        plans: !slices ? 'unavailable' : slices.problems.length ? 'partial' : 'available',
        ...planSources,
        ...worktreeSources,
        assignments: assignmentSource,
        assignmentsObservedAt: observedAt,
      },
      worktrees,
      slices,
      milestones,
    },
    reservations: current.filter(record => activeStates.has(record.state)
      && evidenceAt(record.observedAt ?? source.observedAt, now) === 'current')
      .flatMap(record => list(record.reservations).filter(hold => text(hold?.id))),
    pools: poolIds(source?.poolIds),
  };
}

function joinCapacity(observed, projects, workspacePoolIds, now) {
  const mergedObserved = observed ? mergeCapacityEvidence(observed) : null;
  const projectHolds = projects.flatMap(project => project.reservations).map(hold => (
    typeof hold?.poolId === 'string' ? { ...hold, poolId: normalizePoolId(hold.poolId) } : hold
  ));
  const inputs = mergedObserved ? {
    ...mergedObserved,
    now,
    reservations: [...list(mergedObserved.reservations), ...projectHolds],
  } : null;
  const canonical = new Map();
  const pools = new Map();
  const names = keyed(mergedObserved?.pools, 'id');
  let status = mergedObserved ? 'available' : 'unavailable';
  const used = new Set([...poolIds(workspacePoolIds),
    ...projects.flatMap(({ project, pools }) => [...pools, ...project.tasks.flatMap(task => task.poolIds)])]);
  try {
    if (inputs) {
      for (const id of used) {
        const limits = capacityEvidence({ ...inputs, poolIds: [id] });
        canonical.set(id, limits.map(limit => {
          const key = JSON.stringify([limit.poolId, limit.window]);
          const identity = describePoolIdentity(limit.poolId);
          const poolMeta = names.get(limit.poolId);
          const resolvedName = displayPoolName(limit.poolId, poolMeta?.name);
          const resolvedSub = text(poolMeta?.subscription) ?? identity.subscription;
          pools.set(key, {
            id: key,
            groupId: limit.poolId,
            provider: identity.provider,
            name: resolvedName,
            ...(resolvedSub ? { subscription: resolvedSub } : {}),
            window: text(limit.window),
            remaining: limit.remaining,
            unit: text(limit.unit),
            reserved: limit.reserved,
            available: limit.available,
            observedAt: iso(limit.observedAt),
            resetAt: iso(limit.resetAt),
            stale: limit.stale,
          });
          return key;
        }));
      }
      if ([...pools.values()].some(pool => pool.remaining === null)) status = 'partial';
    }
  } catch {
    canonical.clear();
    pools.clear();
    status = 'unavailable';
  }

  for (const id of used) {
    if (canonical.has(id)) continue;
    canonical.set(id, [id]);
    const identity = describePoolIdentity(id);
    pools.set(id, {
      id,
      groupId: id,
      provider: identity.provider,
      ...(identity.name ? { name: identity.name } : {}),
      ...(identity.subscription ? { subscription: identity.subscription } : {}),
      remaining: null,
    });
  }
  for (const { project, pools } of projects) {
    project.poolIds = [...new Set([...pools, ...project.tasks.flatMap(task => task.poolIds)]
      .flatMap(id => canonical.get(id)))];
    for (const task of project.tasks) {
      const subscriptions = new Set(task.poolIds.map(id => text(names.get(id)?.subscription)).filter(Boolean));
      if (task.subscription === undefined && subscriptions.size === 1) [task.subscription] = subscriptions;
      task.poolIds = [...new Set(task.poolIds.flatMap(id => canonical.get(id)))];
    }
  }
  return { pools: [...pools.values()], capacitySource: status };
}

/**
 * Project and capacity readers share one explicit refresh clock and one allowlist.
 *
 * The 4.0 dashboard runs this from a bundle, which has no plugin folder around it, so `buildInfo` can replace
 * what is read from there. `taskDetails` adds each task's ID, attempt and last note. `onPlans` and
 * `onWorktree` receive the loaded plan text, and each verified worktree, that the snapshot itself leaves out.
 * `remember` can give back a copy of what Git said before, instead of calling the function that asks it again.
 *
 * @param {any[]} entries
 * @param {any} evidence
 * @param {string | undefined} projectId
 * @param {number} [now]
 * @param {{
 *   buildInfo?: { upshotVersion: string | null, buildHash: string | null },
 *   taskDetails?: boolean,
 *   onPlans?: (loaded: unknown) => void,
 *   onWorktree?: (worktree: unknown) => void,
 *   remember?: (part: string, read: () => unknown) => any,
 * }} [options]
 */
export function buildDashboardSnapshot(entries, evidence, projectId, now = Date.now(), {
  buildInfo = readBuildInfo(), taskDetails = false, onPlans, onWorktree,
  remember = (_part, read) => read(),
} = {}) {
  const sources = keyed(evidence?.projects, 'id');
  const work = entries.map(entry => describeProject(entry, sources.get(entry.id), now, {
    taskDetails, onPlans, onWorktree, remember,
  }));
  const capacity = joinCapacity(evidence?.capacity, work, evidence?.workspacePoolIds, now);
  const projects = work.map(item => item.project);
  const activeCount = {
    coverage: projects.length && projects.every(project => project.activeCount.coverage === 'complete')
      ? 'complete' : 'incomplete',
    verified: projects.reduce((sum, project) => sum + project.activeCount.verified, 0),
  };
  const { upshotVersion, buildHash } = buildInfo;
  return {
    version: 1,
    ...(upshotVersion ? { upshotVersion } : {}),
    ...(buildHash ? { buildHash } : {}),
    observedAt: iso(now),
    projectId,
    projects,
    activeCount,
    ...capacity,
  };
}

function wilsonInterval95(successes, samples) {
  if (samples === 0) return null;
  const proportion = successes / samples;
  const zSquaredOverN = (WILSON_Z_95 * WILSON_Z_95) / samples;
  const midpoint = proportion + zSquaredOverN / 2;
  const halfWidth = WILSON_Z_95 * Math.sqrt((proportion * (1 - proportion) + zSquaredOverN / 4) / samples);
  const denom = 1 + zSquaredOverN;
  return {
    lower: Math.max(0, (midpoint - halfWidth) / denom),
    upper: Math.min(1, (midpoint + halfWidth) / denom),
  };
}

/** Pure aggregator for local learning outcomes grouped by (role, taskClass, difficulty, host). */
export function summarizeLearningOutcomes(outcomes, { enabled = false, chosen = false } = {}) {
  const projectCounts = new Map();
  const groupMap = new Map();

  for (const entry of list(outcomes)) {
    if (!entry || typeof entry !== 'object') continue;
    const projectId = text(entry.projectId);
    if (projectId) projectCounts.set(projectId, (projectCounts.get(projectId) ?? 0) + 1);
    const host = text(entry.host) ?? null;
    const groupKey = JSON.stringify([entry.role, entry.taskClass, entry.difficulty, host]);
    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        role: entry.role,
        taskClass: entry.taskClass,
        difficulty: entry.difficulty,
        host,
        candidates: new Map(),
      };
      groupMap.set(groupKey, group);
    }
    let candidate = group.candidates.get(entry.modelRevision);
    if (!candidate) {
      candidate = {
        modelRevision: entry.modelRevision,
        samples: 0,
        firstPassAccepted: 0,
        cancellations: 0,
        infrastructureFailures: 0,
      };
      group.candidates.set(entry.modelRevision, candidate);
    }
    if (entry.result === 'cancelled') candidate.cancellations += 1;
    else if (entry.result === 'infrastructure-failure') candidate.infrastructureFailures += 1;
    else {
      candidate.samples += 1;
      if (entry.firstPassAccepted) candidate.firstPassAccepted += 1;
    }
  }

  const groups = [...groupMap.values()].map(group => {
    const candidates = [...group.candidates.values()].map(candidate => ({
      ...candidate,
      rate: candidate.samples > 0 ? candidate.firstPassAccepted / candidate.samples : null,
      interval: wilsonInterval95(candidate.firstPassAccepted, candidate.samples),
    })).sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)
      || b.samples - a.samples
      || String(a.modelRevision).localeCompare(String(b.modelRevision)));

    let preferredModelRevision = null;
    let reason;
    if (!enabled) {
      reason = 'disabled';
    } else if (candidates.length < 2) {
      reason = 'fewer-than-two-candidates';
    } else if (candidates.some(c => c.samples < MIN_LEARNING_SAMPLES)) {
      reason = 'insufficient-samples';
    } else {
      const winner = candidates.find(candidate => candidates.every(other =>
        candidate === other || candidate.interval.lower > other.interval.upper));
      if (winner) {
        preferredModelRevision = winner.modelRevision;
        reason = 'higher-first-pass-acceptance';
      } else {
        reason = 'overlapping-intervals';
      }
    }

    return {
      role: group.role,
      taskClass: group.taskClass,
      difficulty: group.difficulty,
      host: group.host,
      preferredModelRevision,
      reason,
      candidates,
    };
  }).sort((a, b) => String(a.role).localeCompare(String(b.role))
    || String(a.taskClass).localeCompare(String(b.taskClass))
    || String(a.difficulty).localeCompare(String(b.difficulty))
    || String(a.host ?? '').localeCompare(String(b.host ?? '')));

  const projectIds = [...projectCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([projectId, count]) => ({ projectId, count }));

  return {
    enabled: Boolean(enabled),
    chosen: Boolean(chosen),
    totalOutcomes: list(outcomes).length,
    minSamples: MIN_LEARNING_SAMPLES,
    projectIds,
    groups,
    error: null,
  };
}

async function readLearningInsights(home, openStore) {
  try {
    const open = openStore ?? (await import('../routing/learning.mjs')).openLearningStore;
    const state = open(home).inspect();
    return summarizeLearningOutcomes(state.outcomes, { enabled: state.enabled, chosen: state.chosen });
  } catch (error) {
    return {
      enabled: false,
      chosen: false,
      totalOutcomes: 0,
      minSamples: MIN_LEARNING_SAMPLES,
      projectIds: [],
      groups: [],
      error: text(error?.message) ?? 'Could not read local learning store.',
    };
  }
}

function readSafeJsonFile(filePath, label) {
  const stat = lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat) return { present: false, raw: null, revision: null, error: null };
  if (!stat.isFile() || stat.nlink !== 1) {
    return {
      present: true,
      raw: null,
      revision: null,
      error: `Refused ${label}: symlinks and hardlinks are not allowed.`,
    };
  }
  const bytes = readFileSync(filePath);
  const revision = createHash('sha256').update(bytes).digest('hex');
  try {
    const raw = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    return { present: true, raw, revision, error: null };
  } catch (error) {
    return { present: true, raw: null, revision, error: `${label}: ${error.message}` };
  }
}

function readRoutingInsights(entries, home, now) {
  let personal = null;
  let personalRaw = null;
  let personalRevision = null;
  let personalError = null;

  try {
    const personalDir = join(canonicalPath(home), '.upshot-routing');
    const dirStat = lstatSync(personalDir, { throwIfNoEntry: false });
    if (dirStat && !dirStat.isDirectory()) {
      personalError = 'Refused personal routing preferences directory: symlinks are not allowed.';
    } else if (dirStat) {
      const read = readSafeJsonFile(join(personalDir, 'preferences.json'), 'personal routing preferences');
      personalRevision = read.revision;
      personalRaw = read.raw;
      if (read.error) {
        personalError = read.error;
      } else if (read.present) {
        try {
          personal = parseRoutingPreferences(read.raw, 'personal');
        } catch (error) {
          personalError = error.message;
        }
      }
    }
  } catch (error) {
    personalError = text(error?.message) ?? 'Could not read personal routing preferences.';
  }

  const projects = list(entries).map(entry => {
    let project = null;
    let projectError = null;
    try {
      const rootStat = lstatSync(entry.path, { throwIfNoEntry: false });
      if (rootStat) {
        if (canonicalPath(entry.path) !== entry.path) {
          projectError = `Refused ${PROJECT_PREFERENCES_FILE}: project root path is not canonical.`;
        } else {
          const read = readSafeJsonFile(join(entry.path, PROJECT_PREFERENCES_FILE), PROJECT_PREFERENCES_FILE);
          if (read.error) {
            projectError = read.error;
          } else if (read.present) {
            try {
              project = parseRoutingPreferences(read.raw, 'project');
            } catch (error) {
              projectError = error.message;
            }
          }
        }
      }
    } catch (error) {
      projectError = text(error?.message) ?? `Could not read ${PROJECT_PREFERENCES_FILE}.`;
    }
    const effective = mergeRoutingPreferences({ personal, project, now });
    return {
      id: entry.id,
      name: entry.name,
      project,
      projectError,
      effective,
    };
  });

  return {
    personal,
    personalRaw,
    personalRevision,
    personalError,
    projects,
  };
}

/**
 * Opt-in personal insights builder. It loads the learning store only here, so plans commands avoid node:sqlite.
 * A caller without the plugin folder passes its own `openLearningStore`.
 */
export async function buildDashboardInsights(entries, home = homedir(), now = Date.now(), { openLearningStore } = {}) {
  const [learning, routing] = await Promise.all([
    readLearningInsights(home, openLearningStore),
    Promise.resolve(readRoutingInsights(entries, home, now)),
  ]);
  return {
    learning,
    routing,
    profiles: PROFILES.map(row => ({ ...row })),
  };
}
