import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { api } from '../visium.ts'
import { withTpFileLogin } from '#src/test/testRoutes.js'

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
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.features = { ...features, wsi: { allowDirectSlidePath: true } }
	// a data directory with the files of this test
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'visiumSpec-')))
	for (const file of ['listed/a.png', 'listed/a.h5ad', 'other/a.png', 'other/a.h5ad']) {
		fs.mkdirSync(path.dirname(path.join(tp, 'visiumSpec', file)), { recursive: true })
		fs.writeFileSync(path.join(tp, 'visiumSpec', file), 'x')
	}
	serverconfig.tpmasterdir = tp
	// as an entry that is written by hand: a path of the list without a dataset
	const whiteListPaths = serverconfig.whiteListPaths
	serverconfig.whiteListPaths = ['visiumSpec/listed/', ...(whiteListPaths || [])]
	try {
		const handler = withTpFileLogin((api.methods.get as any).init({ genomes: {} }))
		const listed = { image_file: 'visiumSpec/listed/a.png', spatial_data: 'visiumSpec/listed/a.h5ad' }
		for (const [key, value] of [
			['image_file', 'visiumSpec/other/a.png'],
			['spatial_data', 'visiumSpec/other/a.h5ad']
		]) {
			const res = fakeRes()
			await handler({ params: { action: 'image' }, query: { ...listed, [key]: value } }, res)
			test.deepEqual(
				[res.statusCode, res.body],
				[400, { kind: 'error', error: 'illegal file path' }],
				`should reject a ${key} that is not in the path list`
			)
		}
		{
			const res = fakeRes()
			await handler(
				{ params: { action: 'image' }, query: { ...listed, spatial_data: 'visiumSpec/listed/none.h5ad' } },
				res
			)
			test.deepEqual(
				[res.statusCode, res.body],
				[404, { kind: 'error', error: 'cannot read file' }],
				'should reject a file that is missing'
			)
		}
		const res = fakeRes()
		await handler({ params: { action: 'image' }, query: listed }, res)
		test.equal(
			res.sent,
			path.join(tp, listed.image_file),
			'should let listed files reach the handler, which sends the image'
		)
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
		},
		sendFile(file) {
			res.sent = file
			return res
		}
	}
	return res
}
