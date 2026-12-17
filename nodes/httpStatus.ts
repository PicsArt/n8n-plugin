/** n8n NodeApiError exposes httpCode as a string. */
export function httpStatus(error: unknown): number | undefined {
 if (!error || typeof error !== 'object') return undefined;
 const value = error as { httpCode?: unknown; statusCode?: unknown; response?: { status?: unknown } };
 const status = value.httpCode ?? value.statusCode ?? value.response?.status;
 if (typeof status !== 'number' && typeof status !== 'string') return undefined;
 const parsed = Number(status);
 return Number.isInteger(parsed) && parsed >= 100 && parsed <= 599 ? parsed : undefined;
}
