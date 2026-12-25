import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/** One job's private copy of the repo. Everything here is written once, before the agent runs. */
export type Workspace = {
  id: string;
  /** The user's repo. We only read it, apart from adding and removing our own branch and worktree. */
  repo: string;
  /** The shared .git folder of that repo. */
  commonDir: string;
  /** Our worktree's own git folder, inside commonDir. The container never sees it. */
  gitDir: string;
  jobDir: string;
  work: string;
  branch: string;
  base: string;
  /** Tracked files that must never reach a model, relative to the worktree. */
  hidden: string[];
};

export class WorkspaceError extends Error {}

export const defaultHome = () => path.join(os.homedir(), '.lowball');

// ---------------------------------------------------------------- git

/**
 * Settings for every git command the server runs.
 * Turning hooks off is not enough: core.fsmonitor also names a program that git runs.
 */
const SAFE_CONFIG = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'submodule.recurse=false',
  'core.quotePath=false',
  'gc.auto=0',
  'maintenance.auto=false',
].flatMap((setting) => ['-c', setting]);

function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_') && key !== 'OPENROUTER_API_KEY') env[key] = value;
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...extra };
}

type GitResult = { code: number; stdout: string; stderr: string };

function tryGit(args: string[], cwd: string, env?: Record<string, string>): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...SAFE_CONFIG, ...args],
      { cwd, env: gitEnv(env), maxBuffer: 256 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') reject(error);
        else resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
      },
    );
  });
}

async function git(args: string[], cwd: string, env?: Record<string, string>): Promise<string> {
  const result = await tryGit(args, cwd, env);
  if (result.code !== 0) {
    throw new WorkspaceError(`git ${args[0]} failed: ${result.stderr.trim() || `exit ${result.code}`}`);
  }
  return result.stdout;
}

/**
 * Git inside the job's worktree. Three things keep the agent and the user's repo apart:
 * - the git folder is passed in, so the worktree's own `.git` file is never trusted
 * - the index is a private copy
 * - new objects go to the job folder, so an undo leaves nothing in the user's .git/objects
 */
function workGit(ws: Workspace, args: string[]): Promise<GitResult> {
  return tryGit(
    [`--git-dir=${ws.gitDir}`, `--work-tree=${ws.work}`, ...args],
    ws.work,
    { GIT_INDEX_FILE: path.join(ws.jobDir, 'index'), GIT_OBJECT_DIRECTORY: path.join(ws.jobDir, 'objects') },
  );
}

async function mustWorkGit(ws: Workspace, args: string[]): Promise<string> {
  const result = await workGit(ws, args);
  if (result.code !== 0) throw new WorkspaceError(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

// ---------------------------------------------------------------- the user's repo

export type RepoInfo = { repo: string; name: string; base: string; /** null when no branch is checked out. */ branch: string | null; dirty: boolean };

/** Looks at the user's repo without changing it. Says in plain words why a folder cannot be used. */
export async function describeRepo(repoPath: string): Promise<RepoInfo> {
  const start = await fs.realpath(repoPath.replace(/^~(?=\/|$)/, os.homedir())).catch(() => {
    throw new WorkspaceError(`There is no folder at ${repoPath}`);
  });
  if (!(await fs.stat(start)).isDirectory()) throw new WorkspaceError(`${repoPath} is a file, not a folder`);
  const top = await tryGit(['rev-parse', '--show-toplevel'], start);
  if (top.code !== 0) throw new WorkspaceError(`${repoPath} is not a git repo`);
  const repo = top.stdout.trim();
  const head = await tryGit(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], repo);
  if (head.code !== 0) throw new WorkspaceError('This repo has no commits yet. Make one first.');
  const dirty = (await git(['status', '--porcelain'], repo)).trim() !== '';
  return { repo, name: path.basename(repo), base: head.stdout.trim(), branch: await currentBranch(repo), dirty };
}

const currentBranch = async (repo: string) => (await git(['branch', '--show-current'], repo)).trim() || null;

// ---------------------------------------------------------------- create and undo

export async function createWorkspace(
  repoPath: string,
  home = defaultHome(),
): Promise<{ ws: Workspace; info: RepoInfo }> {
  const info = await describeRepo(repoPath);
  const { repo, base } = info;
  const commonDir = (await git(['rev-parse', '--path-format=absolute', '--git-common-dir'], repo)).trim();

  const id = randomBytes(4).toString('hex');
  await fs.mkdir(path.join(home, 'jobs'), { recursive: true });
  const jobDir = path.join(await fs.realpath(home), 'jobs', id);
  const work = path.join(jobDir, 'work');
  const branch = `lowball/${id}`;
  await fs.mkdir(jobDir);

  const ws: Workspace = { id, repo, commonDir, gitDir: '', jobDir, work, branch, base, hidden: [] };
  try {
    await git(['worktree', 'add', '--quiet', '-b', branch, work, base], repo);
    // Read this now, before any agent code has run. Later the `.git` file is not to be trusted.
    ws.gitDir = (await git(['rev-parse', '--absolute-git-dir'], work)).trim();

    await fs.mkdir(path.join(jobDir, 'objects', 'info'), { recursive: true });
    await fs.writeFile(path.join(jobDir, 'objects', 'info', 'alternates'), `${path.join(commonDir, 'objects')}\n`);
    await fs.copyFile(path.join(ws.gitDir, 'index'), path.join(jobDir, 'index'));
    await fs.writeFile(path.join(jobDir, 'empty'), '');

    ws.hidden = await findHidden(ws);
    await saveWorkspace(ws);
    return { ws, info };
  } catch (error) {
    await removeWorkspace(ws).catch(() => {});
    throw error;
  }
}

const saveWorkspace = (ws: Workspace) =>
  fs.writeFile(path.join(ws.jobDir, 'job.json'), `${JSON.stringify(ws, null, 2)}\n`);

export async function loadWorkspace(id: string, home = defaultHome()): Promise<Workspace> {
  if (!/^[0-9a-f]{8}$/.test(id)) throw new WorkspaceError(`"${id}" is not a job id`);
  const file = path.join(home, 'jobs', id, 'job.json');
  const text = await fs.readFile(file, 'utf8').catch(() => {
    throw new WorkspaceError(`There is no job ${id}`);
  });
  return JSON.parse(text) as Workspace;
}

/** "Undo everything": the worktree, the branch and the job folder all go. */
export async function removeWorkspace(ws: Workspace): Promise<void> {
  await unlock(ws.work);
  const removed = await tryGit(['worktree', 'remove', '--force', '--force', ws.work], ws.repo);
  if (removed.code !== 0) {
    await fs.rm(ws.work, { recursive: true, force: true });
    // Never `git worktree prune`: it would also drop stale worktrees that belong to the user.
    const ours = path.dirname(ws.gitDir) === path.join(ws.commonDir, 'worktrees');
    if (ours) await fs.rm(ws.gitDir, { recursive: true, force: true });
  }
  const ref = `refs/heads/${ws.branch}`;
  if ((await tryGit(['show-ref', '--verify', '--quiet', ref], ws.repo)).code === 0) {
    await git(['branch', '-D', '--quiet', ws.branch], ws.repo);
  }
  // rmdir only removes empty folders, so anything of the user's stays.
  for (const dir of ['worktrees', 'refs/heads/lowball', 'logs/refs/heads/lowball']) {
    await fs.rmdir(path.join(ws.commonDir, dir)).catch(() => {});
  }
  await fs.rm(ws.jobDir, { recursive: true, force: true });
}

/**
 * Gives the user back read and write access to everything in a folder. The agent may have taken
 * it away, which would block both the diff and the undo. Git does not record these permissions,
 * so the diff stays the same. Links are skipped, because chmod would follow them.
 */
async function unlock(target: string): Promise<void> {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat || !(stat.isDirectory() || stat.isFile())) return;
  const need = stat.isDirectory() ? 0o700 : 0o600;
  if ((stat.mode & need) !== need) await fs.chmod(target, (stat.mode & 0o777) | need);
  if (!stat.isDirectory()) return;
  for (const name of await fs.readdir(target)) await unlock(path.join(target, name));
}

// ---------------------------------------------------------------- what changed

export type Change = {
  path: string;
  added: number;
  removed: number;
  /** Why this file can run code later, outside the sandbox. */
  runs?: string;
};

/** Files that a tool runs by itself, or that say what it runs. The user should look at these before applying. */
const RUNS_LATER: Array<[RegExp, string]> = [
  [/(^|\/)package\.json$/, 'package scripts'],
  [/(^|\/)(\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.c?js)$/, 'package manager settings'],
  [/^\.github\/(workflows|actions)\/|^\.gitlab-ci\.yml$|^\.circleci\/|^\.buildkite\/|(^|\/)(Jenkinsfile|azure-pipelines\.yml|\.travis\.yml|bitbucket-pipelines\.yml)$/i, 'CI file'],
  [/^(\.husky|\.githooks|hooks)\/|(^|\/)(\.?lefthook\.ya?ml|\.pre-commit-config\.yaml)$/, 'git hook'],
  [/(^|\/)(Dockerfile|Containerfile)[^/]*$|\.dockerfile$|(^|\/)(docker-)?compose[^/]*\.ya?ml$/i, 'Docker file'],
  [/(^|\/)(Makefile|Justfile|Rakefile|setup\.py|conftest\.py|build\.rs|\.envrc)$/i, 'build or test script'],
  [/^\.(vscode|idea|devcontainer)\//, 'editor settings'],
  [/(^|\/)\.gitattributes$/, 'git settings'],
];
export const runsLater = (file: string): string | undefined => RUNS_LATER.find(([pattern]) => pattern.test(file))?.[1];

export async function diffWorkspace(ws: Workspace): Promise<{ patch: string; files: Change[] }> {
  await unlock(ws.work);
  await removeNestedGit(ws.work, true);
  await mustWorkGit(ws, ['add', '-A']);
  const diff = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--submodule=short'];
  const patch = await mustWorkGit(ws, [...diff, ws.base]);
  const numstat = await mustWorkGit(ws, [...diff, '--numstat', '-z', ws.base]);
  const files = numstat.split('\0').filter(Boolean).map((line) => {
    const [added, removed, ...rest] = line.split('\t');
    const file = rest.join('\t');
    const runs = runsLater(file);
    return { path: file, added: Number(added) || 0, removed: Number(removed) || 0, ...(runs && { runs }) };
  });
  const links = await mustWorkGit(ws, [...diff, '--raw', '-z', ws.base]);
  for (const [, file] of links.matchAll(/:\d{6} 120000 \S+ \S+ [A-Z]\d*\0([^\0]+)/g)) {
    const change = files.find((entry) => entry.path === file);
    if (change) change.runs = 'link to another place';
  }
  return { patch, files };
}

/** Freezes what the user is about to review, so what they apply is exactly what they saw. */
export async function savePatch(ws: Workspace): Promise<void> {
  const patch = await mustWorkGit(ws, ['diff', '--cached', '--binary', '--full-index', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', ws.base]);
  await fs.writeFile(patchFile(ws), patch);
}
const patchFile = (ws: Workspace) => path.join(ws.jobDir, 'changes.patch');

/**
 * Puts the reviewed changes into the user's own files, all of them or none. It does not commit:
 * a commit has the user's name on it, so that is theirs to make.
 */
export async function applyPatch(ws: Workspace, branch: string | null): Promise<void> {
  const now = await currentBranch(ws.repo);
  if (now !== branch) {
    const named = (name: string | null) => name ?? 'no branch';
    throw new WorkspaceError(`This job started on ${named(branch)}, and your repo is on ${named(now)} now. Switch back to ${named(branch)}, then apply again. Nothing was changed.`);
  }
  const applied = await tryGit(['apply', '--whitespace=nowarn', patchFile(ws)], ws.repo);
  if (applied.code !== 0) {
    const inTheWay = new Set([...applied.stderr.matchAll(/^error: (?:patch failed: )?(.+?)(?::\d+$|: )/gm)].map((match) => match[1]!));
    const which = inTheWay.size > 0 ? [...inTheWay].join(', ') : applied.stderr.trim();
    throw new WorkspaceError(`Nothing was applied, because your own files are not as they were in the commit that this job started from: ${which}. Put your own changes to them aside, for example with git stash, then apply again.`);
  }
}

/**
 * A repo planted inside the worktree has its own config, and git reads that config when it
 * looks at the folder. A fresh worktree never contains one, so any we find came from the job.
 */
async function removeNestedGit(dir: string, top = false): Promise<void> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (isGitName(entry.name)) {
      if (top) continue;
      await fs.rm(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      await removeNestedGit(full);
    }
  }
}

// ---------------------------------------------------------------- which files a model may see

/** macOS disks ignore case, so `.GIT` opens the same folder as `.git`. */
const isGitName = (name: string) =>
  name.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '').toLowerCase() === '.git';

const PRIVATE_NAME =
  /^(\.env.*|.*\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)|id_(rsa|dsa|ecdsa|ed25519).*|\.netrc|\.pypirc|\.git-credentials|credentials\.json)$/i;

export const isPrivateName = (file: string) => file.split('/').some((part) => PRIVATE_NAME.test(part));

/** Committed files the container must see as empty. An .npmrc counts only if it holds a login. */
async function findHidden(ws: Workspace): Promise<string[]> {
  const hidden: string[] = [];
  for (const file of (await mustWorkGit(ws, ['ls-files', '-z'])).split('\0').filter(Boolean)) {
    const full = path.join(ws.work, file);
    const npmrc = path.basename(file) === '.npmrc';
    if (!npmrc && !isPrivateName(file)) continue;
    if (!(await fs.lstat(full).catch(() => null))?.isFile()) continue;
    if (npmrc && !/_auth|_password/i.test(await fs.readFile(full, 'utf8'))) continue;
    hidden.push(file);
  }
  return hidden;
}

/** Files git knows about or would add, so ignored files are left out. */
export async function listWorkFiles(ws: Workspace, folder: string): Promise<string[]> {
  const out = await mustWorkGit(ws, ['--literal-pathspecs', 'ls-files', '-z', '-co', '--exclude-standard', '--deduplicate', '--', folder]);
  const files: string[] = [];
  for (const file of out.split('\0').filter(Boolean).sort()) {
    if (isPrivateName(file) || ws.hidden.includes(file)) continue;
    // ls-files still names tracked files that were deleted from disk.
    if (await fs.lstat(path.join(ws.work, file)).catch(() => null)) files.push(file);
  }
  return files;
}

// ---------------------------------------------------------------- path checks

/**
 * Turns a path from the model into a real path, or throws.
 * It follows links one part at a time, so a link that points outside is refused even when
 * the file behind it does not exist yet. No agent process is alive while this runs (the
 * sandbox kills them all after each command), so the answer cannot go stale before we use it.
 */
export async function resolveInside(
  ws: Workspace,
  given: string,
  access: 'read' | 'write',
): Promise<{ full: string; rel: string }> {
  const refuse = (why: string): never => {
    throw new WorkspaceError(`Refused "${given}": ${why}`);
  };
  if (!given || given.includes('\0')) refuse('that is not a path');
  if (path.isAbsolute(given)) refuse('use a path relative to the repo root');
  const parts = path.normalize(given).split(path.sep).filter((part) => part && part !== '.');
  if (parts[0] === '..') refuse('it is outside the repo');
  if (parts.some(isGitName)) refuse('git\'s own files are off limits');

  const root = await fs.realpath(ws.work);
  const inside = (full: string) => full === root || full.startsWith(root + path.sep);

  let full = root;
  for (const [index, part] of parts.entries()) {
    const next = path.join(full, part);
    const stat = await fs.lstat(next).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      return refuse(error.code === 'ENOTDIR' ? 'part of it is a file, not a folder' : 'it cannot be opened');
    });
    if (!stat) {
      full = path.join(full, ...parts.slice(index));
      break;
    }
    full = stat.isSymbolicLink()
      ? await fs.realpath(next).catch(() => refuse('it goes through a broken link'))
      : next;
    if (!inside(full)) refuse('it is a link that points outside the repo');
  }

  // Check the names again, because a link can lead to a file with a different name.
  const rel = path.relative(root, full).split(path.sep).join('/');
  if (rel.split('/').some(isGitName)) refuse('git\'s own files are off limits');
  if (isPrivateName(rel) || ws.hidden.includes(rel)) refuse('it may hold secrets, so it is never shared');
  if (access === 'read' && rel) {
    // 0 means ignored and 1 means not ignored. Anything else is an error, so refuse.
    // The "./" stops git from reading a name like ":(top)x" as a pattern.
    const { code } = await workGit(ws, ['check-ignore', '-q', '--', `./${rel}`]);
    if (code === 0) refuse('git ignores this file, so it is never shared');
    if (code !== 1) refuse('git could not say whether this file is ignored');
  }
  return { full, rel };
}
