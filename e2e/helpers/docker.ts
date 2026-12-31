import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { apiBaseUrl, repoRoot } from './env';

/** The e2e env file that up.sh writes (Compose project, ports, paths). */
export function e2eEnvFilePath(): string {
  return process.env.E2E_ENV_FILE || path.join(repoRoot(), '.e2e.env');
}

/**
 * Run one command inside the e2e `lifemancloud_dev` container and return
 * stdout as raw bytes. Throws when the env file is missing or the command
 * fails.
 *
 * Helpers use it when host bind mounts diverge (docker-from-dev-container):
 * then files under `/app/data` are not visible at the host path.
 */
export function execInLifemancloudDev(command: string[]): Buffer {
  return composeLifemancloudDev(['exec', '-T', 'lifemancloud_dev', ...command]);
}

/** The dev container runs `cargo run` again, so allow time for a build. */
const RESTART_TIMEOUT_MS = 5 * 60_000;

/**
 * Restart the backend and wait until it answers. Use it to run the jobs that
 * scan at server startup.
 *
 * ```
 * Harness -> docker compose : restart lifemancloud_dev
 * loop until up or timeout
 *   Harness -> API : GET /api/health
 * end
 * ```
 */
export async function restartLifemancloudDev(): Promise<void> {
  composeLifemancloudDev(['restart', 'lifemancloud_dev']);
  const deadline = Date.now() + RESTART_TIMEOUT_MS;
  let lastFailure = 'no response';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${apiBaseUrl()}/api/health`);
      if (response.ok) {
        return;
      }
      lastFailure = `status ${response.status}`;
    } catch (error) {
      lastFailure = String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Backend not up ${RESTART_TIMEOUT_MS}ms after restart: ${lastFailure}`);
}

function composeLifemancloudDev(args: string[]): Buffer {
  const envPath = e2eEnvFilePath();
  if (!fs.existsSync(envPath)) {
    throw new Error(`No e2e env file at ${envPath}; start the stack with up.sh`);
  }
  return execFileSync(
    'docker',
    [
      'compose',
      '-f',
      path.join(repoRoot(), 'docker-compose.yml'),
      '--env-file',
      envPath,
      '--profile',
      'docker-dev',
      ...args,
    ],
    {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    }
  );
}
