import tape from 'tape'
import http from 'http'
import type { AddressInfo } from 'net'
import type { LlmConfig } from '#types'
import { route_to_appropriate_llm_provider, callAzureEmbedding } from '../routeAPIcall.ts'

/* Tests, with a local http server as the provider

callAzureEmbedding()
	- a request without a response is aborted after the timeout

the response cache of route_to_appropriate_llm_provider()
	- a json response is cached, also an integer
	- json in a markdown code fence is returned and cached without the fence
	- a malformed response is not cached, so that a retry can succeed
	- the case and whitespace of rawPhrase are ignored, but not those of the rest of the prompt
*/

const llmResponses: string[] = []
let numCalls = 0
const server = http.createServer((req, res) => {
	req.resume().on('end', () => {
		numCalls++
		res.setHeader('content-type', 'application/json; charset=utf-8')
		res.end(JSON.stringify({ message: { content: llmResponses.shift() ?? '{"unexpected":"call"}' } }))
	})
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const llm = {
	provider: 'ollama',
	api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
	model: { modelName: 'test', maxTokens: 1000 }
} as unknown as LlmConfig

/** set what the LLM returns to the next calls */
function mockLlm(...responses: string[]) {
	llmResponses.splice(0, Infinity, ...responses)
	numCalls = 0
}

tape('\n', t => {
	t.comment('-***- chat/routeAPIcall -***-')
	t.end()
})

for (const response of ['{"term":"Sex"}', '2']) {
	tape(`json response is cached: ${JSON.stringify(response)}`, async t => {
		const prompt = `cached ${response}`
		mockLlm(response)
		t.equal(await route_to_appropriate_llm_provider(prompt, llm), response, 'should return the response')
		t.equal(await route_to_appropriate_llm_provider(prompt, llm), response, 'should return it again')
		t.equal(numCalls, 1, 'should call the LLM once')
		t.end()
	})
}

tape('code fence is removed', async t => {
	for (const fence of ['```json', '```']) {
		const prompt = `fenced ${fence}`
		mockLlm(`${fence}\n{"term":"Sex"}\n\`\`\`\n`)
		t.equal(await route_to_appropriate_llm_provider(prompt, llm), '{"term":"Sex"}', 'should return only the json')
		t.equal(await route_to_appropriate_llm_provider(prompt, llm), '{"term":"Sex"}', 'should return it again')
		t.equal(numCalls, 1, 'should call the LLM once')
	}
	t.end()
})

tape('malformed response is not cached', async t => {
	mockLlm('{"term":"Se', '{"term":"Sex"}')
	t.equal(await route_to_appropriate_llm_provider('retry', llm), '{"term":"Se', 'should return what the LLM returned')
	t.equal(await route_to_appropriate_llm_provider('retry', llm), '{"term":"Sex"}', 'should call the LLM again')
	t.end()
})

tape('cache key', async t => {
	mockLlm('1', '2')
	await route_to_appropriate_llm_provider('Term: Age. Phrase: patient age', llm, undefined, 'patient age')
	t.equal(
		await route_to_appropriate_llm_provider('Term: Age. Phrase: Patient  AGE', llm, undefined, 'Patient  AGE'),
		'1',
		'should ignore the case and whitespace of the phrase'
	)
	t.equal(
		await route_to_appropriate_llm_provider('Term: age. Phrase: patient age', llm, undefined, 'patient age'),
		'2',
		'should not ignore the case of the rest of the prompt'
	)
	t.end()
})

tape('callAzureEmbedding() timeout', async t => {
	t.timeoutAfter(5000)
	const stalled = http.createServer(() => {}) // never responds
	await new Promise<void>(resolve => stalled.listen(0, '127.0.0.1', resolve))
	const { timeout } = AbortSignal
	let ms = 0
	AbortSignal.timeout = _ms => {
		ms = _ms
		return timeout.call(AbortSignal, 50)
	}
	try {
		await callAzureEmbedding(['text'], 'test', `http://127.0.0.1:${(stalled.address() as AddressInfo).port}`, 'token')
		t.fail('should throw')
	} catch (e: any) {
		t.equal(e.name, 'TimeoutError', 'should throw when the provider does not respond in time')
		t.equal(ms, 200000, 'should wait 200 seconds')
	} finally {
		AbortSignal.timeout = timeout
		stalled.closeAllConnections()
		stalled.close()
	}
	t.end()
})

tape.onFinish(() => server.close())
