import { execSync, spawn } from 'child_process';

/**
 * Check if current process is running with Administrator privileges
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
 * Check if gsudo is installed and available in PATH
 */
export function hasGsudo() {
  try {
    execSync('gsudo --version', { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensure elevation once per session via gsudo credentials cache,
 * avoiding repeated Windows UAC prompts on every installation.
 * Returns { elevated: boolean, usedGsudo: boolean, gsudoCacheStarted: boolean }
 */
export function ensureElevation() {
  if (isElevated()) {
    return { elevated: true, usedGsudo: false, gsudoCacheStarted: false };
  }

  if (!hasGsudo()) {
    return { elevated: false, usedGsudo: false, gsudoCacheStarted: false };
  }

  try {
    execSync(`gsudo cache on -p ${process.pid}`, {
      stdio: 'inherit',
      windowsHide: true,
    });
    return { elevated: true, usedGsudo: true, gsudoCacheStarted: true };
  } catch {
    return { elevated: false, usedGsudo: false, gsudoCacheStarted: false };
  }
}

/**
 * Stop gsudo credentials cache if we started it
 */
export function cleanupElevation(gsudoCacheStarted) {
  if (!gsudoCacheStarted) return;
  try {
    execSync('gsudo cache off', { stdio: 'ignore', windowsHide: true });
  } catch {
    // ignore cleanup errors
  }
}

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
 * Run a winget install/upgrade command silently & minimized in taskbar,
 * optionally elevated via gsudo.
 */
function runWingetMinimized(wingetArgs, useGsudo = false) {
  return new Promise((resolve) => {
    const fullArgs = [
      ...wingetArgs,
      '--silent',
      '--accept-source-agreements',
      '--accept-package-agreements',
    ];

    const psArgList = fullArgs
      .map(a => `'${a.replace(/'/g, "''")}'`)
      .join(',');

    // Launch winget minimized in taskbar so installers don't pop up in foreground
    const psCmd = `$p = Start-Process -FilePath 'winget' -ArgumentList ${psArgList} -WindowStyle Minimized -Wait -PassThru; exit $p.ExitCode`;

    const cmd = useGsudo ? 'gsudo' : 'powershell';
    const cmdArgs = useGsudo
      ? ['powershell', '-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd]
      : ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psCmd];

    const proc = spawn(cmd, cmdArgs, {
      windowsHide: true,
    });

    let output = '';

    proc.stdout.on('data', (data) => {
      output += data.toString();
    });

    proc.stderr.on('data', (data) => {
      output += data.toString();
    });

    proc.on('close', (code) => {
      resolve({ success: code === 0, code, output });
    });

    proc.on('error', (err) => {
      resolve({ success: false, code: -1, output: err.message });
    });
  });
}

/**
 * Upgrade a specific package by ID (minimized & elevated if gsudo available)
 */
export function upgradePackage(packageId, useGsudo = false) {
  return runWingetMinimized(['upgrade', '--id', packageId], useGsudo);
}

/**
 * Install a specific package by ID (minimized & elevated if gsudo available)
 */
export function installPackage(packageId, useGsudo = false) {
  return runWingetMinimized(['install', '--id', packageId], useGsudo);
}

/**
 * Upgrade all packages (minimized & elevated if gsudo available)
 */
export function upgradeAll(useGsudo = false) {
  return runWingetMinimized(['upgrade', '--all'], useGsudo);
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
