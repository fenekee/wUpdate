import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_WORKER_PATH = path.join(__dirname, 'admin-worker.js');
const NODE_EXEC_PATH = process.execPath;

let pipeServer = null;
let workerSocket = null;
let connectPromise = null;
let activeRequest = null;
let lineBuffer = '';

/**
 * Check if current process is already running with Administrator privileges
 */
export function isElevated() {
  try {
    execSync('net session', { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if an elevated worker connection is currently active
 */
export function isWorkerConnected() {
  return Boolean(workerSocket && !workerSocket.destroyed && workerSocket.writable);
}

function psQuote(str) {
  return `'${str.replace(/'/g, "''")}'`;
}

function launchWorkerProcess(pipeName) {
  return new Promise((resolve, reject) => {
    if (isElevated()) {
      const child = spawn(NODE_EXEC_PATH, [ADMIN_WORKER_PATH, pipeName], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      resolve();
      return;
    }

    // Launch elevated worker once via PowerShell Start-Process -Verb RunAs
    const argList = `"${ADMIN_WORKER_PATH}" ${pipeName}`;
    const psCmd = `Start-Process -FilePath ${psQuote(NODE_EXEC_PATH)} -ArgumentList ${psQuote(argList)} -Verb RunAs -WindowStyle Hidden`;

    const launcher = spawn(
      'powershell',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd],
      { windowsHide: true }
    );

    let errOutput = '';
    launcher.stderr.on('data', (d) => {
      errOutput += d.toString('utf8');
    });

    launcher.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(errOutput.trim() || `UAC elevation failed or was cancelled (exit code ${code})`));
      }
    });

    launcher.on('error', (err) => {
      reject(err);
    });
  });
}

function attachSocketHandlers(socket) {
  lineBuffer = '';

  socket.on('data', (chunk) => {
    lineBuffer += chunk.toString('utf8');
    let newlineIdx;

    while ((newlineIdx = lineBuffer.indexOf('\n')) !== -1) {
      const line = lineBuffer.slice(0, newlineIdx).trim();
      lineBuffer = lineBuffer.slice(newlineIdx + 1);
      if (!line || !activeRequest) continue;

      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }

      if (msg.type === 'stdout') {
        activeRequest.stdout += msg.data;
        if (activeRequest.onStdout) activeRequest.onStdout(msg.data);
      } else if (msg.type === 'stderr') {
        activeRequest.stderr += msg.data;
        if (activeRequest.onStderr) activeRequest.onStderr(msg.data);
      } else if (msg.type === 'exit') {
        const req = activeRequest;
        activeRequest = null;
        req.resolve({
          success: msg.code === 0,
          code: msg.code,
          stdout: req.stdout,
          stderr: req.stderr,
          output: req.stdout + req.stderr,
        });
      }
    }
  });

  socket.on('close', () => {
    if (activeRequest) {
      const req = activeRequest;
      activeRequest = null;
      req.resolve({
        success: false,
        code: -1,
        stdout: req.stdout,
        stderr: req.stderr + '\nAdmin worker pipe closed unexpectedly.',
        output: req.stdout + req.stderr + '\nAdmin worker pipe closed unexpectedly.',
      });
    }
    if (workerSocket === socket) {
      workerSocket = null;
    }
  });

  socket.on('error', () => {
    // Handled by 'close'
  });
}

/**
 * Start a Named Pipe server in the standard-user CLI and launch the elevated
 * admin-worker.js to connect back to it. Only triggers UAC once per session.
 */
export async function ensureElevatedWorker(timeoutMs = 30000) {
  if (isWorkerConnected()) {
    return workerSocket;
  }

  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = new Promise((resolve, reject) => {
    const pipeName = `\\\\.\\pipe\\wupdate-admin-${process.pid}-${Date.now()}`;
    const server = net.createServer();
    pipeServer = server;

    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { server.close(); } catch { /* ignore */ }
        pipeServer = null;
        reject(new Error('Timed out waiting for elevated admin worker to connect'));
      }
    }, timeoutMs);

    server.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        pipeServer = null;
        reject(err);
      }
    });

    server.once('connection', (socket) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        attachSocketHandlers(socket);
        workerSocket = socket;
        // Stop accepting additional connections on this session pipe
        server.close();
        pipeServer = null;
        resolve(socket);
      } else {
        socket.destroy();
      }
    });

    server.listen(pipeName, () => {
      launchWorkerProcess(pipeName).catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          try { server.close(); } catch { /* ignore */ }
          pipeServer = null;
          reject(err);
        }
      });
    });
  });

  try {
    return await connectPromise;
  } finally {
    connectPromise = null;
  }
}

/**
 * Send a winget command to the elevated worker and wait for completion.
 */
export async function runElevatedWinget(cmd, { onStdout, onStderr } = {}) {
  const socket = await ensureElevatedWorker();

  if (activeRequest) {
    throw new Error('Another elevated winget command is already in progress');
  }

  return new Promise((resolve) => {
    activeRequest = {
      stdout: '',
      stderr: '',
      onStdout,
      onStderr,
      resolve,
    };

    socket.write(JSON.stringify(cmd) + '\n');
  });
}

/**
 * Gracefully stop the elevated worker when the main CLI exits.
 */
export function closeElevatedWorker() {
  if (pipeServer) {
    try { pipeServer.close(); } catch { /* ignore */ }
    pipeServer = null;
  }
  if (!workerSocket || workerSocket.destroyed) return;
  try {
    workerSocket.write(JSON.stringify({ action: 'exit' }) + '\n');
    workerSocket.end();
  } catch {
    // ignore
  } finally {
    workerSocket = null;
  }
}
