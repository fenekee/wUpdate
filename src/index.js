#!/usr/bin/env node

import chalk from 'chalk';
import inquirer from 'inquirer';
import ora from 'ora';
import {
  listUpgrades,
  searchPackages,
  showPackage,
  upgradePackage,
  installPackage,
  getWingetVersion,
  getSystemInfo,
  isElevated,
  closeElevatedWorker,
} from './winget.js';
import { ensureElevatedWorker, isWorkerConnected } from './elevated-runner.js';
import {
  theme,
  drawBox,
  padStr,
  timestamp,
  stripAnsi,
  renderProgressPanel,
  renderProgressPanelBottom,
} from './ui.js';
import { renderGlobeFrame, colorGlobeLine } from './globe.js';

// ═══════════════════════════════════════════════════════════
// Banner
// ═══════════════════════════════════════════════════════════

const BANNER = `
 ██╗    ██╗██╗   ██╗██████╗ ██████╗  █████╗ ████████╗███████╗
 ██║    ██║██║   ██║██╔══██╗██╔══██╗██╔══██╗╚══██╔══╝██╔════╝
 ██║ █╗ ██║██║   ██║██████╔╝██║  ██║███████║   ██║   █████╗  
 ██║███╗██║██║   ██║██╔═══╝ ██║  ██║██╔══██║   ██║   ██╔══╝  
 ╚███╔███╔╝╚██████╔╝██║     ██████╔╝██║  ██║   ██║   ███████╗
  ╚══╝╚══╝  ╚═════╝ ╚═╝     ╚═════╝ ╚═╝  ╚═╝   ╚═╝   ╚══════╝`;

// ═══════════════════════════════════════════════════════════
// Update Display: Globe (left) + Progress panel (right)
// ═══════════════════════════════════════════════════════════

class UpdateDisplay {
  constructor() {
    this.angleDeg = 0;
    this.interval = null;
    this.startTime = Date.now();
    this.packageName = '';
    this.current = 0;
    this.total = 0;
    this.remaining = [];
    this.status = 'UPGRADING';
    this.renderedLines = 0;
  }

  start(packageName, current, total, remaining = [], status = 'UPGRADING') {
    this.packageName = packageName;
    this.current = current;
    this.total = total;
    this.remaining = remaining;
    this.startTime = Date.now();
    this.status = status;

    // Hide cursor
    process.stdout.write('\x1B[?25l');

    // Pre-render to get line count
    const preview = this._buildFrame();
    this.renderedLines = preview.length;

    // Print blank lines
    for (let i = 0; i < this.renderedLines; i++) {
      process.stdout.write('\n');
    }

    this.interval = setInterval(() => {
      this._render();
      this.angleDeg += 3;
    }, 120);
  }

  updatePackage(packageName, current, remaining = [], status = 'UPGRADING') {
    this.packageName = packageName;
    this.current = current;
    this.remaining = remaining;
    this.status = status;
    this.startTime = Date.now();
  }

  _buildFrame() {
    const elapsed = Math.floor((Date.now() - this.startTime) / 1000);

    // Render globe raw lines
    const rawGlobeLines = renderGlobeFrame(this.angleDeg);
    const globeBoxW = 32;

    // Build framed WORLD VIEW box
    const globeBox = [
      '',
      theme.primary('  ┌── WORLD VIEW ' + '─'.repeat(globeBoxW - 17) + '┐'),
      theme.primary('  │ ') + theme.dim('ENDPOINT: GLOBAL SPHERE') + ' '.repeat(Math.max(0, globeBoxW - 27)) + theme.primary('│'),
      theme.primary('  ├' + '─'.repeat(globeBoxW - 2) + '┤'),
    ];

    for (const l of rawGlobeLines) {
      const colored = colorGlobeLine(l, chalk.whiteBright.bold, chalk.hex('#16484e'));
      const rawLen = stripAnsi(colored).length;
      const pad = Math.max(0, globeBoxW - 4 - rawLen);
      globeBox.push(theme.primary('  │ ') + colored + ' '.repeat(pad) + theme.primary(' │'));
    }
    globeBox.push(theme.primary('  └' + '─'.repeat(globeBoxW - 2) + '┘'));

    // Render progress panel
    const panelTop = renderProgressPanel(
      this.packageName, this.current, this.total, elapsed, this.status
    );
    const panelBottom = renderProgressPanelBottom(this.remaining);
    const panelLines = [...panelTop, ...panelBottom];

    // Equalize heights
    while (globeBox.length < panelLines.length) {
      globeBox.splice(globeBox.length - 1, 0, theme.primary('  │') + ' '.repeat(globeBoxW - 2) + theme.primary('│'));
    }
    while (panelLines.length < globeBox.length) {
      panelLines.splice(panelLines.length - 1, 0, theme.primary('  │') + ' '.repeat(36) + theme.primary('│'));
    }

    // Combine side by side
    const colGap = 4;
    const maxRows = Math.max(globeBox.length, panelLines.length);
    const combined = [];

    for (let i = 0; i < maxRows; i++) {
      let left = i < globeBox.length ? globeBox[i] : ' '.repeat(globeBoxW + 2);
      const leftVis = stripAnsi(left).length;
      if (leftVis < globeBoxW + colGap) {
        left += ' '.repeat(globeBoxW + colGap - leftVis);
      }

      const right = i < panelLines.length ? panelLines[i] : '';
      combined.push(left + right);
    }

    return combined;
  }

  _render() {
    const frame = this._buildFrame();

    // Move cursor up to overwrite
    process.stdout.write(`\x1B[${this.renderedLines}A`);

    for (const line of frame) {
      process.stdout.write('\x1B[2K' + line + '\n');
    }

    if (frame.length > this.renderedLines) {
      for (let i = this.renderedLines; i < frame.length; i++) {
        process.stdout.write('\n');
      }
    } else if (frame.length < this.renderedLines) {
      for (let i = frame.length; i < this.renderedLines; i++) {
        process.stdout.write('\x1B[2K\n');
      }
    }
    this.renderedLines = Math.max(frame.length, this.renderedLines);
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }

    // Clear the display area
    process.stdout.write(`\x1B[${this.renderedLines}A`);
    for (let i = 0; i < this.renderedLines; i++) {
      process.stdout.write('\x1B[2K\n');
    }
    process.stdout.write(`\x1B[${this.renderedLines}A`);

    // Show cursor
    process.stdout.write('\x1B[?25h');
  }
}

// ═══════════════════════════════════════════════════════════
// Main App
// ═══════════════════════════════════════════════════════════

async function main() {
  const width = process.stdout.columns || 80;

  console.clear();

  // Banner
  console.log(theme.primary(BANNER));
  console.log('');

  // System info
  const sysInfo = getSystemInfo();
  const wingetVer = getWingetVersion();
  const elevBadge = isElevated()
    ? theme.accent(' ADMIN ')
    : isWorkerConnected()
      ? theme.accent(' PIPE ADMIN ')
      : theme.muted(' std ');
  const now = new Date();
  const dateStr = now.toLocaleDateString('fr-FR', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  console.log(
    theme.dim('  ╭─') +
    theme.primaryBold(` ${sysInfo.username}@${sysInfo.hostname} `) +
    theme.dim('│') +
    theme.accent(` winget ${wingetVer} `) +
    theme.dim('│') +
    elevBadge +
    theme.dim('│') +
    theme.muted(` ${dateStr} `) +
    theme.dim('─╮')
  );
  console.log(theme.dim('  ╰' + '─'.repeat(Math.min(width - 4, 78)) + '╯'));
  console.log('');

  // Scan for updates
  const spinner = ora({
    text: theme.primary(' Scanning for available updates...'),
    spinner: 'dots12',
    color: 'cyan',
  }).start();

  let packages = [];
  try {
    packages = await listUpgrades();
    spinner.succeed(theme.success(` Found ${packages.length} update(s) available`));
  } catch (err) {
    spinner.fail(theme.error(' Failed to fetch updates: ' + err.message));
  }

  console.log('');

  if (packages.length === 0) {
    console.log(drawBox('STATUS', theme.success(' ✓  All packages are up to date!'), Math.min(width, 55)));
  } else {
    displayPackageTable(packages);
  }
  console.log('');

  await mainMenu(packages, width);
}

function displayPackageTable(packages) {
  const b = theme.borderThin;
  const nameW = Math.min(28, Math.max(...packages.map(p => p.name.length), 4));
  const idW = Math.min(35, Math.max(...packages.map(p => p.id.length), 2));
  const verW = Math.min(14, Math.max(...packages.map(p => p.version.length), 7));
  const availW = Math.min(14, Math.max(...packages.map(p => p.available.length), 9));
  const srcW = Math.min(10, Math.max(...packages.map(p => p.source.length), 6));

  console.log(theme.primary(
    `  ${b.topLeft}${b.horizontal.repeat(nameW + 2)}${b.teeDown}${b.horizontal.repeat(idW + 2)}${b.teeDown}${b.horizontal.repeat(verW + 2)}${b.teeDown}${b.horizontal.repeat(availW + 2)}${b.teeDown}${b.horizontal.repeat(srcW + 2)}${b.topRight}`
  ));

  console.log(
    theme.primary(`  ${b.vertical} `) + theme.primaryBold(padStr('NAME', nameW)) +
    theme.primary(` ${b.vertical} `) + theme.primaryBold(padStr('ID', idW)) +
    theme.primary(` ${b.vertical} `) + theme.primaryBold(padStr('CURRENT', verW)) +
    theme.primary(` ${b.vertical} `) + theme.primaryBold(padStr('AVAILABLE', availW)) +
    theme.primary(` ${b.vertical} `) + theme.primaryBold(padStr('SOURCE', srcW)) +
    theme.primary(` ${b.vertical}`)
  );

  console.log(theme.primary(
    `  ${b.teeRight}${b.horizontal.repeat(nameW + 2)}${b.cross}${b.horizontal.repeat(idW + 2)}${b.cross}${b.horizontal.repeat(verW + 2)}${b.cross}${b.horizontal.repeat(availW + 2)}${b.cross}${b.horizontal.repeat(srcW + 2)}${b.teeLeft}`
  ));

  for (const pkg of packages) {
    console.log(
      theme.primary(`  ${b.vertical} `) + theme.white(padStr(pkg.name.substring(0, nameW), nameW)) +
      theme.primary(` ${b.vertical} `) + theme.dim(padStr(pkg.id.substring(0, idW), idW)) +
      theme.primary(` ${b.vertical} `) + theme.warning(padStr(pkg.version.substring(0, verW), verW)) +
      theme.primary(` ${b.vertical} `) + theme.accent(padStr(pkg.available.substring(0, availW), availW)) +
      theme.primary(` ${b.vertical} `) + theme.muted(padStr(pkg.source.substring(0, srcW), srcW)) +
      theme.primary(` ${b.vertical}`)
    );
  }

  console.log(theme.primary(
    `  ${b.bottomLeft}${b.horizontal.repeat(nameW + 2)}${b.teeUp}${b.horizontal.repeat(idW + 2)}${b.teeUp}${b.horizontal.repeat(verW + 2)}${b.teeUp}${b.horizontal.repeat(availW + 2)}${b.teeUp}${b.horizontal.repeat(srcW + 2)}${b.bottomRight}`
  ));

  console.log(theme.dim(`  ${packages.length} package(s) with updates available`));
}

async function mainMenu(packages, width) {
  while (true) {
    const choices = [];

    if (packages.length > 0) {
      choices.push(
        {
          name: theme.accentBold('⬆  Update All') + theme.dim(` — upgrade all ${packages.length} package(s)`),
          value: 'all',
        },
        {
          name: theme.primaryBold('☰  Select Packages') + theme.dim(' — choose which to update'),
          value: 'select',
        }
      );
    }

    choices.push(
      {
        name: theme.primaryBold('🔍 Search & Install') + theme.dim(' — search winget packages (like flatpak search)'),
        value: 'search',
      },
      {
        name: theme.primaryBold('↻  Refresh') + theme.dim(' — rescan for updates'),
        value: 'refresh',
      },
      {
        name: theme.dim('✕  Exit'),
        value: 'exit',
      }
    );

    const { action } = await inquirer.prompt([{
      type: 'list',
      name: 'action',
      message: theme.primaryBold('Select an action'),
      prefix: theme.accent('⟐'),
      choices,
    }]);

    switch (action) {
      case 'all':
        await runUpdates(packages, width);
        break;
      case 'select':
        await selectAndUpdate(packages, width);
        break;
      case 'search':
        await searchAndInstallFlow(width);
        break;
      case 'refresh':
        await main();
        return;
      case 'exit':
        closeElevatedWorker();
        console.log('');
        console.log(theme.dim('  Goodbye! ') + theme.accent('⟐'));
        console.log('');
        process.exit(0);
    }
  }
}

async function runUpdates(toUpdate, width) {
  console.log('');

  // Ensure elevated background worker is running (1 UAC prompt per session)
  if (!isWorkerConnected()) {
    const elevSpinner = ora({
      text: theme.primary(' Starting elevated admin worker...'),
      spinner: 'dots12',
      color: 'cyan',
    }).start();
    try {
      await ensureElevatedWorker();
      elevSpinner.succeed(theme.accent(' Elevated admin worker connected (UAC cached for session)'));
    } catch (err) {
      elevSpinner.fail(theme.error(' Elevation failed: ' + err.message));
      console.log('');
      return;
    }
  }

  const display = new UpdateDisplay();
  let successCount = 0;
  let failCount = 0;
  const failedPackages = [];

  for (let i = 0; i < toUpdate.length; i++) {
    const pkg = toUpdate[i];
    const remaining = toUpdate.slice(i + 1).map(p => p.name);

    if (i === 0) {
      display.start(pkg.name, i + 1, toUpdate.length, remaining, 'UPGRADING');
    } else {
      display.updatePackage(pkg.name, i + 1, remaining, 'UPGRADING');
    }

    const result = await upgradePackage(pkg.id);

    if (result.success) {
      successCount++;
    } else {
      failCount++;
      failedPackages.push(pkg.name);
    }
  }

  display.stop();

  console.log('');
  const summaryLines = [
    '',
    theme.primaryBold('  Summary'),
    '',
    theme.success(`  ✓  Successful:  ${successCount}`),
  ];
  if (failCount > 0) {
    summaryLines.push(theme.error(`  ✗  Failed:      ${failCount} (${failedPackages.join(', ')})`));
  }
  summaryLines.push(theme.dim(`  ─  Total:       ${toUpdate.length}`));
  summaryLines.push('');
  summaryLines.push(`  ${timestamp()}`);
  summaryLines.push('');

  console.log(drawBox('UPDATE COMPLETE', summaryLines.join('\n'), Math.min(width, 60)));
  console.log('');
}

async function selectAndUpdate(packages, width) {
  console.log('');

  const { selected } = await inquirer.prompt([{
    type: 'checkbox',
    name: 'selected',
    message: theme.primaryBold('Select packages to update'),
    prefix: theme.accent('⟐'),
    choices: packages.map(pkg => ({
      name: `${theme.white(padStr(pkg.name, 28))} ${theme.warning(pkg.version)} ${theme.dim('→')} ${theme.accent(pkg.available)}`,
      value: pkg,
      short: pkg.name,
    })),
  }]);

  if (selected.length === 0) {
    console.log(theme.warning('  No packages selected.'));
    console.log('');
    return;
  }

  await runUpdates(selected, width);
}

// ═══════════════════════════════════════════════════════════
// Prompt helper with Escape key -> return null (back to menu)
// ═══════════════════════════════════════════════════════════

function promptWithEscape(questions) {
  const promptPromise = inquirer.prompt(questions);

  return new Promise((resolve, reject) => {
    let settled = false;

    const onKeypress = (_str, key) => {
      if (key && key.name === 'escape' && !settled) {
        settled = true;
        process.stdin.removeListener('keypress', onKeypress);
        try {
          promptPromise.ui.close();
        } catch {
          // ignore
        }
        process.stdout.write('\x1B[?25h\n');
        resolve(null);
      }
    };

    process.stdin.on('keypress', onKeypress);

    promptPromise.then(
      (answers) => {
        if (!settled) {
          settled = true;
          process.stdin.removeListener('keypress', onKeypress);
          resolve(answers);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          process.stdin.removeListener('keypress', onKeypress);
          reject(err);
        }
      }
    );
  });
}

// ═══════════════════════════════════════════════════════════
// Search & Install Flow (like `flatpak search`)
// ═══════════════════════════════════════════════════════════

async function searchAndInstallFlow(width) {
  console.log('');

  const queryRes = await promptWithEscape([{
    type: 'input',
    name: 'query',
    message: theme.primaryBold('Search package (name or keyword)') + theme.dim(' [Esc: menu]'),
    prefix: theme.accent('🔍'),
  }]);

  if (!queryRes) {
    console.log(theme.dim('  ← Returning to main menu...'));
    console.log('');
    return;
  }

  const trimmed = (queryRes.query || '').trim();
  if (!trimmed) {
    console.log(theme.dim('  Search cancelled.'));
    console.log('');
    return;
  }

  const spinner = ora({
    text: theme.primary(` Searching winget for "${trimmed}"...`),
    spinner: 'dots12',
    color: 'cyan',
  }).start();

  let results = [];
  try {
    results = await searchPackages(trimmed);
    spinner.succeed(theme.success(` Found ${results.length} package(s) matching "${trimmed}"`));
  } catch (err) {
    spinner.fail(theme.error(' Search failed: ' + err.message));
    console.log('');
    return;
  }

  console.log('');

  if (results.length === 0) {
    console.log(drawBox('SEARCH', theme.warning(`  No packages found for "${trimmed}".`), Math.min(width, 55)));
    console.log('');
    return;
  }

  // Show top 25 results in interactive list
  const shown = results.slice(0, 25);

  while (true) {
    const choices = [
      ...shown.map(pkg => ({
        name:
          theme.whiteBold(padStr(pkg.name.substring(0, 28), 28)) +
          ' ' + theme.dim(padStr(pkg.id.substring(0, 32), 32)) +
          ' ' + theme.accent(padStr(pkg.version.substring(0, 14), 14)) +
          (pkg.match ? ' ' + theme.muted(pkg.match.substring(0, 18)) : ''),
        value: pkg,
        short: pkg.name,
      })),
      new inquirer.Separator(),
      { name: theme.dim('←  Back to main menu'), value: null },
    ];

    const pickedRes = await promptWithEscape([{
      type: 'list',
      name: 'picked',
      message: theme.primaryBold(`Select a package to inspect / install (${shown.length}/${results.length} shown)`) + theme.dim(' [Esc: menu]'),
      prefix: theme.accent('⟐'),
      pageSize: 15,
      choices,
    }]);

    if (!pickedRes || !pickedRes.picked) {
      console.log('');
      return;
    }

    const picked = pickedRes.picked;

    // Fetch details via `winget show`
    const detailSpinner = ora({
      text: theme.primary(` Fetching details for ${picked.name}...`),
      spinner: 'dots12',
      color: 'cyan',
    }).start();

    let details = {};
    try {
      details = await showPackage(picked.id);
      detailSpinner.stop();
    } catch {
      detailSpinner.stop();
    }

    const detailLines = [
      '',
      `  ${theme.dim('NAME      ')} ${theme.whiteBold(picked.name)}`,
      `  ${theme.dim('ID        ')} ${theme.primary(picked.id)}`,
      `  ${theme.dim('VERSION   ')} ${theme.accent(details.version || picked.version)}`,
    ];
    if (details.publisher) detailLines.push(`  ${theme.dim('PUBLISHER ')} ${theme.white(details.publisher)}`);
    if (details.license) detailLines.push(`  ${theme.dim('LICENSE   ')} ${theme.muted(details.license)}`);
    if (details.homepage) detailLines.push(`  ${theme.dim('HOMEPAGE  ')} ${theme.dim(details.homepage)}`);
    if (details.description) {
      const desc = details.description.length > 70
        ? details.description.substring(0, 67) + '...'
        : details.description;
      detailLines.push(`  ${theme.dim('DESC      ')} ${theme.white(desc)}`);
    }
    detailLines.push('');

    console.log('');
    console.log(drawBox('PACKAGE DETAILS', detailLines.join('\n'), Math.min(width, 86)));
    console.log('');

    const confirmRes = await promptWithEscape([{
      type: 'list',
      name: 'confirm',
      message: theme.primaryBold(`Install ${picked.name}?`) + theme.dim(' [Esc: menu]'),
      prefix: theme.accent('⟐'),
      choices: [
        { name: theme.accentBold(`⬇  Install ${picked.name}`) + theme.dim(' — silent & minimized in taskbar'), value: 'install' },
        { name: theme.primary('←  Back to search results'), value: 'back' },
        { name: theme.dim('✕  Cancel to main menu'), value: 'cancel' },
      ],
    }]);

    if (!confirmRes || confirmRes.confirm === 'cancel') {
      console.log('');
      return;
    }
    if (confirmRes.confirm === 'back') {
      console.log('');
      continue;
    }

    // Perform installation with globe animation
    console.log('');
    if (!isWorkerConnected()) {
      const elevSpinner = ora({
        text: theme.primary(' Starting elevated admin worker...'),
        spinner: 'dots12',
        color: 'cyan',
      }).start();
      try {
        await ensureElevatedWorker();
        elevSpinner.succeed(theme.accent(' Elevated admin worker connected (UAC cached for session)'));
      } catch (err) {
        elevSpinner.fail(theme.error(' Elevation failed: ' + err.message));
        console.log('');
        return;
      }
    }

    const display = new UpdateDisplay();
    display.start(picked.name, 1, 1, [], 'INSTALLING');

    const result = await installPackage(picked.id);

    display.stop();

    console.log('');
    if (result.success) {
      console.log(drawBox('INSTALL COMPLETE', [
        '',
        theme.success(`  ✓  ${picked.name} installed successfully!`),
        theme.dim(`  ID: ${picked.id}`),
        '',
        `  ${timestamp()}`,
        '',
      ].join('\n'), Math.min(width, 55)));
    } else {
      console.log(drawBox('INSTALL FAILED', [
        '',
        theme.error(`  ✗  Failed to install ${picked.name} (exit code ${result.code})`),
        theme.dim(`  ID: ${picked.id}`),
        '',
        `  ${timestamp()}`,
        '',
      ].join('\n'), Math.min(width, 60)));
    }
    console.log('');
    return;
  }
}

// ═══════════════════════════════════════════════════════════
// Entry
// ═══════════════════════════════════════════════════════════

process.on('SIGINT', () => {
  process.stdout.write('\x1B[?25h');
  closeElevatedWorker();
  console.log('');
  console.log(theme.dim('  Interrupted. Goodbye! ') + theme.accent('⟐'));
  process.exit(0);
});

main().catch((err) => {
  process.stdout.write('\x1B[?25h');
  closeElevatedWorker();
  console.error(theme.error('Fatal error:'), err.message);
  process.exit(1);
});
