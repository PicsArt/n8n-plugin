import { httpStatus } from '../../httpStatus';
import { waitBeforeGenerationPoll } from './pollDelay';
import { picsartCredentialType } from '../../authentication';
import type { IExecuteFunctions } from 'n8n-workflow';
import { NodeApiError, NodeOperationError, type JsonObject } from 'n8n-workflow';

export const maxVideoPollAttempts = 600;

/** GET https://genai-api.picsart.io/v1/video/{inference_id} */
export function videoInferenceUrl(inferenceId: string): string {
	return `https://genai-api.picsart.io/v1/video/${encodeURIComponent(inferenceId)}`;
}

/**
 * Poll until a downloadable video URL is available (same pattern as text2image status polling).
 */
export async function pollUntilVideoReady(
	context: IExecuteFunctions,
	inferenceId: string,
	itemIndex: number,
): Promise<{ videoUrl: string; result: any }> {
	let result: any;
	let pollAttempts = 0;
	let videoUrl: string | null = null;

	while (pollAttempts < maxVideoPollAttempts) {
		await waitBeforeGenerationPoll(pollAttempts);
		try {
			result = await context.helpers.httpRequestWithAuthentication.call(context, picsartCredentialType(context), {
				method: 'GET',
				url: videoInferenceUrl(inferenceId),
				headers: { Accept: 'application/json' },
			});
			if (result.status === 'completed' || result.status === 'success') {
				if (Array.isArray(result.data) && result.data.length > 0) {
					const u = result.data.map((item: any) => item?.url).find((url: string) => url);
					if (u) {
						videoUrl = u;
						break;
					}
				} else if (result.data?.url) {
					videoUrl = result.data.url;
					break;
				} else if (result.url) {
					videoUrl = result.url;
					break;
				}
			}

			if (result.status === 'failed' || result.status === 'error') {
				throw new NodeOperationError(
					context.getNode(),
					`Video generation failed: ${result.message || result.error || result.data?.message || 'Unknown error'}`,
					{ itemIndex },
				);
			}

			pollAttempts++;
		} catch (error: any) {
			if (httpStatus(error) === 404) {
				pollAttempts++;
				continue;
			}
			if (error instanceof Error) {
				error.message += ` Accepted inference ID: ${inferenceId}. Retrieve this existing task; do not resubmit automatically.`;
			}
			if (error instanceof NodeOperationError) {
				throw new NodeOperationError(context.getNode(), error, { itemIndex });
			}
			throw new NodeApiError(context.getNode(), error as JsonObject, { itemIndex, message: error.message });
		}
	}

	if (!videoUrl) {
		throw new NodeOperationError(
			context.getNode(),
			`Video generation timed out after ${maxVideoPollAttempts} polling attempts. Inference ID: ${inferenceId}. Last response: ${JSON.stringify(result)}. The video may still be processing — retrieve this existing task later; do not resubmit generation automatically.`,
			{ itemIndex },
		);
	}

	return { videoUrl, result };
}
