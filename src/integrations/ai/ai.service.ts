import { appLogger } from '@app-core/logger';
import { throwAppError, isAppError } from '@app-core/errors';
import { z } from 'zod';
import { aiEnvironmentSchema, layaDecisionSchema, qwenGenerationSchema, type AiEnvironment, type LayaDecision, type QwenGeneration } from './ai.schema';
import { createLayaClient } from './laya.client';
import { createQwenClient } from './qwen.client';

type AiServiceOptions = { environment?: NodeJS.ProcessEnv; fetchApi?: typeof fetch };
type Provider = 'qwen' | 'laya';
const maxRequestBytes = 256_000;
// Shared counters keep separate consumers from exceeding the configured provider limits.
const activeCalls: Record<Provider, number> = { qwen: 0, laya: 0 };

// Reject requests that are too large or cannot be represented as JSON before sending them out.
function validateRequestSize(value: unknown) {
    try {
        if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxRequestBytes) {
            return throwAppError('AI request exceeds the size limit', 'PAYLOAD_TOO_LARGE');
        }
    } catch (error) {
        if (isAppError(error)) throw error;
        return throwAppError('AI request is not JSON serializable', 'VALIDATION_ERROR');
    }
}

// Build the internal AI interface from validated environment settings; no provider is contacted here.
export function createAiService(options: AiServiceOptions = {}) {
    const raw = options.environment ?? process.env;
    const config = aiEnvironmentSchema.safeParse({
        QWEN_ENABLED: raw.QWEN_ENABLED, QWEN_MODE: raw.QWEN_MODE, QWEN_TIMEOUT_MS: raw.QWEN_TIMEOUT_MS,
        QWEN_RETRIES: raw.QWEN_RETRIES, QWEN_MAX_CONCURRENT: raw.QWEN_MAX_CONCURRENT,
        QWEN_LOCAL_URL: raw.QWEN_LOCAL_URL, QWEN_LOCAL_MODEL: raw.QWEN_LOCAL_MODEL,
        QWEN_REMOTE_URL: raw.QWEN_REMOTE_URL, QWEN_REMOTE_MODEL: raw.QWEN_REMOTE_MODEL, QWEN_API_KEY: raw.QWEN_API_KEY,
        LAYA_ENABLED: raw.LAYA_ENABLED, LAYA_MODE: raw.LAYA_MODE, LAYA_TIMEOUT_MS: raw.LAYA_TIMEOUT_MS,
        LAYA_RETRIES: raw.LAYA_RETRIES, LAYA_MAX_CONCURRENT: raw.LAYA_MAX_CONCURRENT,
        LAYA_LOCAL_URL: raw.LAYA_LOCAL_URL, LAYA_REMOTE_URL: raw.LAYA_REMOTE_URL, LAYA_MODEL: raw.LAYA_MODEL,
        LAYA_API_KEY: raw.LAYA_API_KEY
    });
    if (!config.success) throwAppError('AI configuration is invalid', 'AI_CONFIGURATION_INVALID');
    const settings: AiEnvironment = config.data;
    const fetchApi = options.fetchApi ?? fetch;
    const qwen = settings.QWEN_ENABLED ? createQwenClient(settings, fetchApi) : undefined;
    const laya = settings.LAYA_ENABLED ? createLayaClient(settings, fetchApi) : undefined;

    // Apply shared enablement, concurrency, timeout, retry, and telemetry rules around one provider call.
    async function run<T>(provider: Provider, operation: string, invoke: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
        const enabled = provider === 'qwen' ? settings.QWEN_ENABLED : settings.LAYA_ENABLED;
        if (!enabled) return throwAppError(`${provider} is disabled`, 'AI_PROVIDER_DISABLED');
        const limit = provider === 'qwen' ? settings.QWEN_MAX_CONCURRENT : settings.LAYA_MAX_CONCURRENT;
        if (activeCalls[provider] >= limit) return throwAppError(`${provider} concurrency limit reached`, 'AI_PROVIDER_BUSY');
        // Reserve a slot before awaiting so concurrent requests cannot all pass the same check.
        activeCalls[provider]++;
        const timeout = provider === 'qwen' ? settings.QWEN_TIMEOUT_MS : settings.LAYA_TIMEOUT_MS;
        const retries = provider === 'qwen' ? settings.QWEN_RETRIES : settings.LAYA_RETRIES;
        const mode = provider === 'qwen' ? settings.QWEN_MODE : settings.LAYA_MODE;
        const model = provider === 'qwen'
            ? (mode === 'local' ? settings.QWEN_LOCAL_MODEL : settings.QWEN_REMOTE_MODEL)
            : settings.LAYA_MODEL ?? 'laya-router';
        const started = Date.now();
        let attempts = 0;
        try {
            while (true) {
                attempts++;
                // The call ends at the earlier of the provider deadline or caller cancellation.
                const deadline = AbortSignal.timeout(timeout);
                const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
                try {
                    const result = await invoke(requestSignal);
                    const usage = result && typeof result === 'object' && 'usage' in result ? result.usage : undefined;
                    // Log only operational metadata; caller messages and model output stay out of logs.
                    appLogger.info({ provider, model, operation, mode, durationMs: Date.now() - started, outcome: 'success', attempts, usage }, 'AI');
                    return result;
                } catch (error) {
                    const code = isAppError(error) ? error.errorCode : 'AI_PROVIDER_FAILURE';
                    // Retry only transient provider failures, and never after the caller has cancelled.
                    const retryable = !signal?.aborted && ['AI_PROVIDER_TIMEOUT', 'AI_PROVIDER_UNAVAILABLE', 'AI_PROVIDER_RATE_LIMITED'].includes(code);
                    if (!retryable || attempts > retries) {
                        appLogger.warn({ provider, model, operation, mode, durationMs: Date.now() - started, outcome: 'failure', attempts, errorCode: code }, 'AI');
                        throw error;
                    }
                }
            }
        } finally {
            // Release the slot for success, failure, or exhausted retries.
            activeCalls[provider]--;
        }
    }

    return {
        // Generate ordinary text with Qwen using only messages supplied by the calling module.
        async generateText(request: QwenGeneration, signal?: AbortSignal) {
            if (!qwen) return throwAppError('Qwen is disabled', 'AI_PROVIDER_DISABLED');
            const parsed = qwenGenerationSchema.safeParse(request);
            if (!parsed.success) return throwAppError('Invalid Qwen generation request', 'VALIDATION_ERROR');
            validateRequestSize(parsed.data);
            return run('qwen', 'text', (requestSignal) => qwen.generate(parsed.data, requestSignal), signal);
        },
        // Ask Qwen for JSON, then accept it only if it parses and matches the caller's Zod schema.
        async generateStructured<T>(request: QwenGeneration, schema: z.ZodType<T>, signal?: AbortSignal) {
            if (!qwen) return throwAppError('Qwen is disabled', 'AI_PROVIDER_DISABLED');
            const parsed = qwenGenerationSchema.safeParse(request);
            if (!parsed.success) return throwAppError('Invalid Qwen generation request', 'VALIDATION_ERROR');
            validateRequestSize(parsed.data);
            const generated = await run('qwen', 'structured', (requestSignal) => qwen.generate(parsed.data, requestSignal, schema), signal);
            let value: unknown;
            // JSON parsing and schema validation are separate checks; either can reject the output.
            try { value = JSON.parse(generated.content); } catch {
                return throwAppError('Qwen returned malformed structured content', 'AI_PROVIDER_INVALID_RESPONSE');
            }
            const validated = schema.safeParse(value);
            if (!validated.success) return throwAppError('Qwen response did not match the requested schema', 'AI_RESPONSE_VALIDATION_FAILED');
            return { ...generated, result: validated.data };
        },
        // Submit a typed decision to Laya without converting it into a chat-generation request.
        async decide(request: LayaDecision, signal?: AbortSignal) {
            if (!laya) return throwAppError('Laya is disabled', 'AI_PROVIDER_DISABLED');
            const parsed = layaDecisionSchema.safeParse(request);
            if (!parsed.success) return throwAppError('Invalid Laya decision request', 'VALIDATION_ERROR');
            validateRequestSize(parsed.data);
            return run('laya', 'decision', (requestSignal) => laya.decide(parsed.data, requestSignal), signal);
        }
    };
}
