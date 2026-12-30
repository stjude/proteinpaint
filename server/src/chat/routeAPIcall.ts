import crypto from 'crypto'
import type { LlmConfig, ModelConfig } from '#types'
import { ezFetch } from '#shared'
import { xfetch } from '#src/xfetch.js'
import { mayLog } from '#src/helpers.ts'
import type { MsgToUser } from './scaffoldTypes.ts'
import { isMsgToUser } from './scaffoldTypes.ts'

// Caps memory growth: a prompt's cache key includes the full prompt (which, for term-resolution
// calls, embeds the whole dictionary), so an unbounded cache would retain an ever-growing set of
// large strings for the process lifetime. Evicts the least-recently-used entry past this size.
const LLM_RESPONSE_CACHE_MAX_SIZE = 500

class LruCache<K, V> {
	private map = new Map<K, V>()
	constructor(private maxSize: number) {}

	get(key: K): V | undefined {
		const value = this.map.get(key)
		if (value === undefined) return undefined
		this.map.delete(key)
		this.map.set(key, value) // move to the end: most recently used
		return value
	}

	set(key: K, value: V): void {
		this.map.delete(key)
		this.map.set(key, value)
		if (this.map.size > this.maxSize) {
			const oldestKey = this.map.keys().next().value
			if (oldestKey !== undefined) this.map.delete(oldestKey)
		}
	}
}

const llmResponseCache = new LruCache<string, string>(LLM_RESPONSE_CACHE_MAX_SIZE)
/**
 * Approximate the number of tokens in a prompt and report whether it
 * exceeds the maximum allowed prompt length.
 *
 * A character-based heuristic (~4 characters per token) is used to approximate the token count.
 */
async function check_prompt_token_length(
	prompt: string,
	llm: LlmConfig,
	maxTokensOverride?: number
): Promise<{ limitExceeded: boolean; tokenCount: number; maxTokens: number } | MsgToUser> {
	const maxTokens = maxTokensOverride ?? llm.model?.maxTokens
	if (typeof maxTokens !== 'number' || !Number.isFinite(maxTokens) || maxTokens <= 0) {
		return {
			type: 'text',
			text: 'LLM model configuration is missing a valid maxTokens value in serverconfig.'
		} as MsgToUser
	}
	const tokenCount: number = Math.ceil(prompt.length / 4) // Will later work on a more accurate tokenization method, but this is a reasonable approximation for now.
	return { limitExceeded: tokenCount > maxTokens, tokenCount, maxTokens }
}

// Normalizing the whole prompt risks collapsing distinct embedded literal content (e.g. two
// datasets whose dictionaries differ only by case) into the same cache key. When the caller passes
// rawPhrase (the free-typed user phrase embedded in the prompt), only that substring is normalized
// for the key, using its last occurrence (closest to how prompts embed it near the end, after any
// literal dictionary content); everything else stays literal. Without rawPhrase, the literal prompt
// is used as-is.
function buildCacheKeyPrompt(prompt: string, rawPhrase?: string): string {
	if (!rawPhrase) return prompt
	const idx = prompt.lastIndexOf(rawPhrase)
	if (idx === -1) return prompt
	const normalized = rawPhrase.toLowerCase().replace(/\s+/g, ' ').trim()
	return prompt.slice(0, idx) + normalized + prompt.slice(idx + rawPhrase.length)
}

export async function route_to_appropriate_llm_provider(
	prompt: string,
	llm: LlmConfig,
	modelOverride?: ModelConfig,
	rawPhrase?: string
): Promise<string | MsgToUser> {
	const modelCfg = modelOverride ?? llm.model
	const model = modelCfg?.modelName
	if (!model) {
		return {
			type: 'text',
			text: 'LLM model configuration is missing a valid modelName value in serverconfig.'
		} as MsgToUser
	}
	if (!modelCfg.maxTokens) {
		return {
			type: 'text',
			text: 'The model is missing a maxTokens value in serverconfig.'
		} as MsgToUser
	}
	const tokenLengthResult = await check_prompt_token_length(prompt, llm, modelCfg?.maxTokens)
	if (isMsgToUser(tokenLengthResult)) return tokenLengthResult
	if (tokenLengthResult.limitExceeded) {
		return {
			type: 'text',
			text: `Prompt exceeds maximum token length for the selected model. Token count for the prompt: ${tokenLengthResult.tokenCount}. Max token limit for ${model} is ${tokenLengthResult.maxTokens}.`
		} as MsgToUser
	}
	// Hashed instead of using the literal prompt text as the key: a prompt can embed a whole
	// dictionary dump for term-resolution calls, and the key is retained for as long as its cache
	// entry survives — a hash keeps that bounded to a fixed size regardless of prompt length.
	const cacheKey = `${llm.provider}:${model}:${crypto
		.createHash('sha256')
		.update(buildCacheKeyPrompt(prompt, rawPhrase))
		.digest('hex')}`
	const cached = llmResponseCache.get(cacheKey)
	if (cached !== undefined) {
		mayLog('LLM response cache hit')
		return cached
	}
	let response: string | MsgToUser
	if (llm.provider === 'SJ') {
		// Local SJ server
		response = await call_sj_llm(prompt, model, llm.api)
	} else if (llm.provider === 'ollama') {
		// Ollama server
		response = await call_ollama_llm(prompt, model, llm.api)
	} else if ((llm.provider as string) === 'azure') {
		// Azure server
		if (!llm.apiToken) throw 'Azure provider requires apiToken'
		response = await call_azure_llm(prompt, model, llm.api, llm.apiToken)
	} else {
		throw 'Unknown LLM provider'
	}
	if (isMsgToUser(response)) return response
	const json = getJsonText(response)
	// a malformed response is not cached, since it would be returned again on each retry of the prompt
	if (json === null) return response
	llmResponseCache.set(cacheKey, json)
	return json
}

// The json of a response, without the markdown code fence that a model may add around it, which most callers do not
// accept; null when it is malformed. Every prompt asks for json, or for an integer which is also valid json.
function getJsonText(response: string): string | null {
	const text = response
		.trim()
		.replace(/^```(json)?/i, '')
		.replace(/```$/, '')
		.trim()
	try {
		JSON.parse(text)
		return text
	} catch {
		return null
	}
}

export async function route_to_appropriate_embedding_provider(
	templates: string[],
	llm: LlmConfig
): Promise<number[][]> {
	try {
		let response: any
		if (llm.EmbeddingProvider == 'SJ') {
			// Local SJ server
			response = await callSjEmbedding(templates, llm.embeddingModelName, llm.EmbeddingProviderApi)
		} else if (llm.EmbeddingProvider == 'ollama') {
			// Ollama server
			response = await callOllamaEmbedding(templates, llm.embeddingModelName, llm.EmbeddingProviderApi)
		} else if (llm.EmbeddingProvider == 'huggingface') {
			// HuggingFace Inference API
			if (!llm.EmbeddingProviderApiToken) throw 'HuggingFace provider requires apiToken in LlmConfig'
			response = await callHuggingFaceEmbedding(
				templates,
				llm.embeddingModelName,
				llm.EmbeddingProviderApi,
				llm.EmbeddingProviderApiToken
			)
		} else if (llm.EmbeddingProvider == 'azure') {
			// Azure OpenAI-compatible embeddings endpoint
			if (!llm.EmbeddingProviderApiToken)
				throw 'Azure embedding provider requires EmbeddingProviderApiToken in LlmConfig'
			response = await callAzureEmbedding(
				templates,
				llm.embeddingModelName,
				llm.EmbeddingProviderApi,
				llm.EmbeddingProviderApiToken
			)
		} else {
			throw `Unknown embedding LLM provider: "${llm.EmbeddingProvider}"`
		}
		return response
	} catch (error) {
		throw 'Error in route_to_appropriate_embedding_provider: ' + error
	}
}

async function call_sj_llm(prompt: string, model_name: string, apilink: string): Promise<string | MsgToUser> {
	const temperature = 0.01
	const top_p = 0.95
	const timeout = 200000
	const max_new_tokens = 512
	// const TOP_LOGPROBS = 2
	const payload = {
		inputs: [
			{
				model_name: model_name,
				inputs: {
					text: prompt,
					max_new_tokens: max_new_tokens,
					temperature: temperature,
					top_p: top_p
					// logprobs: TOP_LOGPROBS
				}
			}
		]
	}

	try {
		const response = await xfetch(apilink, {
			method: 'POST',
			body: payload,
			headers: { 'Content-Type': 'application/json' },
			timeout,
			retry: { methods: ['post'] }
		})

		if (response.outputs && response.outputs[0] && response.outputs[0].generated_text) {
			const result = response.outputs[0].generated_text
			return result
		} else {
			return {
				type: 'text',
				text: 'Error: Received an unexpected response format:' + JSON.stringify(response)
			}
		}
	} catch (error: unknown) {
		console.error('SJ API request failed. Underlying error:', error)
		if (error && typeof error == 'object' && 'cause' in error)
			console.error('Cause:', (error as { cause?: unknown }).cause)
		// Return a user-facing message instead of throwing, so the UI can surface the failure.
		return {
			type: 'text',
			text: 'SJ API request failed: ' + ((error as { message?: string })?.message ?? error)
		}
		// throw 'SJ API request failed:' + error
	}
}

// Commented out for now. May uncomment later if we use any of the logic from embeddingClassifier.ts for downstream individual plot agents for the bottom-k approach
export async function callSjEmbedding(texts: string[], modelName: string, api: string): Promise<number[][]> {
	const response = await xfetch(api, {
		method: 'POST',
		body: {
			inputs: [{ model_name: modelName, inputs: { text: texts } }]
		},
		headers: { 'Content-Type': 'application/json' },
		timeout: 200000,
		retry: { methods: ['post'] }
	})
	if (response.outputs?.[0]?.embeddings) return response.outputs[0].embeddings
	const apiError = response.outputs?.[0]?.error
	if (apiError) throw new Error(`SJ embedding API error: ${apiError}`)
	throw new Error(`Unexpected response format from SJ embedding API: ${JSON.stringify(response)}`)
}

export async function callOllamaEmbedding(texts: string[], modelName: string, api: string): Promise<number[][]> {
	const result = await xfetch(api + '/api/embed', {
		method: 'POST',
		body: { model: modelName, input: texts },
		headers: { 'Content-Type': 'application/json' },
		timeout: 200000,
		retry: { methods: ['post'] }
	})
	if (result?.embeddings?.length > 0) {
		if (result.embeddings.length !== texts.length) throw new Error('Embedding count mismatch')
		return result.embeddings
	}
	throw new Error('Unexpected response format from Ollama embedding API')
}

const HF_FALLBACK_MODEL = 'sentence-transformers/all-MiniLM-L6-v2'

export async function callHuggingFaceEmbedding(
	texts: string[],
	modelName: string,
	api: string,
	apiToken: string
): Promise<number[][]> {
	const url = api.replace('modelName', modelName) // Replace "modelName" in the URL with the actual model name
	const result = await xfetch(url, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiToken}`,
			'Content-Type': 'application/json'
		},
		body: { inputs: texts },
		timeout: 200000,
		retry: { methods: ['post'] }
	})

	if (result?.error && modelName !== HF_FALLBACK_MODEL) {
		mayLog(`Model ${modelName} returned error — falling back to ${HF_FALLBACK_MODEL}`)
		return callHuggingFaceEmbedding(texts, HF_FALLBACK_MODEL, api, apiToken)
	}

	if (result?.error) {
		throw new Error(`HuggingFace API error: ${JSON.stringify(result.error)}`)
	}

	return (result as any[]).map(item => {
		if (Array.isArray(item[0])) {
			const matrix = item as number[][]
			const vec = new Array<number>(matrix[0].length).fill(0)
			for (const row of matrix) row.forEach((v, i) => (vec[i] += v))
			return vec.map(v => v / matrix.length)
		}
		return item as number[]
	})
}

const AZURE_EMBEDDING_RATE_LIMIT_RETRY_DELAY_MS = 60000
const AZURE_EMBEDDING_MAX_RETRIES = 3
const AZURE_EMBEDDING_TIMEOUT_MS = 200000

// Azure's RateLimitReached error includes a "retry after N seconds" hint in its message, usually much
// shorter than a flat worst-case wait; fall back to the flat default when the message doesn't match.
function parseAzureRetryDelayMs(message: unknown): number {
	const match = typeof message === 'string' && message.match(/retry after (\d+) seconds?/i)
	return match ? Number(match[1]) * 1000 : AZURE_EMBEDDING_RATE_LIMIT_RETRY_DELAY_MS
}

export async function callAzureEmbedding(
	texts: string[],
	modelName: string,
	apilink: string,
	apiToken: string
): Promise<number[][]> {
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await ezFetch(apilink, {
				method: 'POST',
				body: { model: modelName, input: texts },
				headers: { 'Content-Type': 'application/json', 'api-key': apiToken },
				// native fetch, which ezFetch uses, has no timeout option
				signal: AbortSignal.timeout(AZURE_EMBEDDING_TIMEOUT_MS)
			})
			if (response?.data?.length === texts.length) return response.data.map((d: any) => d.embedding)
			throw new Error(`Unexpected response format from Azure embedding API: ${JSON.stringify(response)}`)
		} catch (error: any) {
			const isRateLimited = error?.error?.code === 'RateLimitReached'
			if (!isRateLimited || attempt >= AZURE_EMBEDDING_MAX_RETRIES) throw error
			const delayMs = parseAzureRetryDelayMs(error.error.message)
			mayLog(
				`Azure embedding request rate-limited, retrying in ${delayMs / 1000}s (attempt ${
					attempt + 1
				}/${AZURE_EMBEDDING_MAX_RETRIES})`
			)
			await new Promise(resolve => setTimeout(resolve, delayMs))
		}
	}
}

async function call_azure_llm(
	prompt: string,
	modelName: string,
	apilink: string,
	apiToken: string
): Promise<string | MsgToUser> {
	const timeout = 200000
	const max_completion_tokens = 5000
	const temperature = 0.01
	const payload = {
		model: modelName,
		temperature: temperature,
		messages: [
			{ role: 'system', content: 'You are a helpful assistant' },
			{ role: 'user', content: prompt }
		],
		max_completion_tokens
	}
	try {
		const response = await xfetch(apilink, {
			method: 'POST',
			body: payload,
			headers: {
				'Content-Type': 'application/json',
				'api-key': apiToken
			},
			timeout,
			retry: { methods: ['post'] }
		})
		const content = response?.choices?.[0]?.message?.content
		if (content && content.length > 0) return content
		return {
			type: 'text',
			text: 'Error: Received an unexpected response format:' + JSON.stringify(response)
		} as MsgToUser
	} catch (error) {
		console.log(error)
		return {
			type: 'text',
			text: 'Azure API request failed:' + (error instanceof Error ? error.message : String(error))
		} as MsgToUser
	}
}

async function call_ollama_llm(prompt: string, model_name: string, apilink: string): Promise<string | MsgToUser> {
	const temperature = 0.01
	const top_p = 0.95
	const timeout = 200000
	const payload = {
		model: model_name,
		messages: [{ role: 'user', content: prompt }],
		raw: false,
		stream: false,
		keep_alive: 15, //Keep the LLM loaded for 15mins
		options: {
			top_p: top_p,
			temperature: temperature,
			num_ctx: 10000
		}
	}

	try {
		const result = await xfetch(apilink + '/api/chat', {
			method: 'POST',
			body: payload,
			headers: { 'Content-Type': 'application/json' },
			timeout,
			retry: { methods: ['post'] }
		})
		if (result && result.message && result.message.content && result.message.content.length > 0)
			return result.message.content
		else {
			throw 'Error: Received an unexpected response format:' + result
		}
	} catch (error) {
		return {
			type: 'text',
			text: 'Ollama API request failed:' + (error instanceof Error ? error.message : String(error))
		}
	}
}
