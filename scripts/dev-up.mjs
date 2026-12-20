import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const useMock = args.has('--mock');
const skipBuild = args.has('--skip-build');

function loadDotEnv(filePath) {
  const parsed = {};
  if (!existsSync(filePath)) return parsed;
  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

const fileEnv = loadDotEnv(path.join(ROOT_DIR, '.env'));
const sharedEnv = {
  ...fileEnv,
  ...process.env,
};

const DEV_JWT_SECRET = 'dev-local-jwt-secret-change-in-prod-32chars';

sharedEnv.DATABASE_URL =
  sharedEnv.DATABASE_URL || 'postgresql://arb:arb@localhost:5433/crypto_arbitrage?schema=public';
sharedEnv.REDIS_URL = sharedEnv.REDIS_URL || 'redis://localhost:6379';
sharedEnv.JWT_SECRET = sharedEnv.JWT_SECRET || DEV_JWT_SECRET;
if (
  (process.env.NODE_ENV === 'production' || sharedEnv.NODE_ENV === 'production') &&
  sharedEnv.JWT_SECRET === DEV_JWT_SECRET
) {
  console.error('❌ Refusing to start with the hardcoded dev JWT_SECRET when NODE_ENV=production.');
  process.exit(1);
}
sharedEnv.CORS_ORIGINS = sharedEnv.CORS_ORIGINS || 'http://localhost:5173';
sharedEnv.FRONTEND_URL = sharedEnv.FRONTEND_URL || 'http://localhost:5173';
if (useMock) {
  sharedEnv.INGESTION_MODE = 'mock';
} else {
  sharedEnv.INGESTION_MODE = sharedEnv.INGESTION_MODE || 'live';
}

const COLORS = {
  api: '\x1b[36m',
  metadata: '\x1b[35m',
  ingestion: '\x1b[33m',
  engine: '\x1b[32m',
  web: '\x1b[34m',
  reset: '\x1b[0m',
};

const DEV_LOG_DIR = path.join(ROOT_DIR, 'logs');
const DEFAULT_DEV_LOG_RETENTION_DAYS = 30;
const MS_PER_DAY = 86_400_000;
const DEV_LOG_FILE_PATTERN = /^dev-(\d{4}-\d{2}-\d{2})\.log$/;
const ANSI_ESCAPE_REGEX = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`, 'g');
let devLogDate = '';
let devLogDisabled = false;

function resolveDevLogRetentionDays(raw) {
  if (!raw || !raw.trim()) return DEFAULT_DEV_LOG_RETENTION_DAYS;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DEV_LOG_RETENTION_DAYS;
  return Math.floor(parsed);
}

const devLogRetentionDays = resolveDevLogRetentionDays(sharedEnv.LOG_RETENTION_DAYS);

function pruneOldDevLogs(todayUtc) {
  const todayMs = Date.parse(`${todayUtc}T00:00:00.000Z`);
  const cutoffMs = todayMs - devLogRetentionDays * MS_PER_DAY;

  let entries;
  try {
    entries = readdirSync(DEV_LOG_DIR);
  } catch {
    return;
  }

  for (const entry of entries) {
    const match = DEV_LOG_FILE_PATTERN.exec(entry);
    if (!match) continue;

    const datePart = match[1];
    const fileDateMs = Date.parse(`${datePart}T00:00:00.000Z`);
    if (
      !Number.isFinite(fileDateMs) ||
      new Date(fileDateMs).toISOString().slice(0, 10) !== datePart
    ) {
      continue;
    }
    if (fileDateMs >= cutoffMs) continue;

    try {
      unlinkSync(path.join(DEV_LOG_DIR, entry));
    } catch {
      // Ignore pruning errors so dev startup never crashes.
    }
  }
}

function writeDevLog(text) {
  if (devLogDisabled) return;
  const cleaned = text.replace(ANSI_ESCAPE_REGEX, '');
  if (!cleaned) return;
  const today = new Date().toISOString().slice(0, 10);
  const filePath = path.join(DEV_LOG_DIR, `dev-${today}.log`);
  try {
    if (today !== devLogDate) {
      mkdirSync(DEV_LOG_DIR, { recursive: true, mode: 0o700 });
      pruneOldDevLogs(today);
      devLogDate = today;
    }
    appendFileSync(filePath, cleaned, { encoding: 'utf8', mode: 0o600 });
  } catch {
    try {
      mkdirSync(DEV_LOG_DIR, { recursive: true, mode: 0o700 });
      pruneOldDevLogs(today);
      devLogDate = today;
      appendFileSync(filePath, cleaned, { encoding: 'utf8', mode: 0o600 });
    } catch {
      devLogDisabled = true;
    }
  }
}

function runStep(label, command, commandArgs) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(command, commandArgs, {
    cwd: ROOT_DIR,
    env: sharedEnv,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    throw new Error(`Step failed: ${label} (exit ${result.status ?? 1})`);
  }
}

function waitForTcp(host, port, timeoutMs = 30_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.createConnection({ host, port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started >= timeoutMs) {
          reject(new Error(`Timeout waiting for ${host}:${port}`));
          return;
        }
        setTimeout(attempt, 400);
      });
    };
    attempt();
  });
}

async function waitForHttpHealth(url, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

const children = [];
let shuttingDown = false;

function killChildTree(child) {
  if (!child || child.killed || !child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n==> Encerrando todos os serviços...');
  for (const child of children) {
    killChildTree(child);
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function startService(name, command, commandArgs) {
  const color = COLORS[name] ?? '';
  const prefix = `${color}[${name}]${COLORS.reset}`;
  const child = spawn(command, commandArgs, {
    cwd: ROOT_DIR,
    env: sharedEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });

  const pipeLines = (stream, writeFn) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.length > 0) writeFn(`${prefix} ${line}\n`);
      }
    });
    stream.on('end', () => {
      if (buffer.length > 0) writeFn(`${prefix} ${buffer}\n`);
    });
  };

  pipeLines(child.stdout, (line) => {
    writeDevLog(line);
    process.stdout.write(line);
  });
  pipeLines(child.stderr, (line) => {
    writeDevLog(line);
    process.stderr.write(line);
  });

  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) {
      console.error(`${prefix} saiu com código ${code ?? 1}`);
      shutdown(code ?? 1);
    }
  });

  children.push(child);
  return child;
}

async function main() {
  runStep('1/6 Subindo Postgres e Redis (Docker)', 'docker', [
    'compose',
    '-f',
    'infra/docker-compose.dev.yml',
    'up',
    '-d',
  ]);

  console.log('==> Aguardando Postgres (5433) e Redis (6379)...');
  await Promise.all([waitForTcp('127.0.0.1', 5433), waitForTcp('127.0.0.1', 6379)]);

  runStep('2/6 Aplicando migrations do Prisma', 'pnpm', [
    '--filter',
    '@arb/database',
    'prisma:migrate:deploy',
  ]);

  if (!skipBuild) {
    runStep('3/6 Compilando serviços backend e pacotes', 'pnpm', [
      'turbo',
      'run',
      'build',
      '--filter=!@arb/web',
    ]);
  }

  console.log(`\n==> 4/6 Iniciando API Gateway (http://localhost:3000)...`);
  startService('api', 'node', ['apps/api/dist/main.js']);
  await waitForHttpHealth('http://127.0.0.1:3000/v1/health');
  console.log('==> API saudável!');

  console.log(
    `==> 5/6 Iniciando Metadata, Ingestion (INGESTION_MODE=${sharedEnv.INGESTION_MODE}) e Arbitrage Engine...`,
  );
  startService('metadata', 'node', ['apps/metadata/dist/main.js']);
  startService('ingestion', 'node', ['apps/ingestion/dist/main.js']);
  startService('engine', 'node', ['apps/arbitrage-engine/dist/main.js']);

  console.log('==> 6/6 Iniciando Frontend Web (http://localhost:5173)...');
  startService('web', 'pnpm', ['--filter', '@arb/web', 'dev']);

  console.log('\n✅ Stack completa rodando!');
  console.log('   Web App:    http://localhost:5173');
  console.log('   API Health: http://localhost:3000/v1/health');
  console.log('   Pressione Ctrl+C para encerrar todos os serviços.\n');
}

main().catch((err) => {
  console.error('\n❌ Falha ao iniciar a stack:', err.message);
  shutdown(1);
});
