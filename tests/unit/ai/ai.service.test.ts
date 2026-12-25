import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createAiService } from '../../../src/integrations/ai/ai.service';

const baseEnvironment = {
    QWEN_ENABLED: 'true', QWEN_MODE: 'local', QWEN_LOCAL_URL: 'http://localhost:11434', QWEN_LOCAL_MODEL: 'qwen3.5:4b',
    QWEN_TIMEOUT_MS: '1000', QWEN_RETRIES: '0', QWEN_MAX_CONCURRENT: '2'
};

describe('AI integration service', () => {
    beforeEach(() => vi.restoreAllMocks());

    it('generates Qwen text through Ollama and preserves available usage', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            message: { content: 'A concise answer.' }, prompt_eval_count: 5, eval_count: 4, total_duration: 100
        }));
        const ai = createAiService({ environment: baseEnvironment, fetchApi });
        await expect(ai.generateText({ messages: [{ role: 'user', content: 'Explain a bicycle.' }] })).resolves.toMatchObject({
            content: 'A concise answer.', usage: { inputTokens: 5, outputTokens: 4 }, durationNs: 100
        });
        expect(fetchApi.mock.calls[0][0]).toBeInstanceOf(URL);
        expect(String(fetchApi.mock.calls[0][0])).toBe('http://localhost:11434/api/chat');
    });

    it('uses remote chat completions without local Ollama configuration', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            choices: [{ message: { content: 'Remote answer.' } }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 }
        }));
        const ai = createAiService({ environment: {
            QWEN_ENABLED: 'true', QWEN_MODE: 'remote', QWEN_REMOTE_URL: 'https://provider.example/v1/chat/completions',
            QWEN_REMOTE_MODEL: 'provider-model', QWEN_API_KEY: 'secret-test-key'
        }, fetchApi });
        await expect(ai.generateText({ messages: [{ role: 'user', content: 'Say hello.' }] })).resolves.toMatchObject({
            content: 'Remote answer.', usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 }
        });
        const init = fetchApi.mock.calls[0][1];
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer secret-test-key' });
        expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'provider-model' });
    });

    it('asks for provider-native JSON schema output and validates the result with Zod', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            message: { content: '{"title":"Books","count":3}' }
        }));
        const ai = createAiService({ environment: baseEnvironment, fetchApi });
        const result = await ai.generateStructured({ messages: [{ role: 'user', content: 'Return an object.' }] },
            z.object({ title: z.string(), count: z.number().int() }));
        expect(result.result).toEqual({ title: 'Books', count: 3 });
        expect(JSON.parse(String(fetchApi.mock.calls[0][1]?.body))).toHaveProperty('format');
    });

    it('rejects structured content that does not match the caller schema', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ message: { content: '{"title":2}' } }));
        const ai = createAiService({ environment: baseEnvironment, fetchApi });
        await expect(ai.generateStructured({ messages: [{ role: 'user', content: 'Return an object.' }] },
            z.object({ title: z.string() }))).rejects.toMatchObject({ errorCode: 'AI_RESPONSE_VALIDATION_FAILED' });
    });

    it('calls Laya independently and preserves its decision and metadata', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            answers: { kind: { choice: 'one', confidence: 0.8, probabilities: { one: 0.8, two: 0.2 } } },
            usage: { input_tokens: 12, output_tokens: 0 }, routing: { model: 'english' }
        }));
        const ai = createAiService({ environment: {
            LAYA_ENABLED: 'true', LAYA_MODE: 'remote', LAYA_REMOTE_URL: 'https://laya.example', LAYA_API_KEY: 'laya-secret'
        }, fetchApi });
        await expect(ai.decide({
            state: { text: 'Example state' },
            questions: { kind: { type: 'choice', instructions: 'Choose one.', criteria: { one: 'First', two: 'Second' } } }
        })).resolves.toMatchObject({ answers: { kind: { choice: 'one', confidence: 0.8 } }, usage: { input_tokens: 12 } });
        expect(String(fetchApi.mock.calls[0][0])).toBe('https://laya.example/v1/systemone');
        expect(fetchApi.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer laya-secret' });
    });

    it('supports a local Laya endpoint, selected checkpoint, and typed score and noul answers', async () => {
        const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
            answers: { level: { score: 1.4, probabilities: { low: 0.2, high: 0.8 } }, present: { noul: 0.91 } },
            routing: { model: 'english' }
        }));
        const ai = createAiService({ environment: {
            LAYA_ENABLED: 'true', LAYA_MODE: 'local', LAYA_LOCAL_URL: 'http://localhost:8000', LAYA_MODEL: 'english'
        }, fetchApi });
        const result = await ai.decide({
            state: { item: 'Example' },
            questions: {
                level: { type: 'score', instructions: 'Rate this.', criteria: ['low', 'high'] },
                present: { type: 'noul', instructions: 'Is this present?' }
            }
        });
        expect(result.answers).toMatchObject({ level: { score: 1.4 }, present: { noul: 0.91 } });
        expect(JSON.parse(String(fetchApi.mock.calls[0][1]?.body))).toMatchObject({ model: 'english' });
    });

    it('rejects disabled providers and missing enabled-mode configuration', async () => {
        const disabled = createAiService({ environment: {} });
        await expect(disabled.generateText({ messages: [{ role: 'user', content: 'Hi.' }] })).rejects.toMatchObject({ errorCode: 'AI_PROVIDER_DISABLED' });
        expect(() => createAiService({ environment: { QWEN_ENABLED: 'true', QWEN_MODE: 'local' } })).toThrow(/configuration is invalid/i);
        expect(() => createAiService({ environment: { LAYA_ENABLED: 'true', LAYA_MODE: 'remote' } })).toThrow(/configuration is invalid/i);
    });

    it('does not retry authentication errors and retries transient provider errors within the configured limit', async () => {
        const authFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
        const authAi = createAiService({ environment: { ...baseEnvironment, QWEN_RETRIES: '2' }, fetchApi: authFetch });
        await expect(authAi.generateText({ messages: [{ role: 'user', content: 'Hi.' }] })).rejects.toMatchObject({ errorCode: 'AI_PROVIDER_AUTHENTICATION' });
        expect(authFetch).toHaveBeenCalledTimes(1);

        const retryFetch = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(new Response(null, { status: 503 }))
            .mockResolvedValueOnce(Response.json({ message: { content: 'Recovered.' } }));
        const retryAi = createAiService({ environment: { ...baseEnvironment, QWEN_RETRIES: '1' }, fetchApi: retryFetch });
        await expect(retryAi.generateText({ messages: [{ role: 'user', content: 'Hi.' }] })).resolves.toMatchObject({ content: 'Recovered.' });
        expect(retryFetch).toHaveBeenCalledTimes(2);
    });

    it('rejects malformed and empty provider responses', async () => {
        const fetchApi = vi.fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({ message: { content: '' } }))
            .mockResolvedValueOnce(Response.json({ wrong: true }));
        const ai = createAiService({ environment: baseEnvironment, fetchApi });
        const request = { messages: [{ role: 'user' as const, content: 'Hi.' }] };
        await expect(ai.generateText(request)).rejects.toMatchObject({ errorCode: 'AI_PROVIDER_EMPTY_RESPONSE' });
        await expect(ai.generateText(request)).rejects.toMatchObject({ errorCode: 'AI_PROVIDER_INVALID_RESPONSE' });
    });

    it('maps request timeouts and does not retry a caller cancellation', async () => {
        const timeoutFetch = vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }));
        const ai = createAiService({ environment: { ...baseEnvironment, QWEN_TIMEOUT_MS: '1', QWEN_RETRIES: '2' }, fetchApi: timeoutFetch });
        await expect(ai.generateText({ messages: [{ role: 'user', content: 'Wait.' }] })).rejects.toMatchObject({ errorCode: 'AI_PROVIDER_TIMEOUT' });
        expect(timeoutFetch).toHaveBeenCalledTimes(3);

        const cancellationFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('cancelled'));
        const cancellationAi = createAiService({ environment: baseEnvironment, fetchApi: cancellationFetch });
        const controller = new AbortController();
        controller.abort();
        await expect(cancellationAi.generateText({ messages: [{ role: 'user', content: 'Stop.' }] }, controller.signal))
            .rejects.toMatchObject({ errorCode: 'AI_PROVIDER_TIMEOUT' });
        expect(cancellationFetch).toHaveBeenCalledTimes(1);
    });

    it('rejects oversized inputs and malformed Laya decisions before calling providers', async () => {
        const fetchApi = vi.fn<typeof fetch>();
        const ai = createAiService({ environment: { ...baseEnvironment, LAYA_ENABLED: 'true', LAYA_LOCAL_URL: 'http://localhost:8000' }, fetchApi });
        await expect(ai.generateText({ messages: [
            { role: 'user', content: 'x'.repeat(90_000) },
            { role: 'user', content: 'x'.repeat(90_000) },
            { role: 'user', content: 'x'.repeat(90_000) }
        ] }))
            .rejects.toMatchObject({ errorCode: 'PAYLOAD_TOO_LARGE' });
        await expect(ai.decide({
            state: { text: 'state' },
            questions: { invalid: { type: 'choice', instructions: 'Choose.', criteria: { only: 'One option' } } }
        })).rejects.toMatchObject({ errorCode: 'VALIDATION_ERROR' });
        expect(fetchApi).not.toHaveBeenCalled();
    });
});
