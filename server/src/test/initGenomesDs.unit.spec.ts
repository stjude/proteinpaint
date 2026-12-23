import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { initGenomesDs, genomes, trackedDatasets } from '#src/initGenomesDs.js'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { getDsDataDirs } from '#src/tpFiles/registry.ts'
import { getEntryClaims, getDsEntryErrors } from '#src/tpFiles/claims.ts'
import { getPathClaims } from '#src/tpFiles/claimedPath.ts'
import { getDsInitStatus } from '#src/health.ts'
import { isOpenDataset } from '#src/tpFiles/loadedDataset.ts'

/*
Specs for how initGenomesDs() reads the claims of the dataset entries of serverconfig, see tpFiles/claims.ts,
and loads a dataset by them.

initGenomesDs() is called with a genome file and dataset files that this spec writes to a temporary folder,
as tpFiles/test/initPathList.unit.spec.ts does: the files are imported as the server imports them.

Tests:
	initGenomesDs() loads the datasets by the claims of their entries
*/

const genomeName = 'initGenomesDsSpecGenome'

function genomeFileText() {
	return `export default {
	species: 'human',
	genomefile: 'NA',
	defaultcoord: { chr: 'chr1', start: 1, stop: 100 },
	majorchr: 'chr1 1000'
}
`
}

// the text of a dataset object; reading the key at the start of the init tells this spec
const dsObjectText = (extra = '') => `{
	${extra}
	isMds3: true,
	queries: { singleSampleGbtk: { spec: { folder: 'initGenomesDsSpec/bySample/', min: 0, max: 1 } } },
	get fetchOptionsByHostpath() {
		globalThis.__initGenomesDsSpec?.(this)
		return undefined
	}
}`

// a dataset file that exports a function, which tells this spec that it was called under a name
const functionText = (name: string, extra = '') =>
	`function () {
	globalThis.__initGenomesDsSpecCalled?.('${name}')
	return ${dsObjectText(extra)}
}`

const claimsText = (claims: any) => `export const claims = ${JSON.stringify(claims)}\n`

tape('\n', function (test) {
	test.comment('-***- initGenomesDs claims specs -***-')
	test.end()
})

tape('initGenomesDs() loads the datasets by the claims of their entries', async test => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'initGenomesDsSpec-'))
	const tp = path.join(root, 'tp')
	await fs.promises.mkdir(tp)
	// a genome or dataset file of serverconfig is relative to the working dir, or to the server package
	const write = async (name: string, text: string) => {
		const file = path.join(root, name)
		await fs.promises.writeFile(file, text)
		return path.relative(process.cwd(), file)
	}
	const key = (name: string) => `${genomeName}/${name}`
	const esm = (name: string, claims: any, extra = '') =>
		write(`${name}.mjs`, claimsText(claims) + `export default ${functionText(name, extra)}\n`)

	const entries: any[] = [
		{
			name: 'plain',
			jsfile: await write('plain.mjs', `export default ${functionText('plain', `dataDirs: ['plain/data'],`)}\n`),
			dataDirs: ['plain/more']
		},
		{
			name: 'stated',
			jsfile: await esm('stated', {
				[key('stated')]: { dataDirs: ['stated/data/'] },
				[key('entryDirs')]: { dataDirs: ['entry/data'] }
			})
		},
		{ name: 'noKey', jsfile: await esm('noKey', { [key('other')]: { dataDirs: ['other/data'] } }) },
		{ name: 'invalid', jsfile: await esm('invalid', { [key('invalid')]: { dataDirs: 'invalid/data' } }) },
		{
			name: 'objectDirs',
			jsfile: await esm(
				'objectDirs',
				{ [key('objectDirs')]: { dataDirs: ['object/data'] } },
				`dataDirs: ['object/other'],`
			)
		},
		{ name: 'entryDirs', jsfile: 'set below', dataDirs: ['entry/data'] },
		{
			name: 'needsCred',
			jsfile: await esm('needsCred', { [key('needsCred')]: { dataDirs: [], requiresAuthCred: true } })
		},
		// the folder of the key of these datasets is in the claims of this one, which shares it with one other
		{
			name: 'hasCred',
			jsfile: await esm('hasCred', {
				[key('hasCred')]: {
					dataDirs: ['initGenomesDsSpec'],
					shares: [{ path: 'initGenomesDsSpec/bySample', with: ['credShared'] }],
					requiresAuthCred: true
				}
			})
		},
		// datasets that have a credential, by a pattern, and whose key has a path that is not in their claims
		{ name: 'credShared', jsfile: await esm('credShared', { [key('credShared')]: { dataDirs: ['credShared/data'] } }) },
		{
			name: 'credOutside',
			jsfile: await esm('credOutside', { [key('credOutside')]: { dataDirs: ['credOutside/data'] } })
		},
		{ name: 'credPlain', jsfile: await write('credPlain.mjs', `export default ${functionText('credPlain')}\n`) },
		{
			name: 'cjs',
			jsfile: await write(
				'cjs.cjs',
				`module.exports = ${functionText('cjs')}\nmodule.exports.claims = ${JSON.stringify({
					[key('cjs')]: { dataDirs: ['cjs/data'] }
				})}\n`
			)
		},
		{
			name: 'cjsObject',
			jsfile: await write(
				'cjsObject.cjs',
				`module.exports = ${dsObjectText()}\nmodule.exports.claims = ${JSON.stringify({
					[key('cjsObject')]: { dataDirs: ['cjsObject/data'] }
				})}\n`
			)
		},
		// a file that is imported, and whose export throws when it is read
		{
			name: 'cjsGetter',
			jsfile: await write(
				'cjsGetter.cjs',
				`module.exports = ${functionText(
					'cjsGetter'
				)}\nObject.defineProperty(module.exports, 'claims', { enumerable: true, get() { throw 'spec' } })\n`
			)
		},
		// an object that is exported by default and has a property with the name of the export
		{
			name: 'property',
			jsfile: await write(
				'property.mjs',
				`export default ${dsObjectText(
					`claims: { '${key('property')}': { dataDirs: ['property/data'] } }, dataDirs: ['property/own'],`
				)}\n`
			)
		},
		// two entries with one name, of which the first is not loaded: each has the claims of its own file
		{
			name: 'twice',
			jsfile: await esm('twiceSkipped', { [key('twice')]: { dataDirs: ['twice/skipped'] } }),
			skip: true
		},
		{
			name: 'twice',
			jsfile: await write('twice.mjs', `export default ${functionText('twice', `dataDirs: ['twice/own'],`)}\n`)
		},
		{ name: 'override', jsfile: await write('override.mjs', `export default ${functionText('override')}\n`) },
		// files that cannot be imported, of entries that are not loaded and of one that is
		{ name: 'throwsObject', jsfile: await write('throwsObject.mjs', `throw Object.create(null)\n`), skip: true },
		{
			name: 'throwsGetter',
			jsfile: await write('throwsGetter.mjs', `throw { get message() { throw 'spec' } }\n`),
			skip: true
		},
		{ name: 'missing', jsfile: path.relative(process.cwd(), path.join(root, 'missing.mjs')), skip: true },
		{ name: 'throws', jsfile: await write('throws.mjs', `throw Object.create(null)\n`) },
		{ name: 'skipped', jsfile: await esm('skipped', { [key('skipped')]: { dataDirs: ['skipped/data'] } }), skip: true },
		// claims with data folders that overlap: of two entries that are loaded, and of one with a skipped entry
		{ name: 'outer', jsfile: await esm('outer', { [key('outer')]: { dataDirs: ['outer/data'] } }) },
		{ name: 'inner', jsfile: await esm('inner', { [key('inner')]: { dataDirs: ['outer/data/inner/'] } }) },
		{ name: 'onSkipped', jsfile: await esm('onSkipped', { [key('onSkipped')]: { dataDirs: ['skipped'] } }) },
		// two entries with one name, of which the first has such a folder and the second has no claims
		{ name: 'pair', jsfile: await esm('pairFirst', { [key('pair')]: { dataDirs: ['pair/data'] } }) },
		{ name: 'pair', jsfile: await write('pairSecond.mjs', `export default ${functionText('pairSecond')}\n`) },
		{ name: 'onPair', jsfile: await esm('onPair', { [key('onPair')]: { dataDirs: ['pair/data/in'] } }) }
	]
	entries.find(e => e.name == 'entryDirs').jsfile = entries.find(e => e.name == 'stated').jsfile

	const savedTracked = [...trackedDatasets]
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = tp
	const called: string[] = []
	;(globalThis as any).__initGenomesDsSpecCalled = (name: string) => called.push(name)
	;(globalThis as any).__initGenomesDsSpec = (ds: any) => {
		// the init of a dataset with queries{} looks up a table of the gene db, which this genome does not have
		if (ds.init && ds.genomeObj && !ds.genomeObj.genedb) ds.genomeObj.genedb = {}
	}
	const log = console.log
	const warn = console.warn
	const trace = console.trace
	const warnings: string[] = []
	console.log = () => {}
	console.trace = () => {}
	console.warn = (...args) => warnings.push(args.join(' '))
	let tracked: any[] = []
	let error: unknown
	let specConfig: any
	try {
		const config = (specConfig = {
			...serverconfig,
			tpmasterdir: tp,
			whiteListPaths: [],
			claimsOverride: { [key('override')]: { dataDirs: ['override/data'] } },
			features: { ...serverconfig.features, skip_checkDependenciesAndVersions: true, dslabelFilter: undefined },
			genomes: [{ name: genomeName, file: await write('genome.mjs', genomeFileText()), datasets: entries }]
		})
		tracked = await initGenomesDs(config, { credDslabels: ['hasCred', 'cred*'], unreadableCredDslabels: [] })
	} catch (e) {
		error = e
	} finally {
		console.log = log
		console.warn = warn
		console.trace = trace
	}
	const status = (name: string) => {
		const ds = tracked.filter(ds => ds.label == name).pop()
		return ds?.init?.fatalError ? `${ds.init.status} ${ds.init.fatalError}` : ds?.init?.status
	}
	const dirs = (name: string) => getDsDataDirs(tracked.filter(ds => ds.label == name).pop() || {}).dirs
	const loaded = (name: string) => !!genomes[genomeName]?.datasets?.[name]
	const jsfileEntry = (name: string) => entries.find(e => e.name == name)
	try {
		test.equal(error, undefined, 'should not throw for a dataset file that throws a value that is not an error')

		test.equal(status('plain'), 'done', 'should load a dataset without claims')
		test.deepEqual(
			dirs('plain'),
			undefined,
			'should not read the dataDirs of its object or of its entry as data folders'
		)

		test.equal(status('stated'), 'done', 'should load a dataset with claims')
		test.deepEqual(dirs('stated'), ['stated/data'], 'should register the folders of its claims as its data folders')

		test.equal(
			status('noKey'),
			`fatalError did not load ${entries[2].jsfile}: the claims of its dataset file have no "${key('noKey')}"`,
			'should not load an entry whose name is not a key of the claims of its file'
		)
		test.match(
			status('invalid'),
			/^fatalError did not load .*: its claims: dataDirs must be an array/,
			'should not load an entry whose claims are not usable'
		)
		test.notOk(
			called.includes('noKey') || called.includes('invalid'),
			'should not call the function of such a dataset file'
		)
		test.notOk(loaded('noKey') || loaded('invalid'), 'should not keep such a dataset')

		test.equal(
			status('objectDirs'),
			'fatalError objectDirs: dataDirs of its dataset object must be removed, since the dataset has claims',
			'should not load a dataset with claims whose object has dataDirs'
		)
		test.deepEqual(dirs('objectDirs'), ['object/data'], 'should register only the folders of the claims for it')
		test.equal(
			status('entryDirs'),
			'fatalError entryDirs: dataDirs of its entry in serverconfig must be removed, since the dataset has claims',
			'should not load a dataset with claims whose entry has dataDirs'
		)
		test.notOk(loaded('objectDirs') || loaded('entryDirs'), 'should not keep such a dataset')

		test.equal(
			status('needsCred'),
			'fatalError needsCred requiresAuthCred of its claims is true but no credential provided',
			'should not load a dataset whose claims have requiresAuthCred without a credential'
		)
		test.equal(status('hasCred'), 'done', 'should load such a dataset that has a credential')

		const outsideClaims = (name: string) =>
			`fatalError ${name}: it has credentials, and 1 of the paths of its keys are not its own by the claims of ` +
			`the datasets, see the messages of the server`
		test.equal(
			status('credOutside'),
			outsideClaims('credOutside'),
			'should not load a dataset that has a credential and a key with a path that is not in its claims'
		)
		test.equal(
			status('credPlain'),
			outsideClaims('credPlain'),
			'should not load a dataset that has a credential, a key with a path, and no claims'
		)
		test.notOk(loaded('credOutside') || loaded('credPlain'), 'should not keep such a dataset')
		test.deepEqual(
			warnings.filter(w => w.includes('of the paths of its keys')),
			['credOutside', 'credPlain'].map(
				name =>
					`!!! ${key(name)} is not loaded: it has credentials, and 1 of the paths of its keys are not its own ` +
					`by the claims of the datasets, such as "initGenomesDsSpec/bySample"`
			),
			'should report such a dataset with one of these paths'
		)
		test.deepEqual(
			getDsInitStatus()
				.dsInitStatus.filter(d => ['credOutside', 'credPlain'].includes(d.label))
				.map(d => [d.label, d.init.status, /bySample/.test(JSON.stringify(d))]),
			[
				['credOutside', 'fatalError', false],
				['credPlain', 'fatalError', false]
			],
			'should give such a dataset as failed to the health check, without a path'
		)
		test.equal(
			status('credShared'),
			'done',
			'should load such a dataset when the claims of another dataset share the path with it'
		)
		test.equal(status('stated'), 'done', 'should load a dataset without a credential that has such a key')
		const openLogin = {
			require: () => ({ ok: true as const }),
			has: () => false,
			asks: () => false,
			forbids: () => false
		}
		const isOpen = (name: string) =>
			isOpenDataset({ genome: genomeName, dslabel: name, ds: tracked.filter(ds => ds.label == name).pop() }, openLogin)
		test.deepEqual(
			['credOutside', 'credPlain', 'credShared', 'hasCred', 'stated'].map(isOpen),
			[false, false, false, false, true],
			'should keep that a dataset has a credential, loaded or not, for a login that does not know it'
		)

		test.equal(status('cjs'), 'done', 'should load a .cjs dataset whose function has the claims as a property')
		test.deepEqual(dirs('cjs'), ['cjs/data'], 'should register the folders of these claims')
		test.equal(status('cjsObject'), 'done', 'should load a .cjs dataset whose object has the claims as a property')
		test.deepEqual(dirs('cjsObject'), ['cjsObject/data'], 'should register the folders of these claims')
		test.match(
			status('cjsGetter'),
			/^fatalError did not load .*the claims of its dataset file cannot be read: spec/,
			'should not load a dataset whose file is imported and whose export throws when it is read'
		)
		test.notOk(called.includes('cjsGetter'), 'should not call the function of such a file')
		test.notOk(
			warnings.some(w => w.includes('dataset keys named like a file path')),
			'should not report the claims of such an object as keys of the dataset'
		)

		test.equal(status('property'), 'done', 'should load a dataset whose exported object has a claims property')
		test.deepEqual(dirs('property'), undefined, 'should not read that property as the claims of the file')

		test.equal(status('twice'), 'done', 'should load a second entry of a name whose first entry is skipped')
		test.deepEqual(dirs('twice'), undefined, 'should not give it the claims of the file of the first entry')
		test.deepEqual(
			entries.filter(e => e.name == 'twice').map(e => getEntryClaims(e).claims),
			['stated', 'none'],
			'should keep the claims of each of the two entries'
		)

		test.equal(status('override'), 'done', 'should load a dataset whose claims are in claimsOverride')
		test.deepEqual(dirs('override'), ['override/data'], 'should register the folders of claimsOverride')

		test.match(status('throws'), /^fatalError did not load /, 'should not load a dataset whose file throws, as before')
		test.deepEqual(
			['throwsObject', 'throwsGetter', 'missing', 'skipped'].map(
				name => getEntryClaims(entries.find(e => e.name == name)).claims
			),
			['unreadable', 'unreadable', 'unreadable', 'stated'],
			'should read the claims of the entries that are skipped'
		)
		test.notOk(
			called.includes('skipped') || called.includes('twiceSkipped'),
			'should not call the function of a skipped entry'
		)
		const jsfile = (name: string) => entries.find(e => e.name == name).jsfile
		const id = (name: string) => `${genomeName}/${name}`
		const overlap = 'the data folders of its claims overlap those of another dataset, see the messages of the server'
		test.deepEqual(
			['outer', 'inner', 'onSkipped'].map(status),
			['outer', 'inner', 'onSkipped'].map(name => `fatalError did not load ${jsfile(name)}: ${overlap}`),
			'should load neither of two entries whose claims have data folders that overlap, also when one is skipped'
		)
		test.notOk(
			['outer', 'inner', 'onSkipped'].some(name => called.includes(name) || loaded(name)),
			'should not call the function of such a dataset file, and not keep such a dataset'
		)
		test.deepEqual(
			tracked.filter(ds => ds.label == 'pair' || ds.label == 'onPair').map(ds => ds.init.fatalError),
			[jsfile('pair'), entries.filter(e => e.name == 'pair')[1].jsfile, jsfile('onPair')].map(
				file => `did not load ${file}: ${overlap}`
			),
			'should load no entry of a name when one entry of that name has such a folder'
		)
		test.notOk(
			['pairFirst', 'pairSecond', 'onPair'].some(name => called.includes(name)) || loaded('pair') || loaded('onPair'),
			'should not call the functions of their files, and not keep a dataset of that name'
		)
		test.deepEqual(
			getDsEntryErrors().map(e =>
				e.replace(/^.*\/([^/:]+): the claims of .* cannot be read: .*$/, '$1 cannot be read')
			),
			[
				`${id('noKey')}: the claims of its dataset file have no "${id('noKey')}"`,
				`${id(
					'invalid'
				)}: its claims: dataDirs must be an array of folders relative to tpmasterdir, such as ["files/hg38/abc"]`,
				'cjsGetter cannot be read',
				'throwsObject cannot be read',
				'throwsGetter cannot be read',
				'missing cannot be read',
				'throws cannot be read',
				`the dataset "twice" of the genome "${genomeName}" has 2 entries in serverconfig`,
				`the dataset "pair" of the genome "${genomeName}" has 2 entries in serverconfig`
			],
			'should keep, as the reasons that the entries cannot be relied on, the claims that are not usable, each ' +
				'dataset file that cannot be imported, and each name of two entries'
		)
		test.equal(getDsInitStatus().dsEntryErrors, 9, 'should give the number of reasons to the health check')
		test.equal(
			warnings.filter(w => w.includes('are answered with status 500')).length,
			1,
			'should report once that requests for files are not answered'
		)
		test.deepEqual(
			['outer', 'inner', 'onSkipped', 'skipped'].map(name => getEntryClaims(jsfileEntry(name)).claims),
			['stated', 'stated', 'stated', 'stated'],
			'should keep the claims of such an entry'
		)
		test.deepEqual(
			getPathClaims('outer/data/inner/a.txt', specConfig),
			{ claimedBy: 'several' },
			'should find more than one dataset for a path in the folder of both'
		)
		test.deepEqual(
			warnings.filter(w => w.includes('overlaps')).map(w => w.split(' is not loaded:')[0]),
			['skipped', 'outer', 'inner', 'onSkipped', 'pair', 'onPair'].map(name => `!!! ${id(name)}`),
			'should report each such entry when the claims are read, in the order of the entries, also one that is skipped'
		)
		test.deepEqual(
			getDsInitStatus()
				.dsInitStatus.filter(d => ['outer', 'inner', 'onSkipped', 'stated'].includes(d.label))
				.map(d => [d.label, d.init.status]),
			[
				['stated', 'done'],
				['outer', 'fatalError'],
				['inner', 'fatalError'],
				['onSkipped', 'fatalError']
			],
			'should give such an entry as failed to the health check'
		)
		test.equal(
			warnings.filter(w => w.includes('cannot be read') && !w.includes('its dataset file')).length,
			4,
			'should report each dataset file that cannot be imported'
		)
	} finally {
		delete (globalThis as any).__initGenomesDsSpec
		delete (globalThis as any).__initGenomesDsSpecCalled
		serverconfig.tpmasterdir = tpmasterdir
		// this spec replaced what is shared in the process
		delete genomes[genomeName]
		trackedDatasets.splice(0, trackedDatasets.length, ...savedTracked)
		clearGeneratedPaths()
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	test.end()
})
