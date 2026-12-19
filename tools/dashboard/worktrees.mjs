import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join, normalize } from 'node:path';
import {
  COMMIT_OID,
  isLocalPath,
  resolveCommit,
  resolveDefaultRef,
  resolveDisabledFilterConfigArgs,
  resolveRemoteCommit,
  revListCounts,
  runGitText,
} from './plan-source.mjs';
import { canonicalPath } from './registry.mjs';

export const MAX_WORKTREES = 32;
const DEFAULT_GIT_TIMEOUT_MS = 3_000;
const MAX_LABEL_LENGTH = 80;
const MAX_BRANCH_LENGTH = 120;
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/g;
const ZERO_OID = /^0+$/;
const DRIVE_ROOT = /^[a-zA-Z]:$/;

const sha256 = value => createHash('sha256').update(value).digest('hex');
const unavailable = () => ({ worktrees: [], sources: { worktrees: 'unavailable' } });

function sanitizeLabel(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) return 'worktree';
  const trimmedPath = rawPath.replace(/[\\/]+$/, '');
  const segments = trimmedPath.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return 'worktree';
  if (/^[\\/]{2}/.test(rawPath) && segments.length <= 2) return 'worktree';
  const last = segments[segments.length - 1];
  if (!last || last === '.' || last === '..' || DRIVE_ROOT.test(last)) return 'worktree';
  const cleaned = last.replace(CONTROL_CHARS, '').trim().slice(0, MAX_LABEL_LENGTH).trim();
  if (!cleaned || cleaned === '.' || cleaned === '..' || DRIVE_ROOT.test(cleaned)) return 'worktree';
  return cleaned;
}

function sanitizeBranch(rawRef, detached) {
  if (detached || typeof rawRef !== 'string' || !rawRef) return null;
  const stripped = rawRef.startsWith('refs/heads/') ? rawRef.slice('refs/heads/'.length) : rawRef;
  const cleaned = stripped.replace(CONTROL_CHARS, '').trim().slice(0, MAX_BRANCH_LENGTH).trim();
  return cleaned || null;
}

function validHeadOid(rawOid) {
  if (typeof rawOid !== 'string') return null;
  const oid = rawOid.trim().toLowerCase();
  if (!COMMIT_OID.test(oid) || ZERO_OID.test(oid)) return null;
  return oid;
}

function normalizePathWithoutFs(rawPath) {
  if (/^[\\/]{2}/.test(rawPath)) {
    return rawPath.replace(/[\\/]+$/, '');
  }
  return normalize(rawPath).replace(/[\\/]+$/, '');
}

export function parseWorktreePorcelainZ(raw) {
  if (typeof raw !== 'string' || !raw) return [];
  const stanzas = [];
  let current = null;
  for (const token of raw.split('\0')) {
    if (token === '') {
      if (current) {
        stanzas.push(current);
        current = null;
      }
      continue;
    }
    if (token.startsWith('worktree ')) {
      if (current) stanzas.push(current);
      current = {
        path: token.slice('worktree '.length),
        headOid: null,
        branchRef: null,
        detached: false,
        bare: false,
        locked: false,
        prunable: false,
      };
      continue;
    }
    if (!current) continue;
    if (token.startsWith('HEAD ')) {
      current.headOid = token.slice('HEAD '.length);
    } else if (token.startsWith('branch ')) {
      current.branchRef = token.slice('branch '.length);
    } else if (token === 'detached') {
      current.detached = true;
    } else if (token === 'bare') {
      current.bare = true;
    } else if (token === 'locked' || token.startsWith('locked ')) {
      current.locked = true;
    } else if (token === 'prunable' || token.startsWith('prunable ')) {
      current.prunable = true;
    }
  }
  if (current) stanzas.push(current);
  return stanzas;
}

function inspectGitCheckout(dir, deps, gitOptions) {
  if (!isLocalPath(dir)) return { ok: false, timedOut: false, info: null };
  let raw;
  try {
    raw = deps.runGitText(dir, [
      'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir',
    ], [], gitOptions);
  } catch (error) {
    const timedOut = Boolean(error && (error.code === 'ETIMEDOUT' || error.signal === 'SIGTERM'));
    return { ok: false, timedOut, info: null };
  }
  const lines = raw.trimEnd().split(/\r?\n/);
  if (lines.length !== 3) return { ok: false, timedOut: false, info: null };
  const [rawTop, rawGitDir, rawCommonDir] = lines;
  if (!isLocalPath(rawTop) || !isLocalPath(rawGitDir) || !isLocalPath(rawCommonDir)) {
    return { ok: false, timedOut: false, info: null };
  }
  try {
    const top = deps.canonicalPath(rawTop);
    const gitDir = deps.canonicalPath(rawGitDir);
    const commonDir = deps.canonicalPath(rawCommonDir);
    if (!isLocalPath(top) || !isLocalPath(gitDir) || !isLocalPath(commonDir)) {
      return { ok: false, timedOut: false, info: null };
    }
    return { ok: true, timedOut: false, info: { top, gitDir, commonDir } };
  } catch {
    return { ok: false, timedOut: false, info: null };
  }
}

function resolveProjectDefaultOid(root, deps, gitOptions, knownHeadOid) {
  const rootHeadOid = knownHeadOid !== undefined
    ? knownHeadOid
    : deps.resolveCommit(root, 'HEAD', gitOptions);
  if (rootHeadOid) {
    const resolved = deps.resolveDefaultRef(root, rootHeadOid, gitOptions);
    if (resolved?.defaultOid) return resolved.defaultOid;
  } else {
    try {
      const originHeadRaw = deps.runGitText(
        root,
        ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'],
        [],
        gitOptions,
      ).replace(/\r?\n$/, '');
      const originHeadOid = deps.resolveRemoteCommit(root, originHeadRaw, gitOptions);
      if (originHeadOid) return originHeadOid;
    } catch {
      // No origin/HEAD symbolic ref.
    }
  }
  for (const remoteRef of ['refs/remotes/origin/main', 'refs/remotes/origin/master']) {
    const oid = deps.resolveRemoteCommit(root, remoteRef, gitOptions);
    if (oid) return oid;
  }
  for (const localRef of ['refs/heads/main', 'refs/heads/master']) {
    const oid = deps.resolveCommit(root, localRef, gitOptions);
    if (oid) return oid;
  }
  return null;
}

/**
 * Inspect linked Git worktrees for a registered repository root using strictly offline,
 * read-only, fail-closed Git plumbing and display-safe output fields. `options.onWorktree` receives what
 * the output leaves out about each verified worktree: its path, full commit and the filter settings to use there.
 */
export function inspectProjectWorktrees(root, options = {}) {
  const deps = {
    canonicalPath: options.canonicalPath ?? canonicalPath,
    lstatSync: options.lstatSync ?? lstatSync,
    runGitText: options.runGitText ?? runGitText,
    resolveDisabledFilterConfigArgs: options.resolveDisabledFilterConfigArgs ?? resolveDisabledFilterConfigArgs,
    resolveCommit: options.resolveCommit ?? resolveCommit,
    resolveRemoteCommit: options.resolveRemoteCommit ?? resolveRemoteCommit,
    resolveDefaultRef: options.resolveDefaultRef ?? resolveDefaultRef,
    revListCounts: options.revListCounts ?? revListCounts,
  };
  const maxWorktrees = Number.isSafeInteger(options.maxWorktrees) && options.maxWorktrees > 0
    ? options.maxWorktrees
    : MAX_WORKTREES;
  const gitOptions = {
    timeout: Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_GIT_TIMEOUT_MS,
  };

  // Reject non-local / UNC roots before any canonicalPath() or lstatSync() call.
  if (!isLocalPath(root)) return unavailable();

  let canonicalRoot;
  let rootCheck;
  const hasCustomDeps = Boolean(options.canonicalPath || options.lstatSync || options.runGitText);
  if (options.gitRoot !== undefined && !hasCustomDeps) {
    if (!options.gitRoot || options.gitRoot.top !== root) return unavailable();
    canonicalRoot = root;
    rootCheck = { ok: true, timedOut: false, info: options.gitRoot };
  } else {
    try {
      canonicalRoot = deps.canonicalPath(root);
    } catch {
      return unavailable();
    }
    if (!isLocalPath(canonicalRoot) || canonicalRoot !== root) return unavailable();
    const rootStat = deps.lstatSync(canonicalRoot, { throwIfNoEntry: false });
    if (!rootStat || !rootStat.isDirectory()) return unavailable();
    if (!deps.lstatSync(join(canonicalRoot, '.git'), { throwIfNoEntry: false })) return unavailable();

    rootCheck = inspectGitCheckout(canonicalRoot, deps, gitOptions);
    if (!rootCheck.ok || rootCheck.info.top !== canonicalRoot) return unavailable();
  }
  const rootCommonDir = rootCheck.info.commonDir;

  // Fast path: a primary checkout with no <git-common-dir>/worktrees directory has no linked worktrees.
  if (
    !options.runGitText
    && rootCheck.info.gitDir === rootCommonDir
    && !deps.lstatSync(join(rootCommonDir, 'worktrees'), { throwIfNoEntry: false })
  ) {
    return { worktrees: [], sources: { worktrees: 'available' } };
  }

  let rawPorcelain;
  try {
    rawPorcelain = deps.runGitText(canonicalRoot, ['worktree', 'list', '--porcelain', '-z'], [], gitOptions);
  } catch {
    return unavailable();
  }

  const stanzas = parseWorktreePorcelainZ(rawPorcelain);
  const linkedStanzas = [];
  const cachedChecks = new Map();
  let checkedFirstNonBare = false;

  function resolveKnownOrInspectCheckout(stanzaPath) {
    if (!isLocalPath(stanzaPath)) return { ok: false, timedOut: false, info: null };
    try {
      if (deps.canonicalPath(stanzaPath) === canonicalRoot) {
        return rootCheck;
      }
    } catch {
      // Fall through to inspectGitCheckout (or missing check).
    }
    return inspectGitCheckout(stanzaPath, deps, gitOptions);
  }

  for (const stanza of stanzas) {
    if (!stanza.path || stanza.bare) continue;
    if (!checkedFirstNonBare) {
      checkedFirstNonBare = true;
      const isMainSlot = stanza === stanzas[0];
      if (isLocalPath(stanza.path) && !stanza.prunable) {
        const check = resolveKnownOrInspectCheckout(stanza.path);
        if (check.ok && check.info.commonDir === rootCommonDir && check.info.gitDir === rootCommonDir) {
          continue;
        }
        if (isMainSlot && !check.ok) {
          continue;
        }
        cachedChecks.set(stanza, check);
      } else if (isMainSlot) {
        continue;
      }
    }
    linkedStanzas.push(stanza);
  }

  const candidates = linkedStanzas.map(stanza => {
    const local = isLocalPath(stanza.path);
    let canonicalWorktreePath = null;
    if (local && !stanza.prunable) {
      try {
        const stat = deps.lstatSync(stanza.path, { throwIfNoEntry: false });
        if (stat && stat.isDirectory()) {
          const canon = deps.canonicalPath(stanza.path);
          if (isLocalPath(canon)) canonicalWorktreePath = canon;
        }
      } catch {
        canonicalWorktreePath = null;
      }
    }
    const idSource = canonicalWorktreePath ?? normalizePathWithoutFs(stanza.path);
    const label = sanitizeLabel(canonicalWorktreePath ?? stanza.path);
    return {
      stanza,
      local,
      canonicalWorktreePath,
      id: sha256(idSource),
      label,
    };
  });

  candidates.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const totalCount = candidates.length;
  const truncated = totalCount > maxWorktrees;
  const selected = truncated ? candidates.slice(0, maxWorktrees) : candidates;
  const defaultOid = selected.length > 0
    ? resolveProjectDefaultOid(canonicalRoot, deps, gitOptions, rootCheck.info.headOid)
    : null;

  const worktrees = selected.map(candidate => {
    const { stanza, local, canonicalWorktreePath, id, label } = candidate;
    const headOid = validHeadOid(stanza.headOid);
    const head = headOid ? headOid.slice(0, 8) : null;
    const detached = Boolean(stanza.detached);
    const branch = sanitizeBranch(stanza.branchRef, detached);
    const locked = Boolean(stanza.locked);
    let prunable = Boolean(stanza.prunable);
    let dirty = null;
    let ahead = null;
    let behind = null;

    if (!local) {
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    if (defaultOid && headOid) {
      const counts = deps.revListCounts(canonicalRoot, defaultOid, headOid, gitOptions);
      if (counts) {
        behind = counts.left;
        ahead = counts.right;
      }
    }

    if (prunable) {
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    if (!canonicalWorktreePath) {
      prunable = true;
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    const gitEntryStat = deps.lstatSync(join(canonicalWorktreePath, '.git'), { throwIfNoEntry: false });
    if (!gitEntryStat || !gitEntryStat.isFile()) {
      prunable = true;
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    const check = cachedChecks.has(stanza)
      ? cachedChecks.get(stanza)
      : canonicalWorktreePath === canonicalRoot
        ? rootCheck
        : inspectGitCheckout(canonicalWorktreePath, deps, gitOptions);

    if (!check.ok) {
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    if (
      check.info.top !== canonicalWorktreePath
      || check.info.commonDir !== rootCommonDir
      || check.info.gitDir === rootCommonDir
    ) {
      prunable = true;
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    const filters = deps.resolveDisabledFilterConfigArgs(canonicalWorktreePath, gitOptions);
    if (!filters.ok) {
      return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
    }

    try {
      const status = deps.runGitText(
        canonicalWorktreePath,
        ['status', '--porcelain', '--untracked-files=normal'],
        ['-c', 'diff.external=', ...filters.args],
        gitOptions,
      );
      dirty = status.length > 0;
    } catch {
      dirty = null;
    }

    options.onWorktree?.({
      id, branch, path: canonicalWorktreePath, headOid, defaultOid, ahead, dirty, filterArgs: filters.args,
    });
    return { id, label, branch, head, detached, locked, prunable, dirty, ahead, behind };
  });

  const sources = {
    worktrees: 'available',
    ...(truncated ? { worktreesTruncated: true, worktreesTotal: totalCount } : {}),
  };

  return { worktrees, sources };
}
