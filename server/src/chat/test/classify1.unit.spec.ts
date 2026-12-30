import tape from 'tape'
import http from 'http'
import type { AddressInfo } from 'net'
import type { LlmConfig } from '#types'
import { classifyQueryAndPlotType } from '../classify1.ts'
import { isMsgToUser } from '../scaffoldTypes.ts'

/* Tests (classifyQueryAndPlotType(), with a local http server as the LLM provider)
	- a plot query has its plot type; the other categories have none
	- one LLM call per query
	- a malformed response is a message to the user
	- a plot without a plot type throws
*/

let llmResponse = ''
let numCalls = 0
const server = http.createServer((req, res) => {
	req.resume().on('end', () => {
		numCalls++
		res.setHeader('content-type', 'application/json')
		res.end(JSON.stringify({ message: { content: llmResponse } }))
	})
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const modelConfig = { modelName: 'test', maxTokens: 10000 }
const llm = {
	provider: 'ollama',
	api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
	model: modelConfig,
	classifierModelConfig: modelConfig
} as unknown as LlmConfig

/** the queries differ between the tests, since a response is cached by its prompt */
async function classify(query: string, response: string) {
	llmResponse = response
	numCalls = 0
	return await classifyQueryAndPlotType(query, llm)
}

tape('\n', t => {
	t.comment('-***- chat/classify1 -***-')
	t.end()
})

tape('categories', async t => {
	t.deepEqual(
		await classify('show TP53 expression', '{"category":"plot","plotType":"summary"}'),
		{ type: 'plot', plotType: 'summary' },
		'should return the plot type of a plot query'
	)
	t.equal(numCalls, 1, 'should call the LLM once')
	t.deepEqual(await classify('hello', '{"category":"notplot","plotType":null}'), { type: 'notplot' })
	t.deepEqual(await classify('is there survival data?', '{"category":"binaryQuery","plotType":null}'), {
		type: 'binaryQuery'
	})
	t.end()
})

tape('unusable responses', async t => {
	t.ok(isMsgToUser(await classify('malformed', 'plot')), 'should return a message when the response is not json')
	try {
		await classify('no plot type', '{"category":"plot","plotType":null}')
		t.fail('should throw')
	} catch (e: any) {
		t.match(e.message, /plotType is missing/, 'should throw when a plot has no plot type')
	}
	t.end()
})

tape.onFinish(() => server.close())
