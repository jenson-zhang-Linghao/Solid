export function csvRows(rows: (string | number)[][]) {
  const cell = (value: string | number) => {
    if (typeof value === 'number') return String(value)
    // Quoted labels are still interpreted as formulas by some spreadsheets.
    const safe = /^\s*[-+=@]/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}
