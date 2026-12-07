/** Adapter registry: every runnable model, by name.
 *
 * Workers AI serves the System One models (clef/clairic); the GLM baseline
 * runs on Fireworks by default but can be pointed back at Workers AI
 * (--glm-provider workers). Clients are created by the runner and passed in.
 * The strict-match baseline needs no client: it is pure code, $0, no network.
 */

import type { FireworksClient, WorkersAIClient } from "../client.ts";
import { ClefAdapter } from "./clef.ts";
import { ClairicAdapter } from "./clairic.ts";
import { FIREWORKS_MODEL_ID, GLMAdapter, WORKERS_MODEL_ID } from "./glm.ts";
import { StrictAdapter } from "./strict.ts";
import type { Adapter, ClientLike } from "./base.ts";

export const WORKERS_MODELS: ReadonlySet<string> = new Set([
  "clef",
  "clef-flash",
  "clef-bundled",
  "clef-flash-bundled",
  "clairic",
  "clairic-flash",
]);
export const GLM_MODELS: ReadonlySet<string> = new Set(["glm", "glm-logprobs"]);
export const STRICT_MODELS: ReadonlySet<string> = new Set(["strict"]);
export const GLM_PROVIDERS: readonly string[] = ["fireworks", "workers"];

export function buildRegistry(
  workersClient: WorkersAIClient | ClientLike | null = null,
  fireworksClient: FireworksClient | ClientLike | null = null,
  glmProvider: string = "fireworks",
): Map<string, Adapter> {
  const adapters: Adapter[] = [];
  if (workersClient !== null) {
    adapters.push(
      new ClefAdapter("clef", workersClient),
      new ClefAdapter("clef-flash", workersClient),
      new ClefAdapter("clef-bundled", workersClient, { bundled: true }),
      new ClefAdapter("clef-flash-bundled", workersClient, { bundled: true }),
      new ClairicAdapter("clairic", workersClient),
      new ClairicAdapter("clairic-flash", workersClient),
    );
  }
  let glmClient: ClientLike | null;
  let modelId: string;
  if (glmProvider === "fireworks") {
    glmClient = fireworksClient;
    modelId = FIREWORKS_MODEL_ID;
  } else if (glmProvider === "workers") {
    glmClient = workersClient;
    modelId = WORKERS_MODEL_ID;
  } else {
    throw new Error(`unknown glm provider '${glmProvider}'; use one of ${GLM_PROVIDERS.join(", ")}`);
  }
  if (glmClient !== null) {
    adapters.push(
      new GLMAdapter(glmClient, { name: "glm", model_id: modelId, provider: glmProvider }),
      new GLMAdapter(glmClient, {
        name: "glm-logprobs",
        model_id: modelId,
        provider: glmProvider,
        use_logprobs: true,
      }),
    );
  }
  adapters.push(new StrictAdapter());
  return new Map(adapters.map((adapter) => [adapter.name, adapter]));
}
