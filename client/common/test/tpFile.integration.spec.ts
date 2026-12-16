import tape from 'tape'
import { getTpFile, getTpFileJson, getTpFileText, getTpFileImage } from '../tpFile.ts'
import { dofetch2, setAuth, setTokenByDsRoute, getSavedToken } from '../dofetch.js'

/*
Tests:
	a file of a dataset by the name of its entry
	a file of a dataset by its path
	a saved session by its path alone
	a path alone is requested as the content that the caller needs
	a file that is not sent
	a saved session of a dataset with a login, by its path alone

Uses the TermdbTest and ProtectedTest datasets of the test server.
*/

const genome = 'hg38-test'
const dslabel = 'TermdbTest'
const dir = 'files/hg38/TermdbTest'
const protectedSession = 'files/hg38/ProtectedTest/sessions/barchart.json'

tape('\n', test => {
	test.comment(`-***- common/tpFile integration -***-`)
	test.end()
})

tape('a file of a dataset by the name of its entry', async test => {
	const data: any = await getTpFile({ by: 'name', genome, dslabel, kind: 'matrixPlot', name: 'Matrix plot' })
	test.equal(data.error, undefined, 'should not respond with an error')
	test.equal(data.kind, 'matrixPlot', 'should respond with the kind of the file')
	test.equal(typeof data.json, 'object', 'should respond with the parsed JSON')
	test.deepEqual(
		await getTpFileJson({ by: 'name', genome, dslabel, kind: 'matrixPlot', name: 'Matrix plot' }),
		data,
		'getTpFileJson() should give the same'
	)

	const unknown: any = await getTpFile({ by: 'name', genome, dslabel, kind: 'matrixPlot', name: 'not a plot' })
	test.equal(unknown.kind, 'error', 'should respond with the kind error for a name that is not an entry')
	test.equal(typeof unknown.error, 'string', 'should respond with an error for a name that is not an entry')
	test.equal(unknown.json, undefined, 'should not respond with content for a name that is not an entry')
	test.end()
})

tape('a file of a dataset by its path', async test => {
	const data: any = await getTpFile({ by: 'dsPath', genome, dslabel, file: `${dir}/sessions/barchart.json` })
	test.equal(data.kind, 'massSession', 'should respond with the kind of the folder of the file')
	test.equal(data.json?.vocab?.dslabel, dslabel, 'should respond with the session')

	const other: any = await getTpFile({ by: 'dsPath', genome, dslabel, file: `${dir}/TermdbTest_embeddings.txt` })
	test.equal(typeof other.error, 'string', 'should respond with an error for a path that is not sent by this request')

	const image = await getTpFileImage({ by: 'dsPath', genome, dslabel, file: `${dir}/sessions/barchart.json` })
	test.deepEqual(
		image,
		{ kind: 'error', error: 'file is not an image' },
		'getTpFileImage() should give an error for a file of a dataset that is not an image'
	)
	test.end()
})

tape('a saved session by its path alone', async test => {
	const file = `${dir}/sessions/barchart.json`
	const data: any = await getTpFile({ by: 'path', file, format: 'json' })
	test.equal(data.kind, 'massSession', 'should respond with the kind of a session')
	test.equal(data.json?.vocab?.dslabel, dslabel, 'should respond with the session')
	test.deepEqual(await getTpFileJson(file), data, 'getTpFileJson() should give the same, for the path as a string')
	test.end()
})

tape('a path alone is requested as the content that the caller needs', async test => {
	const file = `${dir}/sessions/barchart.json`
	for (const [name, get] of [
		['getTpFileText', getTpFileText],
		['getTpFileImage', getTpFileImage]
	] as const) {
		const data: any = await get(file)
		test.equal(data.kind, 'error', `${name}() should give an error for a session, which is sent only as JSON`)
		test.deepEqual(Object.keys(data).sort(), ['error', 'kind'], `${name}() should give no content for it`)
	}
	test.end()
})

tape('a file that is not sent', async test => {
	for (const file of ['files/hg38/TermdbTest/missing.json', '../x.txt', 'files/not-listed/x.txt']) {
		for (const get of [getTpFileJson, getTpFileText, getTpFileImage]) {
			const data: any = await get(file)
			test.equal(typeof data.error, 'string', `${get.name}() should give an error for file=${file}`)
			test.deepEqual(
				Object.keys(data).sort(),
				['error', 'kind'],
				`${get.name}() should give no content for file=${file}`
			)
		}
	}
	test.end()
})

tape('a saved session of a dataset with a login, by its path alone', async test => {
	const protectedDs = 'ProtectedTest'
	setTokenByDsRoute(protectedDs, 'termdb', null)
	const { dsAuth } = await dofetch2('genomes')
	setAuth({ dsAuth })

	const without: any = await getTpFileJson(protectedSession)
	test.equal(typeof without.error, 'string', 'should give an error without a login')
	test.equal(without.kind, 'loginRequired', 'should say that a login is required')
	test.equal(without.dslabel, protectedDs, 'should name the dataset to log in to')
	test.equal(without.json, undefined, 'should not give the session without a login')

	// the token that an embedder would give, see /demoToken in the barchart integration spec
	const role = 'user'
	const host = window['testHost'] || 'http://localhost:3000'
	const res = await fetch(`${host}/demoToken`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ genome, dslabel: protectedDs, role })
	}).then(r => r.json())
	const jwt = res.fakeTokensByRole?.[role]
	test.ok(jwt, 'should get a demo token')

	setAuth({ dsAuth, getDatasetAccessToken: () => jwt })
	const withLogin: any = await getTpFileJson(protectedSession)
	test.equal(withLogin.error, undefined, 'should not give an error after the login of the named dataset')
	test.equal(withLogin.json?.vocab?.dslabel, protectedDs, 'should give the session after the login')

	// the session of the dataset is saved, and is sent with the next request of the path alone
	setAuth({ dsAuth })
	const again: any = await getTpFileJson(protectedSession)
	test.equal(again.json?.vocab?.dslabel, protectedDs, 'should give the session with the saved login')

	// end the session of this test, so that a later test of this dataset starts without a login
	const saved = getSavedToken(protectedDs, 'termdb')
	await fetch(`${host}/dslogout`, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json', authorization: `Bearer ${btoa(saved)}` },
		body: JSON.stringify({ dslabel: protectedDs, route: 'termdb', embedder: location.hostname })
	})
	setTokenByDsRoute(protectedDs, 'termdb', null)
	const after: any = await getTpFileJson(protectedSession)
	test.equal(after.dslabel, protectedDs, 'should name the dataset to log in to again, after the session ended')
	test.equal(after.json, undefined, 'should not give the session after the session ended')
	test.end()
})
