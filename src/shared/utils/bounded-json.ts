/** Read the decoded HTTP body bytes without exceeding the caller's limit. */
export async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
    const reader = response.body?.getReader();
    if (!reader) throw new SyntaxError('Missing response body');
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        let chunk = await reader.read();
        while (!chunk.done) {
            total += chunk.value.byteLength;
            if (total > maxBytes) throw new RangeError('Response exceeds the byte limit');
            chunks.push(chunk.value);
            chunk = await reader.read();
        }
        return Buffer.concat(chunks, total);
    } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
}

/** Parse UTF-8 JSON for inspection while leaving the original bytes available to the caller. */
export function parseJsonBytes(bytes: Uint8Array): unknown {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/** Parse JSON after enforcing the decoded response-size limit. */
export async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
    return parseJsonBytes(await readBoundedBytes(response, maxBytes));
}
