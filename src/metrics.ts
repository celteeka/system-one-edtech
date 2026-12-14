/** CLI: metrics over a results folder.
 *
 * Usage:
 *     npm run metrics -- --results results/<run-id>
 *     npm run metrics -- --results results/<run-id> --data data/core.jsonl
 *     npm run metrics -- --results results/<run-id> \
 *         --hybrid route=clef,has_answer=clef,grade=glm,extract=clairic
 *
 * With --data, gold labels are re-derived from the current dataset (route,
 * has_answer, value, grade) and extract/grade rows whose gold became null are
 * dropped - rescoring an old run without new API calls. Without --data, the
 * recorded gold is used as-is.
 *
 * --hybrid (repeatable) scores a virtual pipeline built from the named models'
 * rows per step, e.g. route=clef,has_answer=clef,grade=glm,extract=clairic.
 * Two default hybrids are printed when none is given. Latency percentiles use
 * the successful attempt's latency (latency_ms); the total-including-retries
 * is kept per row as latency_total_ms.
 */

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs, printUsage, isMain, type ArgDef } from "./cli.ts";
import { pyRepr, stripChars } from "./pyjson.ts";
import { loadItems, type Item } from "./dataset.ts";
import { EXTRACT, LABELS } from "./tasks.ts";

const PUNCT = " .,;:!?¡¿\"'`";
const PARSE_ERROR_PREFIXES = ["parse_failure", "invalid_label", "invalid_value"];

// (display name, spec) hybrids printed when --hybrid is not given
export const DEFAULT_HYBRID_SPECS: Array<[string, string]> = [
  ["clef+glm-grade", "route=clef,has_answer=clef,grade=glm,extract=clairic"],
  ["clef+glm-grade+glm-extract", "route=clef,has_answer=clef,grade=glm,extract=glm"],
];

export interface Row {
  model: string;
  task: string;
  item_id?: string;
  gold: unknown;
  prediction?: unknown;
  probabilities?: Record<string, number> | null;
  error?: string | null;
  latency_ms?: number | null;
  tags?: readonly string[] | null;
  [key: string]: unknown;
}

type Gold = string | null;
type Pred = string | null;

// --- pure helpers ---------------------------------------------------------


/** Casefold (approximated with toLowerCase; equivalent for this dataset),
 * NFKC, strip surrounding punctuation, collapse whitespace. */
export function normalizeText(value: unknown): string {
  let text = String(value).normalize("NFKC").toLowerCase().trim();
  text = stripChars(text, PUNCT);
  return text.replace(/\s+/g, " ");
}

function digits(value: unknown): string {
  return String(value).replace(/\D/g, "");
}

/** Normalized extraction match.
 *
 * None vs None is a match (the model correctly found no value). Digit-only
 * golds also match when the digits agree, ignoring spacing between digit
 * groups. (Carried over from the v1 harness, where it served numeric
 * answers; harmless for the word exercise.)
 */
export function valuesMatch(prediction: unknown, gold: unknown): boolean {
  const pred = (prediction ?? null) as Pred;
  const g = (gold ?? null) as Gold;
  if (pred === null && g === null) return true;
  if (pred === null || g === null) return false;
  if (normalizeText(pred) === normalizeText(g)) return true;
  const goldDigits = digits(g);
  return goldDigits.length > 0 && goldDigits === digits(pred);
}

/** Levenshtein distance (insert/delete/substitute). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i, ...new Array<number>(b.length).fill(0)];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

/** The acceptable grade labels (Seb's decision D8: the learner got the rule). */
export const ACCEPTABLE_GRADES: ReadonlySet<string> = new Set(["correct", "small_error"]);

/** Word-exercise acceptance (Seb's decision D2): the normalized value equals
 * an accepted answer or sits within one letter edit of it. */
export function wordAcceptable(value: unknown, accepted: string): boolean {
  const norm = normalizeText(value ?? "");
  if (!norm) return false;
  return accepted
    .split("|")
    .filter((entry) => entry.length > 0)
    .some((entry) => {
      const target = normalizeText(entry);
      return norm === target || levenshtein(norm, target) <= 1;
    });
}

export function accuracy(golds: readonly Gold[], preds: readonly Pred[]): number {
  if (golds.length === 0) return NaN;
  let hits = 0;
  for (let i = 0; i < golds.length; i++) {
    if (i < preds.length && preds[i] === golds[i]) hits += 1;
  }
  return hits / golds.length;
}

export function macroF1(golds: readonly Gold[], preds: readonly Pred[]): number {
  const labelSet = new Set<string>();
  for (const g of golds) if (g !== null) labelSet.add(g);
  for (const p of preds) if (p !== null) labelSet.add(p);
  const labels = [...labelSet].sort();
  if (labels.length === 0) return NaN;
  const scores: number[] = [];
  for (const label of labels) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < golds.length; i++) {
      const p = preds[i] ?? null;
      const g = golds[i];
      if (p === label && g === label) tp += 1;
      else if (p === label && g !== label) fp += 1;
      else if (p !== label && g === label) fn += 1;
    }
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0.0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0.0;
    scores.push(precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0.0);
  }
  let sum = 0;
  for (const s of scores) sum += s;
  return sum / scores.length;
}

export function multiclassBrier(
  golds: readonly Gold[],
  probDicts: readonly (Record<string, number> | null | undefined)[],
  labels: readonly string[],
): number | null {
  const rows: Array<[Gold, Record<string, number>]> = [];
  for (let i = 0; i < golds.length; i++) {
    const p = probDicts[i];
    if (p && Object.keys(p).length > 0) rows.push([golds[i], p]);
  }
  if (rows.length === 0) return null;
  let total = 0.0;
  for (const [gold, probs] of rows) {
    for (const label of labels) {
      const target = label === gold ? 1.0 : 0.0;
      total += ((probs[label] ?? 0.0) - target) ** 2;
    }
  }
  return total / rows.length;
}

export function expectedCalibrationError(
  golds: readonly Gold[],
  probDicts: readonly (Record<string, number> | null | undefined)[],
  bins = 10,
): number | null {
  const rows: Array<[Gold, Record<string, number>]> = [];
  for (let i = 0; i < golds.length; i++) {
    const p = probDicts[i];
    if (p && Object.keys(p).length > 0) rows.push([golds[i], p]);
  }
  if (rows.length === 0) return null;
  const counts = new Array<number>(bins).fill(0);
  const correct = new Array<number>(bins).fill(0);
  const confidence = new Array<number>(bins).fill(0.0);
  for (const [gold, probs] of rows) {
    let pred: string | null = null;
    let best = -Infinity;
    for (const key of Object.keys(probs)) {
      if (probs[key] > best) {
        best = probs[key];
        pred = key;
      }
    }
    const conf = probs[pred!];
    const index = Math.min(bins - 1, Math.floor(conf * bins));
    counts[index] += 1;
    confidence[index] += conf;
    if (pred === gold) correct[index] += 1;
  }
  let ece = 0.0;
  for (let i = 0; i < bins; i++) {
    if (counts[i] > 0) {
      ece +=
        (counts[i] / rows.length) *
        Math.abs(correct[i] / counts[i] - confidence[i] / counts[i]);
    }
  }
  return ece;
}

export function percentile(values: readonly number[], q: number): number {
  if (values.length === 0) return NaN;
  const ordered = [...values].sort((a, b) => a - b);
  if (ordered.length === 1) return ordered[0];
  const pos = q * (ordered.length - 1);
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  if (low === high) return ordered[low];
  return ordered[low] + (ordered[high] - ordered[low]) * (pos - low);
}

export function parseFailureRate(errors: readonly (string | null | undefined)[]): number {
  if (errors.length === 0) return NaN;
  let failures = 0;
  for (const error of errors) {
    if (error && PARSE_ERROR_PREFIXES.some((prefix) => error.startsWith(prefix))) failures += 1;
  }
  return failures / errors.length;
}

export function errorRate(errors: readonly (string | null | undefined)[]): number {
  if (errors.length === 0) return NaN;
  let count = 0;
  for (const error of errors) if (error) count += 1;
  return count / errors.length;
}

// --- per-group metrics ----------------------------------------------------

/** Per-gold-label counts: n gold items, how many were predicted == gold,
 * and the recall correct/n. Labels that never appear in gold are absent. */
export function perLabelRecall(golds: readonly Gold[], preds: readonly Pred[]): Record<string, { n: number; correct: number; recall: number }> {
  const out: Record<string, { n: number; correct: number; recall: number }> = {};
  const labelSet = new Set<string>();
  for (const g of golds) if (g !== null) labelSet.add(g);
  for (const label of [...labelSet].sort()) {
    let n = 0;
    let correct = 0;
    for (let i = 0; i < golds.length; i++) {
      if (golds[i] === label) {
        n += 1;
        if (i < preds.length && preds[i] === label) correct += 1;
      }
    }
    out[label] = { n, correct, recall: correct / n };
  }
  return out;
}

export function classificationMetrics(rows: readonly Row[], labels: readonly string[]): Record<string, unknown> {
  const golds = rows.map((row) => (row.gold ?? null) as Gold);
  const preds = rows.map((row) => (row.prediction ?? null) as Pred);
  const probs = rows.map((row) => row.probabilities ?? null);
  const errors = rows.map((row) => row.error ?? null);
  const latencies = rows
    .filter((row) => row.latency_ms !== null && row.latency_ms !== undefined)
    .map((row) => row.latency_ms as number);
  const mixedRows = rows.filter((row) => ((row.tags as string[] | null) || []).includes("mixed"));
  const mixedGolds = mixedRows.map((row) => (row.gold ?? null) as Gold);
  const mixedPreds = mixedRows.map((row) => (row.prediction ?? null) as Pred);
  return {
    n: rows.length,
    accuracy: accuracy(golds, preds),
    macro_f1: macroF1(golds, preds),
    brier: multiclassBrier(golds, probs, labels),
    ece_10_bins: expectedCalibrationError(golds, probs),
    n_with_probabilities: probs.filter((p) => p && Object.keys(p).length > 0).length,
    latency_p50_ms: percentile(latencies, 0.5),
    latency_p95_ms: percentile(latencies, 0.95),
    parse_failure_rate: parseFailureRate(errors),
    error_rate: errorRate(errors),
    mixed_n: mixedRows.length,
    mixed_accuracy: mixedRows.length > 0 ? accuracy(mixedGolds, mixedPreds) : null,
    per_label: perLabelRecall(golds, preds),
    mixed_per_label: mixedRows.length > 0 ? perLabelRecall(mixedGolds, mixedPreds) : null,
  };
}

/** The answer key's gold_value derivation (data/ANSWER_KEY.md): the value
 * lowercased with surrounding punctuation stripped, so "walking!" matches
 * "walking" and "WALKING" matches "walking". Route definitions v2
 * (2026-12-07): applied to both sides of the extraction value match. */
export function answerKeyValue(value: unknown): string {
  const text = String(value ?? "").trim().toLowerCase();
  return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

export function extractionMetrics(rows: readonly Row[]): Record<string, unknown> {
  const golds = rows.map((row) => (row.gold ?? null) as Gold);
  const preds = rows.map((row) => (row.prediction ?? null) as Pred);
  const errors = rows.map((row) => row.error ?? null);
  const latencies = rows
    .filter((row) => row.latency_ms !== null && row.latency_ms !== undefined)
    .map((row) => row.latency_ms as number);
  const n = rows.length || 1;
  // exact_match is the value match: both sides go through the answer key's
  // derivation (lowercase, surrounding punctuation stripped), the same rule
  // the key uses for gold_value
  let exact = 0;
  for (let i = 0; i < golds.length; i++) {
    const pred = preds[i];
    const gold = golds[i];
    if (
      (pred === null && gold === null) ||
      (pred !== null && gold !== null && answerKeyValue(pred) === answerKeyValue(gold))
    ) {
      exact += 1;
    }
  }
  let normalized = 0;
  for (let i = 0; i < golds.length; i++) {
    if (valuesMatch(preds[i], golds[i])) normalized += 1;
  }
  return {
    n: rows.length,
    exact_match: exact / n,
    normalized_match: normalized / n,
    latency_p50_ms: percentile(latencies, 0.5),
    latency_p95_ms: percentile(latencies, 0.95),
    parse_failure_rate: parseFailureRate(errors),
    error_rate: errorRate(errors),
  };
}

// --- rescore (re-derive gold from the current dataset) ---------------------

export interface RescoreStats {
  rows_in: number;
  relabelled: number;
  dropped: number;
  unknown_items: number;
  rows_out: number;
  data_file?: string;
}

/** Re-derive each row's gold from the current dataset; drop extract/grade
 * rows whose gold became null. Rows whose item is missing from the dataset
 * keep their recorded gold. */
export function rescoreRows(rows: readonly Row[], items: Map<string, Item>): [Row[], RescoreStats] {
  const stats: RescoreStats = {
    rows_in: rows.length,
    relabelled: 0,
    dropped: 0,
    unknown_items: 0,
    rows_out: 0,
  };
  const out: Row[] = [];
  for (const row of rows) {
    const item = row.item_id !== undefined ? items.get(row.item_id) : undefined;
    if (item === undefined) {
      stats.unknown_items += 1;
      out.push(row);
      continue;
    }
    const newGoldMap: Record<string, unknown> = {
      route: item.gold_route,
      has_answer: item.has_answer_gold,
      extract: item.gold_value,
      grade: item.gold_grade,
    };
    const newGold = row.task in newGoldMap ? newGoldMap[row.task] : row.gold;
    const newAccepted = item.accepted;
    if ((row.task === EXTRACT || row.task === "grade") && newGold === null) {
      stats.dropped += 1;
      continue;
    }
    const goldChanged = newGold !== row.gold;
    const acceptedChanged = newAccepted !== (row.accepted ?? null);
    if (goldChanged) stats.relabelled += 1;
    out.push(
      goldChanged || acceptedChanged ? { ...row, gold: newGold, accepted: newAccepted } : row,
    );
  }
  stats.rows_out = out.length;
  return [out, stats];
}

// --- hybrid pipeline score -------------------------------------------------

/** Parse 'route=clef,has_answer=clef,grade=glm,extract=clairic' into a
 * {task: model} mapping. */
export function parseHybridSpec(spec: string): Map<string, string> {
  if (!spec.trim()) throw new Error("empty hybrid spec");
  const mapping = new Map<string, string>();
  for (const part of spec.split(",")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    const task = eq >= 0 ? trimmed.slice(0, eq) : "";
    const model = eq >= 0 ? trimmed.slice(eq + 1) : "";
    if (eq < 0 || !task || !model) {
      throw new Error(`bad hybrid spec element ${pyRepr(trimmed)}; expected task=model`);
    }
    mapping.set(task, model);
  }
  return mapping;
}

/** Virtual rows for a hybrid pipeline: per item, every task any model ran
 * becomes a step, taken from the spec's named model. A step the named model
 * did not run becomes an incorrect synthetic step. */
export function hybridRows(rows: readonly Row[], spec: Map<string, string>, name: string): Row[] {
  const byItem = new Map<string, Map<string, Row[]>>();
  for (const row of rows) {
    const itemId = row.item_id as string;
    let taskRows = byItem.get(itemId);
    if (!taskRows) {
      taskRows = new Map<string, Row[]>();
      byItem.set(itemId, taskRows);
    }
    let candidates = taskRows.get(row.task);
    if (!candidates) {
      candidates = [];
      taskRows.set(row.task, candidates);
    }
    candidates.push(row);
  }
  const virtual: Row[] = [];
  for (const [itemId, taskRows] of byItem) {
    const sampleRow = [...taskRows.values()][0][0];
    const tags = (sampleRow.tags as string[] | null) || [];
    for (const [task, candidates] of taskRows) {
      const chosen = candidates.find((row) => row.model === spec.get(task)) ?? null;
      if (chosen !== null) {
        virtual.push({ ...chosen, model: name, source_model: chosen.model });
      } else {
        virtual.push({
          model: name,
          source_model: spec.get(task) ?? null,
          task,
          item_id: itemId,
          gold: candidates[0].gold,
          prediction: null,
          probabilities: null,
          error: `hybrid: ${spec.get(task) ?? "<unnamed>"} did not run ${task} for this item`,
          tags,
        });
      }
    }
  }
  return virtual;
}

// --- flip rates (bundled vs separate variants on the same items) -----------

/** For each base/-bundled twin pair present in the results, the share of
 * items where the two variants' predictions differ, per task. */
export function flipRates(rows: readonly Row[]): Array<Record<string, unknown>> {
  const models = new Set(rows.map((row) => row.model));
  const out: Array<Record<string, unknown>> = [];
  for (const base of [...models].sort()) {
    const bundled = `${base}-bundled`;
    if (!models.has(bundled)) continue;
    const tasks = [...new Set(rows.map((row) => row.task))].sort();
    for (const task of tasks) {
      const baseRows = new Map<string, Row>();
      const twinRows = new Map<string, Row>();
      for (const row of rows) {
        if (row.model === base && row.task === task) baseRows.set(row.item_id as string, row);
        else if (row.model === bundled && row.task === task) twinRows.set(row.item_id as string, row);
      }
      const common = [...baseRows.keys()].filter((id) => twinRows.has(id)).sort();
      if (common.length === 0) continue;
      let flips = 0;
      for (const itemId of common) {
        if ((baseRows.get(itemId)!.prediction ?? null) !== (twinRows.get(itemId)!.prediction ?? null)) {
          flips += 1;
        }
      }
      out.push({
        base,
        bundled,
        task,
        n: common.length,
        flip_rate: flips / common.length,
      });
    }
  }
  return out;
}

// --- pipeline score -------------------------------------------------------

/** One step of the end-to-end pipeline is correct. */
function stepCorrect(row: Row): boolean {
  if (row.error) return false;
  if (row.task === EXTRACT) return valuesMatch(row.prediction ?? null, row.gold);
  return (row.prediction ?? null) === (row.gold ?? null);
}

/** End-to-end score per model: route -> (if has_answer) extract/grade.
 *
 * A turn counts as correct only when every step the model ran for it is
 * correct (route, has_answer, and extract/grade where the item has a
 * non-null gold). Models without route rows (e.g. clairic) have no
 * pipeline; returns null for them.
 */
export function pipelineMetrics(rows: readonly Row[]): Record<string, unknown> | null {
  if (!rows.some((row) => row.task === "route")) return null;
  const byItem = new Map<string, Row[]>();
  for (const row of rows) {
    const itemId = row.item_id as string;
    let itemRows = byItem.get(itemId);
    if (!itemRows) {
      itemRows = [];
      byItem.set(itemId, itemRows);
    }
    itemRows.push(row);
  }
  let total = 0;
  let correct = 0;
  let mixedTotal = 0;
  let mixedCorrect = 0;
  for (const itemRows of byItem.values()) {
    const turnOk = itemRows.every(stepCorrect);
    total += 1;
    if (turnOk) correct += 1;
    if (itemRows.some((row) => ((row.tags as string[] | null) || []).includes("mixed"))) {
      mixedTotal += 1;
      if (turnOk) mixedCorrect += 1;
    }
  }
  return {
    n_turns: total,
    pipeline_accuracy: total > 0 ? correct / total : NaN,
    mixed_n_turns: mixedTotal,
    mixed_pipeline_accuracy: mixedTotal > 0 ? mixedCorrect / mixedTotal : null,
  };
}

// --- acceptance (false rejections / false acceptances) ----------------------

interface AcceptanceCounts {
  n_answers: number;
  acceptable_gold: number;
  false_rejections: number;
  not_acceptable_gold: number;
  false_acceptances: number;
}

function emptyCounts(): AcceptanceCounts {
  return {
    n_answers: 0,
    acceptable_gold: 0,
    false_rejections: 0,
    not_acceptable_gold: 0,
    false_acceptances: 0,
  };
}

function finalizeCounts(c: AcceptanceCounts): Record<string, unknown> {
  return {
    n_answers: c.n_answers,
    acceptable_gold: c.acceptable_gold,
    false_rejections: c.false_rejections,
    false_rejection_rate: c.acceptable_gold > 0 ? c.false_rejections / c.acceptable_gold : null,
    not_acceptable_gold: c.not_acceptable_gold,
    false_acceptances: c.false_acceptances,
    false_acceptance_rate:
      c.not_acceptable_gold > 0 ? c.false_acceptances / c.not_acceptable_gold : null,
  };
}

function addCounts(target: AcceptanceCounts, source: AcceptanceCounts): void {
  target.n_answers += source.n_answers;
  target.acceptable_gold += source.acceptable_gold;
  target.false_rejections += source.false_rejections;
  target.not_acceptable_gold += source.not_acceptable_gold;
  target.false_acceptances += source.false_acceptances;
}

/** Per-approach acceptance over answer rows: acceptable gold (D8) marked
 * not acceptable is a false rejection; not-acceptable gold marked
 * acceptable is a false acceptance. Grade rows use the acceptable labels;
 * word rows use the accepted list with the one-letter-edit rule (D2).
 * Reported overall and per question kind. */
export function acceptanceMetrics(rows: readonly Row[]): Record<string, Record<string, unknown>> {
  const byModel = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.task !== "grade" && row.task !== EXTRACT) continue;
    let modelRows = byModel.get(row.model);
    if (!modelRows) {
      modelRows = [];
      byModel.set(row.model, modelRows);
    }
    modelRows.push(row);
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const model of [...byModel.keys()].sort()) {
    const byKind = new Map<string, AcceptanceCounts>();
    let sawNoOutputOwn = false;
    for (const row of byModel.get(model)!) {
      const kind = String(row.question_kind ?? "");
      const gold = (row.gold ?? null) as Gold;
      const pred = (row.prediction ?? null) as Pred;
      let goldOk: boolean;
      let predOk: boolean;
      if (row.task === "grade") {
        if (gold === null) continue; // no answer inside: not an answer row
        goldOk = ACCEPTABLE_GRADES.has(gold);
        predOk = pred !== null && ACCEPTABLE_GRADES.has(pred);
        if (kind === "own" && pred === null && String(row.error ?? "").startsWith("no_output")) {
          sawNoOutputOwn = true;
        }
      } else {
        // extraction: only rows with an acceptance rule (the word exercise)
        const accepted = typeof row.accepted === "string" && row.accepted ? row.accepted : null;
        if (accepted === null) continue;
        if (gold === null) continue; // no answer inside
        goldOk = wordAcceptable(gold, accepted);
        predOk = pred !== null && wordAcceptable(pred, accepted);
      }
      let counts = byKind.get(kind);
      if (!counts) {
        counts = emptyCounts();
        byKind.set(kind, counts);
      }
      counts.n_answers += 1;
      if (goldOk) {
        counts.acceptable_gold += 1;
        if (!predOk) counts.false_rejections += 1;
      } else {
        counts.not_acceptable_gold += 1;
        if (predOk) counts.false_acceptances += 1;
      }
    }
    if (byKind.size === 0) continue;
    const overall = emptyCounts();
    for (const counts of byKind.values()) addCounts(overall, counts);
    const entry: Record<string, unknown> = { overall: finalizeCounts(overall) };
    const kinds: Record<string, unknown> = {};
    for (const kind of [...byKind.keys()].sort()) kinds[kind] = finalizeCounts(byKind.get(kind)!);
    entry.by_kind = kinds;
    if (sawNoOutputOwn) {
      entry.notes = ["no output on own sentences: counted as not acceptable"];
    }
    out[model] = entry;
  }
  return out;
}

// --- summary computation --------------------------------------------------

export interface SummaryInput {
  resultsDir: string;
  rows: Row[];
  manifest: Record<string, unknown>;
  dataPath?: string; // rescore against this dataset
  hybridSpecs?: Array<[string, string]> | null; // null → DEFAULT_HYBRID_SPECS
}

export interface ComputedSummary {
  summary: Record<string, unknown>;
  classRows: unknown[][];
  extractRows: unknown[][];
  pipelineRows: unknown[][];
}

/** Compute the full summary for a results folder (pure: no writes, no
 * network). The CLI wraps this; tests call it for parity checks. */
export function computeSummary(input: SummaryInput): ComputedSummary {
  let rows = input.rows;
  let rescore: RescoreStats | null = null;
  if (input.dataPath) {
    const items = new Map(loadItems(input.dataPath).map((item) => [item.id, item]));
    [rows, rescore] = rescoreRows(rows, items);
    rescore.data_file = basename(input.dataPath);
  }
  const hybridSpecs: Array<[string, string]> =
    input.hybridSpecs !== undefined && input.hybridSpecs !== null
      ? input.hybridSpecs
      : DEFAULT_HYBRID_SPECS;

  const groups = new Map<string, { model: string; task: string; rows: Row[] }>();
  for (const row of rows) {
    const key = `${row.model}\u0000${row.task}`;
    let group = groups.get(key);
    if (!group) {
      group = { model: row.model, task: row.task, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  const sortedGroups = [...groups.values()].sort((a, b) =>
    a.model === b.model ? (a.task < b.task ? -1 : a.task > b.task ? 1 : 0) : a.model < b.model ? -1 : 1,
  );

  const manifest = input.manifest;
  const summary: Record<string, unknown> = {
    results_dir: input.resultsDir,
    run_id: manifest.run_id ?? null,
    date: manifest.date ?? null,
    git_commit: manifest.git_commit ?? null,
    calls_made: manifest.calls_made ?? null,
    stopped_early: manifest.stopped_early ?? null,
    rescore,
    metrics: {} as Record<string, unknown>,
    pipeline: {} as Record<string, unknown>,
    hybrid: {} as Record<string, unknown>,
    acceptance: {} as Record<string, unknown>,
    flip_rates: [] as Array<Record<string, unknown>>,
  };

  const classRows: unknown[][] = [];
  const extractRows: unknown[][] = [];
  const pipelineRows: unknown[][] = [];
  const byModel = new Map<string, Row[]>();
  for (const group of sortedGroups) {
    let existing = byModel.get(group.model);
    if (!existing) {
      existing = [];
      byModel.set(group.model, existing);
    }
    existing.push(...group.rows);
    const metrics = metricsOf(group.task, group.rows);
    (summary.metrics as Record<string, unknown>)[`${group.model}/${group.task}`] = metrics;
    if (group.task === EXTRACT) {
      extractRows.push([
        group.model,
        group.task,
        metrics.n,
        metrics.exact_match,
        metrics.normalized_match,
        metrics.latency_p50_ms,
        metrics.latency_p95_ms,
        metrics.parse_failure_rate,
        metrics.error_rate,
      ]);
    } else {
      classRows.push([
        group.model,
        group.task,
        metrics.n,
        metrics.accuracy,
        metrics.macro_f1,
        metrics.mixed_n,
        metrics.mixed_accuracy,
        metrics.brier,
        metrics.ece_10_bins,
        metrics.latency_p50_ms,
        metrics.latency_p95_ms,
        metrics.parse_failure_rate,
        metrics.error_rate,
      ]);
    }
  }

  for (const model of [...byModel.keys()].sort()) {
    const pipeline = pipelineMetrics(byModel.get(model)!);
    if (pipeline === null) continue;
    pipelineRows.push([
      model,
      pipeline.n_turns,
      pipeline.pipeline_accuracy,
      pipeline.mixed_n_turns,
      pipeline.mixed_pipeline_accuracy,
    ]);
    (summary.pipeline as Record<string, unknown>)[model] = pipeline;
  }

  // hybrid pipelines: virtual rows per spec, scored like any other pipeline
  for (const [name, specText] of hybridSpecs) {
    const spec = parseHybridSpec(specText);
    const virtual = hybridRows(rows, spec, name);
    const pipeline = pipelineMetrics(virtual);
    if (pipeline === null) continue;
    pipelineRows.push([
      name,
      pipeline.n_turns,
      pipeline.pipeline_accuracy,
      pipeline.mixed_n_turns,
      pipeline.mixed_pipeline_accuracy,
    ]);
    (summary.hybrid as Record<string, unknown>)[name] = { spec: specToObject(spec), ...pipeline };
  }

  // bundled vs separate on the same items
  const flips = flipRates(rows);
  summary.flip_rates = flips;

  // acceptance per approach: false rejections and false acceptances
  summary.acceptance = acceptanceMetrics(rows);

  return { summary, classRows, extractRows, pipelineRows };
}

function metricsOf(task: string, rows: readonly Row[]): Record<string, unknown> {
  return task === EXTRACT
    ? extractionMetrics(rows)
    : classificationMetrics(rows, LABELS[task] ?? []);
}

function specToObject(spec: Map<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of spec) out[k] = v;
  return out;
}

// --- CLI ------------------------------------------------------------------

function fmt(value: unknown, width = 8): string {
  if (value === null || value === undefined) return "n/a".padStart(width);
  if (typeof value === "number") {
    return Number.isNaN(value) ? "n/a".padStart(width) : value.toFixed(3).padStart(width);
  }
  return String(value).padStart(width);
}

function printTable(title: string, header: string[], rows: unknown[][]): void {
  console.log(`\n${title}`);
  console.log(
    header
      .map((column, i) => (i === 0 ? column.padEnd(13) : column.padStart(11)))
      .join("  "),
  );
  for (const row of rows) {
    console.log(
      row.map((cell, i) => (i === 0 ? String(cell).padEnd(13) : fmt(cell, 11))).join("  "),
    );
  }
}

const METRICS_ARG_DEFS: ArgDef[] = [
  { name: "--results", type: "string", default: null, help: "results folder; default: newest folder under results/" },
  { name: "--data", type: "string", default: null, help: "dataset to re-derive gold from (rescore an old run without new calls)" },
  { name: "--hybrid", type: "string", repeatable: true, metavar: "TASK=MODEL,...", help: "hybrid pipeline spec; repeatable; defaults to the two standard hybrids" },
];

export async function main(argv: string[]): Promise<number> {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(argv, METRICS_ARG_DEFS);
  } catch (exc) {
    printUsage(METRICS_ARG_DEFS);
    console.error((exc as Error).message);
    return 2;
  }

  const resultsArg = args["--results"] as string | null;
  let resultsDir: string;
  if (resultsArg) {
    resultsDir = normalizePath(resultsArg);
  } else {
    const entries = readdirSync("results")
      .filter((entry) => statSync(`results/${entry}`).isDirectory());
    if (entries.length === 0) {
      console.error("No results folders found under results/");
      return 2;
    }
    let newest = entries[0];
    for (const entry of entries) {
      if (statSync(`results/${entry}`).mtimeMs > statSync(`results/${newest}`).mtimeMs) {
        newest = entry;
      }
    }
    resultsDir = `results/${newest}`;
  }

  const rowsPath = `${resultsDir}/results.jsonl`;
  const manifestPath = `${resultsDir}/manifest.json`;
  if (!existsSync(rowsPath)) {
    console.error(`No results.jsonl in ${resultsDir}`);
    return 2;
  }
  const rows: Row[] = readFileSync(rowsPath, "utf-8")
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Row);
  const manifest: Record<string, unknown> = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, "utf-8")) as Record<string, unknown>)
    : {};

  const hybridArg = args["--hybrid"] as string[] | null;
  const hybridSpecs: Array<[string, string]> | null =
    hybridArg && hybridArg.length > 0 ? hybridArg.map((spec) => [spec, spec]) : null;

  const { summary, classRows, extractRows, pipelineRows } = computeSummary({
    resultsDir,
    rows,
    manifest,
    dataPath: (args["--data"] as string | null) ?? undefined,
    hybridSpecs,
  });

  const rescore = summary.rescore as RescoreStats | null;
  if (rescore) {
    console.log(
      `Rescored against ${args["--data"]}: ${rescore.relabelled} rows relabelled, ` +
        `${rescore.dropped} dropped (gold became null), ` +
        `${rescore.unknown_items} rows with items not in the dataset`,
    );
  }

  printTable(
    "Classification (route, grade)",
    ["model/task", "task", "n", "accuracy", "macro_f1", "mixed_n", "mixed_acc", "brier", "ece", "p50_ms", "p95_ms", "parse", "err"],
    classRows,
  );
  printTable(
    "Extraction",
    ["model/task", "task", "n", "exact", "normalized", "p50_ms", "p95_ms", "parse", "err"],
    extractRows,
  );
  printTable(
    "Pipeline (a turn is correct only if every step it ran is correct)",
    ["model", "n_turns", "accuracy", "mixed_n", "mixed_acc"],
    pipelineRows,
  );
  const acceptance = summary.acceptance as Record<string, any>;
  if (Object.keys(acceptance).length > 0) {
    printTable(
      "Acceptance (acceptable = correct + small_error; word within one letter edit)",
      ["model", "n", "false_rej", "rej_rate", "false_acc", "acc_rate"],
      Object.entries(acceptance).map(([model, entry]) => [
        model,
        entry.overall.n_answers,
        entry.overall.false_rejections,
        entry.overall.false_rejection_rate,
        entry.overall.false_acceptances,
        entry.overall.false_acceptance_rate,
      ]),
    );
  }
  const flips = summary.flip_rates as Array<Record<string, unknown>>;
  if (flips.length > 0) {
    printTable(
      "Flip rate (bundled vs separate variants, same items)",
      ["pair", "task", "n", "flip_rate"],
      flips.map((f) => [`${f.base} vs ${f.bundled}`, f.task, f.n, f.flip_rate]),
    );
  }
  if (manifest.calls_made !== null && manifest.calls_made !== undefined) {
    console.log(`\nAPI calls made: ${manifest.calls_made}`);
  }
  if (manifest.stopped_early) {
    console.log("WARNING: this run stopped early at its --max-calls budget.");
  }

  // a rescored summary never overwrites the original one
  const summaryName = rescore ? "summary.rescored.json" : "summary.json";
  writeFileSync(`${resultsDir}/${summaryName}`, JSON.stringify(summary, null, 2) + "\n", "utf-8");
  console.log(`Wrote ${resultsDir}/${summaryName}`);
  return 0;
}

function normalizePath(p: string): string {
  let out = p.replace(/\/+$/, "");
  while (out.startsWith("./")) out = out.slice(2);
  return out;
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
