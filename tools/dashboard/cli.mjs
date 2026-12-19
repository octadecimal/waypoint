import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import {
  clearCapacity,
  listCapacity,
  mergeCapacityEvidence,
  readPersistedCapacity,
  saveCapacity,
} from './capacity-store.mjs';
import { codexCapacity } from './codex-capacity.mjs';
import { resolveHooksStatus, setActivityHooks } from './hooks-config.mjs';
import { dashboardServe, dashboardStatus, dashboardStop } from './launcher.mjs';
import {
  assignmentStates,
  MAX_NOTE_LENGTH,
  printableField,
  publishObservation,
  readObservations,
  runIdPattern,
  sliceRefPattern,
  tokenPattern,
} from './observations.mjs';
import { openRegistry, readLocalJson } from './registry.mjs';
import { buildDashboardInsights, buildDashboardSnapshot } from './snapshot.mjs';
import { stageDashboard } from './stage.mjs';
import { publishT3Sessions } from './t3-reconciliation.mjs';

const usage = [
  'Usage: upshot dashboard register ROOT [--name NAME]',
  '       upshot dashboard list',
  '       upshot dashboard resolve [PATH]',
  '       upshot dashboard remove ID_OR_ROOT',
  '       upshot dashboard publish FILE [--worktree PATH]',
  '       upshot dashboard publish --run RUN_UUID --id TASK_ID --attempt ATTEMPT_ID --state STATE [--project ID | --project-path PATH] [--kind plan|review] [--slice PLAN/ID] [--title TEXT] [--model MODEL_ID] [--actual-model MODEL_ID] [--harness HARNESS] [--worktree PATH] [--started-at MS] [--ended-at MS] [--observed-at MS] [--note TEXT] [--rationale TEXT] [--subscription TEXT] [--pool POOL_ID]...',
  '       upshot dashboard t3-publish FILE',
  '       upshot dashboard capacity save --provider <codex|claude|antigravity|manual> FILE',
  '       upshot dashboard capacity list',
  '       upshot dashboard capacity clear [--provider <codex|claude|antigravity|manual>] [--scope SCOPE | --all]',
  '       upshot dashboard hooks status [--harness <claude|antigravity|codex|all>]',
  '       upshot dashboard hooks enable [--harness <claude|antigravity|codex|all>]',
  '       upshot dashboard hooks disable [--harness <claude|antigravity|codex|all>]',
  '       upshot dashboard snapshot [--project ID_OR_ROOT] [--observations FILE | --codex-capacity FILE] [--synthetic] [--insights] [--stage]',
  '       upshot dashboard serve [--project ID_OR_ROOT] [--observations FILE | --codex-capacity FILE] [--synthetic] [--open] [--idle-timeout-minutes N] [--allow-downgrade]',
  '       upshot dashboard status',
  '       upshot dashboard stop',
].join('\n');

const options = {
  register: { name: { type: 'string' } },
  resolve: {},
  publish: {
    project: { type: 'string' },
    'project-path': { type: 'string' },
    run: { type: 'string' },
    id: { type: 'string' },
    attempt: { type: 'string' },
    state: { type: 'string' },
    kind: { type: 'string' },
    slice: { type: 'string' },
    title: { type: 'string' },
    model: { type: 'string' },
    'actual-model': { type: 'string' },
    harness: { type: 'string' },
    worktree: { type: 'string' },
    'started-at': { type: 'string' },
    'ended-at': { type: 'string' },
    'observed-at': { type: 'string' },
    note: { type: 'string' },
    rationale: { type: 'string' },
    subscription: { type: 'string' },
    pool: { type: 'string', multiple: true },
  },
  't3-publish': {},
  snapshot: {
    project: { type: 'string' },
    observations: { type: 'string' },
    'codex-capacity': { type: 'string' },
    synthetic: { type: 'boolean' },
    insights: { type: 'boolean' },
    stage: { type: 'boolean' },
  },
  serve: {
    project: { type: 'string' },
    observations: { type: 'string' },
    'codex-capacity': { type: 'string' },
    synthetic: { type: 'boolean' },
    open: { type: 'boolean' },
    'idle-timeout-minutes': { type: 'string' },
    'allow-downgrade': { type: 'boolean' },
  },
  status: {},
  stop: {},
};

const capacityOptions = {
  save: { provider: { type: 'string' } },
  list: {},
  clear: {
    provider: { type: 'string' },
    scope: { type: 'string' },
    all: { type: 'boolean' },
  },
};

function runCapacity(registry, [action, ...rest], now) {
  if (!Object.hasOwn(capacityOptions, action)) {
    throw new Error('Invalid dashboard capacity command.');
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: action === 'save',
    options: capacityOptions[action],
  });
  if (action === 'save' && positionals.length === 1) {
    if (!values.provider) throw new Error('Capacity save requires --provider.');
    return saveCapacity(registry.store, values.provider, readLocalJson(positionals[0]), now);
  }
  if (action === 'list' && positionals.length === 0) {
    return listCapacity(registry.store, now);
  }
  if (action === 'clear' && positionals.length === 0) {
    return clearCapacity(registry.store, {
      provider: values.provider,
      scope: values.scope,
      all: values.all === true,
    }, now);
  }
  throw new Error('Invalid dashboard capacity command.');
}

const hooksActions = new Set(['status', 'enable', 'disable']);

function runHooks(registry, [action, ...rest]) {
  if (!hooksActions.has(action)) {
    throw new Error('Invalid dashboard hooks command.');
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: false,
    options: { harness: { type: 'string' } },
  });
  if (positionals.length !== 0) {
    throw new Error('Invalid dashboard hooks command.');
  }
  const harness = values.harness === undefined ? 'all' : values.harness;
  if (action === 'status') return resolveHooksStatus(registry.store, { harness });
  return setActivityHooks(registry.store, action === 'enable', { harness });
}

const PUBLISH_FLAG_KEYS = [
  'project',
  'project-path',
  'run',
  'id',
  'attempt',
  'state',
  'kind',
  'slice',
  'title',
  'model',
  'actual-model',
  'harness',
  'started-at',
  'ended-at',
  'observed-at',
  'note',
  'rationale',
  'subscription',
  'pool',
];

function parseTimestampFlag(raw, flagName, maxBound) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid ${flagName}: expected non-negative integer epoch milliseconds.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0 || value > maxBound) {
    throw new Error(`Invalid ${flagName}: timestamp must be between 0 and now.`);
  }
  return value;
}

function runPublish(registry, values, positionals, now) {
  if (positionals.length > 1) {
    throw new Error('Invalid dashboard publish command.');
  }
  if (positionals.length === 1) {
    if (PUBLISH_FLAG_KEYS.some(key => values[key] !== undefined)) {
      throw new Error('Cannot combine positional FILE with single-line publish flags.');
    }
    const payload = readLocalJson(positionals[0]);
    if (values.worktree !== undefined && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const derivedKey = registry.linkedWorktreeKey(values.worktree, payload.projectId);
      if (derivedKey && Array.isArray(payload.assignments)) {
        payload.assignments = payload.assignments.map(record => (
          record && typeof record === 'object' && !Array.isArray(record) && record.worktreeKey === undefined
            ? { ...record, worktreeKey: derivedKey }
            : record
        ));
      }
    }
    return publishObservation(registry, payload, now);
  }

  if (typeof values.run !== 'string' || !runIdPattern.test(values.run)) {
    throw new Error('Invalid --run: expected a lowercase UUID.');
  }
  if (typeof values.id !== 'string' || !tokenPattern.test(values.id)) {
    throw new Error('Invalid --id: expected a valid token.');
  }
  if (typeof values.attempt !== 'string' || !tokenPattern.test(values.attempt)) {
    throw new Error('Invalid --attempt: expected a valid token.');
  }
  if (typeof values.state !== 'string' || !assignmentStates.includes(values.state)) {
    throw new Error(`Invalid --state: expected one of ${assignmentStates.join(', ')}.`);
  }
  if (values.kind !== undefined && values.kind !== 'plan' && values.kind !== 'review') {
    throw new Error('Invalid --kind: expected "plan" or "review" (omit for implementation).');
  }
  if (values.slice !== undefined && !sliceRefPattern.test(values.slice)) {
    throw new Error('Invalid --slice: expected <plan>/<id>.');
  }
  if (values.title !== undefined && printableField(values.title, 160) === undefined) {
    throw new Error('Invalid --title: expected printable text (1-160 chars, no control characters).');
  }
  if (values.model !== undefined && !tokenPattern.test(values.model)) {
    throw new Error('Invalid --model: expected a valid token.');
  }
  if (values['actual-model'] !== undefined && !tokenPattern.test(values['actual-model'])) {
    throw new Error('Invalid --actual-model: expected a valid token.');
  }
  if (values.harness !== undefined && !tokenPattern.test(values.harness)) {
    throw new Error('Invalid --harness: expected a valid token.');
  }
  if (values.subscription !== undefined && printableField(values.subscription, 80) === undefined) {
    throw new Error('Invalid --subscription: expected printable text (1-80 chars, no control characters).');
  }
  if (values.note !== undefined && printableField(values.note, MAX_NOTE_LENGTH) === undefined) {
    throw new Error('Invalid --note: expected printable text (1-120 chars, no control characters).');
  }
  if (values.rationale !== undefined && printableField(values.rationale, 400) === undefined) {
    throw new Error('Invalid --rationale: expected printable text (1-400 chars, no control characters).');
  }
  if (values.pool !== undefined) {
    for (const poolId of values.pool) {
      if (!tokenPattern.test(poolId)) {
        throw new Error('Invalid --pool: expected valid pool token(s).');
      }
    }
  }
  const observedAt = values['observed-at'] !== undefined
    ? parseTimestampFlag(values['observed-at'], '--observed-at', now)
    : now;
  const startedAt = values['started-at'] !== undefined
    ? parseTimestampFlag(values['started-at'], '--started-at', now)
    : undefined;
  const isTerminal = assignmentStates.indexOf(values.state) >= 3;
  const endedAt = values['ended-at'] !== undefined
    ? parseTimestampFlag(values['ended-at'], '--ended-at', now)
    : isTerminal ? observedAt : undefined;
  if (startedAt !== undefined && endedAt !== undefined && endedAt < startedAt) {
    throw new Error('Invalid --ended-at: cannot be earlier than --started-at.');
  }
  if (values['project-path'] !== undefined) {
    const projectPath = values['project-path'];
    if (!projectPath.trim() || projectPath.startsWith('\\\\') || /^[\\/]{2}/.test(projectPath)) {
      throw new Error('Invalid --project-path: expected a local non-UNC path.');
    }
  }
  if (values.worktree !== undefined) {
    const precheck = registry.inspectWorktree(values.worktree);
    if (!precheck.ok) {
      throw new Error(
        precheck.reason === 'unc'
          ? 'Invalid --worktree: expected a local non-UNC path.'
          : 'Invalid --worktree: expected an existing local Git checkout.',
      );
    }
  }

  let projectId;
  if (values.project !== undefined) {
    if (!values.project.trim()) {
      throw new Error('Invalid --project: expected a registered project ID.');
    }
    const entry = registry.list().find(item => item.id === values.project);
    if (!entry) {
      throw new Error('Invalid --project: project is not registered.');
    }
    projectId = entry.id;
  } else {
    const resolved = registry.resolve(values['project-path'] ?? values.worktree ?? process.cwd());
    if (resolved.ambiguous) {
      throw new Error('Ambiguous dashboard project registration for path; pass --project ID explicitly.');
    }
    if (!resolved.registered || !resolved.project) {
      return { published: false, skipped: true, reason: 'unregistered' };
    }
    projectId = resolved.project.id;
  }

  let worktreeKey;
  if (values.worktree !== undefined) {
    const inspected = registry.inspectWorktree(values.worktree, projectId);
    if (!inspected.ok) {
      throw new Error('Invalid --worktree: checkout does not belong to the target registered project.');
    }
    worktreeKey = inspected.worktreeKey;
  }

  const assignment = {
    id: values.id,
    attemptId: values.attempt,
    state: values.state,
    observedAt,
  };
  if (values.kind !== undefined) assignment.kind = values.kind;
  if (values.slice !== undefined) assignment.sliceRef = values.slice;
  if (values.title !== undefined) assignment.title = values.title;
  if (values.model !== undefined) assignment.modelId = values.model;
  if (values['actual-model'] !== undefined) assignment.actualModelId = values['actual-model'];
  if (values.harness !== undefined) assignment.harness = values.harness;
  if (values.subscription !== undefined) assignment.subscription = values.subscription;
  if (values.note !== undefined) assignment.note = values.note;
  if (values.rationale !== undefined) assignment.rationale = values.rationale;
  if (values.pool !== undefined) assignment.poolIds = values.pool;
  if (worktreeKey !== undefined) assignment.worktreeKey = worktreeKey;
  if (startedAt !== undefined) assignment.startedAt = startedAt;
  if (endedAt !== undefined) assignment.endedAt = endedAt;

  const result = publishObservation(
    registry,
    { version: 1, projectId, runId: values.run, observedAt, assignments: [assignment] },
    now,
    {
      ...(values.state === 'started' && startedAt === undefined ? { defaultStartedAt: true } : {}),
      validateEndedAfterStarted: true,
    },
  );
  return { published: true, ...result };
}

async function prepareSnapshotForCli(registry, values, now) {
  const isSynthetic = values.synthetic === true;
  const includeInsights = values.insights === true;
  if (isSynthetic && includeInsights) {
    throw new Error('Cannot combine --insights with --synthetic.');
  }
  const entries = registry.list();
  const selected = values.project === undefined ? undefined : registry.find(values.project, entries);
  const evidence = values.observations === undefined
    ? readObservations(registry.store, entries, now)
    : readLocalJson(values.observations);
  if (evidence?.version !== 1) throw new Error('Unsupported dashboard observations.');

  let persisted = null;
  if (!isSynthetic) {
    try {
      persisted = readPersistedCapacity(registry.store, now);
    } catch {
      persisted = null;
    }
  }
  let overlay = null;
  let stageOverlay = null;
  if (values.observations === undefined && values['codex-capacity'] !== undefined) {
    overlay = { ...codexCapacity(readLocalJson(values['codex-capacity']), now), overlay: true };
    if (!isSynthetic) {
      stageOverlay = {
        observedAt: now,
        capacity: overlay,
        workspacePoolIds: overlay.pools.map(pool => pool.id),
      };
    }
  } else if (values.observations !== undefined) {
    if (evidence.capacity) {
      overlay = { ...evidence.capacity, overlay: true };
    }
    if (!isSynthetic) {
      stageOverlay = {
        observedAt: now,
        projects: evidence.projects,
        ...(overlay ? { capacity: overlay } : {}),
        ...(Array.isArray(evidence.workspacePoolIds) ? { workspacePoolIds: evidence.workspacePoolIds } : {}),
      };
    }
  }

  if (persisted || overlay) {
    const merged = mergeCapacityEvidence(persisted, overlay);
    evidence.capacity = merged;
    const mergedIds = new Set(merged.pools.map(pool => pool.id));
    const extraPools = [
      ...(persisted ? persisted.pools.map(pool => pool.id).filter(id => mergedIds.has(id)) : []),
      ...(values.observations === undefined && overlay
        ? overlay.pools.map(pool => pool.id).filter(id => mergedIds.has(id)) : []),
    ];
    if (extraPools.length > 0) {
      evidence.workspacePoolIds = [...new Set([...(evidence.workspacePoolIds ?? []), ...extraPools])];
    }
  }

  const snapshot = buildDashboardSnapshot(entries, evidence, selected?.id, now);
  if (includeInsights) {
    snapshot.insights = await buildDashboardInsights(entries, homedir(), now);
  }
  return { snapshot, isSynthetic, stageOverlay, entries };
}

export async function runDashboard([command, ...args]) {
  try {
    const registry = openRegistry();
    const now = Date.now();
    let output;
    if (command === 'capacity') {
      output = runCapacity(registry, args, now);
    } else if (command === 'hooks') {
      output = runHooks(registry, args);
      const hooksAction = args[0];
      const hooksError = hooksAction === 'disable'
        ? output?.deregistrationError
        : hooksAction === 'enable'
          ? output?.registrationError
          : null;
      if (typeof hooksError === 'string' && hooksError) {
        return {
          code: 2,
          stdout: JSON.stringify(output, null, 2),
          stderr: hooksError + '\n',
        };
      }
    } else {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: Object.hasOwn(options, command) ? options[command] : {},
      });
      const [project] = positionals;
      if (command === 'list' && positionals.length === 0) output = registry.list();
      else if (command === 'resolve' && positionals.length <= 1) output = registry.resolve(project);
      else if (command === 'register' && positionals.length === 1) output = registry.register(project, values.name);
      else if (command === 'remove' && positionals.length === 1) output = registry.remove(project);
      else if (command === 'publish') {
        output = runPublish(registry, values, positionals, now);
      } else if (command === 't3-publish' && positionals.length === 1) {
        output = publishT3Sessions(registry, readLocalJson(project), now);
      } else if (command === 'snapshot' && positionals.length === 0) {
        const prepared = await prepareSnapshotForCli(registry, values, now);
        output = { snapshot: prepared.snapshot };
        if (values.stage) {
          output.sessionDir = stageDashboard(registry.store, prepared.snapshot, {
            synthetic: prepared.isSynthetic,
            overlay: prepared.stageOverlay,
            entries: prepared.entries,
            now,
          });
        }
      } else if (command === 'serve' && positionals.length === 0) {
        const served = await dashboardServe(registry.store, {
          open: values.open === true,
          idleTimeoutMinutes: values['idle-timeout-minutes'],
          allowDowngrade: values['allow-downgrade'] === true,
          prepareStage: () => prepareSnapshotForCli(registry, values, Date.now()),
          stage: prepared => stageDashboard(registry.store, prepared.snapshot, {
            synthetic: prepared.isSynthetic,
            overlay: prepared.stageOverlay,
            entries: prepared.entries,
            now: Date.now(),
          }),
        });
        if (served.inherited) return { code: served.code, stdout: '', stderr: '' };
        return { code: served.code, stdout: JSON.stringify(served.output, null, 2), stderr: '' };
      } else if (command === 'status' && positionals.length === 0) {
        const result = await dashboardStatus(registry.store);
        return { code: result.code, stdout: JSON.stringify(result.output, null, 2), stderr: '' };
      } else if (command === 'stop' && positionals.length === 0) {
        const result = await dashboardStop(registry.store);
        return { code: result.code, stdout: JSON.stringify(result.output, null, 2), stderr: '' };
      } else {
        throw new Error('Invalid dashboard command.');
      }
    }
    return { code: 0, stdout: JSON.stringify(output, null, 2), stderr: '' };
  } catch (error) {
    return {
      code: 2,
      stdout: '',
      stderr: (error.code ? 'Could not read or update local dashboard files.' : error.message) + '\n' + usage,
    };
  }
}
