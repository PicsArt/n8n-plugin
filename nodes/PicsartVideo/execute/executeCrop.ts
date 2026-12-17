import { numericInput } from '../../numericInput';
import { httpStatus } from '../../httpStatus';
import { submissionResult } from './submissionResult';
import { NodeApiError, type JsonObject } from 'n8n-workflow';
import { videoOutputMetadata } from './outputMetadata';
import { picsartCredentialType } from '../../authentication';
import type { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { handleApiError } from './errorHandler';
import type { VideoApiResult, HttpError } from './types';

const CROP_API_URL = 'https://video-api.picsart.io/v1/crop';
const VIDEO_RESULT_URL = 'https://video-api.picsart.io/v1/video';
import { maxPollAttempts, waitBeforeVideoPoll } from './polling';

export async function executeCrop(
	context: IExecuteFunctions,
	itemIndex: number,
	returnData: INodeExecutionData[],
): Promise<void> {
	const videoUrl = context.getNodeParameter('videoUrl', itemIndex) as string;
	const width = numericInput(context.getNodeParameter('width', itemIndex));
	const height = numericInput(context.getNodeParameter('height', itemIndex));
	const startX = numericInput(context.getNodeParameter('startX', itemIndex, 0));
	const startY = numericInput(context.getNodeParameter('startY', itemIndex, 0));
	const mode = context.getNodeParameter('mode', itemIndex, 'simple') as string;
	const format = mode === 'advanced'
		? (context.getNodeParameter('cropExportFormat', itemIndex, 'MP4') as string)
		: 'MP4';

		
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

	if (!Number.isFinite(width) || width < 16) {
		throw new NodeOperationError(
			context.getNode(),
			'Width must be a finite number of at least 16 px',
			{ itemIndex },
		);
	}

	if (!Number.isFinite(height) || height < 16) {
		throw new NodeOperationError(
			context.getNode(),
			'Height must be a finite number of at least 16 px',
			{ itemIndex },
		);
	}

	if (!Number.isFinite(startX) || !Number.isFinite(startY) || startX < 0 || startY < 0) {
		throw new NodeOperationError(
			context.getNode(),
			'Start X and Start Y must be finite numbers >= 0',
			{ itemIndex },
		);
	}

	let transactionId: string | null = null;
	try {
		const body: Record<string, unknown> = {
			video_url: videoUrl,
			width,
			height,
			start_x: startX,
			start_y: startY,
			export: { format },
		};

		const submitted = await context.helpers.httpRequestWithAuthentication.call(
			context,
			picsartCredentialType(context),
			{
				method: 'POST',
				url: CROP_API_URL,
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
							videoOutputMetadata('cropped-video', format).fileName,
							videoOutputMetadata('cropped-video', format).mimeType,
						),
					},
					json: { api_response: { ...response },
						videoUrl: resultUrl,
						video_url: videoUrl,
						width,
						height,
						start_x: startX,
						start_y: startY,
						export: { format },
					},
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
				const url = result.data.url;
				const videoBuffer = await context.helpers.httpRequest({
					method: 'GET',
					url,
					encoding: 'arraybuffer',
				});
				returnData.push({
					binary: {
						data: await context.helpers.prepareBinaryData(
							videoBuffer,
							videoOutputMetadata('cropped-video', format).fileName,
							videoOutputMetadata('cropped-video', format).mimeType,
						),
					},
					json: {
						api_response: { ...result },
						videoUrl: url,
						video_url: videoUrl,
						transactionId,
						width,
						height,
						start_x: startX,
						start_y: startY,
						export: { format },
					},
				});
				return;
			}

			if (result.status === 'error' || result.status === 'failed') {
				throw new NodeOperationError(
					context.getNode(),
					`Crop failed: ${result.message || result.error || result.data?.message || 'Unknown error'}`,
					{ itemIndex },
				);
			}

			pollAttempts++;
		}

		throw new NodeOperationError(
			context.getNode(),
			`Crop timed out after ${maxPollAttempts} polling attempts. Transaction ID: ${transactionId}.`,
			{ itemIndex },
		);
	} catch (error: unknown) {
		handleApiError(context, error, itemIndex, transactionId);
	}
}
