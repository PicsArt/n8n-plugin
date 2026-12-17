import { NodeApiError, type JsonObject } from 'n8n-workflow';
import { isTransientResultTransportError } from './execute/resultTransportError';
import type { IExecuteFunctions, INodeExecutionData, INodeProperties } from 'n8n-workflow';
import { ApplicationError, NodeOperationError } from 'n8n-workflow';
import schemaData from './unifiedVideoSchemas.json';
import modelCopy from './unifiedVideoCopy.json';
import { waitBeforeGenerationPoll } from './execute/pollDelay';

type Spec = {
	type: string;
	label?: string;
	required?: boolean;
	default?: string | number | boolean;
	enum?: (string | number)[];
	min?: number;
	max?: number;
	step?: number;
};
export const videoSchemas = schemaData as Record<string, Record<string, Spec>>;
const base = 'https://api.picsart.com/workflows/v1/models';
export const videoParametersKey = (model: string) =>
	'videoParameters_' + model.replace(/[^a-zA-Z0-9]/g, '_');
export const videoRequiredKey = (model: string, name: string) =>
	videoParametersKey(model) + '_' + name;
function inputField(name: string, spec: Spec): INodeProperties {
	const field: INodeProperties = {
		displayName:
			spec.label ?? name.replace(/([A-Z])/g, ' $1').replace(/^./, (x) => x.toUpperCase()),
		name,
		type: spec.type === 'number' ? 'number' : spec.type === 'boolean' ? 'boolean' : 'string',
		default:
			spec.default ??
			(spec.type === 'number' ? (spec.min ?? 0) : spec.type === 'boolean' ? false : ''),
		required: spec.required,
	};
	if (spec.enum) {
		field.type = 'options';
		field.options = spec.enum.map((value) => ({ name: String(value), value }));
		field.default = spec.default ?? spec.enum[0];
	}
	if (spec.type === 'file')
		field.description = name.endsWith('Urls')
			? 'Accessible HTTPS URLs, one per line'
			: 'Accessible HTTPS URL';
	if (spec.type === 'file' && name.endsWith('Urls')) field.typeOptions = { rows: 3 };
	if (name === 'prompt') field.typeOptions = { rows: 4 };
	if (spec.type === 'number' && !spec.enum)
		field.typeOptions = { minValue: spec.min, maxValue: spec.max };
	return field;
}
export const unifiedVideoProperties: INodeProperties[] = [
	{
		displayName: 'Model',
		name: 'videoModel',
		type: 'options',
		default: 'seedance-2.5',
		options: modelCopy.map((m) => ({ name: m.name, value: m.id, description: m.description })),
		displayOptions: { show: { operation: ['modelVideo'] } },
	},
	{
		displayName: 'Saved Task ID',
		name: 'videoModelTaskId',
		type: 'string',
		default: '',
		required: true,
		description: 'Retrieve an existing audio or video AI task without submitting another generation. For video editing transactions, use Get Video Processing Result.',
		displayOptions: { show: { operation: ['modelVideoResult'] } },
	},
	{
		displayName: 'Maximum Status Checks',
		name: 'videoModelPolls',
		type: 'number',
		default: 300,
		typeOptions: { minValue: 1, maxValue: 300 },
		description: 'Maximum result requests, separated by two seconds after the first check',
		displayOptions: { show: { operation: ['modelVideo', 'modelVideoResult'] } },
	},
	...Object.entries(videoSchemas).flatMap(([model, schema]) =>
		Object.entries(schema)
			.filter(([, spec]) => spec.required)
			.map(([name, spec]): INodeProperties => ({
				...inputField(name, spec),
				name: videoRequiredKey(model, name),
				displayOptions: { show: { operation: ['modelVideo'], videoModel: [model] } },
			})),
	),
	...Object.entries(videoSchemas).map(([model, schema]): INodeProperties => ({
		displayName: 'Model Parameters',
		name: videoParametersKey(model),
		type: 'collection',
		placeholder: 'Add Parameter',
		default: {},
		displayOptions: { show: { operation: ['modelVideo'], videoModel: [model] } },
		options: Object.entries(schema)
			.filter(([, spec]) => !spec.required)
			.map(([name, spec]) => {
				const field = inputField(name, spec);
				if (model.startsWith('seedance-2.5')) {
					if (name === 'resolution') field.default = '480p';
					if (name === 'draft') field.default = true;
					if (name === 'colorDepth') {
						field.type = 'string';
						delete field.options;
						field.default = '';
						field.description = 'Optional output color depth; leave empty to use the model default';
					}
				}
				return field;
			}),
	})),
];
function https(value: unknown): string {
	if (typeof value !== 'string' || !value.trim())
		throw new ApplicationError('Expected a media URL.');
	const u = new URL(value);
	if (u.protocol !== 'https:' || u.username || u.password)
		throw new ApplicationError('Use an HTTPS media URL without embedded credentials.');
	return value;
}
function taskId(id: unknown): string {
	if (typeof id !== 'string' || !id.length || id.length > 512 || /[^A-Za-z0-9_-]/.test(id))
		throw new ApplicationError('A saved task ID must contain 1–512 letters, numbers, hyphens or underscores, not a URL or path.');
	return id;
}
export function prepareVideoParams(model: string, input: unknown): Record<string, unknown> {
	const schema = Object.prototype.hasOwnProperty.call(videoSchemas, model)
		? videoSchemas[model]
		: undefined;
	if (!schema) throw new ApplicationError('Unsupported video model.');
	if (!input || typeof input !== 'object' || Array.isArray(input))
		throw new ApplicationError('Model parameters must be an object.');
	const params: Record<string, unknown> = {};
	for (const [key, raw] of Object.entries(input)) {
		const spec = Object.prototype.hasOwnProperty.call(schema, key) ? schema[key] : undefined;
		if (!spec) throw new ApplicationError('Unsupported parameter ' + key);
		if (raw === undefined || raw === null || raw === '') continue;
		const value =
			spec.type === 'file' && key.endsWith('Urls') && typeof raw === 'string'
				? raw
						.split('\n')
						.map((x) => x.trim())
						.filter(Boolean)
				: raw;
		if (spec.enum && !spec.enum.includes(value as string | number))
			throw new ApplicationError('Invalid ' + key);
		if (['number', 'boolean', 'string'].includes(spec.type) && typeof value !== spec.type)
			throw new ApplicationError('Invalid type for ' + key);
		if (
			spec.type === 'number' &&
			(!Number.isFinite(value) ||
				Number(value) < (spec.min ?? -Infinity) ||
				Number(value) > (spec.max ?? Infinity) ||
				(spec.step === 1 && !Number.isInteger(value)))
		)
			throw new ApplicationError('Invalid range for ' + key);
		if (spec.type === 'file') {
			const multiple = key.endsWith('Urls');
			if (multiple ? !Array.isArray(value) : typeof value !== 'string')
				throw new ApplicationError('Invalid media type for ' + key);
			const values = multiple ? (value as unknown[]) : [value];
			if (!values.length || (spec.max && values.length > spec.max))
				throw new ApplicationError('Invalid media count for ' + key);
			values.forEach(https);
		}
		params[key] = value;
	}
	for (const [key, spec] of Object.entries(schema))
		if (
			spec.required &&
			(params[key] === undefined ||
				(typeof params[key] === 'string' && !String(params[key]).trim()))
		)
			throw new ApplicationError('Missing ' + key);
	if (model.startsWith('seedance-2.5')) {
		if (params.draft === undefined) params.draft = true;
		if (params.draft === true) {
			if (params.resolution === undefined) params.resolution = '480p';
			if (params.resolution !== '480p')
				throw new ApplicationError('Seedance drafts require 480p resolution.');
		}
		if (model === 'seedance-2.5') {
			if (params.endFrame && !params.startFrame)
				throw new ApplicationError('End frame requires a start frame.');
			if (
				(params.startFrame || params.endFrame) &&
				['imageUrls', 'videoUrls', 'audioUrls'].some(
					(k) => Array.isArray(params[k]) && (params[k] as unknown[]).length,
				)
			)
				throw new ApplicationError('Choose frame inputs or reference media, not both.');
			const mode = params.omniReferenceTaskType;
			if (mode === 'edit' || mode === 'extend') {
				if (!Array.isArray(params.videoUrls) || !params.videoUrls.length)
					throw new ApplicationError('Seedance ' + mode + ' requires a reference video.');
				if (params.aspectRatio !== 'adaptive')
					throw new ApplicationError('Seedance ' + mode + ' requires adaptive aspect ratio.');
				if (mode === 'edit' && params.duration !== -1)
					throw new ApplicationError('Seedance edit requires duration -1.');
			}
		}
	}
	return params;
}
export async function waitForModelVideo(context: IExecuteFunctions, id: string, attempts: number) {
	taskId(id);
	if (!Number.isInteger(attempts) || attempts < 1 || attempts > 300)
		throw new ApplicationError('Maximum status checks must be an integer from 1 to 300.');
	let transportRetries = 0;
	for (let attempt = 0; attempt < attempts; attempt++) {
		await waitBeforeGenerationPoll(attempt);
		let envelope;
		try {
			envelope = await context.helpers.httpRequestWithAuthentication.call(
				context,
				'picsartOAuth2Api',
				{
					method: 'GET',
					url: base + '/' + encodeURIComponent(id) + '/result',
					headers: { Accept: 'application/json', platform: 'api', 'X-Touchpoint': 'sdk' },
					timeout: 30000,
				},
			);
		} catch (error) {
			if (transportRetries < 2 && attempt + 1 < attempts && isTransientResultTransportError(error)) {
				transportRetries++;
				continue;
			}
			throw new NodeApiError(context.getNode(), error as JsonObject, {
				message: error instanceof Error ? error.message : 'Result request failed',
			});
		}
		const r = envelope?.response;
		if (envelope?.status !== 'success' || r?.id !== id)
			throw new ApplicationError('Invalid video response or mismatched task ID.');
		if (r.status === 'COMPLETED') {
			if (!r.result || typeof r.result !== 'object' || Array.isArray(r.result))
				throw new ApplicationError('Invalid video result.');
			const urls: string[] = [];
			if (r.result.url !== undefined) urls.push(https(r.result.url));
			if (r.result.items !== undefined) {
				if (!Array.isArray(r.result.items))
					throw new ApplicationError('Invalid video result items.');
				for (const item of r.result.items) urls.push(https(item?.url));
			}
			if (!urls.length) throw new ApplicationError('Completed video task contains no media.');
			return {
				api_response: envelope,
				task_id: id,
				status: r.status,
				completed: true,
				url: urls[0],
				videoUrl: urls[0],
				urls: [...new Set(urls)],
				result: r.result,
				...(r.result.items !== undefined ? { items: r.result.items } : {}),
			};
		}
		if (!['ACCEPTED', 'IN_PROGRESS'].includes(r.status))
			throw new ApplicationError('Video processing failed or returned an unknown status.');
	}
	throw new ApplicationError(
		'Video processing exceeded the polling limit. Retrieve the saved task; do not resubmit.',
	);
}
export async function executeModelVideo(
	context: IExecuteFunctions,
	itemIndex: number,
	outputs: INodeExecutionData[],
	recover = false,
): Promise<void> {
	let id: string | undefined;
	let submissionAttempted = false;
	try {
		if (context.getNodeParameter('authentication', itemIndex, 'apiKey') !== 'oAuth2')
			throw new ApplicationError('Select OAuth2 authentication for unified video models.');
		const attempts = context.getNodeParameter('videoModelPolls', itemIndex, 300) as number;
		if (!Number.isInteger(attempts) || attempts < 1 || attempts > 300)
			throw new ApplicationError('Maximum status checks must be an integer from 1 to 300.');
		if (recover) id = taskId(context.getNodeParameter('videoModelTaskId', itemIndex));
		else {
			const model = context.getNodeParameter('videoModel', itemIndex) as string;
			const raw = context.getNodeParameter(videoParametersKey(model), itemIndex, {}) as Record<
				string,
				unknown
			>;
			if (!raw || typeof raw !== 'object' || Array.isArray(raw))
				throw new ApplicationError('Model parameters must be an object.');
			const mapped = { ...raw };
			if (Object.prototype.hasOwnProperty.call(videoSchemas, model))
				for (const [name, spec] of Object.entries(videoSchemas[model])) {
					if (spec.required)
						mapped[name] = context.getNodeParameter(videoRequiredKey(model, name), itemIndex, '');
				}
			const params = prepareVideoParams(model, mapped);
			const command: Record<string, unknown> = { model, params };
			if (params.draft === true)
				command.options = {
					drive: {
						name: 'Picsart video draft.' + (params.outputFormat || 'mp4'),
						attributes: { model, aiSDKPayload: JSON.stringify(params) },
					},
				};
			submissionAttempted = true;
			const data = await context.helpers.httpRequestWithAuthentication.call(
				context,
				'picsartOAuth2Api',
				{
					method: 'POST',
					url: base + '/submit',
					headers: {
						Accept: 'application/json',
						'Content-Type': 'application/json',
						platform: 'api',
						'X-Touchpoint': 'sdk',
					},
					body: { params: command },
					timeout: 30000,
				},
			);
			if (
				data?.status !== 'success' ||
				typeof data.response?.id !== 'string' ||
				!data.response.id.trim() ||
				data.response.id.length > 512
			)
				throw new ApplicationError('Submission was not confirmed. Do not automatically resubmit.');
			id = data.response.id;
		}
		const result = await waitForModelVideo(context, id!, attempts);
		outputs.push({ json: result, pairedItem: { item: itemIndex } });
	} catch (error) {
		const recovery = id
			? `Saved task ID: ${id}. Retrieve this task again; do not automatically resubmit generation.`
			: submissionAttempted
				? 'Submission status is unknown. The provider may have accepted the request. Check the original execution and provider task history before submitting again; do not automatically retry generation.'
				: '';
		if ((id || submissionAttempted) && error instanceof Error)
			error.message = error.message.replace(
				' - try again later or consider setting this node to retry automatically (in the node settings)',
				id
					? ' - retrieve the saved task after resolving the error; do not resubmit generation'
					: ' - check whether the original submission was accepted; do not automatically retry generation',
			);
		if (context.continueOnFail())
			outputs.push({
 error: new NodeOperationError(context.getNode(),
                    (error instanceof Error ? error.message : 'Video operation failed') +
                    (id ? ` Saved task ID: ${id}. ${recovery}` : submissionAttempted ? ` ${recovery}` : ''),
                    { itemIndex }),
				json: {
					error: error instanceof Error ? error.message : 'Video operation failed',
					...(id ? { task_id: id, completed: false, recovery } : {}),
					...(!id && submissionAttempted ? { submission_status: 'unknown', recovery } : {}),
				},
				pairedItem: { item: itemIndex },
			});
		else
			throw new NodeOperationError(context.getNode(), error as Error, {
				itemIndex,
				description: [typeof error?.description === 'string' ? error.description : '', recovery]
					.filter(Boolean)
					.join(' '),
			});
	}
}
