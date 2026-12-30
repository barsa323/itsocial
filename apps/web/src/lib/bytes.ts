/** 1536 → "1.5 КБ". Binary units (1 КБ = 1024 байт), as file managers show them. */
export function formatBytes(bytes: number): string {
  const units = ['байт', 'КБ', 'МБ', 'ГБ'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits).replace(/\.0$/, '')} ${units[unit]}`;
}
