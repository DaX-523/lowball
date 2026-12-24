import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import Docker from 'dockerode';
import type { Workspace } from './workspace.ts';

export class SandboxError extends Error {}

export type CommandResult = {
  /** null when the command was stopped before it could exit. */
  exitCode: number | null;
  output: string;
  stopped: 'timeout' | 'cancelled' | null;
};

export type RunOptions = {
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
  /** How much of the start and of the end of the output to keep. */
  keepBytes?: number;
};

const IMAGE_DIR = path.join(import.meta.dirname, 'sandbox');
const COMMAND_TIMEOUT = 120_000;
const KEEP_BYTES = 4096;

/** Finds a running Docker. There is no fallback: without Docker, nothing runs. */
export async function connectDocker(): Promise<Docker> {
  const candidates = process.env.DOCKER_HOST
    ? [new Docker()]
    : ['/var/run/docker.sock', path.join(os.homedir(), '.docker/run/docker.sock')].map(
        (socketPath) => new Docker({ socketPath }),
      );
  for (const docker of candidates) {
    if (await docker.ping().then(() => true, () => false)) return docker;
  }
  throw new SandboxError('Docker is not running. Start Docker, then try again.');
}

/** Builds the image the first time, and again whenever the Dockerfile changes. */
export async function ensureImage(docker: Docker, onBuild: () => void = () => {}): Promise<string> {
  const dockerfile = await fs.readFile(path.join(IMAGE_DIR, 'Dockerfile'));
  const tag = `lowball-sandbox:${createHash('sha256').update(dockerfile).digest('hex').slice(0, 12)}`;
  if (await docker.getImage(tag).inspect().then(() => true, () => false)) return tag;
  onBuild();
  const stream = await docker.buildImage({ context: IMAGE_DIR, src: ['Dockerfile'] }, { t: tag });
  await new Promise<void>((resolve, reject) => {
    docker.modem.followProgress(stream, (error: Error | null, lines: Array<{ error?: string }> | null) => {
      const failed = error?.message ?? lines?.find((line) => line.error)?.error;
      if (failed) reject(new SandboxError(`Could not build the sandbox image: ${failed}`));
      else resolve();
    });
  });
  return tag;
}

/** Keeps the first and last 4 KB of a stream, so endless output cannot fill the server's memory. */
export class HeadTail {
  #head = Buffer.alloc(0);
  #tail = Buffer.alloc(0);
  #total = 0;
  readonly #keep: number;

  constructor(keep: number) {
    this.#keep = keep;
  }

  push(chunk: Buffer): void {
    this.#total += chunk.length;
    const room = this.#keep - this.#head.length;
    if (room > 0) this.#head = Buffer.concat([this.#head, chunk.subarray(0, room)]);
    const rest = room > 0 ? chunk.subarray(room) : chunk;
    if (rest.length > 0) this.#tail = Buffer.concat([this.#tail, rest]).subarray(-this.#keep);
  }

  toString(): string {
    const cut = this.#total - this.#head.length - this.#tail.length;
    const note = cut > 0 ? `\n[... ${cut} bytes cut ...]\n` : '';
    return this.#head.toString('utf8') + note + this.#tail.toString('utf8');
  }
}

/** null until the command has really ended. A command that has not started yet is not "ended". */
async function exitCodeOf(exec: Docker.Exec): Promise<number | null> {
  const { Running, ExitCode } = await exec.inspect();
  return Running ? null : ExitCode;
}

export class Sandbox {
  readonly #docker: Docker;
  readonly #container: Docker.Container;

  private constructor(docker: Docker, container: Docker.Container) {
    this.#docker = docker;
    this.#container = container;
  }

  /**
   * `network` is only for the approved install step. Docker cannot add a network to a container
   * that was made without one, so install gets its own container, which is gone before the
   * agent starts.
   */
  static async start(docker: Docker, image: string, ws: Workspace, network = false): Promise<Sandbox> {
    const empty = path.join(ws.jobDir, 'empty');
    const cover = (file: string) => ({
      Type: 'bind' as const,
      Source: empty,
      Target: `/work/${file}`,
      ReadOnly: true,
    });
    const container = await docker.createContainer({
      Image: image,
      name: `lowball-${ws.id}${network ? '-install' : ''}`,
      Labels: { 'lowball.job': ws.id },
      User: `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      WorkingDir: '/work',
      Env: ['HOME=/home/agent', 'CI=1', 'NO_COLOR=1', 'PYTHONDONTWRITEBYTECODE=1'],
      // Process 1 must outlive every command and collect dead processes. A shell loop does both.
      Cmd: ['sh', '-c', 'while :; do sleep 3600; done'],
      HostConfig: {
        Mounts: [
          { Type: 'bind', Source: ws.work, Target: '/work' },
          // The agent must not be able to change where git looks, or read committed secrets.
          cover('.git'),
          ...ws.hidden.map(cover),
        ],
        NetworkMode: network ? 'bridge' : 'none',
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        NanoCpus: 2_000_000_000,
        Memory: 2 * 1024 ** 3,
        MemorySwap: 2 * 1024 ** 3,
        PidsLimit: 256,
        LogConfig: { Type: 'none', Config: {} },
      },
    });
    try {
      await container.start();
    } catch (error) {
      await container.remove({ force: true }).catch(() => {});
      throw error;
    }
    return new Sandbox(docker, container);
  }

  /** Runs a shell command (string) or a program with exact arguments (array). */
  async run(command: string | string[], options: RunOptions = {}): Promise<CommandResult> {
    try {
      return await this.#run(command, options);
    } catch (error) {
      throw new SandboxError(`The sandbox stopped working: ${error instanceof Error ? error.message : error}`);
    }
  }

  async #run(command: string | string[], options: RunOptions): Promise<CommandResult> {
    const { timeoutMs = COMMAND_TIMEOUT, signal, keepBytes = KEEP_BYTES } = options;
    const output = new HeadTail(keepBytes);
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        output.push(chunk);
        done();
      },
    });
    const exec = await this.#container.exec({
      Cmd: typeof command === 'string' ? ['bash', '-c', command] : command,
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: '/work',
    });
    const stream = await exec.start({ hijack: true, stdin: false });
    this.#docker.modem.demuxStream(stream, sink, sink);

    let closed = false;
    const ended = new Promise<void>((resolve) => {
      for (const event of ['end', 'close', 'error']) stream.once(event, () => resolve());
    }).then(() => {
      closed = true;
    });

    // Ask Docker whether the command is done instead of waiting for its output to close:
    // a background process can hold the output open long after the command has exited.
    const deadline = Date.now() + timeoutMs;
    let stopped: CommandResult['stopped'] = null;
    let exitCode: number | null = null;
    while (exitCode === null) {
      if (signal?.aborted) stopped = 'cancelled';
      else if (Date.now() >= deadline) stopped = 'timeout';
      if (stopped) break;
      exitCode = await exitCodeOf(exec);
      if (exitCode === null) await (closed ? sleep(50) : Promise.race([ended, sleep(150)]));
    }

    await this.#killAll();
    await Promise.race([ended, sleep(2000)]);
    stream.destroy();
    return { exitCode, output: output.toString(), stopped };
  }

  /**
   * `kill -9 -1` reaches every process except process 1 and the caller. The kernel does it in one
   * pass, and a process with a kill pending cannot fork, so nothing slips through. If the
   * container is too full to start even this, a restart does the same job.
   */
  async #killAll(): Promise<void> {
    try {
      const exec = await this.#container.exec({ Cmd: ['sh', '-c', 'kill -9 -1; exit 0'], AttachStdout: true });
      const stream = await exec.start({ hijack: true, stdin: false });
      stream.resume();
      for (let tries = 0; tries < 60; tries++) {
        const exitCode = await exitCodeOf(exec);
        if (exitCode === 0) return;
        if (exitCode !== null) break;
        await sleep(25);
      }
    } catch {
      // Fall through to the restart.
    }
    await this.#container.restart({ t: 0 });
  }

  async remove(): Promise<void> {
    await this.#container.remove({ force: true }).catch((error: { statusCode?: number }) => {
      if (error.statusCode !== 404) throw error;
    });
  }
}

/** Removes any container a job left behind, for example after the server was killed. */
export async function removeContainers(docker: Docker, jobId: string): Promise<void> {
  const found = await docker.listContainers({ all: true, filters: { label: [`lowball.job=${jobId}`] } });
  await Promise.all(found.map((entry) => docker.getContainer(entry.Id).remove({ force: true })));
}
