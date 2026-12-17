import { NodeApiError, type JsonObject } from 'n8n-workflow';
import { isTransientResultTransportError } from '../PicsartGeneration/execute/resultTransportError';
import type {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
	NodeConnectionType,
} from 'n8n-workflow';
import { ApplicationError, NodeOperationError } from 'n8n-workflow';
import registry from './registry.json';
import seedAudio15 from './seedAudio15.json';
import seedAudio15Copy from './seedAudio15Copy.json';
import { speechCatalogs, speechVoices } from './speechVoices';
import { waitBeforeGenerationPoll } from '../PicsartGeneration/execute/pollDelay';

type Field = {
	type: string;
	label?: string;
	required?: boolean;
	default?: string | number | boolean;
	enum?: (string | number)[];
	min?: number;
	max?: number;
	maxLength?: number;
	step?: number;
};
const schemas = registry.schemas as Record<string, Record<string, Field>>;
const seedModes = seedAudio15 as Record<string, { mode: string; schema: Record<string, Field> }>;
const groups = registry.groups as Record<string, { label: string; models: string[] }>;
const baseUrl = 'https://api.picsart.com/workflows/v1/models';
function advancedFieldName(model: string, mode?: string): string {
	return (
		'advanced_' +
		[model, mode]
			.filter(Boolean)
			.map((part) =>
				Array.from(part!, (character) => character.charCodeAt(0).toString(16)).join('_'),
			)
			.join('__')
	);
}
function field(key: string, spec: Field, model?: string): INodeProperties {
	const value: INodeProperties = {
		displayName: spec.label || key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
		name: key,
		type: spec.type === 'number' ? 'number' : spec.type === 'boolean' ? 'boolean' : 'string',
		default:
			spec.default ??
			(spec.type === 'number' ? (spec.min ?? 0) : spec.type === 'boolean' ? false : ''),
	};
	if (spec.enum) {
		value.type = 'options';
		value.options = spec.enum.map((v) => ({ name: String(v), value: v }));
		value.default = spec.default ?? spec.enum[0];
	}
	if (spec.type === 'number') value.typeOptions = { minValue: spec.min, maxValue: spec.max };
	if (spec.type === 'file')
		value.description = spec.max
			? `Accessible HTTPS media URLs, 1 per line, up to ${spec.max}`
			: 'An accessible HTTPS media URL';
	if (key === 'voiceId' && model && speechCatalogs[model]) {
		value.type = 'options';
		value.typeOptions = { loadOptionsMethod: 'getSpeechVoices', loadOptionsDependsOn: ['model'] };
		value.description = 'Choose a voice from the list, or specify an ID using an expression';
	}
	return value;
}
const properties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		default: 'generate_music',
		options: [
			{
				name: 'Change a Voice',
				value: 'change_voice',
				description: 'Change the voice in source audio and return the completed media URL',
				action: 'Change a voice',
			},
			{
				name: 'Convert Text to Speech',
				value: 'text_to_speech',
				description: 'Convert text into speech and return the completed audio URL',
				action: 'Convert text to speech',
			},
			{
				name: 'Design a Voice',
				value: 'design_voice',
				description: 'Generate a voice from a description and return its completed media output',
				action: 'Design a voice',
			},
			{
				name: 'Dub Audio',
				value: 'dub_audio',
				description:
					'Dub source audio with the selected Picsart model and return the completed media URL',
				action: 'Dub audio',
			},
			{
				name: 'Generate Audio From Video',
				value: 'generate_audio_from_video',
				description: 'Generate audio for a source video and return the completed media URL',
				action: 'Generate audio from video',
			},
			{
				name: 'Generate Music',
				value: 'generate_music',
				description: 'Generate music from a text prompt and return the completed audio URL',
				action: 'Generate music',
			},
			{
				name: 'Generate Sound Effects',
				value: 'generate_sound_effects',
				description:
					'Generate sound effects from a text description and return the completed audio URL',
				action: 'Generate sound effects',
			},
			{
				name: 'Generate Voiceover',
				value: 'generate_voiceover',
				description: 'Generate a voiceover from a script and return the completed audio URL',
				action: 'Generate voiceover',
			},
			{
				name: 'Get Audio Result',
				value: 'get_audio_result',
				description:
					'Check an audio task and retrieve its available outputs when processing is complete',
				action: 'Get an audio result',
			},
			{
				name: 'Isolate Audio',
				value: 'isolate_audio',
				description:
					'Isolate audio with the selected Picsart model and return the completed media URL',
				action: 'Isolate audio',
			},
		],
	},
	{
		displayName: 'Task ID',
		name: 'taskId',
		type: 'string',
		required: true,
		default: '',
		description:
			'Map the saved generation task ID. Checking a result does not submit a new generation.',
		displayOptions: { show: { operation: ['get_audio_result'] } },
	},
];
properties.push(
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'lyria-3-pro',
		options: [
			{
				name: 'ElevenLabs Music V2',
				value: 'elevenlabs-music-v2',
				description:
					'Generate vocal or instrumental music from a text prompt for soundtracks and audio projects',
			},
			{
				name: 'Lyria 3 Clip',
				value: 'lyria-3-clip',
				description: 'Generate a music clip from text and image prompts for soundtrack concepts',
			},
			{
				name: 'Lyria 3 Pro',
				value: 'lyria-3-pro',
				description: 'Generate music with vocals for longer soundtracks and song concepts',
			},
			{
				name: 'Lyria 3.5',
				value: 'lyria-3.5',
				description: 'Generate songs with vocals from text and image prompts for music projects',
			},
			{
				name: 'MiniMax Music V2',
				value: 'minimax-music-v2',
				description: 'Generate vocal or instrumental music from style and lyric prompts',
			},
			{
				name: 'MiniMax Music V3',
				value: 'minimax-music-v3',
				description:
					'Generate music from a style prompt and optional lyrics with configurable audio encoding',
			},
		],
		displayOptions: {
			show: {
				operation: ['generate_music'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-v3',
		options: [
			{
				name: 'Async Flash v1.0',
				value: 'async-flash-v1',
				description:
					'Convert text to speech with the Async Flash voice engine for narration and voiceovers',
			},
			{
				name: 'Eleven V3',
				value: 'eleven-v3',
				description:
					'Convert a script to speech with tone and pacing controls for narration and voiceovers',
			},
			{
				name: 'Eleven V4',
				value: 'eleven-v4',
				description: 'Convert a script to speech with audio tags to direct voiceover delivery',
			},
			{
				name: 'Eleven V4 Turbo',
				value: 'eleven-v4-turbo',
				description:
					'Convert a script to speech with the Turbo voice engine and audio tags for voiceover delivery',
			},
			{
				name: 'Gemini 2.5 Flash TTS',
				value: 'gemini-2.5-flash-tts',
				description: 'Convert text to speech with multilingual voices for narration and voiceovers',
			},
			{
				name: 'Gemini 2.5 Pro TTS',
				value: 'gemini-2.5-pro-tts',
				description: 'Convert text to speech for narration and dialogue with speaker settings',
			},
			{
				name: 'Gemini 3.8 Flash Lite TTS',
				value: 'gemini-3.8-flash-lite-tts',
				description:
					'Convert text to speech with delivery instructions using the Flash Lite voice model',
			},
			{
				name: 'Gemini 3.8 Flash TTS',
				value: 'gemini-3.8-flash-tts',
				description:
					'Convert text to speech with delivery instructions and vocal events for expressive narration',
			},
			{
				name: 'Grok TTS',
				value: 'grok-tts',
				description: 'Convert text to multilingual speech for narration and voiceovers',
			},
			{
				name: 'Qwen Audio 3.1 Flash',
				value: 'qwen-audio-3.1-tts-flash',
				description:
					'Convert your script to speech with voice, speed, pitch, and volume controls for narration and voiceovers',
			},
			{
				name: 'Qwen Audio 3.1 Next',
				value: 'qwen-audio-3.1-tts-next',
				description:
					'Generate speech and sound from your text description with up to 3 reference voices for dialogue and narration',
			},
			{
				name: 'Seed Audio',
				value: 'seed-audio-1.0',
				description:
					'Convert English or Chinese text to speech using a named voice or a permitted audio reference',
			},
			{
				name: 'Seed Audio Multilingual',
				value: 'seed-audio-1.0-multilingual',
				description:
					'Convert multilingual text to speech using a named voice or a permitted audio reference',
			},
			{
				name: 'Seed TTS 3.0',
				value: 'seed-tts-3.0',
				description:
					'Convert your script to speech with voice, delivery, speed, and pitch controls for narration and voiceovers',
			},
		],
		displayOptions: {
			show: {
				operation: ['generate_voiceover'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-v3',
		options: [
			{
				name: 'Async Flash v1.0',
				value: 'async-flash-v1',
				description:
					'Convert text to speech with the Async Flash voice engine for narration and voiceovers',
			},
			{
				name: 'Eleven V3',
				value: 'eleven-v3',
				description:
					'Convert a script to speech with tone and pacing controls for narration and voiceovers',
			},
			{
				name: 'Eleven V4',
				value: 'eleven-v4',
				description: 'Convert a script to speech with audio tags to direct voiceover delivery',
			},
			{
				name: 'Eleven V4 Turbo',
				value: 'eleven-v4-turbo',
				description:
					'Convert a script to speech with the Turbo voice engine and audio tags for voiceover delivery',
			},
			{
				name: 'Gemini 2.5 Flash TTS',
				value: 'gemini-2.5-flash-tts',
				description: 'Convert text to speech with multilingual voices for narration and voiceovers',
			},
			{
				name: 'Gemini 2.5 Pro TTS',
				value: 'gemini-2.5-pro-tts',
				description: 'Convert text to speech for narration and dialogue with speaker settings',
			},
			{
				name: 'Gemini 3.8 Flash Lite TTS',
				value: 'gemini-3.8-flash-lite-tts',
				description:
					'Convert text to speech with delivery instructions using the Flash Lite voice model',
			},
			{
				name: 'Gemini 3.8 Flash TTS',
				value: 'gemini-3.8-flash-tts',
				description:
					'Convert text to speech with delivery instructions and vocal events for expressive narration',
			},
			{
				name: 'Grok TTS',
				value: 'grok-tts',
				description: 'Convert text to multilingual speech for narration and voiceovers',
			},
			{
				name: 'Qwen Audio 3.1 Flash',
				value: 'qwen-audio-3.1-tts-flash',
				description:
					'Convert your script to speech with voice, speed, pitch, and volume controls for narration and voiceovers',
			},
			{
				name: 'Qwen Audio 3.1 Next',
				value: 'qwen-audio-3.1-tts-next',
				description:
					'Generate speech and sound from your text description with up to 3 reference voices for dialogue and narration',
			},
			{
				name: 'Seed Audio',
				value: 'seed-audio-1.0',
				description:
					'Convert English or Chinese text to speech using a named voice or a permitted audio reference',
			},
			{
				name: 'Seed Audio Multilingual',
				value: 'seed-audio-1.0-multilingual',
				description:
					'Convert multilingual text to speech using a named voice or a permitted audio reference',
			},
			{
				name: 'Seed TTS 3.0',
				value: 'seed-tts-3.0',
				description:
					'Convert your script to speech with voice, delivery, speed, and pitch controls for narration and voiceovers',
			},
		],
		displayOptions: {
			show: {
				operation: ['text_to_speech'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'elevenlabs-sfx',
		options: [
			{
				name: 'ElevenLabs SFX V2',
				value: 'elevenlabs-sfx',
				description:
					'Generate sound effects from a text description for videos and other audio projects',
			},
			{
				name: 'Kling T2A',
				value: 'kling-t2a',
				description: 'Generate an audio clip from a text description for sound design',
			},
			{
				name: 'Mirelo SFX 2.0 (Text to Audio)',
				value: 'mirelo-sfx-2.0-text-to-audio',
				description: 'Generate sound effects and soundscapes from a text prompt',
			},
		],
		displayOptions: {
			show: {
				operation: ['generate_sound_effects'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'kling-v2a',
		options: [
			{
				name: 'Eleven Video to Music',
				value: 'eleven-video-to-music',
				description: 'Generate a music soundtrack that follows the action in a source video',
			},
			{
				name: 'Kling V2A',
				value: 'kling-v2a',
				description: 'Create an audio track from a source video for video sound design',
			},
			{
				name: 'Mirelo SFX 2.0 (Video to Audio)',
				value: 'mirelo-sfx-2.0-video-to-audio',
				description:
					'Generate an audio track synchronized to a source video for soundtrack editing',
			},
		],
		displayOptions: {
			show: {
				operation: ['generate_audio_from_video'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-sts-v2',
		options: [
			{
				name: 'Eleven Multilingual STS V2',
				value: 'eleven-multilingual-sts-v2',
				description:
					'Change the speaker in multilingual audio while retaining timing and vocal expression',
			},
			{
				name: 'Eleven STS V2',
				value: 'eleven-sts-v2',
				description:
					'Change the speaker in an audio recording while retaining timing and vocal expression',
			},
		],
		displayOptions: {
			show: {
				operation: ['change_voice'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-audio-isolation',
		options: [
			{
				name: 'Eleven Audio Isolation',
				value: 'eleven-audio-isolation',
				description: 'Isolate vocals and reduce background noise in an audio recording',
			},
		],
		displayOptions: {
			show: {
				operation: ['isolate_audio'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-dubbing',
		options: [
			{
				name: 'Eleven Dubbing',
				value: 'eleven-dubbing',
				description: 'Dub audio or video into another language with automatic voice matching',
			},
		],
		displayOptions: {
			show: {
				operation: ['dub_audio'],
			},
		},
	},
	{
		displayName: 'Model',
		name: 'model',
		type: 'options',
		default: 'eleven-voice-design-v3',
		options: [
			{
				name: 'Eleven Voice Previews',
				value: 'eleven-voice-create',
				description:
					'Generate voice previews from a description to compare delivery before selecting a voice',
			},
			{
				name: 'Eleven Voice Design Multilingual V2',
				value: 'eleven-voice-design-v2',
				description: 'Design a multilingual voice from a text description for voiceover previews',
			},
			{
				name: 'Eleven Voice Design V3',
				value: 'eleven-voice-design-v3',
				description:
					'Design a voice from a text description for narration and character voice previews',
			},
		],
		displayOptions: {
			show: {
				operation: ['design_voice'],
			},
		},
	},
);
for (const [operation] of Object.entries(seedModes)) {
	const selector = properties.find(
		(p) => p.name === 'model' && p.displayOptions?.show?.operation?.includes(operation),
	);
	if (selector?.options)
		selector.options.push({
			name: seedAudio15Copy.name,
			value: seedAudio15Copy.id,
			description: seedAudio15Copy.description,
		});
}
const formSchemas = [
	...Object.entries(schemas).map(([model, schema]) => ({
		model,
		schema,
		operations: Object.keys(groups).filter((k) => groups[k].models.includes(model)),
	})),
	...Object.entries(seedModes).map(([operation, value]) => ({
		model: 'seed-audio-1.5',
		schema: value.schema,
		operations: [operation],
	})),
];
// Keep legacy values in n8n's resolved node parameters so an explicit upgrade
// cannot silently discard a saved voice and submit with provider defaults.
properties.push({
	displayName: 'Legacy Advanced Settings',
	name: 'advanced',
	type: 'hidden',
	default: {},
	displayOptions: { show: { '@version': [2] } },
});
for (const { model, schema, operations } of formSchemas) {
	const advanced: INodeProperties[] = [];
	for (const [key, spec] of Object.entries(schema)) {
		if (model === 'seed-audio-1.5' && key === 'mode') continue;
		const f = field(key, spec, model);
		if (key === 'prompt' || spec.required) {
			f.required = true;
			f.displayOptions = { show: { model: [model], operation: operations } };
			properties.push(f);
		} else advanced.push(f);
	}
	if (advanced.length) {
		properties.push({
			displayName: 'Advanced',
			name: 'advanced',
			type: 'collection',
			placeholder: 'Add option',
			default: {},
			options: advanced,
			displayOptions: { show: { model: [model], operation: operations, '@version': [1] } },
			description: 'Optional settings supported by the selected model',
		});
		properties.push({
			displayName: 'Advanced',
			name: advancedFieldName(
				model,
				model === 'seed-audio-1.5' ? seedModes[operations[0]].mode : undefined,
			),
			type: 'collection',
			placeholder: 'Add option',
			default: {},
			options: advanced,
			displayOptions: { show: { model: [model], operation: operations, '@version': [2] } },
			description: 'Optional settings saved separately for the selected model',
		});
	}
}
function mediaUrl(value: unknown): string {
	if (typeof value !== 'string') throw new ApplicationError('A media URL is required.');
	const u = new URL(value);
	if (u.protocol !== 'https:' || u.username || u.password)
		throw new ApplicationError('Use an HTTPS media URL without embedded credentials.');
	return value;
}
function resultUrls(result: { url?: unknown; items?: unknown } | undefined): string[] {
	if (!result || typeof result !== 'object' || Array.isArray(result))
		throw new ApplicationError('Invalid audio result.');
	const urls: string[] = [];
	if (result.url !== undefined) urls.push(mediaUrl(result.url));
	if (result.items !== undefined) {
		if (!Array.isArray(result.items)) throw new ApplicationError('Invalid audio result items.');
		for (const item of result.items) urls.push(mediaUrl(item?.url));
	}
	if (!urls.length) throw new ApplicationError('Completed audio result contains no media.');
	return [...new Set(urls)];
}
export async function waitForAudioResult(context: IExecuteFunctions, id: string, attempts = 300) {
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
					url: baseUrl + '/' + encodeURIComponent(id) + '/result',
					headers: { Accept: 'application/json', platform: 'api', 'X-Touchpoint': 'sdk' },
					timeout: 30000,
				},
			);
		} catch (error) {
			if (
				transportRetries < 2 &&
				attempt + 1 < attempts &&
				isTransientResultTransportError(error)
			) {
				transportRetries++;
				continue;
			}
			throw new NodeApiError(context.getNode(), error as JsonObject, {
				message: error instanceof Error ? error.message : 'Result request failed',
			});
		}
		const r = envelope?.response;
		if (envelope?.status !== 'success' || r?.id !== id)
			throw new ApplicationError('Invalid audio result or mismatched task ID.');
		if (r.status === 'COMPLETED') {
			const urls = resultUrls(r.result);
			return {
				api_response: envelope,
				task_id: id,
				status: r.status,
				completed: true,
				url: urls[0],
				urls,
				items: r.result.items,
				result: r.result,
			};
		}
		if (!['ACCEPTED', 'IN_PROGRESS'].includes(r.status))
			throw new ApplicationError('Audio processing failed or returned an unknown status.');
	}
	throw new ApplicationError(
		'Audio processing exceeded the polling limit. Retrieve the saved task; do not resubmit.',
	);
}
export class PicsartAudio implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Picsart Audio',
		name: 'picsartAudio',
		subtitle: '={{ $parameter["operation"] }}',
		usableAsTool: true,
		icon: 'file:../icons/picsart.svg',
		group: ['transform'],
		version: [1, 2],
		description:
			'Generate music, speech, and sound effects, transform audio, or check a saved audio task',
		defaults: { name: 'Picsart Audio' },
		inputs: ['main' as NodeConnectionType],
		outputs: ['main' as NodeConnectionType],
		credentials: [{ name: 'picsartOAuth2Api', required: true }],
		properties,
	};
	methods = {
		loadOptions: {
			async getSpeechVoices(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const model = String(this.getCurrentNodeParameter('model'));
				const choices = await speechVoices(
					async (options) =>
						this.helpers.httpRequestWithAuthentication.call(this, 'picsartOAuth2Api', options),
					model,
				);
				return choices.map((choice) => ({ name: choice.label, value: choice.value }));
			},
		},
	};
	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const outputs: INodeExecutionData[] = [];
		for (let i = 0; i < this.getInputData().length; i++) {
			let savedTaskId: string | undefined;
			let submissionAttempted = false;
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				if (operation === 'get_audio_result') {
					const id = this.getNodeParameter('taskId', i) as string;
					if (typeof id !== 'string' || !id.length || id.length > 512 || /[^A-Za-z0-9_-]/.test(id))
						throw new ApplicationError('A saved task ID must contain 1–512 letters, numbers, hyphens or underscores, not a URL or path.');
					savedTaskId = id;
					const envelope = await this.helpers.httpRequestWithAuthentication.call(
						this,
						'picsartOAuth2Api',
						{
							method: 'GET',
							url: baseUrl + '/' + encodeURIComponent(id) + '/result',
							headers: { Accept: 'application/json', platform: 'api', 'X-Touchpoint': 'sdk' },
						},
					);
					const r = envelope?.response;
					if (envelope?.status !== 'success' || !r)
						throw new ApplicationError('Invalid audio result response.');
					if (r.id !== undefined && r.id !== id)
						throw new ApplicationError('Audio result task ID does not match the requested task.');
					if (['FAILED', 'CANCELED', 'CANCELLED'].includes(r.status))
						throw new ApplicationError(
							'Audio generation failed. Review the saved task before resubmitting.',
						);
					if (
						![
							'ACCEPTED',
							'SUBMITTED',
							'PENDING',
							'QUEUED',
							'PROCESSING',
							'RUNNING',
							'IN_PROGRESS',
							'COMPLETED',
						].includes(r.status)
					)
						throw new ApplicationError('Unknown audio job status.');
					const completed = r.status === 'COMPLETED';
					const urls = completed ? resultUrls(r.result) : undefined;
					outputs.push({
						json: {
							api_response: envelope,
							task_id: id,
							status: r.status,
							completed,
							...(completed
								? {
										url: urls![0],
										urls,
										...(r.result.items !== undefined ? { items: r.result.items } : {}),
										result: r.result,
									}
								: {}),
						},
						pairedItem: { item: i },
					});
					continue;
				}
				const model = this.getNodeParameter('model', i) as string;
				if (!groups[operation]?.models.includes(model))
					throw new ApplicationError('Choose a model supported by this audio operation.');
				const seedMode = model === 'seed-audio-1.5' ? seedModes[operation] : undefined;
				const schema = seedMode?.schema ?? schemas[model];
				const scopedAdvanced = this.getNode().typeVersion >= 2;
				const savedLegacyAdvanced = this.getNode().parameters.advanced;
				if (scopedAdvanced && savedLegacyAdvanced && Object.keys(savedLegacyAdvanced).length)
					throw new ApplicationError(
						'This node has legacy Advanced settings. Keep node version 1, or create a new version 2 node and configure Advanced for the selected model. No request was submitted.',
					);
				const params: Record<string, unknown> = {
					...(scopedAdvanced
						? (this.getNodeParameter(advancedFieldName(model, seedMode?.mode), i, {}) as Record<
								string,
								unknown
							>)
						: (this.getNodeParameter('advanced', i, {}) as Record<string, unknown>)),
				};
				if (seedMode && params.mode === undefined) params.mode = seedMode.mode;
				for (const [key, spec] of Object.entries(schema)) {
					if (model === 'eleven-dubbing' && key === 'language') {
						// Preserve the target saved in Advanced by earlier candidate workflows.
						const language = this.getNodeParameter(key, i, params[key]);
						if (typeof language !== 'string' || !language.trim())
							throw new ApplicationError('Choose a target language before dubbing.');
						params[key] = language.trim();
					} else if (key === 'prompt' || spec.required) params[key] = this.getNodeParameter(key, i);
				}
				for (const [key, value] of Object.entries(params)) {
					const spec = schema[key];
					if (!spec) throw new ApplicationError('Unsupported parameter ' + key);
					if (spec.type === 'file') {
						if (spec.max) {
							const values =
								typeof value === 'string'
									? value
											.split(/\r?\n/)
											.map((s) => s.trim())
											.filter(Boolean)
									: value;
							if (!Array.isArray(values) || !values.length || values.length > spec.max)
								throw new ApplicationError('Invalid media count for ' + key);
							params[key] = values.map(mediaUrl);
						} else params[key] = mediaUrl(value);
					} else {
						if (typeof value !== spec.type) throw new ApplicationError('Invalid type for ' + key);
						if (typeof value === 'string' && (key === 'prompt' || spec.required) && !value.trim())
							throw new ApplicationError('Missing ' + key);
						if (
							typeof value === 'string' &&
							spec.maxLength !== undefined &&
							Array.from(value).length > spec.maxLength
						)
							throw new ApplicationError('Text exceeds the maximum length for ' + key);
						if (spec.enum && !spec.enum.includes(value as string | number))
							throw new ApplicationError('Invalid choice for ' + key);
						if (
							typeof value === 'number' &&
							(!Number.isFinite(value) ||
								value < (spec.min ?? -Infinity) ||
								value > (spec.max ?? Infinity) ||
								(spec.step === 1 && !Number.isInteger(value)))
						)
							throw new ApplicationError('Invalid range for ' + key);
					}
				}
				if (
					['seed-audio-1.0', 'seed-audio-1.0-multilingual'].includes(model) &&
					Array.isArray(params.audioUrls) &&
					params.audioUrls.length > 0 &&
					Array.isArray(params.imageUrls) &&
					params.imageUrls.length > 0
				)
					throw new ApplicationError('Choose audio references or an image reference, not both.');
				submissionAttempted = true;
				const data = await this.helpers.httpRequestWithAuthentication.call(
					this,
					'picsartOAuth2Api',
					{
						method: 'POST',
						url: baseUrl + '/submit',
						headers: {
							Accept: 'application/json',
							'Content-Type': 'application/json',
							platform: 'api',
							'X-Touchpoint': 'sdk',
						},
						body: { params: { model, params } },
					},
				);
				if (
					data?.status !== 'success' ||
					typeof data.response?.id !== 'string' ||
					!data.response.id.trim() ||
					data.response.id.length > 512
				)
					throw new ApplicationError(
						'Submission was not confirmed. Do not automatically resubmit.',
					);
				savedTaskId = data.response.id;
				const completedResult = await waitForAudioResult(this, savedTaskId!);
				outputs.push({
					json: {
						...completedResult,
						model,
						operation,
						resolved_parameters: params as never,
					},
					pairedItem: { item: i },
				});
			} catch (error) {
				const ambiguousRecovery =
					!savedTaskId && submissionAttempted
						? 'Submission status is unknown. The provider may have accepted the request. Check the original execution and provider task history before submitting again; do not automatically retry generation.'
						: '';
				// n8n's generic retry hint would repeat a paid submission after acceptance.
				// Preserve the provider error and metadata, replacing only that framework hint.
				if ((savedTaskId || submissionAttempted) && error instanceof Error) {
					error.message = error.message.replace(
						' - try again later or consider setting this node to retry automatically (in the node settings)',
						savedTaskId
							? ' - retrieve the saved task after resolving the error; do not resubmit generation'
							: ' - check whether the original submission was accepted; do not automatically retry generation',
					);
				}
				if (this.continueOnFail())
					outputs.push({
 error: new NodeOperationError(this.getNode(),
                            (error instanceof Error ? error.message : 'Audio operation failed') +
                            (savedTaskId ? ` Saved task ID: ${savedTaskId}. Retrieve this existing task; do not automatically resubmit generation.` : ambiguousRecovery ? ` ${ambiguousRecovery}` : ''),
                            { itemIndex: i }),
						json: {
							error: error instanceof Error ? error.message : 'Audio operation failed',
							...(ambiguousRecovery
								? { submission_status: 'unknown', recovery: ambiguousRecovery }
								: {}),
							...(savedTaskId
								? {
										task_id: savedTaskId,
										completed: false,
										recovery:
											'Retrieve this saved task again after resolving the error. Do not automatically resubmit generation.',
									}
								: {}),
						},
						pairedItem: { item: i },
					});
				else {
					const providerDescription =
						error &&
						typeof error === 'object' &&
						'description' in error &&
						typeof error.description === 'string'
							? error.description
							: '';
					throw new NodeOperationError(this.getNode(), error as Error, {
						itemIndex: i,
						...(ambiguousRecovery
							? { description: [providerDescription, ambiguousRecovery].filter(Boolean).join(' ') }
							: {}),
						...(savedTaskId
							? {
									description: [
										providerDescription,
										`Saved task ID: ${savedTaskId}. Retrieve this task again after resolving the error. Do not automatically resubmit generation.`,
									]
										.filter(Boolean)
										.join(' '),
								}
							: {}),
					});
				}
			}
		}
		return [outputs];
	}
}
