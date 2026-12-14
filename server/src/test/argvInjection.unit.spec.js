import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import serverconfig from '../serverconfig.js'
import * as utils from '../utils.js'
import { api as ntseqApi } from '../routes/ntseq.ts'
import { init as dsdataInit } from '../routes/dsdata.ts'
import bamRequestClosure from '../bam.js'
import { mdsjunction_request_closure } from '../mds.junction.js'
import { handle_mdssurvivalplot } from '../km.js'
import { getMds3LDdata } from '../routes/termdb.mds3.ld.ts'
import { getTestRoutes } from './testRoutes.js'
import { readBcfRecords } from '../bcf.ts'
import { listSpecPaths, unlistSpecPaths } from './specPathList.js'

/*
Regression specs for argument injection (CWE-88) into samtools/tabix argv.

A request value that lands in a samtools/tabix argv and starts with "-" is parsed as an option, e.g.
coord="-cr/etc/passwd" made `samtools faidx` read and echo a server file, a region chr="-o/path" made
`samtools view` write to an arbitrary path, and chr="-fc" made tabix rebuild a track index.
Each route below is driven with those payloads; the request must be rejected before any tool runs.
The specs also assert on the filesystem that nothing was read or written. A fasta, bam, or tabix file is read in
process, see fasta.ts, bamFile.ts, and tabix.ts, and the specs assert that a tabix index is not changed.

test sections:
- get_fasta() with a chr that looks like an option
- /ntseq
- /tkbam
- /mdsjunction
- /dsdata
- /mdssurvivalplot
- /termdb?getLDdata
- a chr that looks like an option, of the reads in process
- /mdsgeneboxplot and /isoformbycoord, via the real route table
- /svmr, via the real route table
*/

const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-argv-'))
const leakMarker = 'LEAK_MARKER_' + crypto.randomUUID()
const leakFile = path.join(tmpdir, 'private.txt')
fs.writeFileSync(leakFile, leakMarker + '\n')

// payloads from the disclosure, plus variants for other options
const outFile = path.join(tmpdir, 'written-by-samtools.sam')
const chrAttacks = [`-o${outFile}`, '-fc', `-cr${leakFile}`, '--help', 'chrNotInGenome']

function getGenome(genomefile = 'NA') {
	return {
		name: 'hg38',
		genomefile,
		chrlookup: {
			CHR1: { name: 'chr1', len: 248956422 },
			CHR17: { name: 'chr17', len: 83257441 }
		},
		datasets: {}
	}
}

async function send(handler, query) {
	const sent = []
	const req = { query, get: () => undefined }
	const res = { send: x => sent.push(x), status: () => res, header: () => {}, set: () => {} }
	await handler(req, res)
	return sent[0]
}

function sha(file) {
	return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

// the url payloads below must reach the url checks, which only run when remote files are allowed
const allowRemoteFile = serverconfig.features.ALLOW_remotefilefromurl

// the files that this spec requests, which no loaded genome or dataset declares
listSpecPaths('argvInjection', [
	'files/hg38/TermdbTest/TermdbTest_ITD.gz',
	'files/hg38/TermdbTest/trackLst/bam.bam',
	'files/hg38/TermdbTest/trackLst/facet.json'
])

tape('\n', function (test) {
	test.comment('-***- argv injection specs -***-')
	serverconfig.features.ALLOW_remotefilefromurl = true
	test.end()
})

tape('get_fasta() with a chr that looks like an option', async test => {
	const fa = path.join(tmpdir, 'ref.fa')
	fs.writeFileSync(fa, '>chr1\nACGTACGTAC\n')
	fs.writeFileSync(fa + '.fai', 'chr1\t10\t6\t10\t11\n')
	const g = getGenome(fa)
	// a genome fasta must be under tpmasterdir, see fasta.ts
	const tp = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = tmpdir
	test.teardown(() => (serverconfig.tpmasterdir = tp))
	test.equal(await utils.get_fasta(g, 'chr1:2-5'), '>chr1:2-5\nCGTA', 'should return sequence from a real fasta')

	// even if a genome declared a chr that looks like an option, the fasta is read in process, where it is only a name
	const evil = `-cr${leakFile}`
	g.chrlookup[evil.toUpperCase()] = { name: evil, len: 10 }
	// check the outcome whether get_fasta() resolves or rejects, so a leak on stdout cannot pass silently
	const out = await utils.get_fasta(g, `${evil}:1-2`).catch(e => e)
	test.notOk(String(out).includes(leakMarker), 'should not read the file named in an option-like region')
	test.end()
})

tape('/ntseq', async test => {
	const handler = ntseqApi.methods.get.init({ genomes: { hg38: getGenome() } })

	const ok = await send(handler, { genome: 'hg38', coord: 'chr17:10-12' })
	test.deepEqual(ok, { seq: 'NNN' }, 'should return sequence for a valid coord')

	for (const coord of [`-cr${leakFile}`, `--fai-idx=${tmpdir}/pwn.fai`, 'chr1:1-2 -o/x', 'chrX:1-2', ['chr1:1-2']]) {
		const r = await send(handler, { genome: 'hg38', coord })
		test.deepEqual(r, { error: 'cannot get sequence' }, `should reject coord=${JSON.stringify(coord)}`)
	}

	const fa = path.join(tmpdir, 'ntseq.fa')
	fs.writeFileSync(fa, '>chr1\nACGTACGTAC\n')
	fs.writeFileSync(fa + '.fai', 'chr1\t10\t6\t10\t11\n')
	const realHandler = ntseqApi.methods.get.init({ genomes: { hg38: getGenome(fa) } })
	const leak = await send(realHandler, { genome: 'hg38', coord: `-cr${leakFile}` })
	test.notOk(JSON.stringify(leak).includes(leakMarker), 'should not leak file contents through the error message')
	await send(realHandler, { genome: 'hg38', coord: `--fai-idx=${tmpdir}/pwn.fai` })
	test.notOk(fs.existsSync(`${tmpdir}/pwn.fai`), 'should not write an index to a requested path')
	test.end()
})

tape('/tkbam', async test => {
	const handler = bamRequestClosure({ hg38: getGenome() })

	for (const chr of chrAttacks) {
		const r = await send(handler, {
			genome: 'hg38',
			getread: 1,
			chr,
			qname: 'x',
			start: 1,
			stop: 2,
			file: 'files/hg38/TermdbTest/trackLst/bam.bam'
		})
		test.equal(r?.error, 'q.rglst[].chr invalid chr name', `getread should reject chr=${chr}`)
	}

	const urlAttack = await send(handler, {
		genome: 'hg38',
		url: `-o${outFile}://abcde`,
		rglst: [{ chr: 'chr1', start: 1, stop: 100, width: 100, x: 0 }]
	})
	test.equal(urlAttack?.error, 'url must not start with "-"', 'should reject a url starting with "-"')

	// rglst[] is validated before the file is read
	for (const chr of chrAttacks) {
		const r = await send(handler, {
			genome: 'hg38',
			file: 'files/hg38/TermdbTest/trackLst/bam.bam',
			nochr: false,
			rglst: [{ chr, start: 1, stop: 100, width: 100, x: 0 }]
		})
		test.equal(r?.error, 'q.rglst[].chr invalid chr name', `rglst[] should reject chr=${chr}`)
	}
	test.notOk(fs.existsSync(outFile), 'should not write to a requested path')
	test.end()
})

tape('/mdsjunction', async test => {
	const handler = mdsjunction_request_closure({ hg38: getGenome() })
	const file = 'files/hg38/TermdbTest/TermdbTest_ITD.gz'
	const tbi = path.join(serverconfig.tpmasterdir, file + '.tbi')
	const csi = path.join(serverconfig.tpmasterdir, file + '.csi')
	const tbiHash = sha(tbi)

	for (const chr of chrAttacks) {
		const j = await send(handler, {
			genome: 'hg38',
			iscustom: 1,
			file,
			junction: { chr, start: 1, stop: 2 }
		})
		test.equal(j?.error, 'q.rglst[].chr invalid chr name', `junction should reject chr=${chr}`)
		const jB = await send(handler, {
			genome: 'hg38',
			iscustom: 1,
			file,
			readcountByjBsamples: 1,
			junctionB: { chr, start: 1, stop: 2 },
			junctionAposlst: []
		})
		test.equal(jB?.error, 'q.rglst[].chr invalid chr name', `junctionB should reject chr=${chr}`)
		// rglst is validated by the app middleware (app.middlewares.js) before the handler runs, not by the handler itself
		test.throws(
			() => utils.validateRglst({ rglst: [{ chr, start: 1, stop: 2 }] }, getGenome()),
			/invalid chr name/,
			`middleware rglst validation should reject chr=${chr}`
		)
	}

	const urlAttack = await send(handler, {
		genome: 'hg38',
		iscustom: 1,
		url: '-fc://abcdefg',
		rglst: [{ chr: 'chr1', start: 1, stop: 2 }]
	})
	test.match(String(urlAttack?.error), /url must not start with "-"/, 'should reject a url starting with "-"')

	test.equal(sha(tbi), tbiHash, 'should not rebuild the track .tbi')
	test.notOk(fs.existsSync(csi), 'should not drop a .csi beside the track')
	test.end()
})

tape('/dsdata', async test => {
	const genome = getGenome()
	genome.datasets.testds = {
		queries: [{ vcffile: 'files/hg38/TermdbTest/TermdbTest_ITD.gz', vcf: {} }]
	}
	const handler = dsdataInit({ genomes: { hg38: genome } })
	for (const chr of chrAttacks) {
		const r = await send(handler, { genome: 'hg38', dsname: 'testds', range: { chr, start: 1, stop: 2 } })
		test.equal(r?.error, 'q.rglst[].chr invalid chr name', `range should reject chr=${chr}`)
	}
	const noRange = await send(handler, { genome: 'hg38', dsname: 'testds' })
	test.equal(noRange?.error, 'element of q.rglst[] not object', 'should reject a missing range')
	test.end()
})

tape('/mdssurvivalplot', async test => {
	const genome = getGenome()
	genome.datasets.testds = {
		cohort: {
			annotation: { s1: { os: 10, censored: 0 } },
			survivalplot: { plots: { os: { serialtimekey: 'os', iscensoredkey: 'censored' } } }
		}
	}
	const handler = handle_mdssurvivalplot({ hg38: genome })
	for (const chr of chrAttacks) {
		for (const kind of ['geneexpression', 'mutation']) {
			const r = await send(handler, {
				genome: 'hg38',
				dslabel: 'testds',
				type: 'os',
				samplerule: { full: { useall: 1 }, set: { [kind]: 1, gene: 'TP53', chr, start: 1, stop: 2 } }
			})
			test.equal(r?.error, 'q.rglst[].chr invalid chr name', `samplerule.set.${kind} should reject chr=${chr}`)
		}
	}
	test.end()
})

tape('mds3/getLDdata', async test => {
	const genome = getGenome()
	const ds = { queries: { ld: { tracks: [{ name: 'ld', file: 'files/hg38/TermdbTest/TermdbTest_ITD.gz' }] } } }
	for (const chr of chrAttacks) {
		try {
			await getMds3LDdata(
				{
					genome: 'hg38',
					dslabel: 'testds',
					ldtkname: 'ld',
					m: { chr, pos: 1, ref: 'A', alt: 'T' }
				},
				ds,
				genome
			)
			test.fail(`m.chr should reject chr=${chr}`)
		} catch (e) {
			test.equal(String(e), 'invalid q.m.chr/pos', `m.chr should reject chr=${chr}`)
		}
	}
	test.end()
})

tape('a chr that looks like an option, of the reads in process', async test => {
	// readTabixLines() reads in process, where a chr is only the name of a chromosome to read, so a route that
	// forgot to validate its chr is still covered
	const file = path.join(serverconfig.tpmasterdir, 'files/hg38/TermdbTest/TermdbTest_ITD.gz')
	const tbiHash = sha(file + '.tbi')
	const lines = []
	await utils.readTabixLines({ file, regions: [{ chr: '-fc', start: 1, stop: 2 }], callback: l => lines.push(l) })
	test.deepEqual(lines, [], 'readTabixLines should read no lines of a chr that starts with "-"')
	test.equal(sha(file + '.tbi'), tbiHash, 'should not rebuild the track .tbi')

	// readBcfRecords() reads in process as well
	const bcf = path.join(serverconfig.tpmasterdir, 'files/hg38/TermdbTest/TermdbTest.bcf.gz')
	const records = []
	await readBcfRecords({ file: bcf, regions: [{ chr: '-fc', start: 1, stop: 2 }], callback: r => records.push(r) })
	test.deepEqual(records, [], 'readBcfRecords should read no records of a chr that starts with "-"')
	test.end()
})

tape('/mdsgeneboxplot and /isoformbycoord, via the real route table', async test => {
	const genome = getGenome()
	// legacy mds routes are only mounted when there is at least one mds dataset
	genome.datasets.FakeMds = { isMds: true }
	const routes = getTestRoutes({ hg38: genome })
	for (const chr of chrAttacks) {
		const box = await send(routes['/mdsgeneboxplot'], {
			genome: 'hg38',
			iscustom: 1,
			file: 'files/hg38/TermdbTest/TermdbTest_ITD.gz',
			gene: 'TP53',
			chr,
			start: 1,
			stop: 2
		})
		test.equal(box?.error, 'q.rglst[].chr invalid chr name', `/mdsgeneboxplot should reject chr=${chr}`)
		const iso = await send(routes['/isoformbycoord'], { genome: 'hg38', chr, pos: 1 })
		test.equal(iso?.error, 'invalid chr/pos', `/isoformbycoord should reject chr=${chr}`)
	}
	test.end()
})

tape('/svmr, via the real route table', async test => {
	const routes = getTestRoutes({ hg38: getGenome() })
	// the handler sends from a file read callback
	const svmr = query =>
		new Promise(resolve => {
			const res = { send: resolve, status: () => res, header: () => {}, set: () => {} }
			routes['/svmr']({ query, get: () => undefined }, res)
		})
	const file = 'files/hg38/TermdbTest/trackLst/facet.json'
	test.equal(
		(await svmr({ file })).raw,
		fs.readFileSync(path.join(serverconfig.tpmasterdir, file), 'utf8'),
		'should send a file under tp'
	)
	for (const query of [{ url: 'https://a.org/x.txt' }, { file: '../x.txt' }, { file: leakFile }]) {
		const r = await svmr(query)
		test.ok(r.error && !r.raw, `should not read ${JSON.stringify(query)}`)
	}
	test.end()
})

tape('cleanup', test => {
	if (allowRemoteFile === undefined) delete serverconfig.features.ALLOW_remotefilefromurl
	else serverconfig.features.ALLOW_remotefilefromurl = allowRemoteFile
	fs.rmSync(tmpdir, { recursive: true, force: true })
	test.end()
})

unlistSpecPaths('argvInjection')
