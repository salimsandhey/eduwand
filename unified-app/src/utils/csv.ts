// A CSV cell: quoted when it holds a comma, quote or line break, and spreadsheet formulas
// (=, +, -, @ at the start) are defused so a name can't run as one when the file is opened.
export function csvCell(value: string | null | undefined): string {
  let text = value ?? "";
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvRow(cells: (string | null | undefined)[]): string {
  return cells.map(csvCell).join(",");
}
