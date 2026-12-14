import tape from 'tape'
import serverconfig from '#src/serverconfig.js'
import { api } from '../visium.ts'
import { setGeneratedPaths, removeGeneratedPaths } from '#src/tpFiles/pathList.ts'

/**
 * Tests
 * 		direct path mode with the path list
 */

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- routes/visium specs -***-')
	test.end()
})

tape('direct path mode with the path list', async function (test) {
	const features = serverconfig.features
	serverconfig.features = { ...features, wsi: { allowDirectSlidePath: true } }
	const source = 'visium.spec'
	setGeneratedPaths(source, ['visiumSpec/listed/'])
	try {
		const handler = (api.methods.get as any).init({ genomes: {} })
		const listed = { image_file: 'visiumSpec/listed/a.png', spatial_data: 'visiumSpec/listed/a.h5ad' }
		for (const [key, value] of [
			['image_file', 'visiumSpec/other/a.png'],
			['spatial_data', 'visiumSpec/other/a.h5ad']
		]) {
			const res = fakeRes()
			await handler({ params: { action: 'image' }, query: { ...listed, [key]: value } }, res)
			test.deepEqual(
				[res.statusCode, res.body],
				[500, { status: 'error', error: 'illegal file path' }],
				`should reject a ${key} that is not in the path list`
			)
		}
		const res = fakeRes()
		await handler({ params: { action: 'image' }, query: listed }, res)
		test.match(String(res.body?.error), /ENOENT/, 'should let listed files reach the file read')
	} finally {
		serverconfig.features = features
		removeGeneratedPaths(source)
	}
	test.end()
})

function fakeRes() {
	const res: any = {
		set() {
			return res
		},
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
