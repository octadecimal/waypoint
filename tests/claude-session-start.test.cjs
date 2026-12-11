const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const pluginRoot = path.resolve(__dirname, '..');
const script = path.join(pluginRoot, 'scripts', 'claude-session-start.cjs');
const PREAMBLE =
  'Waypoint is active in this session (harness: Claude Code). Before acting on development work, use the Skill tool to invoke the relevant `waypoint:` skill, starting with `waypoint:using-waypoint`. Its full text follows.';

test('prints SessionStart context from a different cwd', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-cwd-'));
  try {
    const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(output), ['hookSpecificOutput']);
    assert.equal(output.hookSpecificOutput.hookEventName, 'SessionStart');
    const context = output.hookSpecificOutput.additionalContext;
    assert.ok(context.startsWith(PREAMBLE));
    assert.ok(context.includes('# Using Waypoint'));
    assert.ok(!context.includes('description:'));
    assert.ok(!context.includes('name: using-waypoint'));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('buildSessionContext returns null when the skill is missing', () => {
  const { buildSessionContext } = require(script);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-root-'));
  try {
    assert.equal(buildSessionContext(root), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('prints nothing and exits 0 when the skill is missing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-root-'));
  try {
    fs.mkdirSync(path.join(root, 'scripts'));
    const copy = path.join(root, 'scripts', 'claude-session-start.cjs');
    fs.copyFileSync(script, copy);
    const result = spawnSync(process.execPath, [copy], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
