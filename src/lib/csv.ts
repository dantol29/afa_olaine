// The one way the admin's tables are written as files: columns of a heading and a value, so every export looks alike.
// The format is the one a Latvian Excel opens as a table: UTF-8 with a byte order mark (ā, š, ž), «;» between cells,
// CRLF lines.

export type CsvColumn<Row> = {
  header: string;
  /** Null: not known, and the cell stays empty — never a dash or a zero. */
  value: (row: Row) => string | number | null | undefined;
};

/** A text a spreadsheet would read as a formula gets an apostrophe; one with a separator or a quote is quoted. */
function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv<Row>(columns: readonly CsvColumn<Row>[], rows: readonly Row[]): string {
  const lines = [columns.map((column) => cell(column.header)), ...rows.map((row) => columns.map((column) => cell(column.value(row))))];
  return `\uFEFF${lines.map((line) => line.join(";")).join("\r\n")}\r\n`;
}
