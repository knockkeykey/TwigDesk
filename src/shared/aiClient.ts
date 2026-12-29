import { aiProviderFor } from './aiProvider';
import { localizedPrompt, tr } from './i18n';
import type { AiProviderPreset, AiUsageFeature, Settings } from './types';
import { recordAiUsage } from './aiUsage';

export interface AiProviderPresetInfo {
  id: AiProviderPreset;
  label: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
  keyHelpUrl?: string;
  keyHelpLabel?: string;
  placeholderBaseUrl: string;
  placeholderModel: string;
  placeholderKey: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderPreset, AiProviderPresetInfo> = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    get description() { return tr("性价比高，中文表现稳定"); },
    defaultBaseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    requiresApiKey: true,
    keyHelpUrl: 'https://platform.deepseek.com/api_keys',
    get keyHelpLabel() { return tr("前往 DeepSeek 获取 API Key"); },
    placeholderBaseUrl: 'https://api.deepseek.com',
    placeholderModel: 'deepseek-flash',
    placeholderKey: 'sk-...',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    get description() { return tr("官方 OpenAI 接口（如 gpt-4o-mini）"); },
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresApiKey: true,
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    get keyHelpLabel() { return tr("前往 OpenAI 获取 API Key"); },
    placeholderBaseUrl: 'https://api.openai.com/v1',
    placeholderModel: 'gpt-4o-mini',
    placeholderKey: 'sk-...',
  },
  ollama: {
    id: 'ollama',
    get label() { return tr("本地 Ollama"); },
    get description() { return tr("连接本机 Ollama（默认端口 11434），无需 API Key，数据不出本机"); },
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresApiKey: false,
    placeholderBaseUrl: 'http://localhost:11434/v1',
    placeholderModel: 'qwen2.5:7b',
    get placeholderKey() { return tr("本地运行可留空"); },
  },
  custom: {
    id: 'custom',
    get label() { return tr("自定义兼容接口"); },
    get description() { return tr("任何兼容 OpenAI Chat Completions 协议的服务（硅基流动、OpenRouter、阿里云百炼、vLLM 等）"); },
    defaultBaseUrl: '',
    defaultModel: '',
    requiresApiKey: false,
    placeholderBaseUrl: 'https://api.example.com/v1',
    get placeholderModel() { return tr("输入模型名称"); },
    get placeholderKey() { return tr("如服务端需要请填写 API Key"); },
  },
};

export interface ResolvedAiConfig {
  enabled: boolean;
  configured: boolean;
  provider: AiProviderPreset;
  baseUrl: string;
  model: string;
  apiKey: string;
  requiresApiKey: boolean;
  isDeepSeek: boolean;
  isLocal: boolean;
  ready: boolean;
  displayName: string;
}

export function normalizeAiBaseUrl(raw?: string | null): string {
  const text = (raw || '').trim();
  if (!text) return '';
  try {
    const u = new URL(text);
    if (!/^https?:$/i.test(u.protocol) || u.username || u.password) return '';
    let path = u.pathname.replace(/\/+$/, '');
    path = path.replace(/\/chat\/completions$/i, '');
    path = path.replace(/\/models$/i, '');
    return `${u.origin}${path}`;
  } catch {
    return '';
  }
}

export function isLocalAiUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/\.$/, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function resolveAiConfig(settings?: Partial<Settings> | null): ResolvedAiConfig {
  const provider = aiProviderFor(settings);
  const preset = AI_PROVIDER_PRESETS[provider];
  const rawBaseUrl = settings?.aiBaseUrl?.trim() ? settings.aiBaseUrl : preset.defaultBaseUrl;
  const baseUrl = normalizeAiBaseUrl(rawBaseUrl);
  const model = (settings?.aiModel?.trim() || preset.defaultModel).trim();
  const apiKey = (settings?.deepseekApiKey || '').trim();
  const isLocal = baseUrl ? isLocalAiUrl(baseUrl) : provider === 'ollama';
  const requiresApiKey = preset.requiresApiKey;
  const isDeepSeek = provider === 'deepseek' || /^https:\/\/api\.deepseek\.com\b/i.test(baseUrl);
  const enabled = settings?.aiEnabled !== false;
  const configured = Boolean(baseUrl && model && (!requiresApiKey || apiKey));
  const displayName = `${preset.label}${model ? ' · ' + model : ''}`;
  return {
    enabled,
    provider,
    baseUrl,
    model,
    apiKey,
    requiresApiKey,
    isDeepSeek,
    isLocal,
    configured,
    ready: enabled && configured,
    displayName,
  };
}

export function isAiConfigured(settings?: Partial<Settings> | null): boolean {
  return resolveAiConfig(settings).ready;
}

export function aiConfigSignature(settings?: Partial<Settings> | null): string {
  const cfg = resolveAiConfig(settings);
  return JSON.stringify([cfg.provider, cfg.baseUrl, cfg.model, cfg.enabled, cfg.apiKey]);
}

export const aiDisabledMessage = () => tr("AI 总开关已关闭");
export class AiDisabledError extends Error {
  constructor() { super(aiDisabledMessage()); }
}
const pendingRequests = new Set<AbortController>();

export function cancelAiRequests() {
  for (const controller of pendingRequests) controller.abort(new AiDisabledError());
  pendingRequests.clear();
}

export class AiClientHttpError extends Error {
  constructor(public status: number) {
    super(
      status === 401 || status === 403
        ? tr("AI API Key 无效或未授权")
        : status === 402
          ? tr("AI 账户余额不足")
          : status === 404
            ? tr("AI 接口地址或模型不存在（404）")
            : status === 429
              ? tr("AI 请求过于频繁，请稍后重试")
              : tr("AI 接口返回 {0}", status),
    );
  }
}

export class AiRequestTimeout extends Error {
  constructor(readonly phase: 'headers' | 'body') {
    super(tr("AI 请求超时，请稍后重试"));
  }
}

export interface AiChatRequestOptions {
  feature: AiUsageFeature;
  systemPrompt: string;
  userContent: string | object;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  bodyTimeoutMs?: number;
  signal?: AbortSignal;
  recordUsage?: boolean;
}

export interface AiChatResponse {
  content: string;
  tokens: number;
  finishReason?: string;
  model: string;
}

export async function requestAiChat(
  config: ResolvedAiConfig,
  options: AiChatRequestOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<AiChatResponse> {
  if (!config.enabled) throw new AiDisabledError();
  if (!config.baseUrl) throw new Error(tr("请先配置有效的 AI 接口地址"));
  if (!config.model) throw new Error(tr("请先填写 AI 模型名称"));
  if (config.requiresApiKey && !config.apiKey) throw new Error(tr("请先配置 AI API Key"));

  const controller = new AbortController();
  pendingRequests.add(controller);
  const timeoutMs = options.timeoutMs ?? 28_000;
  let phase: 'headers' | 'body' = 'headers';
  const abort = () => controller.abort();
  let timeout = setTimeout(abort, timeoutMs);
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const body: Record<string, unknown> = {
    model: config.model,
    temperature: options.temperature ?? 0.2,
    messages: [
      { role: 'system', content: localizedPrompt(options.systemPrompt) },
      {
        role: 'user',
        content: typeof options.userContent === 'string'
          ? options.userContent
          : JSON.stringify(options.userContent),
      },
    ],
  };
  if (options.maxTokens !== undefined) body.max_tokens = options.maxTokens;
  if (options.jsonMode !== false) body.response_format = { type: 'json_object' };
  if (config.isDeepSeek) body.thinking = { type: 'disabled' };

  try {
    if (options.signal?.aborted) throw new DOMException(tr("已取消"), 'AbortError');
    const resp = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    controller.signal.throwIfAborted();
    if (!resp.ok) throw new AiClientHttpError(resp.status);
    phase = 'body';
    if (options.bodyTimeoutMs !== undefined) {
      clearTimeout(timeout);
      timeout = setTimeout(abort, options.bodyTimeoutMs);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ finish_reason?: string; message?: { content?: unknown } }>;
      usage?: { total_tokens?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown };
    };

    controller.signal.throwIfAborted();
    const totalRaw = data?.usage?.total_tokens;
    const sumRaw =
      (typeof data?.usage?.prompt_tokens === 'number' ? data.usage.prompt_tokens : 0) +
      (typeof data?.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : 0);
    const tokens =
      typeof totalRaw === 'number' && Number.isSafeInteger(totalRaw) && totalRaw >= 0
        ? totalRaw
        : Number.isSafeInteger(sumRaw) && sumRaw >= 0
          ? sumRaw
          : 0;

    if (options.recordUsage !== false) {
      void recordAiUsage(options.feature, tokens, 1).catch(() => {});
    }

    const choice = data?.choices?.[0];
    const finishReason = choice?.finish_reason;
    const content = choice?.message?.content;
    if (content != null && typeof content !== 'string') {
      throw new Error(tr("AI 返回格式无效，请重试"));
    }
    if (!content?.trim()) {
      throw new Error(tr("AI 未返回有效内容"));
    }

    return { content, tokens, finishReason, model: config.model };
  } catch (err) {
    if (controller.signal.reason instanceof AiDisabledError) throw controller.signal.reason;
    if (err instanceof SyntaxError) throw new Error(tr("AI 返回格式无效，请重试"));
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (options.signal?.aborted) throw err;
      throw new AiRequestTimeout(phase);
    }
    throw err;
  } finally {
    pendingRequests.delete(controller);
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function testAiConnection(
  input: Partial<Settings> & { apiKey?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string; models?: string[] }> {
  const cfg = resolveAiConfig({
    ...input,
    deepseekApiKey: input.apiKey !== undefined ? input.apiKey : input.deepseekApiKey,
  });

  if (!cfg.enabled) return { ok: false, error: aiDisabledMessage() };
  if (!cfg.baseUrl) {
    return { ok: false, error: tr("请输入有效的 HTTP/HTTPS 接口地址") };
  }
  if (!cfg.model) {
    return { ok: false, error: tr("请先填写模型名称") };
  }
  if (cfg.requiresApiKey && !cfg.apiKey) {
    return { ok: false, error: tr("请先输入 AI API Key") };
  }

  const controller = new AbortController();
  pendingRequests.add(controller);
  const timeout = setTimeout(() => controller.abort(), 12_000);
  const headers: Record<string, string> = {};
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

  try {
    const resp = await fetchImpl(`${cfg.baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    controller.signal.throwIfAborted();
    if (resp.ok) {
      let models: string[] | undefined;
      try {
        const json = (await resp.json()) as { data?: Array<{ id?: string }> };
        if (Array.isArray(json?.data)) {
          models = json.data
            .map((item) => (typeof item?.id === 'string' ? item.id.trim() : ''))
            .filter(Boolean)
            .slice(0, 30);
        }
      } catch {
        // Some compatible endpoints return empty or non-JSON on /models.
      }
      controller.signal.throwIfAborted();
      return { ok: true, models };
    }
    if (resp.status === 401 || resp.status === 403) return { ok: false, error: tr("API Key 无效或未授权") };
    if (resp.status === 402) return { ok: false, error: tr("账户余额不足") };
    if (resp.status === 404 && cfg.provider === 'ollama') {
      // Fallback for older Ollama servers that expose /api/tags instead of /v1/models
      const tagsUrl = cfg.baseUrl.replace(/\/v1$/i, '') + '/api/tags';
      const fallback = await fetchImpl(tagsUrl, { method: 'GET', signal: controller.signal });
      if (fallback.ok) {
        let models: string[] | undefined;
        try {
          const json = (await fallback.json()) as { models?: Array<{ name?: string }> };
          if (Array.isArray(json?.models)) {
            models = json.models
              .map((m) => (typeof m?.name === 'string' ? m.name.trim() : ''))
              .filter(Boolean)
              .slice(0, 30);
          }
        } catch {}
        controller.signal.throwIfAborted();
        return { ok: true, models };
      }
    }
    return { ok: false, error: tr("连接失败（HTTP {0}）", resp.status) };
  } catch (err) {
    if (controller.signal.reason instanceof AiDisabledError) return { ok: false, error: aiDisabledMessage() };
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: tr("连接超时，请检查网络或服务是否已启动") };
    }
    const msg = err instanceof Error ? err.message : tr("网络请求失败");
    if (cfg.isLocal) {
      return { ok: false, error: tr("无法连接本地服务，请确认 Ollama 或本地接口已启动并允许访问") };
    }
    return { ok: false, error: msg };
  } finally {
    pendingRequests.delete(controller);
    clearTimeout(timeout);
  }
}

export function parseJsonObject(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}
