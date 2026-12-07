/** JSON serialization byte-compatible with Python's json.dumps for the value
 * shapes this repo writes: default separators (", " / ": ") with
 * ensure_ascii=False.
 *
 * Used where bytes must match Python exactly (data/core.jsonl,
 * results.jsonl rows). Number formatting only distinguishes the shapes we
 * actually emit (ints and non-integral doubles); Python-only corner cases
 * like integral floats ("1.0") do not occur in the parity surfaces.
 */

export function pyDumps(value: unknown): string {
  const out: string[] = [];
  writeValue(value, out);
  return out.join("");
}

const SHORT_ESCAPES: Record<string, string> = {
  '"': '\\"',
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\b": "\\b",
  "\f": "\\f",
};

function writeValue(v: unknown, out: string[]): void {
  if (v === null) {
    out.push("null");
    return;
  }
  switch (typeof v) {
    case "boolean":
      out.push(v ? "true" : "false");
      return;
    case "number":
      if (Number.isNaN(v)) throw new RangeError("cannot serialize NaN");
      out.push(String(v));
      return;
    case "string":
      writeString(v, out);
      return;
    case "object":
      if (Array.isArray(v)) {
        out.push("[");
        for (let i = 0; i < v.length; i++) {
          if (i > 0) out.push(", ");
          writeValue(v[i], out);
        }
        out.push("]");
        return;
      }
      out.push("{");
      let first = true;
      for (const [key, val] of Object.entries(v)) {
        if (!first) out.push(", ");
        first = false;
        writeString(key, out);
        out.push(": ");
        writeValue(val, out);
      }
      out.push("}");
      return;
    default:
      throw new TypeError(`cannot serialize ${typeof v}`);
  }
}

function writeString(s: string, out: string[]): void {
  out.push('"');
  for (const ch of s) {
    const esc = SHORT_ESCAPES[ch];
    if (esc !== undefined) out.push(esc);
    else if (ch < " ") {
      out.push(`\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
    } else out.push(ch);
  }
  out.push('"');
}

/** Python str.strip(chars): remove any of `chars` from both ends. */
export function stripChars(s: string, chars: string): string {
  const set = new Set([...chars]);
  let start = 0;
  let end = s.length;
  while (start < end && set.has(s[start])) start++;
  while (end > start && set.has(s[end - 1])) end--;
  return s.slice(start, end);
}

/** Python repr of a str/None, for error-message parity: 'x' / None. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "string") return `'${v}'`;
  return String(v);
}

/** Python repr of a list of strings: ['a', 'b']. */
export function pyReprList(values: readonly unknown[]): string {
  return `[${values.map(pyRepr).join(", ")}]`;
}

/** Python repr of a tuple of strings: ('a', 'b'). */
export function pyReprTuple(values: readonly unknown[]): string {
  return `(${values.map(pyRepr).join(", ")})`;
}

/** Python type(x).__name__ for JSON-parsed values, for error messages. */
export function pyTypeName(v: unknown): string {
  if (v === null) return "NoneType";
  switch (typeof v) {
    case "string":
      return "str";
    case "boolean":
      return "bool";
    case "number":
      return Number.isInteger(v) ? "int" : "float";
    case "object":
      return Array.isArray(v) ? "list" : "dict";
    default:
      return typeof v;
  }
}
