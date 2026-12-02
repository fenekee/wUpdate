import net from 'node:net';
import { spawn } from 'node:child_process';

const pipeName = process.argv[2];

if (!pipeName) {
  process.stderr.write('Missing named pipe argument.\n');
  process.exit(1);
}

const NON_INTERACTIVE_FLAGS = [
  '--silent',
  '--accept-package-agreements',
  '--accept-source-agreements',
  '--disable-interactivity',
];

let activeChild = null;
let buffer = '';

function buildWingetArgs(cmd) {
  const { action, id, extraArgs = [] } = cmd;
  let baseArgs;

  switch (action) {
    case 'install':
      baseArgs = ['install', '--id', id];
      break;
    case 'upgrade':
      baseArgs = ['upgrade', '--id', id];
      break;
    case 'uninstall':
      baseArgs = ['uninstall', '--id', id];
      break;
    case 'upgradeAll':
      baseArgs = ['upgrade', '--all'];
      break;
    default:
      return null;
  }

  const combined = [...baseArgs, ...extraArgs];
  for (const flag of NON_INTERACTIVE_FLAGS) {
    if (!combined.includes(flag)) {
      combined.push(flag);
    }
  }
  return combined;
}

function sendJson(socket, obj) {
  if (!socket.destroyed && socket.writable) {
    socket.write(JSON.stringify(obj) + '\n');
  }
}

function shutdown(socket) {
  if (activeChild && !activeChild.killed) {
    try {
      activeChild.kill();
    } catch {
      // ignore
    }
  }
  if (socket && !socket.destroyed) {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

const socket = net.connect(pipeName);

socket.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let newlineIdx;

  while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, newlineIdx).trim();
    buffer = buffer.slice(newlineIdx + 1);
    if (!line) continue;

    let cmd;
    try {
      cmd = JSON.parse(line);
    } catch (err) {
      sendJson(socket, { type: 'stderr', data: `Invalid JSON command: ${err.message}\n` });
      sendJson(socket, { type: 'exit', code: -1 });
      continue;
    }

    if (cmd.action === 'ping') {
      sendJson(socket, { type: 'pong' });
      continue;
    }

    if (cmd.action === 'exit') {
      sendJson(socket, { type: 'bye' });
      socket.end(() => shutdown(socket));
      setTimeout(() => shutdown(socket), 300).unref();
      return;
    }

    const wingetArgs = buildWingetArgs(cmd);
    if (!wingetArgs) {
      sendJson(socket, { type: 'stderr', data: `Unknown action: ${cmd.action}\n` });
      sendJson(socket, { type: 'exit', code: -1 });
      continue;
    }

    const proc = spawn('winget', wingetArgs, {
      windowsHide: true,
    });
    activeChild = proc;

    proc.stdout.on('data', (data) => {
      sendJson(socket, { type: 'stdout', data: data.toString('utf8') });
    });

    proc.stderr.on('data', (data) => {
      sendJson(socket, { type: 'stderr', data: data.toString('utf8') });
    });

    proc.on('close', (code) => {
      if (activeChild === proc) {
        activeChild = null;
      }
      sendJson(socket, { type: 'exit', code: code ?? -1 });
    });

    proc.on('error', (err) => {
      if (activeChild === proc) {
        activeChild = null;
      }
      sendJson(socket, { type: 'stderr', data: `${err.message}\n` });
      sendJson(socket, { type: 'exit', code: -1 });
    });
  }
});

socket.on('close', () => {
  shutdown(socket);
});

socket.on('error', () => {
  shutdown(socket);
});
