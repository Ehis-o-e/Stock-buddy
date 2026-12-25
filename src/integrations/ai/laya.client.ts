import { throwAppError } from '@app-core/errors';
import { layaResponseSchema, type AiEnvironment, type LayaDecision } from './ai.schema';

type LayaConfig = Pick<AiEnvironment, 'LAYA_MODE' | 'LAYA_LOCAL_URL' | 'LAYA_REMOTE_URL' | 'LAYA_MODEL' | 'LAYA_API_KEY'>;

// Create an HTTP adapter for Laya's own typed-decision protocol, whether the server is nearby or remote.
export function createLayaClient(config: LayaConfig, fetchApi: typeof fetch = fetch) {
    // Send Laya's state/questions request and return its typed answers plus available server metadata.
    async function decide(request: LayaDecision, signal: AbortSignal) {
        const local = config.LAYA_MODE === 'local';
        const baseUrl = local ? config.LAYA_LOCAL_URL : config.LAYA_REMOTE_URL;
        if (!baseUrl) return throwAppError('Laya configuration is incomplete', 'AI_CONFIGURATION_INVALID');
        const url = new URL(baseUrl.replace(/\/+$/, '') + '/v1/systemone');
        const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
        if (config.LAYA_API_KEY) headers.Authorization = 'Bearer ' + config.LAYA_API_KEY;
        let response: Response;
        try {
            // The optional model field selects a configured checkpoint; when absent, Laya routes the request.
            response = await fetchApi(url, {
                method: 'POST', headers,
                body: JSON.stringify({ ...request, ...(config.LAYA_MODEL ? { model: config.LAYA_MODEL } : {}) }),
                signal, redirect: 'error'
            });
        } catch {
            // Keep network details private and identify timeout separately from other connection failures.
            if (signal.aborted) return throwAppError('Laya request timed out', 'AI_PROVIDER_TIMEOUT');
            return throwAppError('Laya provider is unavailable', 'AI_PROVIDER_UNAVAILABLE');
        }
        if (!response.ok) {
            await response.body?.cancel();
            // Translate status codes without returning the server's raw error body.
            if (response.status === 401 || response.status === 403) return throwAppError('Laya provider authentication failed', 'AI_PROVIDER_AUTHENTICATION');
            if (response.status === 429) return throwAppError('Laya provider rate limit or quota reached', 'AI_PROVIDER_RATE_LIMITED');
            if (response.status === 400 || response.status === 404 || response.status === 422) return throwAppError('Laya rejected the request', 'AI_PROVIDER_INVALID_REQUEST');
            if (response.status >= 500) return throwAppError('Laya provider is unavailable', 'AI_PROVIDER_UNAVAILABLE');
            return throwAppError('Laya provider request failed', 'AI_PROVIDER_FAILURE');
        }
        let payload: unknown;
        try { payload = await response.json(); } catch {
            return throwAppError('Laya returned an invalid response', 'AI_PROVIDER_INVALID_RESPONSE');
        }
        // Validate Laya's typed answer envelope and reject an empty answer set instead of inventing a result.
        const parsed = layaResponseSchema.safeParse(payload);
        if (!parsed.success || Object.keys(parsed.data.answers).length === 0) {
            return throwAppError('Laya returned an invalid or empty decision', 'AI_PROVIDER_INVALID_RESPONSE');
        }
        return parsed.data;
    }
    return { decide };
}
