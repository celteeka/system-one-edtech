/** Runtime configuration: loads .env values without ever exposing them. */

import { existsSync, readFileSync } from "node:fs";
import { stripChars } from "./pyjson.ts";

/** Set variables from a .env file into the environment.
 *
 * Existing environment variables win. Values are never returned, printed,
 * logged or written anywhere.
 */
export function loadEnv(path = ".env"): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf-8");
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const eq = line.indexOf("=");
    const key = line.slice(0, eq).trim();
    const value = stripChars(line.slice(eq + 1).trim(), "'\"");
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

/** Return a required environment variable, or exit with a safe message. */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    console.error(
      `Missing required environment variable ${name}; fill in .env (see .env.example)`,
    );
    process.exit(1);
  }
  return value;
}
