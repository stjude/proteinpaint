import tape from 'tape'
import serverconfig from '../serverconfig.js'
import * as common from '#shared/common.js'
import * as utils from '../utils.js'
import { getTestRoutes } from './testRoutes.js'
import { listSpecPaths, unlistSpecPaths } from './specPathList.js'

/*
Specs for the custom track file paths of the mds routes.

A custom track file is relative to serverconfig.tpmasterdir. Each route below is driven with each of:
- with a legal file, the request must not be rejected for its file path
- with a file that has ".." segments, the request must be rejected for its file path
- with a file that is not in the path list, the request must be rejected for its file path

test sections:
- checkTrackFile()
- one section per route, see routeCases[]
*/

const legalFile = 'files/hg38/TermdbTest/TermdbTest_ITD.gz'
const dotdotFile = '../'.repeat(10) + 'x/t.gz'
// a legal path that is not in the path list
const unlistedFile = 'files/hg38/TermdbTest/trackFileSpec/notListed.gz'
const rglst = () => [{ chr: 'chr1', start: 1, stop: 100, width: 100 }]
let routes

// resolves with the first res.send() payload, since some handlers do not return their promise
function send(handler, query) {
	return new Promise(resolve => {
		const timer = setTimeout(() => resolve({ timeout: true }), 10000)
		const done = x => {
			clearTimeout(timer)
			resolve(x)
		}
		const req = { query, get: () => undefined }
		const res = { send: done, status: () => res, header: () => {}, set: () => {}, end: done }
		Promise.resolve(handler(req, res)).catch(e => done({ error: String(e) }))
	})
}

/*
	name: for the test message
	route: path in the route table
	query(file): request query
	error: the error for a file path that is not allowed; default 'illegal file path'
*/
const routeCases = [
	{
		name: 'mdsjunction file',
		route: '/mdsjunction',
		query: file => ({ genome: 'hg38', iscustom: 1, file, rglst: rglst() })
	},
	{
		name: 'mdsjunction file2',
		route: '/mdsjunction',
		query: file2 => ({ genome: 'hg38', iscustom: 1, file2, rglst: rglst() })
	},
	{
		name: 'mdssvcnv file',
		route: '/mdssvcnv',
		query: file => ({ genome: 'hg38', iscustom: 1, file, rglst: rglst() }),
		error: 'invalid svcnv file'
	},
	{
		name: 'mdssvcnv checkexpressionrank',
		route: '/mdssvcnv',
		query: file => ({ genome: 'hg38', iscustom: 1, file: legalFile, checkexpressionrank: { file }, rglst: rglst() }),
		error: 'invalid expression file'
	},
	{
		name: 'mdssvcnv checkvcf',
		route: '/mdssvcnv',
		query: file => ({
			genome: 'hg38',
			iscustom: 1,
			file: legalFile,
			checkvcf: JSON.stringify({ file }),
			rglst: rglst()
		}),
		error: 'invalid vcf file'
	},
	{
		name: 'mdsexpressionrank',
		route: '/mdsexpressionrank',
		query: file => ({ genome: 'hg38', iscustom: 1, sample: 's1', file, rglst: rglst() })
	},
	{
		name: 'mdsgeneboxplot',
		route: '/mdsgeneboxplot',
		query: file => ({ genome: 'hg38', iscustom: 1, file, gene: 'TP53', chr: 'chr1', start: 1, stop: 2 })
	},
	{
		name: 'mdsgeneboxplot svcnv',
		route: '/mdsgeneboxplot',
		query: file => ({
			genome: 'hg38',
			iscustom: 1,
			file: legalFile,
			svcnv: { file },
			gene: 'TP53',
			chr: 'chr1',
			start: 1,
			stop: 2
		})
	},
	...[common.tkt.mdsvcf, common.tkt.mdssvcnv, common.tkt.mdsexpressionrank].map(type => ({
		name: 'samplematrix ' + type,
		route: '/samplematrix',
		query: file => ({
			genome: 'hg38',
			iscustom: 1,
			querykey2tracks: { k: { type, file } },
			features: [{ querykey: 'k', issvcnv: true, chr: 'chr1', start: 1, stop: 100 }]
		})
	})),
	{
		name: 'samplematrix tracks[]',
		route: '/samplematrix',
		query: file => ({
			genome: 'hg38',
			iscustom: 1,
			querykey2tracks: { k: { type: common.tkt.mdssvcnv, tracks: [{ file: legalFile }, { file }] } },
			features: [{ querykey: 'k', isvcf: true, chr: 'chr1', start: 1, stop: 100 }]
		})
	}
]

// the files that this spec requests, which no loaded genome or dataset declares
listSpecPaths('trackFile', [legalFile])

tape('\n', function (test) {
	test.comment('-***- track file specs -***-')
	const genomes = {
		hg38: {
			name: 'hg38',
			genomefile: 'NA',
			chrlookup: { CHR1: { name: 'chr1', len: 248956422 } },
			// legacy mds routes are only mounted when there is at least one mds dataset
			datasets: { FakeMds: { isMds: true } }
		}
	}
	routes = getTestRoutes(genomes)
	test.end()
})

tape('checkTrackFile()', test => {
	for (const f of [undefined, null, '', legalFile]) {
		test.doesNotThrow(() => utils.checkTrackFile(f), `should allow file=${JSON.stringify(f)}`)
	}
	for (const f of [dotdotFile, 'files/../../x.gz', '/x/t.gz', ['files/x.gz'], { a: 1 }, 1]) {
		test.throws(() => utils.checkTrackFile(f), /illegal file path/, `should not allow file=${JSON.stringify(f)}`)
	}
	test.end()
})

for (const c of routeCases) {
	tape(`${c.route}, ${c.name}`, async test => {
		const handler = routes[c.route]
		test.equal(typeof handler, 'function', 'should be a mounted route')
		const r1 = await send(handler, c.query(legalFile))
		test.notOk(r1?.timeout, 'should respond to a legal file')
		const error = c.error || 'illegal file path'
		test.notEqual(r1?.error, error, 'should not reject a legal file for its path')
		const r2 = await send(handler, c.query(dotdotFile))
		test.equal(r2?.error, error, 'should reject a file with ".." segments')
		const r3 = await send(handler, c.query(unlistedFile))
		test.equal(r3?.error, error, 'should reject a file that is not in the path list')
		test.end()
	})
}

unlistSpecPaths('trackFile')
