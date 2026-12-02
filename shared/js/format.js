/**
 * format.js — Number and unit formatting utilities.
 *
 * API:
 *   formatNumber(value, decimals = 2) -> string
 *   formatWithUnit(value, unit, decimals = 2) -> string
 *   formatSigned(value, unit = '', decimals = 2) -> string
 *   formatTime(seconds, decimals = 2) -> string
 *   formatPercent(ratio, decimals = 3) -> string
 */

/**
 * Formats a finite number cleanly, avoiding "-0.00" artifacts.
 * @param {number} value
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatNumber(value, decimals = 2) {
  if (!Number.isFinite(value)) return '—';
  const threshold = Math.pow(10, -(decimals + 2));
  const cleaned = Math.abs(value) < threshold ? 0 : value;
  return cleaned.toFixed(decimals);
}

/**
 * Formats a value with a physical unit.
 * @param {number} value
 * @param {string} unit
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatWithUnit(value, unit, decimals = 2) {
  const num = formatNumber(value, decimals);
  return unit ? `${num} ${unit}` : num;
}

/**
 * Formats a number with explicit +/- sign and optional unit.
 * @param {number} value
 * @param {string} [unit='']
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatSigned(value, unit = '', decimals = 2) {
  if (!Number.isFinite(value)) return '—';
  const threshold = Math.pow(10, -(decimals + 2));
  const cleaned = Math.abs(value) < threshold ? 0 : value;
  const sign = cleaned > 0 ? '+' : '';
  const num = `${sign}${cleaned.toFixed(decimals)}`;
  return unit ? `${num} ${unit}` : num;
}

/**
 * Formats elapsed simulation time in seconds.
 * @param {number} seconds
 * @param {number} [decimals=2]
 * @returns {string}
 */
export function formatTime(seconds, decimals = 2) {
  return formatWithUnit(seconds, 's', decimals);
}

/**
 * Formats a ratio (0.0001 -> "0.010%") as a percentage.
 * @param {number} ratio
 * @param {number} [decimals=4]
 * @returns {string}
 */
export function formatPercent(ratio, decimals = 4) {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(decimals)}%`;
}
