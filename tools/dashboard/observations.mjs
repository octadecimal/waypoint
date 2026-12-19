import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { privateDirectory, readLocalJson, writePrivate } from './registry.mjs';

export const runIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const filePattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.json$/;
export const tokenPattern = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
export const sliceRefPattern = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9.-]*$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const sessionSources = new Set(['t3', 'claude-hook', 'antigravity-hook', 'codex-hook']);
const controlChars = /[\x00-\x1f\x7f-\x9f]/;
export const assignmentStates = ['reserved', 'pending', 'started', 'completed', 'cancelled', 'failed'];
const terminal = state => assignmentStates.indexOf(state) >= 3;
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const isTime = (value, now) => Number.isSafeInteger(value) && value >= 0 && value <= now;

/** A task's last checkpoint in one line. Only the 4.0 dashboard shows it, with the time of its report. */
export const MAX_NOTE_LENGTH = 120;

export const MILESTONE_KINDS = Object.freeze(['pr-opened', 'ci-green', 'pr-merged', 'plan-finished']);
const milestoneKinds = new Set(MILESTONE_KINDS);
const planNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const strictIsoPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

export function sanitizeOptionalEpochMs(value, now) {
  return isTime(value, now) ? value : undefined;
}

export function sanitizeMilestoneTimestamp(value, now) {
  if (typeof value === 'number') {
    return isTime(value, now) ? new Date(value).toISOString() : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = strictIsoPattern.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (calendarCheck.getUTCFullYear() !== year
    || calendarCheck.getUTCMonth() !== month - 1
    || calendarCheck.getUTCDate() !== day) {
    return null;
  }
  if (match[8] !== 'Z') {
    const tzHour = Number(match[8].slice(1, 3));
    const tzMinute = Number(match[8].slice(4, 6));
    if (tzHour > 23 || tzMinute > 59) return null;
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms) || ms < 0 || ms > now) return null;
  return new Date(ms).toISOString();
}

export function sanitizeMilestoneLabel(value) {
  return printableField(value, 120);
}

/** Validate one optional overlay milestone entry against closed allowlists and clock bounds. */
export function sanitizeMilestone(record, now) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (typeof record.kind !== 'string' || !milestoneKinds.has(record.kind)) return null;
  const at = sanitizeMilestoneTimestamp(record.at, now);
  if (at === null) return null;
  const out = { kind: record.kind, at };
  if (record.plan !== undefined && record.plan !== null) {
    if (typeof record.plan !== 'string' || !planNamePattern.test(record.plan) || record.plan.includes('..')) {
      return null;
    }
    out.plan = record.plan;
  }
  if (record.sliceRef !== undefined && record.sliceRef !== null) {
    if (!matches(record.sliceRef, sliceRefPattern)) return null;
    out.sliceRef = record.sliceRef;
  }
  if (Number.isSafeInteger(record.prNumber) && record.prNumber > 0) {
    out.prNumber = record.prNumber;
  }
  const label = sanitizeMilestoneLabel(record.label);
  if (label !== undefined) {
    out.label = label;
  }
  return out;
}

export function sanitizeMilestones(records, now) {
  if (!Array.isArray(records)) return [];
  return records.map(record => sanitizeMilestone(record, now)).filter(Boolean);
}

const CARRY_FORWARD_FIELDS = [
  'startedAt',
  'kind',
  'source',
  'sessionKey',
  'worktreeKey',
  'sliceRef',
  'title',
  'modelId',
  'actualModelId',
  'harness',
  'subscription',
  'rationale',
  'learning',
  'poolIds',
  'sequence',
  'note',
  'noteAt',
];

const STALE_LOCK_MS = 30_000;
const LOCK_TIMEOUT_MS = 10_000;
const SESSION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSION_HISTORICAL = 200;

const sleepCell = new Int32Array(new SharedArrayBuffer(4));

function pauseMs(ms) {
  Atomics.wait(sleepCell, 0, 0, ms);
}

export function printableField(value, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength || controlChars.test(value)) {
    return undefined;
  }
  return value;
}

export function compareAttempts(a, b) {
  const firstA = a.firstObservedAt ?? a.observedAt ?? 0;
  const firstB = b.firstObservedAt ?? b.observedAt ?? 0;
  if (firstA !== firstB) return firstA - firstB;
  const seqA = Number.isSafeInteger(a.sequence) ? a.sequence : 0;
  const seqB = Number.isSafeInteger(b.sequence) ? b.sequence : 0;
  if (seqA !== seqB) return seqA - seqB;
  const obsA = a.observedAt ?? 0;
  const obsB = b.observedAt ?? 0;
  if (obsA !== obsB) return obsA - obsB;
  return String(a.attemptId ?? '').localeCompare(String(b.attemptId ?? ''));
}

export function sanitizeAttempt(record, observedAt, now) {
  if (!matches(record?.id, tokenPattern) || !matches(record.attemptId, tokenPattern) || !assignmentStates.includes(record.state)) {
    throw new Error('Invalid dashboard assignment identity or state.');
  }
  const attempt = { id: record.id, attemptId: record.attemptId, state: record.state, observedAt };
  if (record.kind === 'plan' || record.kind === 'review' || record.kind === 'session') attempt.kind = record.kind;
  if (attempt.kind === 'session' && typeof record.source === 'string' && sessionSources.has(record.source)) {
    attempt.source = record.source;
  }
  if (matches(record.sessionKey, sha256Pattern)) attempt.sessionKey = record.sessionKey;
  if (matches(record.worktreeKey, sha256Pattern)) attempt.worktreeKey = record.worktreeKey;
  if (Number.isSafeInteger(record.sequence) && record.sequence >= 0) attempt.sequence = record.sequence;
  for (const field of ['modelId', 'actualModelId', 'harness']) {
    if (matches(record[field], tokenPattern)) attempt[field] = record[field];
  }
  if (matches(record.sliceRef, sliceRefPattern)) attempt.sliceRef = record.sliceRef;
  if (typeof record.title === 'string' && record.title.length <= 160 && !/[\x00-\x1f\x7f]/.test(record.title)) {
    attempt.title = record.title;
  }
  const subscription = printableField(record.subscription, 80);
  if (subscription !== undefined) attempt.subscription = subscription;
  const rationale = printableField(record.rationale, 400);
  if (rationale !== undefined) attempt.rationale = rationale;
  const note = printableField(record.note, MAX_NOTE_LENGTH);
  if (note !== undefined) {
    attempt.note = note;
    attempt.noteAt = isTime(record.noteAt, observedAt) ? record.noteAt : observedAt;
  }
  if (record.learning && typeof record.learning === 'object' && !Array.isArray(record.learning)) {
    const summary = printableField(record.learning.summary, 160);
    if (summary !== undefined) {
      const detail = printableField(record.learning.detail, 400);
      attempt.learning = detail !== undefined ? { summary, detail } : { summary };
    }
  }
  for (const field of ['startedAt', 'endedAt', 'prOpenedAt', 'ciGreenAt']) {
    const ts = sanitizeOptionalEpochMs(record[field], now);
    if (ts !== undefined) attempt[field] = ts;
  }
  if (Array.isArray(record.poolIds)) attempt.poolIds = record.poolIds.filter(id => matches(id, tokenPattern));
  return attempt;
}

function readRun(path, projectId, runId, now) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error('Unsafe dashboard observation file.');
  }
  const input = readLocalJson(path);
  if (input?.version !== 1 || input.projectId !== projectId || input.runId !== runId
    || !isTime(input.observedAt, now) || !Array.isArray(input.assignments)) {
    throw new Error('Invalid stored dashboard observation.');
  }
  const assignments = input.assignments.map(record => {
    if (!isTime(record?.observedAt, input.observedAt) || !isTime(record.firstObservedAt, record.observedAt)) {
      throw new Error('Invalid stored assignment time.');
    }
    return { ...sanitizeAttempt(record, record.observedAt, now), firstObservedAt: record.firstObservedAt };
  });
  return { observedAt: input.observedAt, assignments };
}

function earliestEpochMs(a, b) {
  const aOk = Number.isSafeInteger(a) && a >= 0;
  const bOk = Number.isSafeInteger(b) && b >= 0;
  if (aOk && bOk) return Math.min(a, b);
  if (aOk) return a;
  if (bOk) return b;
  return undefined;
}

export function mergeAttempt(attempts, next) {
  const previous = attempts.get(next.attemptId);
  if (!previous) {
    attempts.set(next.attemptId, next);
    return;
  }
  if (previous.id !== next.id) throw new Error('Dashboard attempt ID was reused for another task.');
  const advances = next.observedAt >= previous.observedAt
    && assignmentStates.indexOf(next.state) >= assignmentStates.indexOf(previous.state);
  const nextWins = !terminal(previous.state) && (terminal(next.state) || advances);
  const merged = nextWins ? { ...next } : { ...previous };
  if (nextWins) {
    for (const field of CARRY_FORWARD_FIELDS) {
      if (merged[field] === undefined && previous[field] !== undefined) {
        if (field === 'source' && merged.kind !== 'session') continue;
        merged[field] = previous[field];
      }
    }
  }
  merged.firstObservedAt = Math.min(previous.firstObservedAt, next.firstObservedAt);
  for (const field of ['prOpenedAt', 'ciGreenAt']) {
    const preserved = earliestEpochMs(previous[field], next[field]);
    if (preserved !== undefined) merged[field] = preserved;
  }
  attempts.set(next.attemptId, merged);
}

function withRunLock(lockPath, fn, lockTimeoutMs = LOCK_TIMEOUT_MS) {
  const timeoutMs = Number.isFinite(lockTimeoutMs) && lockTimeoutMs >= 0 ? lockTimeoutMs : LOCK_TIMEOUT_MS;
  const lockPayload = JSON.stringify({ pid: process.pid, token: randomUUID() });
  const lockDeadline = Date.now() + timeoutMs;
  let acquired = false;
  for (let attempt = 0; ; attempt += 1) {
    try {
      writeFileSync(lockPath, lockPayload, { flag: 'wx', mode: 0o600 });
      acquired = true;
      break;
    } catch (error) {
      const retryable = error?.code === 'EEXIST'
        || (process.platform === 'win32' && (error?.code === 'EPERM' || error?.code === 'EBUSY'));
      if (!retryable) throw error;
      const stat = lstatSync(lockPath, { throwIfNoEntry: false });
      if (stat && stat.nlink !== 0) {
        if (!stat.isFile() || stat.nlink > 1
          || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)) {
          throw new Error('Unsafe dashboard observation lockfile.');
        }
        if (Date.now() - stat.mtimeMs >= STALE_LOCK_MS) {
          const stalePath = lockPath + '.' + randomUUID() + '.stale';
          try {
            renameSync(lockPath, stalePath);
          } catch {
            // Another waiter already reclaimed or released the lock.
          } finally {
            rmSync(stalePath, { force: true });
          }
          continue;
        }
      }
      const remaining = lockDeadline - Date.now();
      if (remaining <= 0) {
        throw new Error('Timed out waiting for dashboard observation lock.');
      }
      const delay = Math.min(remaining, Math.min(50, 5 * (attempt + 1)) + (attempt % 7));
      pauseMs(delay);
    }
  }
  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        const current = readFileSync(lockPath, 'utf8');
        if (current === lockPayload) {
          for (let attempt = 0; ; attempt += 1) {
            try {
              unlinkSync(lockPath);
              break;
            } catch (error) {
              if (error?.code === 'ENOENT') break;
              const transient = process.platform === 'win32' && (error?.code === 'EPERM' || error?.code === 'EBUSY');
              if (!transient || attempt >= 4) break;
              pauseMs(10 * (2 ** attempt));
            }
          }
        }
      } catch {
        // Lock was already removed or replaced after expiry.
      }
    }
  }
}

function boundSessionAttempts(attemptList, now) {
  if (attemptList.length === 0 || !attemptList.every(record => record.kind === 'session')) {
    return attemptList;
  }
  const sorted = [...attemptList].sort(compareAttempts);
  const latestById = new Map();
  for (const record of sorted) {
    latestById.set(record.id, record);
  }
  const cutoff = now - SESSION_RETENTION_MS;
  const live = [];
  const historical = [];
  for (const record of sorted) {
    const isLatestForId = latestById.get(record.id) === record;
    const isLive = isLatestForId && !terminal(record.state) && record.observedAt >= cutoff;
    if (isLive) live.push(record);
    else historical.push(record);
  }
  const keptHistorical = historical.length > MAX_SESSION_HISTORICAL
    ? [...historical].sort((a, b) => (a.observedAt - b.observedAt) || compareAttempts(a, b)).slice(-MAX_SESSION_HISTORICAL)
    : historical;
  return [...live, ...keptHistorical].sort(compareAttempts);
}

function projectDirectory(store, projectId, create = false) {
  const root = privateDirectory(store, create);
  const observations = root && privateDirectory(join(root, 'observations'), create);
  return observations && privateDirectory(join(observations, projectId), create);
}

export function publishObservation(registry, input, now = Date.now(), options = {}) {
  if (input?.version !== 1 || !matches(input.runId, runIdPattern) || !isTime(input.observedAt, now)
    || !Array.isArray(input.assignments)) {
    throw new Error('Invalid dashboard publication.');
  }
  const project = registry.list().find(entry => entry.id === input.projectId);
  if (!project) throw new Error('Dashboard publication requires a registered project ID.');
  const updates = input.assignments.map(record => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('Invalid dashboard assignment identity or state.');
    }
    const recordObservedAt = record.observedAt === undefined ? input.observedAt : record.observedAt;
    if (!isTime(recordObservedAt, input.observedAt)) {
      throw new Error('Invalid dashboard assignment time.');
    }
    const recordFirstObservedAt = record.firstObservedAt === undefined ? recordObservedAt : record.firstObservedAt;
    if (!isTime(recordFirstObservedAt, recordObservedAt)) {
      throw new Error('Invalid dashboard assignment time.');
    }
    return { ...sanitizeAttempt(record, recordObservedAt, now), firstObservedAt: recordFirstObservedAt };
  });
  const removeIds = options?.removeAttemptIds
    ? [...new Set([...options.removeAttemptIds].filter(id => matches(id, tokenPattern)))]
    : [];
  const skipIfNoop = options?.skipIfNoop === true;
  const defaultStartedAt = options?.defaultStartedAt === true;
  const validateEndedAfterStarted = options?.validateEndedAfterStarted === true;
  const lockTimeoutMs = options?.lockTimeoutMs;
  const dir = projectDirectory(registry.store, project.id, true);
  const path = join(dir, input.runId + '.json');
  const lockPath = join(dir, input.runId + '.lock');
  return withRunLock(lockPath, () => {
    const previous = readRun(path, project.id, input.runId, now);
    const attempts = new Map(previous?.assignments.map(record => [record.attemptId, record]));
    let removed = 0;
    const isSessionOnly = (!previous || previous.assignments.every(record => record.kind === 'session'))
      && updates.every(record => record.kind === 'session');
    if (removeIds.length > 0 && isSessionOnly) {
      for (const attemptId of removeIds) {
        if (attempts.delete(attemptId)) removed += 1;
      }
    }
    if (skipIfNoop && updates.length === 0 && removed === 0) {
      return {
        projectId: project.id,
        runId: input.runId,
        observedAt: previous?.observedAt ?? input.observedAt,
        removed: 0,
        written: false,
      };
    }
    for (const update of updates) {
      mergeAttempt(attempts, update);
      let merged = attempts.get(update.attemptId);
      if (defaultStartedAt && merged && merged.state === 'started' && merged.startedAt === undefined) {
        merged = { ...merged, startedAt: update.observedAt };
        attempts.set(update.attemptId, merged);
      }
      if (validateEndedAfterStarted) {
        const effectiveStart = merged?.startedAt;
        const effectiveEnd = update.endedAt ?? merged?.endedAt;
        if (effectiveStart !== undefined && effectiveEnd !== undefined && effectiveEnd < effectiveStart) {
          throw new Error('Invalid --ended-at: cannot be earlier than startedAt.');
        }
      }
    }
    const observedAt = Math.max(input.observedAt, previous?.observedAt ?? 0);
    const assignments = boundSessionAttempts([...attempts.values()], now);
    writePrivate(path, JSON.stringify({
      version: 1, projectId: project.id, runId: input.runId, observedAt, assignments,
    }));
    const result = { projectId: project.id, runId: input.runId, observedAt };
    if (options?.removeAttemptIds || skipIfNoop) {
      result.removed = removed;
      result.written = true;
    }
    return result;
  }, lockTimeoutMs);
}

function readProject(store, projectId, now) {
  const directory = projectDirectory(store, projectId);
  if (!directory) return undefined;
  const attempts = new Map();
  let observedAt;
  for (const name of readdirSync(directory).filter(name => filePattern.test(name)).sort()) {
    try {
      const run = readRun(join(directory, name), projectId, name.slice(0, -5), now);
      if (!run) continue;
      if (run.assignments.some(record => attempts.has(record.attemptId)
        && attempts.get(record.attemptId).id !== record.id)) continue;
      for (const record of run.assignments) mergeAttempt(attempts, record);
      observedAt = Math.max(observedAt ?? 0, run.observedAt);
    } catch {
      // A missing, unreadable or incompatible run cannot verify activity.
    }
  }
  if (observedAt === undefined) return undefined;
  const assignments = [...attempts.values()].sort(compareAttempts);
  return { id: projectId, observedAt, assignments, assignmentsComplete: false };
}

export function readObservations(store, entries, now) {
  return { version: 1, projects: entries.map(entry => readProject(store, entry.id, now)).filter(Boolean) };
}
