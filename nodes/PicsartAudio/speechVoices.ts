import type { IHttpRequestOptions } from 'n8n-workflow';
type Voice = { id: string; name: string; tags?: string[] };
type Envelope = {
	status?: string;
	response?: { status?: string; result?: { items?: Voice[]; nextCursor?: string | null } };
};
type Choice = { value: string; label: string };

export const speechCatalogs: Record<string, { workflow: string; params: Record<string, string> }> =
	{
		'seed-tts-3.0': {
			workflow: 'bytedance/v1/catalog/voices',
			params: { modelId: 'seed-tts-3.0' },
		},
		'qwen-audio-3.1-tts-flash': { workflow: 'qwen/v1/catalog/voices', params: {} },
	};
export async function speechVoices(
	request: (options: IHttpRequestOptions) => Promise<Envelope>,
	model: string,
): Promise<Choice[]> {
	const catalog = Object.prototype.hasOwnProperty.call(speechCatalogs, model) ? speechCatalogs[model] : undefined;
	if (!catalog) throw new Error('No voice catalog for this speech model.');
	const seen = new Set<string>(),
		voices = new Map<string, Choice>();
	let cursor: string | null | undefined;
	for (let page = 0; page < 20; page++) {
		const envelope = await request({
			url: 'https://api.picsart.com/workflows/' + catalog.workflow + '/execute',
			method: 'POST',
			headers: { platform: 'api', 'X-Touchpoint': 'sdk', 'Content-Type': 'application/json' },
			body: { params: { ...catalog.params, limit: 100, ...(cursor ? { cursor } : {}) } },
		});
		const result = envelope?.response?.result;
		if (
			envelope?.status !== 'success' ||
			envelope.response?.status !== 'COMPLETED' ||
			!Array.isArray(result?.items)
		)
			throw new Error('Voice catalog did not return a completed list.');
		for (const voice of result.items) {
			if (
				typeof voice.id !== 'string' ||
				!voice.id.trim() ||
				typeof voice.name !== 'string' ||
				!voice.name.trim()
			)
				throw new Error('Voice catalog returned an invalid voice.');
			if (!voices.has(voice.id))
				voices.set(voice.id, {
					value: voice.id,
					label:
						voice.name +
						(Array.isArray(voice.tags) && voice.tags.length
							? ' (' + voice.tags.filter((t) => typeof t === 'string').join(', ') + ')'
							: ''),
				});
		}
		cursor = result.nextCursor;
		if (cursor == null || cursor === '')
			return [...voices.values()].sort((a, b) => a.label.localeCompare(b.label));
		if (typeof cursor !== 'string' || seen.has(cursor))
			throw new Error('Voice catalog pagination did not advance.');
		seen.add(cursor);
	}
	throw new Error('Voice catalog exceeded the page limit; list is incomplete.');
}
