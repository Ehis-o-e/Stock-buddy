import { throwAppError } from '@app-core/errors';
import { z } from 'zod';
import { type AiEnvironment, type QwenGeneration } from './ai.schema';

const ollamaResponse = z.object({
    message: z.object({ content: z.string() }),
    prompt_eval_count: z.number().optional(),
    eval_count: z.number().optional(),
    total_duration: z.number().optional()
});
const compatibleResponse = z.object({
    choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
    usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional(), total_tokens: z.number().optional() }).optional()
});

type QwenConfig = Pick<AiEnvironment, 'QWEN_MODE' | 'QWEN_LOCAL_URL' | 'QWEN_LOCAL_MODEL' | 'QWEN_REMOTE_URL' | 'QWEN_REMOTE_MODEL' | 'QWEN_API_KEY'>;

// This is the stable result shape callers receive after either Qwen wire format is parsed.
export type QwenResult = {
    content: string;
    usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
    durationNs?: number;
};

// Convert the caller's Zod schema to provider JSON Schema, rejecting schemas Zod cannot express that way.
function toJsonSchema(schema?: z.ZodType) {
    try {
        return schema ? z.toJSONSchema(schema) : undefined;
    } catch {
        return throwAppError('The requested response schema cannot be sent to the Qwen provider', 'AI_PROVIDER_UNSUPPORTED_OPERATION');
    }
}

// Create the provider adapter; local and remote modes share response handling but use different request formats.
export function createQwenClient(config: QwenConfig, fetchApi: typeof fetch = fetch) {
    // Send one generation request to Ollama or a configured compatible Chat Completions endpoint.
    async function generate(request: QwenGeneration, signal: AbortSignal, schema?: z.ZodType) {
        const local = config.QWEN_MODE === 'local';
        const url = local ? new URL('/api/chat', config.QWEN_LOCAL_URL) : config.QWEN_REMOTE_URL;
        const model = local ? config.QWEN_LOCAL_MODEL : config.QWEN_REMOTE_MODEL;
        if (!url || !model) return throwAppError('Qwen configuration is incomplete', 'AI_CONFIGURATION_INVALID');
        const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (config.QWEN_API_KEY) headers.Authorization = 'Bearer ' + config.QWEN_API_KEY;
        const schemaJson = toJsonSchema(schema);
        // Ollama uses `format` and `num_predict`; compatible remote APIs use `response_format` and `max_tokens`.
        const body = local
            ? { model, messages: request.messages, stream: false, options: { temperature: request.temperature, top_p: request.top_p, num_predict: request.max_tokens }, ...(schemaJson ? { format: schemaJson } : {}) }
            : { model, messages: request.messages, temperature: request.temperature, top_p: request.top_p, max_tokens: request.max_tokens, ...(schemaJson ? { response_format: { type: 'json_schema', json_schema: { name: 'response', schema: schemaJson } } } : {}) };
        let response: Response;
        try {
            response = await fetchApi(url, { method: 'POST', headers, body: JSON.stringify(body), signal, redirect: 'error' });
        } catch {
            // Do not expose transport exception details or credentials to consumers.
            if (signal.aborted) return throwAppError('Qwen request timed out', 'AI_PROVIDER_TIMEOUT');
            return throwAppError('Qwen provider is unavailable', 'AI_PROVIDER_UNAVAILABLE');
        }
        if (!response.ok) {
            await response.body?.cancel();
            // Convert common provider statuses into safe application errors without returning provider bodies.
            if (response.status === 401 || response.status === 403) return throwAppError('Qwen provider authentication failed', 'AI_PROVIDER_AUTHENTICATION');
            if (response.status === 429) return throwAppError('Qwen provider rate limit or quota reached', 'AI_PROVIDER_RATE_LIMITED');
            if (response.status === 400 || response.status === 404 || response.status === 422) return throwAppError('Qwen rejected the request', 'AI_PROVIDER_INVALID_REQUEST');
            if (response.status >= 500) return throwAppError('Qwen provider is unavailable', 'AI_PROVIDER_UNAVAILABLE');
            return throwAppError('Qwen provider request failed', 'AI_PROVIDER_FAILURE');
        }
        let payload: unknown;
        try { payload = await response.json(); } catch {
            return throwAppError('Qwen returned an invalid response', 'AI_PROVIDER_INVALID_RESPONSE');
        }
        // Keep the two incompatible response parsers separate so each provider format is checked accurately.
        if (local) return {
            ...readOllamaResponse(payload)
        } satisfies QwenResult;
        return readCompatibleResponse(payload);
    }

    return { generate };
}

// Parse Ollama's message and usage fields; leave metadata absent when Ollama does not return it.
function readOllamaResponse(payload: unknown): QwenResult {
    const parsed = ollamaResponse.safeParse(payload);
    if (!parsed.success) return throwAppError('Qwen returned an invalid response', 'AI_PROVIDER_INVALID_RESPONSE');
    if (!parsed.data.message.content.trim()) return throwAppError('Qwen returned an empty response', 'AI_PROVIDER_EMPTY_RESPONSE');
    return {
        content: parsed.data.message.content,
        usage: { inputTokens: parsed.data.prompt_eval_count, outputTokens: parsed.data.eval_count },
        durationNs: parsed.data.total_duration
    };
}

// Parse the OpenAI-compatible completion envelope and normalize its token usage when supplied.
function readCompatibleResponse(payload: unknown): QwenResult {
    const parsed = compatibleResponse.safeParse(payload);
    if (!parsed.success) return throwAppError('Qwen returned an invalid response', 'AI_PROVIDER_INVALID_RESPONSE');
    const content = parsed.data.choices[0].message.content;
    if (!content.trim()) return throwAppError('Qwen returned an empty response', 'AI_PROVIDER_EMPTY_RESPONSE');
    return {
        content,
        usage: parsed.data.usage ? {
            inputTokens: parsed.data.usage.prompt_tokens,
            outputTokens: parsed.data.usage.completion_tokens,
            totalTokens: parsed.data.usage.total_tokens
        } : undefined
    };
}
