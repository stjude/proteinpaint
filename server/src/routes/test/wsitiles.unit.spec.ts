import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { api, fileWritingActions, cellAnnotationsFile } from '../wsitiles.ts'
import { withTpFileLogin } from '#src/test/testRoutes.js'

/**
 * Tests
 * 		the actions that write a file, with features.disableFileCache
 * 		direct path mode with the path list
 */

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- routes/wsitiles specs -***-')
	test.end()
})

tape('features.disableFileCache', async function (test) {
	const features = serverconfig.features
	serverconfig.features = { ...features, disableFileCache: true, wsi: { allowDirectSlidePath: true } }
	try {
		const handler = withTpFileLogin((api.methods.get as any).init({ genomes: {} }))
		for (const action of fileWritingActions) {
			const res = fakeRes()
			await handler({ params: { action }, query: {} }, res)
			test.deepEqual(
				[res.statusCode, res.body],
				[400, { status: 'error', error: 'This server does not support this request.' }],
				`should reject the ${action} action before python runs`
			)
		}
		const res = fakeRes()
		await handler({ params: { action: 'meta' }, query: {} }, res)
		test.notEqual(res.statusCode, 400, 'should not reject an action that writes no file')
	} finally {
		serverconfig.features = features
	}
	test.end()
})

tape('direct path mode with the path list', async function (test) {
	const features = serverconfig.features
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.features = { ...features, wsi: { allowDirectSlidePath: true } }
	// a data directory with the files of this test, which are not slides
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wsitilesSpec-')))
	for (const file of ['listed/a.svs', 'listed/a.h5ad', 'other/a.svs', 'other/a.h5ad']) {
		fs.mkdirSync(path.dirname(path.join(tp, 'wsitilesSpec', file)), { recursive: true })
		fs.writeFileSync(path.join(tp, 'wsitilesSpec', file), 'x')
	}
	serverconfig.tpmasterdir = tp
	// as an entry that is written by hand: a path of the list without a dataset
	const whiteListPaths = serverconfig.whiteListPaths
	serverconfig.whiteListPaths = ['wsitilesSpec/listed/', ...(whiteListPaths || [])]
	const illegal = [400, { kind: 'error', error: 'illegal file path' }]
	try {
		const handler = withTpFileLogin((api.methods.get as any).init({ genomes: {} }))
		{
			const res = fakeRes()
			await handler(
				{ params: { action: 'annotations' }, query: { slide: 'wsitilesSpec/other/a.svs', file: 'x.h5ad' } },
				res
			)
			test.deepEqual([res.statusCode, res.body], illegal, 'should reject a slide that is not in the path list')
		}
		{
			const res = fakeRes()
			await handler({ params: { action: 'meta' }, query: { slide: 'wsitilesSpec/listed/none.svs' } }, res)
			test.deepEqual(
				[res.statusCode, res.body],
				[404, { kind: 'error', error: 'cannot read file' }],
				'should reject a slide that is missing'
			)
		}
		{
			const res = fakeRes()
			await handler(
				{
					params: { action: 'meta' },
					query: { slide: 'wsitilesSpec/listed/a.svs', cellAnnotations: 'wsitilesSpec/other/a.h5ad' }
				},
				res
			)
			// the files of this test are not slides: the handler of the route answers, with its own error
			test.notDeepEqual(
				[res.statusCode, res.body],
				illegal,
				'should not reject a request for its file of cell annotations, which is optional'
			)
		}
		// the file of cell annotations of a meta request, which the handler reads only when it is available
		for (const [cellAnnotations, expected, message] of [
			[
				'wsitilesSpec/other/a.h5ad',
				'path escapes the slide folder',
				'should not read a file that is not in the path list'
			],
			['wsitilesSpec/listed/none.h5ad', 'cannot read file', 'should not read a file that is missing'],
			['wsitilesSpec/listed/a.svs', 'not a .h5ad', 'should not read a file of another type'],
			[
				'wsitilesSpec/listed/a.h5ad',
				path.join(tp, 'wsitilesSpec/listed/a.h5ad'),
				'should give the path of a listed file'
			]
		]) {
			let result
			const read = withTpFileLogin(async req => {
				try {
					result = await cellAnnotationsFile(req, {}, tp)
				} catch (e: any) {
					result = e?.error || e?.message || e
				}
			})
			await read({ query: { slide: 'wsitilesSpec/listed/a.svs', cellAnnotations } }, fakeRes())
			test.equal(result, expected, message)
		}
		// each action that takes a companion file
		for (const action of [
			'boundaries',
			'annotations',
			'genecounts',
			'genenames',
			'nhood',
			'similar',
			'cellcount',
			'overlaytile'
		]) {
			const res = fakeRes()
			await handler(
				{
					params: { action, z: '0', x: '0', y: '0' },
					query: { slide: 'wsitilesSpec/listed/a.svs', file: 'wsitilesSpec/other/a.h5ad' }
				},
				res
			)
			test.deepEqual(
				[res.statusCode, res.body],
				illegal,
				`${action} should reject a companion file that is not in the path list`
			)
		}
		{
			const res = fakeRes()
			await handler(
				{
					params: { action: 'annotations' },
					query: { slide: 'wsitilesSpec/listed/a.svs', file: 'wsitilesSpec/listed/a.h5ad', types: '1' }
				},
				res
			)
			// the files of this test are not slides: the handler of the route answers, with its own error
			test.equal(res.body?.status, 'error', 'should let a listed slide and companion file reach the handler')
			test.notOk(
				/illegal file path|escapes|cannot read file/.test(String(res.body?.error)),
				`should not answer them with an error of a path: ${res.body?.error}`
			)
		}
	} finally {
		serverconfig.features = features
		serverconfig.tpmasterdir = tpmasterdir
		serverconfig.whiteListPaths = whiteListPaths
		fs.rmSync(tp, { recursive: true, force: true })
	}
	test.end()
})

function fakeRes() {
	const res: any = {
		status(code) {
			res.statusCode = code
			return res
		},
		send(body) {
			res.body = body
			return res
		},
		json(body) {
			res.body = body
			return res
		}
	}
	return res
}
