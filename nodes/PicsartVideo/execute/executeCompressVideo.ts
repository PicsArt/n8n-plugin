import { numericInput, optionalNumericInput } from '../../numericInput';
import { httpStatus } from '../../httpStatus';
import { submissionResult } from './submissionResult';
import { NodeApiError, type JsonObject } from 'n8n-workflow';
import { videoOutputMetadata } from './outputMetadata';
import { picsartCredentialType } from '../../authentication';
import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { handleApiError } from './errorHandler';
import type { VideoApiResult, HttpError } from './types';

const EDIT_API_URL = 'https://video-api.picsart.io/v1/edit';
const VIDEO_RESULT_URL = 'https://video-api.picsart.io/v1/video';
import { maxPollAttempts, waitBeforeVideoPoll } from './polling';

export async function executeCompressVideo(
	context: IExecuteFunctions,
	itemIndex: number,
	returnData: INodeExecutionData[],
): Promise<void> {
	const videoUrl = context.getNodeParameter('videoUrl', itemIndex) as string;
	const max_size_mb = numericInput(context.getNodeParameter('max_size_mb', itemIndex));

	if (!Number.isInteger(max_size_mb) || max_size_mb < 1) {
		throw new NodeOperationError(context.getNode(), 'Maximum size must be a positive whole number of megabytes', { itemIndex });
	}

	const mode = context.getNodeParameter('mode', itemIndex, 'simple') as string;
	let codec: string;
	let format: string;
	let audioCodec: string;
	let bitrate: number | null;
	let colorSpace: string;
	if (mode === 'advanced') {
		codec = context.getNodeParameter('codec', itemIndex, 'default') as string;
		format = context.getNodeParameter('format', itemIndex, 'MP4') as string;
		audioCodec = context.getNodeParameter('audioCodec', itemIndex, 'default') as string;
		bitrate = (optionalNumericInput(context.getNodeParameter('bitrate', itemIndex, null)) ?? null);
		colorSpace = context.getNodeParameter('colorSpace', itemIndex, 'SRGB') as string;
	} else {
		codec = 'default';
		format = 'MP4';
		audioCodec = 'default';
		bitrate = null;
		colorSpace = 'SRGB';
	}

	if (!videoUrl || videoUrl.trim().length === 0) {
		throw new NodeOperationError(
			context.getNode(),
			'Video URL is required',
			{ itemIndex },
		);
	}

	if (videoUrl.length > 2083) {
		throw new NodeOperationError(
			context.getNode(),
			'Video URL must be at most 2083 characters',
			{ itemIndex },
		);
	}

	let transactionId: string | null = null;
	try {
		const exportParams: Record<string, string | number> = {
			max_size_mb,
			codec,
			format,
			audio_codec: audioCodec,
			color_space: colorSpace,
		};
		if (bitrate != null && bitrate >= 1 && bitrate <= 10000) {
			exportParams.bitrate = bitrate;
		}

		const body: Record<string, unknown> = {
			video_url: videoUrl,
			export: exportParams,
		};

		const submitted = await context.helpers.httpRequestWithAuthentication.call(
			context,
			picsartCredentialType(context),
			{
				method: 'POST',
				url: EDIT_API_URL,
				headers: {
					'Content-Type': 'application/json',
					Accept: 'application/json',
				},
				body,
			},
		);
		transactionId = submitted.transaction_id ?? submitted.inference_id ?? submitted.id ?? submitted.job_id ?? null;
		const response = submissionResult(submitted);

		transactionId =
			response.transaction_id ?? response.inference_id ?? response.id ?? response.job_id ?? null;

		if (!transactionId) {
			const resultUrl = response.data?.url ?? response.url ?? response.result?.url;
			if (resultUrl) {
				const videoBuffer = await context.helpers.httpRequest({
					method: 'GET',
					url: resultUrl,
					encoding: 'arraybuffer',
				});
				returnData.push({
					binary: {
						data: await context.helpers.prepareBinaryData(
							videoBuffer,
							videoOutputMetadata('edited-video', format).fileName,
							videoOutputMetadata('edited-video', format).mimeType,
						),
					},
					json: { api_response: { ...response }, videoUrl: resultUrl, video_url: videoUrl, max_size_mb, export: exportParams },
				});
				return;
			}
			throw new NodeOperationError(
				context.getNode(),
				`Unexpected API response: no transaction_id or result URL. Response: ${JSON.stringify(response)}`,
				{ itemIndex },
			);
		}

		let pollAttempts = 0;
		let result: VideoApiResult = response as VideoApiResult;

		while (pollAttempts < maxPollAttempts) {
			await waitBeforeVideoPoll(pollAttempts);
			try {
				result = await context.helpers.httpRequestWithAuthentication.call(
					context,
					picsartCredentialType(context),
					{
						method: 'GET',
						url: `${VIDEO_RESULT_URL}/${transactionId}`,
						headers: { Accept: 'application/json' },
					},
				);
			} catch (err: unknown) {
				const httpErr = err as HttpError;
				if (httpStatus(httpErr) === 404) {
					pollAttempts++;
					continue;
				}
				throw new NodeApiError(context.getNode(), err as JsonObject, { itemIndex });
			}

			if (result.status === 'success' && result.data?.url) {
				const resultVideoUrl = result.data.url;
				const videoBuffer = await context.helpers.httpRequest({
					method: 'GET',
					url: resultVideoUrl,
					encoding: 'arraybuffer',
				});
				returnData.push({
					binary: {
						data: await context.helpers.prepareBinaryData(
							videoBuffer,
							videoOutputMetadata('edited-video', format).fileName,
							videoOutputMetadata('edited-video', format).mimeType,
						),
					},
					json: {
						api_response: { ...result },
						videoUrl: resultVideoUrl,
						video_url: videoUrl,
						max_size_mb,
						transactionId,
						export: exportParams,
					},
				});
				return;
			}

			if (result.status === 'error' || result.status === 'failed') {
				throw new NodeOperationError(
					context.getNode(),
					`Edit failed: ${result.message || result.error || result.data?.message || 'Unknown error'}`,
					{ itemIndex },
				);
			}

			pollAttempts++;
		}

		throw new NodeOperationError(
			context.getNode(),
			`Edit timed out after ${maxPollAttempts} polling attempts. Transaction ID: ${transactionId}.`,
			{ itemIndex },
		);
	} catch (error: unknown) {
		handleApiError(context, error, itemIndex, transactionId);
	}
}
