import tape from 'tape'
import serverconfig from '#src/serverconfig.js'
import { api, fileWritingActions } from '../wsitiles.ts'
import { setGeneratedPaths, removeGeneratedPaths } from '#src/tpFiles/pathList.ts'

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
		const handler = (api.methods.get as any).init({ genomes: {} })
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
	serverconfig.features = { ...features, wsi: { allowDirectSlidePath: true } }
	const source = 'wsitiles.spec'
	setGeneratedPaths(source, ['wsitilesSpec/listed/'])
	try {
		const handler = (api.methods.get as any).init({ genomes: {} })
		{
			const res = fakeRes()
			await handler(
				{ params: { action: 'annotations' }, query: { slide: 'wsitilesSpec/other/a.svs', file: 'x.h5ad' } },
				res
			)
			test.deepEqual(
				[res.statusCode, res.body],
				[500, { status: 'error', error: 'illegal file path' }],
				'should reject a slide that is not in the path list'
			)
		}
		{
			const res = fakeRes()
			await handler(
				{
					params: { action: 'annotations' },
					query: { slide: 'wsitilesSpec/listed/a.svs', file: 'wsitilesSpec/other/a.h5ad', types: '1' }
				},
				res
			)
			test.deepEqual(
				[res.statusCode, res.body],
				[400, { status: 'error', error: 'annotations path escapes the slide folder' }],
				'should reject a companion file that is not in the path list'
			)
		}
		// each action that takes a companion file
		for (const [action, error] of [
			['boundaries', 'boundaries path escapes the slide folder'],
			['annotations', 'annotations path escapes the slide folder'],
			['genecounts', 'gene expression path escapes the slide folder'],
			['genenames', 'gene expression path escapes the slide folder'],
			['nhood', 'nhood path escapes the slide folder'],
			['similar', 'similar path escapes the slide folder'],
			['cellcount', 'cellcount path escapes the slide folder'],
			['overlaytile', 'overlaytile path escapes the slide folder']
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
				[400, { status: 'error', error }],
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
			// the files of this test do not exist
			test.match(
				String(res.body?.error),
				/^ENOENT.*wsitilesSpec\/listed\/a\.h5ad/,
				'should let a listed slide and companion file reach the file read'
			)
		}
	} finally {
		serverconfig.features = features
		removeGeneratedPaths(source)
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
