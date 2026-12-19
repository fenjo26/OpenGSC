import { NextResponse } from "next/server";
import { workspaceUserId } from "@/lib/team/workspace";
import { loggedFetch } from "@/lib/providerLog/log";
import { ollamaEndpoint, OMNIROUTE_LOCAL_BASE_URL } from "@/lib/providerDefaults";

// POST /api/seo/models  { provider, apiKey, baseUrl? }
// Fetches the live model list from the provider's API (server-side to avoid CORS).
// Returns { models: [{ id, label }] }.
export async function POST(req: Request) {
  const workspaceId = await workspaceUserId("act");
  if (!workspaceId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const b = await req.json();
  const provider = String(b.provider ?? "");
  const apiKey = String(b.apiKey ?? "");
  // Ollama is the one provider that works without a key (the local daemon is unauthenticated);
  // discovery must not refuse it just because the key field is empty.
  if (!provider || (!apiKey && provider !== "ollama")) return NextResponse.json({ error: "missing", models: [] }, { status: 400 });

  try {
    const models = await listModels(provider, apiKey, String(b.baseUrl ?? "").trim() || undefined);
    return NextResponse.json({ models });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error)?.message ?? e), models: [] }, { status: 502 });
  }
}

type M = { id: string; label: string };

// Catalogue row dialects — one minimal shape per provider branch, typed by exactly what the
// branch (or its label helper) reads off the row. The JSON is unvalidated; `id` is read as the
// string the picker needs.
type AnthropicModel = { id: string; display_name?: string };
type OpenrouterModel = {
  id: string;
  name?: string;
  pricing?: Record<string, string>;
  context_length?: number;
  supported_parameters?: string[];
};
type CheaperInferenceModel = {
  id: string;
  pricing?: Record<string, unknown>;
  capabilities?: { reasoning?: unknown; vision?: unknown };
  provider?: string;
  owned_by?: string;
};
type OmniRouteModel = { id: string; name?: string; owned_by?: string };
type GeminiModel = { name: string; displayName?: string; supportedGenerationMethods?: string[] };
type IdModel = { id: string };

// The catalogue probes are logged like any other provider call. None of them is billed per
// request today, but they are made with the user's key against the account the paid calls run
// on, and a picker that quietly 401s for a week is a fault the log can now show.
async function listModels(provider: string, apiKey: string, baseUrl?: string): Promise<M[]> {
  const timeout = AbortSignal.timeout(12000);

  if (provider === "anthropic" || provider === "zai") {
    // A custom base for anthropic = a proxy gateway (NewAPI-style Claude resellers). Those
    // expose the OpenAI-shaped /v1/models and REQUIRE Authorization: Bearer; the official
    // /v1/models speaks x-api-key. Same normalization as lib/llm.ts: a trailing /v1 in the
    // stored endpoint must not become /v1/v1/models.
    const proxyRoot = provider === "anthropic" && baseUrl
      ? baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "")
      : null;
    if (proxyRoot) {
      const { res, call } = await loggedFetch(`${proxyRoot}/v1/models`, {
        headers: { 'Authorization': `Bearer ${apiKey}`, 'x-api-key': apiKey },
        signal: timeout,
      }, { provider: "anthropic" });
      if (!res.ok) {
        call.finish({ error: `anthropic proxy ${res.status}` });
        throw new Error(`anthropic proxy ${res.status}`);
      }
      const data = await res.json();
      call.finish();
      const arr: AnthropicModel[] = data.data ?? data.models ?? [];
      return arr.map((m) => ({ id: String(m.id), label: String(m.id) })).filter((m) => m.id);
    }
    const base = provider === "zai" ? "https://api.z.ai/api/anthropic" : "https://api.anthropic.com";
    const { res, call } = await loggedFetch(`${base}/v1/models?limit=100`, {
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      signal: timeout,
    }, { provider });
    if (!res.ok) {
      call.finish({ error: `${provider} ${res.status}` });
      // Z.ai may not expose the anthropic models endpoint — fall back to a known set.
      if (provider === "zai") return ZAI_FALLBACK;
      throw new Error(`anthropic ${res.status}`);
    }
    const data = await res.json();
    call.finish();
    const arr: AnthropicModel[] = data.data ?? data.models ?? [];
    return arr.map((m) => ({ id: m.id, label: m.display_name || m.id })).filter((m) => m.id);
  }

  if (provider === "openai") {
    // Endpoint override (aiBaseUrl_openai) — same convention as everywhere else. The catalogue
    // then comes from the gateway, where the proxy key is the one that works.
    const root = (baseUrl || "").replace(/\/+$/, "") || "https://api.openai.com/v1";
    const { res, call } = await loggedFetch(`${root}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: timeout,
    }, { provider: "openai" });
    if (!res.ok) {
      call.finish({ error: `openai ${res.status}` });
      throw new Error(`openai ${res.status}`);
    }
    const data = await res.json();
    call.finish();
    const arr: IdModel[] = data.data ?? [];
    return arr
      .map((m) => m.id as string)
      .filter((id) => /^(gpt-|o[1-9]|chatgpt)/i.test(id) && !/(instruct|audio|realtime|transcribe|tts|search|image)/i.test(id))
      .sort()
      .map((id) => ({ id, label: id }));
  }

  if (provider === "openrouter") {
    // The catalogue is ~400 models and this list gets truncated, so WHICH 400 arrive matters.
    // Unfiltered and unsorted it came back in the API's own order and was cut at 300 — which
    // quietly dropped real models off the end of the picker, and kept image- and embedding-only
    // ids that `fetchLLM` cannot call at all. Asking for text output, newest first, means the
    // truncation now only ever loses the oldest models, and everything listed is callable.
    const url = "https://openrouter.ai/api/v1/models?output_modalities=text&sort=newest";
    let arr: OpenrouterModel[] = [];
    const { res, call } = await loggedFetch(url, { signal: timeout }, { provider: "openrouter" });
    if (res.ok) {
      arr = (await res.json()).data ?? [];
      call.finish();
    } else {
      call.finish({ error: `openrouter ${res.status}` });
      // The filter params are newer than the endpoint; an older/proxied deployment that rejects
      // them should still produce a usable list rather than an empty picker.
      const retry = await loggedFetch("https://openrouter.ai/api/v1/models", { signal: timeout }, { provider: "openrouter", attempt: 2 });
      const plain = retry.res;
      if (!plain.ok) {
        retry.call.finish({ error: `openrouter ${plain.status}` });
        throw new Error(`openrouter ${res.status}`);
      }
      arr = (await plain.json()).data ?? [];
      retry.call.finish();
    }
    return arr.map((m) => ({ id: m.id as string, label: orLabel(m) })).filter((m) => m.id).slice(0, 300);
  }

  if (provider === "cheaperinference") {
    // A price-routing gateway: same public id, cheapest eligible upstream, so the catalogue is
    // the only honest source for what an id costs today and what it can do. `type=text` keeps
    // the image-generation ids out — they are served by /v1/images/generations and are rejected by
    // the chat endpoint this app calls, so listing them would only produce 400s.
    const root = (baseUrl || "").replace(/\/+$/, "") || "https://api.cheaperinference.com/v1";
    const { res, call } = await loggedFetch(`${root}/models?type=text`, {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: timeout,
    }, { provider: "cheaperinference" });
    if (!res.ok) {
      call.finish({ error: `cheaperinference ${res.status}` });
      throw new Error(`cheaperinference ${res.status}`);
    }
    const data = await res.json();
    call.finish();
    const arr: CheaperInferenceModel[] = data.data ?? data.models ?? [];
    return arr.map((m) => ({ id: String(m.id), label: ciLabel(m) })).filter((m) => m.id);
  }

  if (provider === "omniroute") {
    // Self-hosted router: the catalogue is the operator's connected providers PLUS their combos
    // (`owned_by: "combo"`, e.g. `free-text`), which fail over across models and are usually what
    // a generation step should run on — so they go first. Embedding / rerank / speech / image-only
    // ids are dropped: the chat endpoint this app calls rejects them.
    const root = (baseUrl || "").replace(/\/+$/, "") || OMNIROUTE_LOCAL_BASE_URL;
    const { res, call } = await loggedFetch(`${root}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` }, signal: timeout,
    }, { provider: "omniroute" });
    if (!res.ok) {
      call.finish({ error: `omniroute ${res.status}` });
      throw new Error(`omniroute ${res.status}`);
    }
    const data = await res.json();
    call.finish();
    const arr: OmniRouteModel[] = data.data ?? data.models ?? [];
    const isCombo = (m: OmniRouteModel) => m.owned_by === "combo";
    return arr
      .filter((m) => m?.id && !/(embed|rerank|tts|whisper|transcri|dall-e|imagen|gpt-image)/i.test(String(m.id)))
      .sort((a, b) => Number(isCombo(b)) - Number(isCombo(a)) || String(a.id).localeCompare(String(b.id)))
      .map((m) => ({ id: String(m.id), label: isCombo(m) ? `${m.id} — combo` : String(m.id) }));
  }

  if (provider === "gemini") {
    const gRoot = (baseUrl || "").trim().replace(/\/+$/, "") || "https://generativelanguage.googleapis.com";
    const { res, call } = await loggedFetch(`${gRoot}/v1beta/models?key=${apiKey}&pageSize=200`, { signal: timeout }, { provider: "gemini" });
    if (!res.ok) {
      call.finish({ error: `gemini ${res.status}` });
      throw new Error(`gemini ${res.status}`);
    }
    const data = await res.json();
    call.finish();
    const arr: GeminiModel[] = data.models ?? [];
    return arr
      .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ""), label: m.displayName || m.name }))
      .filter((m) => m.id);
  }

  if (provider === "kimi") {
    // Moonshot AI — OpenAI-compatible /v1/models. Falls back to the known current lineup.
    try {
      const root = (baseUrl || "").replace(/\/+$/, "") || "https://api.moonshot.ai/v1";
      const { res, call } = await loggedFetch(`${root}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` }, signal: timeout,
      }, { provider: "kimi" });
      if (!res.ok) {
        call.finish({ error: `kimi ${res.status}` });
        throw new Error(`kimi ${res.status}`);
      }
      const data = await res.json();
      call.finish();
      const arr: IdModel[] = data.data ?? [];
      const models = arr.map((m) => ({ id: m.id as string, label: m.id as string })).filter((m) => m.id);
      return models.length ? models : KIMI_FALLBACK;
    } catch {
      return KIMI_FALLBACK;
    }
  }

  if (provider === "kie") {
    // Kie.ai's Codex Responses endpoint currently exposes a single fixed model — no public
    // /models listing to query, so just surface the one known id (matches fetchLLM's default).
    return [{ id: "gpt-5-5", label: "GPT-5.5 (Codex)" }];
  }

  if (provider === "deepseek") {
    try {
      const root = (baseUrl || "").replace(/\/+$/, "") || "https://api.deepseek.com";
      const { res, call } = await loggedFetch(`${root}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` }, signal: timeout,
      }, { provider: "deepseek" });
      if (!res.ok) {
        call.finish({ error: `deepseek ${res.status}` });
        throw new Error(`deepseek ${res.status}`);
      }
      const data = await res.json();
      call.finish();
      const arr: IdModel[] = data.data ?? [];
      const models = arr.map((m) => ({ id: m.id as string, label: m.id as string })).filter((m) => m.id);
      return models.length ? models : DEEPSEEK_FALLBACK;
    } catch {
      return DEEPSEEK_FALLBACK;
    }
  }

  if (provider === "qwen") {
    return QWEN_FALLBACK;
  }

  if (provider === "ollama") {
    // Two catalogues behind one provider id. The endpoint resolves exactly like the chat path
    // (lib/providerDefaults.ts ollamaEndpoint): a stored override wins, a key means Ollama
    // Cloud, no key means the local daemon. Discovery must therefore query the SAME host the
    // paid calls will use — otherwise "Load models" on a Cloud key lists the daemon's 3 local
    // pulls and the user picks a model the cloud account has never heard of.
    //
    // The OpenAI-compatibility layer is tried first (GET /v1/models, which is also what Cloud
    // serves); the native /api/tags is the fallback and the label source of last resort (it
    // carries size, which the OpenAI shape does not). A default local install is unauthenticated,
    // so the key header goes out only when a key exists.
    const raw = ollamaEndpoint(apiKey, baseUrl).replace(/\/+$/, "");
    const root = /\/v1$/.test(raw) ? raw : `${raw}/v1`;
    const origin = root.replace(/\/v1$/, "");
    const auth: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const parseIds = (data: { data?: IdModel[] }): M[] =>
      (data?.data ?? []).map((m) => ({ id: m.id as string, label: m.id as string })).filter((m) => m.id);
    try {
      const { res, call } = await loggedFetch(`${root}/models`, { headers: { Accept: "application/json", ...auth }, signal: timeout }, { provider: "ollama" });
      if (res.ok) {
        const models = parseIds(await res.json());
        call.finish();
        if (models.length) return models;
      } else {
        call.finish({ error: `ollama /v1/models ${res.status}` });
      }
    } catch { /* fall through to the native endpoint */ }
    try {
      // Native catalogue: [{ name, size, modified_at, ... }]. Names ARE the ids chat calls want.
      const { res, call } = await loggedFetch(`${origin}/api/tags`, { headers: { Accept: "application/json", ...auth }, signal: timeout }, { provider: "ollama" });
      if (!res.ok) { call.finish({ error: `ollama /api/tags ${res.status}` }); return []; }
      const data = await res.json();
      call.finish();
      const arr: { name?: string; size?: number }[] = data?.models ?? [];
      return arr
        .filter((m) => m.name)
        .map((m) => ({
          id: m.name as string,
          // Human-readable size when the daemon reports it (embedders pull multi-GB, knowing
          // which entry is the 2 GB chat model vs the 1.2 GB embedder saves a wrong pick).
          label: m.size ? `${m.name} · ${(m.size / 1_073_741_824).toFixed(1)} GB` : (m.name as string),
        }));
    } catch (e) {
      throw new Error(`ollama unreachable: ${String((e as Error)?.message ?? e)}`);
    }
  }

  return [];
}

// ─── Labels ─────────────────────────────────────────────────────────────────────
//
// The picker is where a user decides what every generation job will cost and whether the outline
// step is about to run on a model that thinks. Both facts are in the catalogue response and were
// being thrown away, leaving a bare id — so the answer to "is glm-5.2 a reasoning model" lived
// only in whatever the user happened to remember. This instance has already lost a night to that
// exact question (a reasoning model spent a 16k budget on hidden reasoning and returned nothing),
// which is why the marker is in the label rather than a tooltip.

const perMillion = (v: unknown): string | null => {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  if (!isFinite(n) || n <= 0) return null;
  // OpenRouter prices per token, Cheaper Inference per million — callers pass the per-million value.
  return n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}`;
};

function orLabel(m: OpenrouterModel): string {
  const name = m.name || m.id;
  const bits: string[] = [];
  const inPrice = perMillion(parseFloat(m?.pricing?.prompt ?? "") * 1e6);
  const outPrice = perMillion(parseFloat(m?.pricing?.completion ?? "") * 1e6);
  if (inPrice && outPrice) bits.push(`${inPrice}/${outPrice} per 1M`);
  else if (inPrice === null && outPrice === null && m?.pricing) bits.push("free");
  const ctx = Number(m?.context_length);
  if (isFinite(ctx) && ctx > 0) bits.push(`${Math.round(ctx / 1000)}k ctx`);
  if ((m?.supported_parameters ?? []).includes("reasoning")) bits.push("reasoning");
  return bits.length ? `${name} — ${bits.join(" · ")}` : name;
}

function ciLabel(m: CheaperInferenceModel): string {
  const bits: string[] = [];
  const inPrice = perMillion(m?.pricing?.input_per_million);
  const outPrice = perMillion(m?.pricing?.output_per_million);
  if (inPrice && outPrice) bits.push(`${inPrice}/${outPrice} per 1M`);
  const caps = m?.capabilities ?? {};
  if (caps.reasoning) bits.push("reasoning");
  if (caps.vision) bits.push("vision");
  const vendor = m?.provider || m?.owned_by;
  const head = vendor ? `${m.id} (${vendor})` : String(m.id);
  return bits.length ? `${head} — ${bits.join(" · ")}` : head;
}

const KIMI_FALLBACK: M[] = [
  { id: "kimi-k3", label: "Kimi K3 (flagship, 1M context, vision)" },
  { id: "kimi-k2.7-code", label: "Kimi K2.7 Code" },
  { id: "kimi-k2.7-code-highspeed", label: "Kimi K2.7 Code High-Speed" },
  { id: "kimi-k2.6", label: "Kimi K2.6" },
];

// Only used when Z.ai's models endpoint is unreachable — keep the current flagship first.
const ZAI_FALLBACK: M[] = [
  { id: "glm-5.2", label: "GLM-5.2 (flagship)" },
  { id: "glm-4.6", label: "GLM-4.6" },
  { id: "glm-4.5", label: "GLM-4.5" },
  { id: "glm-4.5-air", label: "GLM-4.5-Air" },
];

const DEEPSEEK_FALLBACK: M[] = [
  { id: "deepseek-v4-flash", label: "DeepSeek-V4-Flash" },
  { id: "deepseek-v4-pro", label: "DeepSeek-V4-Pro" },
];

const QWEN_FALLBACK: M[] = [
  { id: "qwen-max", label: "Qwen-Max (flagship)" },
  { id: "qwen-plus", label: "Qwen-Plus" },
  { id: "qwen-turbo", label: "Qwen-Turbo" },
  { id: "qwen2.5-coder-72b-instruct", label: "Qwen 2.5 Coder 72B" },
  { id: "qwen2.5-72b-instruct", label: "Qwen 2.5 72B" },
];
