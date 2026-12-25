import { z } from 'zod';

// Endpoints come from trusted server configuration and must use HTTP or HTTPS.
const endpoint = z.url().refine((value) => ['http:', 'https:'].includes(new URL(value).protocol));
const positiveInteger = z.coerce.number().int().positive();

// Shared settings keep provider limits consistent while each model remains independently configurable.
const providerBase = {
    enabled: z.string().default('false').transform((value) => value === 'true'),
    mode: z.enum(['local', 'remote']).default('local'),
    timeoutMs: positiveInteger.default(60_000),
    retries: z.coerce.number().int().min(0).max(3).default(1),
    maxConcurrent: positiveInteger.max(32).default(2)
};

// Validate required endpoint/model values only for enabled providers and their selected execution mode.
export const aiEnvironmentSchema = z.object({
    QWEN_ENABLED: providerBase.enabled,
    QWEN_MODE: providerBase.mode,
    QWEN_TIMEOUT_MS: providerBase.timeoutMs,
    QWEN_RETRIES: providerBase.retries,
    QWEN_MAX_CONCURRENT: providerBase.maxConcurrent,
    QWEN_LOCAL_URL: endpoint.optional(),
    QWEN_LOCAL_MODEL: z.string().trim().min(1).optional(),
    QWEN_REMOTE_URL: endpoint.optional(),
    QWEN_REMOTE_MODEL: z.string().trim().min(1).optional(),
    QWEN_API_KEY: z.string().optional(),
    LAYA_ENABLED: providerBase.enabled,
    LAYA_MODE: providerBase.mode,
    LAYA_TIMEOUT_MS: positiveInteger.default(30_000),
    LAYA_RETRIES: z.coerce.number().int().min(0).max(3).default(1),
    LAYA_MAX_CONCURRENT: positiveInteger.max(32).default(2),
    LAYA_LOCAL_URL: endpoint.optional(),
    LAYA_REMOTE_URL: endpoint.optional(),
    LAYA_MODEL: z.string().trim().min(1).optional(),
    LAYA_API_KEY: z.string().optional()
}).superRefine((config, context) => {
    if (config.QWEN_ENABLED) {
        const endpointValue = config.QWEN_MODE === 'local' ? config.QWEN_LOCAL_URL : config.QWEN_REMOTE_URL;
        const model = config.QWEN_MODE === 'local' ? config.QWEN_LOCAL_MODEL : config.QWEN_REMOTE_MODEL;
        if (!endpointValue) context.addIssue({ code: 'custom', path: [config.QWEN_MODE === 'local' ? 'QWEN_LOCAL_URL' : 'QWEN_REMOTE_URL'], message: 'Endpoint is required when Qwen is enabled' });
        if (!model) context.addIssue({ code: 'custom', path: [config.QWEN_MODE === 'local' ? 'QWEN_LOCAL_MODEL' : 'QWEN_REMOTE_MODEL'], message: 'Model identifier is required when Qwen is enabled' });
        if (config.QWEN_MODE === 'remote' && config.QWEN_API_KEY?.trim() === '') context.addIssue({ code: 'custom', path: ['QWEN_API_KEY'], message: 'API key cannot be empty' });
        if (config.QWEN_MODE === 'remote' && config.QWEN_REMOTE_URL?.endsWith('/v1/chat/completions') === false) {
            context.addIssue({ code: 'custom', path: ['QWEN_REMOTE_URL'], message: 'Remote URL must be the full chat completions endpoint' });
        }
    }
    if (config.LAYA_ENABLED) {
        const endpointValue = config.LAYA_MODE === 'local' ? config.LAYA_LOCAL_URL : config.LAYA_REMOTE_URL;
        if (!endpointValue) context.addIssue({ code: 'custom', path: [config.LAYA_MODE === 'local' ? 'LAYA_LOCAL_URL' : 'LAYA_REMOTE_URL'], message: 'Endpoint is required when Laya is enabled' });
        if (config.LAYA_API_KEY?.trim() === '') context.addIssue({ code: 'custom', path: ['LAYA_API_KEY'], message: 'API key cannot be empty' });
    }
});

export type AiEnvironment = z.infer<typeof aiEnvironmentSchema>;

// Qwen accepts a sequence of caller-owned chat messages and bounded generation parameters.
export const qwenMessageSchema = z.object({
    role: z.enum(['system', 'user', 'assistant']),
    content: z.string().min(1).max(256_000)
});

export const qwenGenerationSchema = z.object({
    messages: z.array(qwenMessageSchema).min(1).max(100),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().gt(0).lte(1).optional(),
    max_tokens: z.number().int().positive().max(32_768).optional()
});

export type QwenGeneration = z.infer<typeof qwenGenerationSchema>;

// These are Laya's documented typed question forms, not generic text-generation requests.
const questionSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('choice'), instructions: z.string().min(1).max(4_000), criteria: z.record(z.string(), z.string().min(1)).refine((criteria) => Object.keys(criteria).length >= 2 && Object.keys(criteria).length <= 100) }),
    z.object({ type: z.literal('score'), instructions: z.string().min(1).max(4_000), criteria: z.array(z.string().min(1)).min(2).max(20) }),
    z.object({ type: z.literal('noul'), instructions: z.string().min(1).max(4_000) })
]);

export const layaDecisionSchema = z.object({
    state: z.unknown().refine((value) => value !== undefined),
    questions: z.record(z.string().min(1), questionSchema).refine((value) => Object.keys(value).length > 0)
});

export type LayaDecision = z.infer<typeof layaDecisionSchema>;

// Keep the result type specific to Laya while allowing additional metadata from newer server versions.
export const layaAnswerSchema = z.object({
    choice: z.string().optional(),
    score: z.number().optional(),
    noul: z.number().min(0).max(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    answer_confidence: z.number().min(0).max(1).optional(),
    probabilities: z.record(z.string(), z.number()).optional()
}).passthrough().refine((answer) => answer.choice !== undefined || answer.score !== undefined || answer.noul !== undefined);

export const layaResponseSchema = z.object({
    answers: z.record(z.string(), layaAnswerSchema),
    usage: z.object({ input_tokens: z.number().int().nonnegative().optional(), output_tokens: z.number().int().nonnegative().optional() }).passthrough().optional(),
    routing: z.record(z.string(), z.unknown()).optional()
}).passthrough();

export type LayaResponse = z.infer<typeof layaResponseSchema>;
