// ═══════════════════════════════════════════════════════════
// 3D Spinning Globe — using ascii-globe library
// Real world map projection with smooth rotation
// ═══════════════════════════════════════════════════════════

import Globe from 'ascii-globe';

// Create a compact globe instance
const globe = new Globe({
  size: 0.55,
  land: '█',
  water: '·',
});

/**
 * Render a frame of the spinning globe at a given angle
 * @param {number} angleDeg - rotation angle in degrees
 * @returns {string[]} array of lines (the globe frame)
 */
export function renderGlobeFrame(angleDeg) {
  const raw = globe.render(angleDeg);
  return raw.split('\n');
}

/**
 * Color a globe line for display (white land, dim ocean)
 * @param {string} line - raw globe line
 * @param {function} landColor - chalk color for land
 * @param {function} waterColor - chalk color for ocean
 * @returns {string} colored line
 */
export function colorGlobeLine(line, landColor, waterColor) {
  let result = '';
  for (const ch of line) {
    if (ch === '█') {
      result += landColor(ch);
    } else if (ch === ' ') {
      result += ' ';
    } else {
      result += waterColor(ch);
    }
  }
  return result;
}
