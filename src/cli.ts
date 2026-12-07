/** Minimal argparse-style flag parser covering the CLI flags this repo uses:
 * --flag value, --flag=value, store_true booleans, int coercion, choices,
 * and repeatable (append) options. Unknown flags and bad values print a
 * usage error and exit with status 2, like argparse.
 */

export interface ArgDef {
  name: string; // e.g. "--models"
  type?: "string" | "int" | "boolean";
  default?: unknown;
  choices?: readonly string[];
  repeatable?: boolean; // accumulate values into an array
  help?: string;
  metavar?: string;
}

export class UsageError extends Error {}

export function parseArgs(argv: readonly string[], defs: readonly ArgDef[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const byName = new Map<string, ArgDef>();
  for (const def of defs) {
    byName.set(def.name, def);
    if (def.repeatable) {
      out[def.name] = def.default === undefined ? [] : def.default;
    } else {
      out[def.name] = def.default;
    }
  }
  let i = 0;
  while (i < argv.length) {
    let arg = argv[i++];
    if (arg === "-h" || arg === "--help") {
      printUsage(defs);
      process.exit(0);
    }
    if (!arg.startsWith("--")) {
      throw new UsageError(`unrecognized argument: ${arg}`);
    }
    let inline: string | undefined;
    const eq = arg.indexOf("=");
    if (eq >= 0) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const def = byName.get(arg);
    if (def === undefined) throw new UsageError(`unrecognized argument: ${arg}`);
    if (def.type === "boolean") {
      out[arg] = true;
      continue;
    }
    let value: string;
    if (inline !== undefined) value = inline;
    else {
      if (i >= argv.length) throw new UsageError(`argument ${arg}: expected one argument`);
      value = argv[i++];
    }
    if (def.type === "int") {
      const n = Number(value);
      if (!Number.isInteger(n)) {
        throw new UsageError(`argument ${arg}: invalid int value: '${value}'`);
      }
      value = String(n); // keep the numeric form for the caller to re-parse
    }
    if (def.choices !== undefined && !def.choices.includes(value)) {
      throw new UsageError(
        `argument ${arg}: invalid choice: '${value}' (choose from ${def.choices
          .map((c) => `'${c}'`)
          .join(", ")})`,
      );
    }
    if (def.repeatable) {
      (out[arg] as unknown[]).push(value);
    } else {
      out[arg] = value;
    }
  }
  return out;
}

export function printUsage(defs: readonly ArgDef[]): void {
  const lines = defs.map((d) => `  ${d.name}${d.type === "boolean" ? "" : " VALUE"}  ${d.help ?? ""}`);
  console.error(`options:\n${lines.join("\n")}`);
}

/** True when this module is the entry point (guards CLI mains under --test).
 * Pass the calling module's import.meta.url. */
export function isMain(moduleUrl: string): boolean {
  if (process.argv.length < 2) return false;
  const self = new URL(moduleUrl);
  const entry = new URL(`file://${process.argv[1]}`);
  return self.href === entry.href;
}
