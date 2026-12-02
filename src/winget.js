import { execSync, spawn } from 'child_process';
import {
  isElevated,
  isWorkerConnected,
  runElevatedWinget,
  closeElevatedWorker,
} from './elevated-runner.js';

export { isElevated, isWorkerConnected, closeElevatedWorker };

const NON_INTERACTIVE_FLAGS = [
  '--silent',
  '--accept-package-agreements',
  '--accept-source-agreements',
  '--disable-interactivity',
];

/**
 * Run a winget read-only command asynchronously (keeps CLI spinners smooth)
 */
function execWingetAsync(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn('winget', args, {
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
    proc.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });

    proc.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });

    proc.on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Run winget upgrade to list available updates
 * Returns an array of { name, id, version, available, source }
 */
export async function listUpgrades() {
  const { stdout } = await execWingetAsync(['upgrade', '--accept-source-agreements']);
  return parseWingetTable(stdout, 'upgrade');
}

/**
 * Search winget packages (like `flatpak search <query>`)
 * Returns an array of { name, id, version, match, source }
 */
export async function searchPackages(query) {
  const { stdout } = await execWingetAsync(['search', query, '--accept-source-agreements']);
  return parseWingetTable(stdout, 'search');
}

/**
 * Get detailed package metadata via `winget show`
 */
export async function showPackage(packageId) {
  const { stdout } = await execWingetAsync(['show', '--id', packageId, '--accept-source-agreements']);
  return parseWingetShow(stdout);
}

/**
 * Parse winget table output (`upgrade` or `search`) into structured rows
 */
function parseWingetTable(output, mode = 'upgrade') {
  const lines = output.split('\n').map(l => l.replace(/\r/g, ''));

  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      (line.includes('Name') || line.includes('Nom')) &&
      (line.includes('Id') || line.includes('ID')) &&
      line.includes('Version')
    ) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) return [];

  let sepIdx = headerIdx + 1;
  while (sepIdx < lines.length && !lines[sepIdx].match(/^-+/)) {
    sepIdx++;
  }

  if (sepIdx >= lines.length) return [];

  const header = lines[headerIdx];

  const nameStart = 0;
  const idStart = header.indexOf('Id') !== -1 ? header.indexOf('Id') : header.indexOf('ID');
  const versionStart = header.indexOf('Version');
  const sourceStart = header.indexOf('Source');

  if (idStart === -1 || versionStart === -1) return [];

  const packages = [];

  if (mode === 'upgrade') {
    const availableStart = header.indexOf('Available') !== -1
      ? header.indexOf('Available')
      : header.indexOf('Disponible');

    for (let i = sepIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || line.includes('upgrade(s)') || line.includes('mise(s)') || line.includes('package(s)')) break;
      if (line.length < versionStart) continue;

      const name = line.substring(nameStart, idStart).trim();
      const id = line.substring(idStart, versionStart).trim();
      const version = availableStart !== -1
        ? line.substring(versionStart, availableStart).trim()
        : line.substring(versionStart, sourceStart !== -1 ? sourceStart : undefined).trim();
      const available = availableStart !== -1 && sourceStart !== -1
        ? line.substring(availableStart, sourceStart).trim()
        : availableStart !== -1
          ? line.substring(availableStart).trim()
          : '';
      const source = sourceStart !== -1 ? line.substring(sourceStart).trim() : '';

      if (name && id) {
        packages.push({ name, id, version, available, source });
      }
    }
  } else {
    // search mode: Name | Id | Version | Match | Source
    const matchStart = header.indexOf('Match') !== -1
      ? header.indexOf('Match')
      : header.indexOf('Correspondance');

    for (let i = sepIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) break;
      if (line.length < versionStart) continue;

      const name = line.substring(nameStart, idStart).trim();
      const id = line.substring(idStart, versionStart).trim();
      const versionEnd = matchStart !== -1 ? matchStart : (sourceStart !== -1 ? sourceStart : undefined);
      const version = line.substring(versionStart, versionEnd).trim();
      const match = matchStart !== -1
        ? line.substring(matchStart, sourceStart !== -1 ? sourceStart : undefined).trim()
        : '';
      const source = sourceStart !== -1 ? line.substring(sourceStart).trim() : '';

      if (name && id) {
        packages.push({ name, id, version, match, source });
      }
    }
  }

  return packages;
}

/**
 * Parse `winget show` output into key-value details
 */
function parseWingetShow(output) {
  const details = {};
  const lines = output.split('\n').map(l => l.replace(/\r/g, ''));
  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0 && !line.startsWith(' ')) {
      const key = line.substring(0, colonIdx).trim().toLowerCase();
      const val = line.substring(colonIdx + 1).trim();
      if (val) {
        details[key] = val;
      }
    }
  }
  return {
    version: details['version'] || '',
    publisher: details['publisher'] || details['éditeur'] || '',
    description: details['description'] || '',
    homepage: details['homepage'] || details['page d’accueil'] || details['page d\'accueil'] || '',
    license: details['license'] || details['licence'] || '',
  };
}

/**
 * Detect whether a winget failure in elevated mode is due to a User-Scope-only package
 * (e.g., Discord, Spotify, VS Code User)
 */
function isUserScopeError(output = '', code = 0) {
  if (code === 0) return false;
  const text = output.toLowerCase();
  const patterns = [
    'user scope',
    'scope user',
    'per-user',
    'per user',
    'machine scope',
    'cannot be installed for all users',
    'only supports user',
    'no applicable installer',
    'aucun programme d\'installation applicable',
    'aucun programme d’installation applicable',
    'not applicable to the current system',
    '0x8a150014', // APPINSTALLER_CLI_ERROR_NO_APPLICABLE_INSTALLER
    '0x8a15002b', // APPINSTALLER_CLI_ERROR_INSTALLER_PROHIBITS_ELEVATION
    'elevated',
    'administrator',
    'administrateur',
  ];
  return patterns.some((p) => text.includes(p));
}

/**
 * Run a winget command directly in the standard (non-admin) main process
 * with `--scope user` as a fallback for User-Scope-only packages.
 */
function runWingetUserScope(action, id, { onStdout, onStderr } = {}) {
  return new Promise((resolve) => {
    const args = [action, '--id', id, '--scope', 'user', ...NON_INTERACTIVE_FLAGS];
    const proc = spawn('winget', args, { windowsHide: true });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      const text = data.toString('utf-8');
      stdout += text;
      if (onStdout) onStdout(text);
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString('utf-8');
      stderr += text;
      if (onStderr) onStderr(text);
    });

    proc.on('close', (code) => {
      resolve({
        success: code === 0,
        code: code ?? -1,
        stdout,
        stderr,
        output: stdout + stderr,
        fallbackUserScope: true,
      });
    });

    proc.on('error', (err) => {
      resolve({
        success: false,
        code: -1,
        stdout,
        stderr: stderr + err.message,
        output: stdout + stderr + err.message,
        fallbackUserScope: true,
      });
    });
  });
}

/**
 * Execute an elevated winget action (install, upgrade, uninstall, upgradeAll)
 * via the persistent admin-worker Named Pipe, with automatic User Scope fallback.
 */
async function executeWingetAction(action, id, callbacks = {}) {
  try {
    const result = await runElevatedWinget({ action, id }, callbacks);

    if (!result.success && id && isUserScopeError(result.output, result.code)) {
      return await runWingetUserScope(action, id, callbacks);
    }

    return result;
  } catch (err) {
    return {
      success: false,
      code: -1,
      stdout: '',
      stderr: err.message,
      output: err.message,
    };
  }
}

/**
 * Upgrade a specific package by ID (elevated worker + User Scope fallback)
 */
export function upgradePackage(packageId, callbacks = {}) {
  return executeWingetAction('upgrade', packageId, callbacks);
}

/**
 * Install a specific package by ID (elevated worker + User Scope fallback)
 */
export function installPackage(packageId, callbacks = {}) {
  return executeWingetAction('install', packageId, callbacks);
}

/**
 * Uninstall a specific package by ID (elevated worker + User Scope fallback)
 */
export function uninstallPackage(packageId, callbacks = {}) {
  return executeWingetAction('uninstall', packageId, callbacks);
}

/**
 * Upgrade all packages (elevated worker)
 */
export function upgradeAll(callbacks = {}) {
  return executeWingetAction('upgradeAll', undefined, callbacks);
}

/**
 * Get winget version
 */
export function getWingetVersion() {
  try {
    return execSync('winget --version', { encoding: 'utf-8', windowsHide: true }).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Get system info
 */
export function getSystemInfo() {
  try {
    const hostname = execSync('hostname', { encoding: 'utf-8', windowsHide: true }).trim();
    const username = process.env.USERNAME || process.env.USER || 'user';
    return { hostname, username };
  } catch {
    return { hostname: 'unknown', username: 'user' };
  }
}
