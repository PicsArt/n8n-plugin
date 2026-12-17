/** Retry only transport failures on idempotent result GETs, never submissions. */
export function isTransientResultTransportError(error: unknown): boolean {
	const codes = new Set(['ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);
	const pending: unknown[] = [error];
	const seen = new Set<unknown>();
	for (let i = 0; i < pending.length && i < 8; i++) {
		const value = pending[i];
		if (!value || typeof value !== 'object' || seen.has(value)) continue;
		seen.add(value);
		const entry = value as Record<string, unknown>;
		if ([entry.code, entry.httpCode].some((code) => typeof code === 'string' && codes.has(code)))
			return true;
		pending.push(entry.cause, entry.reason);
	}
	return false;
}
