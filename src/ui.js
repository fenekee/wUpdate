import chalk from 'chalk';

// ═══════════════════════════════════════════════════════════
// Theme — eDEX-UI inspired dark + cyan/green
// ═══════════════════════════════════════════════════════════

export const theme = {
  // Colors
  primary: chalk.cyan,
  primaryBold: chalk.cyan.bold,
  secondary: chalk.hex('#0a7e8c'),
  accent: chalk.hex('#00ff9f'),
  accentBold: chalk.hex('#00ff9f').bold,
  warning: chalk.yellow,
  warningBold: chalk.yellow.bold,
  error: chalk.red,
  errorBold: chalk.red.bold,
  success: chalk.green,
  successBold: chalk.green.bold,
  dim: chalk.gray,
  dimCyan: chalk.hex('#1a5c63'),
  white: chalk.white,
  whiteBold: chalk.white.bold,
  whiteDim: chalk.hex('#aaaaaa'),
  muted: chalk.hex('#4a6a6e'),
  globeLand: chalk.white,
  globeOcean: chalk.hex('#1a3a3d'),
  globeBright: chalk.whiteBright.bold,
  
  // Box drawing
  border: {
    topLeft: '╔',
    topRight: '╗',
    bottomLeft: '╚',
    bottomRight: '╝',
    horizontal: '═',
    vertical: '║',
    teeRight: '╠',
    teeLeft: '╣',
    teeDown: '╦',
    teeUp: '╩',
    cross: '╬',
  },

  borderThin: {
    topLeft: '┌',
    topRight: '┐',
    bottomLeft: '└',
    bottomRight: '┘',
    horizontal: '─',
    vertical: '│',
    teeRight: '├',
    teeLeft: '┤',
    teeDown: '┬',
    teeUp: '┴',
    cross: '┼',
  },
};

/**
 * Draw a box around text
 */
export function drawBox(title, content, width = process.stdout.columns || 80) {
  const b = theme.border;
  const innerWidth = width - 2;
  
  const lines = [];
  
  // Top border with title
  if (title) {
    const titleStr = ` ${title} `;
    const leftPad = 2;
    const rightPad = innerWidth - leftPad - titleStr.length;
    lines.push(
      theme.primary(b.topLeft + b.horizontal.repeat(leftPad)) +
      theme.primaryBold(titleStr) +
      theme.primary(b.horizontal.repeat(Math.max(0, rightPad)) + b.topRight)
    );
  } else {
    lines.push(theme.primary(b.topLeft + b.horizontal.repeat(innerWidth) + b.topRight));
  }
  
  // Content lines
  const contentLines = content.split('\n');
  for (const line of contentLines) {
    const stripped = stripAnsi(line);
    const pad = Math.max(0, innerWidth - stripped.length);
    lines.push(
      theme.primary(b.vertical) +
      line + ' '.repeat(pad) +
      theme.primary(b.vertical)
    );
  }
  
  // Bottom border
  lines.push(theme.primary(b.bottomLeft + b.horizontal.repeat(innerWidth) + b.bottomRight));
  
  return lines.join('\n');
}

/**
 * Draw a separator line
 */
export function drawSeparator(width = process.stdout.columns || 80) {
  const b = theme.border;
  return theme.primary(b.teeRight + b.horizontal.repeat(width - 2) + b.teeLeft);
}

/**
 * Create a styled progress bar
 */
export function progressBar(current, total, width = 30) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  const filled = total > 0 ? Math.round((current / total) * width) : 0;
  const empty = width - filled;
  
  const bar = theme.accent('█'.repeat(filled)) + theme.dimCyan('░'.repeat(empty));
  return `${bar} ${theme.primaryBold(pct + '%')}`;
}

/**
 * Create the fancy side progress panel (shown next to globe)
 * @param {string} packageName - current package being updated
 * @param {number} current - current package index (1-based)
 * @param {number} total - total packages
 * @param {number} elapsed - seconds elapsed
 * @param {string} status - status message
 * @returns {string[]} array of lines for the right panel
 */
export function renderProgressPanel(packageName, current, total, elapsed, status = 'UPGRADING') {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  const barWidth = 28;
  const filled = total > 0 ? Math.round((current / total) * barWidth) : 0;
  const empty = barWidth - filled;
  
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  
  const b = theme.borderThin;
  const panelW = 38;
  const hr = theme.dimCyan(b.horizontal.repeat(panelW - 2));
  
  // Build animated bar characters
  const barFull = theme.accent('█'.repeat(filled));
  const barEmpty = theme.dimCyan('░'.repeat(empty));
  
  // Sparkle animation based on time
  const sparkles = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  const sparkle = theme.accent(sparkles[Math.floor(elapsed * 4) % sparkles.length]);
  
  const lines = [
    '',
    theme.primary(`  ┌${'─'.repeat(panelW - 2)}┐`),
    theme.primary(`  │`) + theme.primaryBold(centerPad(` ⟐ UPDATE STATUS `, panelW - 2)) + theme.primary(`│`),
    theme.primary(`  ├${'─'.repeat(panelW - 2)}┤`),
    theme.primary(`  │`) + padRight(`  ${theme.dim('STATUS')}  ${sparkle} ${theme.accentBold(status)}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${theme.dim('TIME')}    ${theme.white(timeStr)}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight('', panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${theme.dim('PACKAGE')}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${theme.whiteBold(truncate(packageName, panelW - 6))}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight('', panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${theme.dim('PROGRESS')} ${theme.primaryBold(`${current}/${total}`)}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${barFull}${barEmpty}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${'  '.repeat(Math.floor(barWidth/2) - 2)}${theme.accentBold(`${pct}%`)}`, panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight('', panelW - 2) + theme.primary(`│`),
    theme.primary(`  │`) + padRight(`  ${theme.dim('▼ QUEUE')}`, panelW - 2) + theme.primary(`│`),
  ];
  
  return lines;
}

/**
 * Close the progress panel bottom
 */
export function renderProgressPanelBottom(remaining, panelW = 38) {
  const lines = [];
  
  // Show up to 3 remaining items
  const shown = remaining.slice(0, 3);
  for (const item of shown) {
    lines.push(
      theme.primary(`  │`) + 
      padRight(`  ${theme.dim('○')} ${theme.muted(truncate(item, panelW - 8))}`, panelW - 2) + 
      theme.primary(`│`)
    );
  }
  if (remaining.length > 3) {
    lines.push(
      theme.primary(`  │`) + 
      padRight(`  ${theme.dim(`  ... +${remaining.length - 3} more`)}`, panelW - 2) + 
      theme.primary(`│`)
    );
  }
  
  lines.push(theme.primary(`  └${'─'.repeat(panelW - 2)}┘`));
  
  return lines;
}

/**
 * Strip ANSI escape codes for length calculation
 */
export function stripAnsi(str) {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1B\[[\d;]*m/g, '').replace(/\x1B\[\??\d+[a-zA-Z]/g, '');
}

/**
 * Pad/truncate string to exact visible width
 */
export function padStr(str, width) {
  const visible = stripAnsi(str);
  if (visible.length >= width) {
    return str.substring(0, width);
  }
  return str + ' '.repeat(width - visible.length);
}

/**
 * Right-pad a string with ANSI awareness
 */
function padRight(str, width) {
  const visible = stripAnsi(str);
  const pad = Math.max(0, width - visible.length);
  return str + ' '.repeat(pad);
}

/**
 * Center-pad a string
 */
function centerPad(str, width) {
  const visible = stripAnsi(str);
  const totalPad = Math.max(0, width - visible.length);
  const left = Math.floor(totalPad / 2);
  const right = totalPad - left;
  return ' '.repeat(left) + str + ' '.repeat(right);
}

/**
 * Truncate string to max length
 */
function truncate(str, maxLen) {
  if (str.length <= maxLen) return str;
  return str.substring(0, maxLen - 1) + '…';
}

/**
 * Center text within a given width
 */
export function centerText(str, width) {
  const visible = stripAnsi(str);
  const pad = Math.max(0, Math.floor((width - visible.length) / 2));
  return ' '.repeat(pad) + str;
}

/**
 * Format a timestamp
 */
export function timestamp() {
  const now = new Date();
  return theme.dim(
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
  );
}
