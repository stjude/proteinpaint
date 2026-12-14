import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { setGeneratedPaths, removeGeneratedPaths } from '#src/tpFiles/pathList.ts'
import * as textfile from '#src/routes/textfile.ts'
import * as svmr from '#src/routes/svmr.ts'
import * as img from '#src/routes/img.ts'
import * as study from '#src/routes/study.ts'

/*
Tests:
	/textfile, /svmr, /img and /study respond with the content of a file under tpmasterdir
	/textfile, /svmr, /img and /study respond with an error for a file that is not read
	/textfile, /svmr, /img and /study respond with an error for a file that is not in the path list

the handlers are called with the query of a request, and a tpmasterdir of real files and symlinks in a temp dir
*/

// the name of the entries of this spec in the generated path list
const source = 'tpFileRoutes.spec'

// a 1x1 png
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
	'base64'
)

/** calls the handler of a route with query, resolves to what the handler sends */
function request(route: any, query: any): Promise<any> {
	const methods = route.api.methods
	const handler = (methods.post || methods.get).init({ genomes: {} })
	return new Promise(resolve => {
		const res = { send: resolve, status: () => res }
		handler({ query }, res)
	})
}

// the hand-written entries of the server config, to set back after a test replaced them
const whiteListPaths = serverconfig.whiteListPaths
function restoreWhiteListPaths() {
	if (whiteListPaths === undefined) delete serverconfig.whiteListPaths
	else serverconfig.whiteListPaths = whiteListPaths
}

tape('\n', test => {
	test.comment('-***- routes of a file under tpmasterdir specs -***-')
	test.end()
})

tape('/textfile, /svmr, /img and /study', async test => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tpFileRoutes-'))
	const tp = path.join(root, 'tp')
	const tpmasterdir = serverconfig.tpmasterdir
	try {
		await fs.promises.mkdir(path.join(tp, 'a/b'), { recursive: true })
		await fs.promises.mkdir(path.join(tp, 'a/b-other'))
		await fs.promises.mkdir(path.join(root, 'outside'))
		await fs.promises.writeFile(path.join(tp, 'a/b/x.txt'), 'line1\nline2')
		await fs.promises.writeFile(path.join(tp, 'a/b-other/x.txt'), 'other')
		await fs.promises.writeFile(path.join(tp, 'a/b/x.png'), png)
		await fs.promises.writeFile(path.join(tp, 'a/b/anno.tsv'), 'sample\tage\ns1\t3\n')
		await fs.promises.writeFile(path.join(root, 'outside/x.txt'), 'outside')
		await fs.promises.writeFile(path.join(root, 'outside/x.png'), png)
		await fs.promises.writeFile(path.join(root, 'outside/anno.tsv'), 'sample\tage\ns2\t4\n')
		for (const f of ['x.txt', 'x.png', 'anno.tsv'])
			await fs.promises.symlink(path.join(root, 'outside', f), path.join(tp, 'a/b/link.' + f))
		const cohort = (files: string[]) => JSON.stringify({ genome: 'hg38', annotations: { files } })
		await fs.promises.writeFile(path.join(tp, 'a/b/study.json'), cohort(['a/b/anno.tsv']))
		await fs.promises.writeFile(path.join(tp, 'a/b/studyLink.json'), cohort(['a/b/link.anno.tsv']))
		await fs.promises.writeFile(path.join(tp, 'a/b/studyUp.json'), cohort(['../outside/anno.tsv']))
		serverconfig.tpmasterdir = tp

		// no entry in the path list
		for (const [route, name, file] of [
			[textfile, '/textfile', 'a/b/x.txt'],
			[svmr, '/svmr', 'a/b/x.txt'],
			[img, '/img', 'a/b/x.png'],
			[study, '/study', 'a/b/study']
		] as [any, string, string][]) {
			const result = await request(route, { file })
			test.ok(
				result.error && !result.text && !result.raw && !result.src && !result.cohort,
				`${name} should not respond with content when the path list has no entry for the file`
			)
		}

		// content of a file under tpmasterdir, which is in the generated path list
		setGeneratedPaths(source, ['a/b/'])
		test.deepEqual(
			await request(textfile, { file: 'a/b/x.txt' }),
			{ text: 'line1\nline2' },
			'/textfile should respond with the text of a file'
		)
		test.deepEqual(
			await request(svmr, { file: 'a/b/x.txt' }),
			{ raw: 'line1\nline2' },
			'/svmr should respond with the text of a file'
		)
		test.deepEqual(
			await request(img, { file: 'a/b/x.png' }),
			{ src: `data:image/png;base64,${png.toString('base64')}`, size: '1x1' },
			'/img should respond with the data url and size of an image'
		)
		for (const file of ['a/b/study', 'a/b/study.json']) {
			const result = await request(study, { file })
			test.deepEqual(
				result.cohort?.annotations?.data,
				{ s1: [{ sample: 's1', age: '3' }] },
				`/study should respond with the content of the files that the study names, for file=${file}`
			)
		}

		// a file that is not read
		for (const [route, name] of [
			[textfile, '/textfile'],
			[svmr, '/svmr']
		] as [any, string][]) {
			for (const file of ['a/b/link.x.txt', 'a/b/missing.txt', 'a/b', '../outside/x.txt', ['a/b/x.txt']]) {
				const result = await request(route, { file })
				test.equal(typeof result.error, 'string', `${name} should respond with an error for file=${file}`)
				test.notOk(result.text || result.raw, `${name} should not respond with content for file=${file}`)
				test.notOk(result.error.includes(root), `${name} error should not have the full path for file=${file}`)
			}
		}
		test.deepEqual(await request(svmr, {}), { error: 'missing file' }, '/svmr should respond with an error for no file')
		test.deepEqual(
			await request(svmr, { file: '../outside/x.txt' }),
			{ error: 'illegal file name' },
			'/svmr should respond with the same error as before for an illegal path'
		)
		for (const file of ['a/b/link.x.png', 'a/b/missing.png', '../outside/x.png', undefined]) {
			const result = await request(img, { file })
			test.equal(typeof result.error, 'string', `/img should respond with an error for file=${file}`)
			test.notOk(result.src, `/img should not respond with content for file=${file}`)
		}
		for (const file of ['a/b/studyLink', 'a/b/studyUp', 'a/b/missing', 'a/b/link.x.txt', '../outside/x']) {
			const result = await request(study, { file })
			test.equal(typeof result.error, 'string', `/study should respond with an error for file=${file}`)
			test.notOk(result.cohort, `/study should not respond with content for file=${file}`)
			test.notOk(result.error.includes(root), `/study error should not have the full path for file=${file}`)
		}

		// a file that is listed, and names a file that is not
		await fs.promises.writeFile(path.join(tp, 'a/b/studyOther.json'), cohort(['a/b-other/anno.tsv']))
		await fs.promises.writeFile(path.join(tp, 'a/b-other/anno.tsv'), 'sample\tage\ns3\t5\n')
		{
			const result = await request(study, { file: 'a/b/studyOther' })
			test.ok(result.error && !result.cohort, '/study should not read a named file that is not in the path list')
		}

		// the hand-written entries apply as well
		removeGeneratedPaths(source)
		serverconfig.whiteListPaths = ['a/b']
		test.equal(
			(await request(textfile, { file: 'a/b/x.txt' })).text,
			'line1\nline2',
			'/textfile should allow a file under an entry'
		)
		for (const [route, name] of [
			[textfile, '/textfile'],
			[svmr, '/svmr']
		] as [any, string][]) {
			const result = await request(route, { file: 'a/b-other/x.txt' })
			test.ok(
				result.error && !result.text && !result.raw,
				`${name} should not allow a file in a sibling dir of an entry`
			)
		}
		test.deepEqual(
			(await request(study, { file: 'a/b/study' })).cohort?.annotations?.data,
			{ s1: [{ sample: 's1', age: '3' }] },
			'/study should allow a study and a named file under an entry'
		)
	} finally {
		removeGeneratedPaths(source)
		restoreWhiteListPaths()
		serverconfig.tpmasterdir = tpmasterdir
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	test.end()
})
