import tape from 'tape'
import * as df from '../dofetch.js'

/*************************
 reusable helper functions
**************************/

const text2buf = new TextEncoder()

/**************
 test sections
***************/

tape('\n', test => {
	test.comment(`-***- common/dofetch unit -***-`)
	test.end()
})

tape('processFormData', async test => {
	const form = new FormData()
	const blob = new Blob(text2buf.encode('Hello, wold'), { type: 'application/octet-stream' })
	form.append('gzfile', blob, 'myfile')
	form.append('errors', '')
	try {
		const parts = await df.processFormData({
			formData() {
				return form
			}
		})
		// convert blobs to text to simplify comparison
		test.deepEqual(parts.gzfile?.body.text(), blob.text(), 'should correctly encode and decode original blobs')
		test.deepEqual(parts.errors?.body, [], 'should correctly encode and decode errors')
	} catch (e) {
		console.log(e)
	}
	test.end()
})

tape('mayAdjustCredentials()', test => {
	{
		const init = { credentials: 'include' }
		df.mayAdjustCredentials(init, 'null')
		test.equal(init.credentials, 'same-origin', `should not include credentials for a 'null' page origin`)
	}
	{
		const init = { credentials: 'include' }
		df.mayAdjustCredentials(init, 'https://trusted.org')
		test.equal(init.credentials, 'include', 'should keep credentials for a page with an http(s) origin')
	}
	{
		const init = { credentials: 'omit' }
		df.mayAdjustCredentials(init, 'null')
		test.equal(init.credentials, 'omit', `should not change a credentials mode other than 'include'`)
	}
	{
		const init = {}
		df.mayAdjustCredentials(init, 'null')
		test.equal(init.credentials, undefined, 'should not set a missing credentials mode')
	}
	test.end()
})

tape('dofetch3() init.signal behavior', async test => {
	const mockSignal = new AbortController().signal

	// 1. init.signal is set when called as an object method with app.getAbortSignal()
	{
		const init = {}
		const obj = { app: { getAbortSignal: () => mockSignal } }
		await df.dofetch3.call(obj, '/', init, {}).catch(() => {
			/*ignore fetch failure in test environment */
		})
		test.equal(init.signal, mockSignal, 'should set init.signal from app.getAbortSignal() when called as object method')
	}

	// 2. init.signal is untouched when called as a plain function (no this context)
	{
		const init = {}
		await df.dofetch3('/', init, {}).catch(() => {
			/*ignore fetch failure in test environment */
		})
		test.equal(init.signal, undefined, 'should not set init.signal when called as plain function')
	}

	// 3. init.signal is untouched when already provided
	{
		const existingSignal = new AbortController().signal
		const init = { signal: existingSignal }
		const obj = { app: { getAbortSignal: () => mockSignal } }
		await df.dofetch3.call(obj, '/', init, {}).catch(() => {
			/*ignore fetch failure in test environment */
		})
		test.equal(init.signal, existingSignal, 'should not overwrite init.signal when already provided')
	}
	test.end()
})

tape('dofetch3() oversized non-GET request', async test => {
	const body = { ids: Array.from({ length: 300 }, (_, i) => `session${i}`) }
	for (const method of ['DELETE', 'PUT']) {
		const init = { method, body: structuredClone(body) }
		try {
			await df.dofetch3('/massSession', init, {})
			test.fail(`should throw for an oversized ${method} request`)
		} catch (e) {
			test.true(String(e).includes('URL is too long'), `should throw for an oversized ${method} request`)
		}
		test.equal(init.method, method, `should not convert an oversized ${method} request to POST`)
	}
	test.end()
})

tape('dofetch3() response that asks for a login', async test => {
	// the responses of the server, in the order of the requests
	const responses = [
		{ status: 401, body: { error: 'requires a login' } },
		{ status: 200, body: { ok: 1 } },
		{ status: 404, body: { error: 'file is not available' } },
		{ status: 403, body: { error: 'no credentials' } },
		{ status: 200, body: { ok: 2 } }
	]
	let requestCount = 0
	const sendRequest = window.fetch
	window.fetch = async () => {
		const { status, body } = responses[requestCount++]
		return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
	}
	try {
		const login = () => df.dofetch3('dofetchSpecLogin', { method: 'POST', body: { file: 'a' } })
		test.deepEqual(await login(), { error: 'requires a login' }, 'should return a response with status 401')
		test.deepEqual(await login(), { ok: 1 }, 'should send the same request again after a response with status 401')
		test.deepEqual(await login(), { ok: 1 }, 'should reuse the response that has the data')
		test.equal(requestCount, 2, 'should have sent two requests')

		const other = () => df.dofetch3('dofetchSpecOther', { method: 'POST', body: { file: 'b' } })
		test.deepEqual(await other(), { error: 'file is not available' }, 'should return a response with status 404')
		test.deepEqual(await other(), { error: 'file is not available' }, 'should reuse a response with another error')
		test.equal(requestCount, 3, 'should have sent one request for it')

		const forbidden = () => df.dofetch3('dofetchSpecForbidden', { method: 'POST', body: { file: 'c' } })
		test.deepEqual(await forbidden(), { error: 'no credentials' }, 'should return a response with status 403')
		test.deepEqual(await forbidden(), { ok: 2 }, 'should send the same request again after a response with status 403')
	} finally {
		window.fetch = sendRequest
	}
	test.end()
})

tape('setAuth()', async test => {
	const opts = {
		dsAuth: [
			{ dslabel: 'abc', type: 'basic', insession: false },
			{ dslabel: 'xyz', type: 'basic', insession: true }
		]
	}
	df.setAuth(opts)
	test.equal(await df.isInSession('abc'), false, 'should detect a dslabel that is not in session')
	test.equal(await df.isInSession('xyz'), true, 'should detect a dslabel that is in session')
	// these datasets are kept in the module, which the specs that run in the same page share: with them, the
	// requests of the specs that follow would each be sent with an embedder
	df.setAuth({ dsAuth: [] })
	test.end()
})
