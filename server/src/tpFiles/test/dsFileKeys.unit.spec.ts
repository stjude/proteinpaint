import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
	dsFileKeys,
	dsExcludedKeys,
	walkDsFileKeys,
	trackDsFileKeys,
	getDsFileKeysJson,
	emitDsFileKeys,
	genomeFileKeys,
	genomeExcludedKeys,
	walkGenomeFileKeys,
	getListEntries,
	isListedKey,
	addDsTrackFiles
} from '../dsFileKeys.ts'
import {
	toListEntry,
	isSameOrUnderEntry,
	isGeneratedPath,
	getGeneratedPaths,
	setGeneratedPaths,
	addGeneratedPaths,
	removeGeneratedPaths,
	getListSource
} from '../pathList.ts'
import type { DsFileEntry } from '../dsFileKeys.ts'
import termdbTest from '../../../dataset/termdb.test.ts'

/*
	server/test/dsFileKeys.json is emitted from the tables in src/tpFiles/dsFileKeys.ts when the server
	is launched in debugmode, and is git-tracked, so that adding a dataset key that holds a file path,
	or changing how one is classified, will fail this test, unless the change to dsFileKeys.json
	is also committed and therefore visible in code review.
*/
const jsonFile = path.join(import.meta.dirname, '../../../test/dsFileKeys.json')
const hint = `, if intended, relaunch the server in debugmode to regenerate dsFileKeys.json and commit the change`

tape('\n', function (test) {
	test.comment('-***- server/src/tpFiles/dsFileKeys specs -***-')
	test.end()
})

tape('dsFileKeys.json matches the tables', function (test) {
	const expected = JSON.parse(fs.readFileSync(jsonFile, { encoding: 'utf8' }))
	const actual = JSON.parse(JSON.stringify(getDsFileKeysJson()))
	for (const [keyPath, k] of Object.entries(expected.fileKeys)) {
		if (!actual.fileKeys[keyPath]) {
			test.fail(`key path='${keyPath}' of dsFileKeys.json is not in dsFileKeys{}` + hint)
			continue
		}
		test.deepEqual(actual.fileKeys[keyPath], k, `should have the same entry for key path='${keyPath}'`)
	}
	for (const keyPath in actual.fileKeys) {
		if (!expected.fileKeys[keyPath]) test.fail(`key path='${keyPath}' is not in dsFileKeys.json` + hint)
	}
	test.deepEqual(actual.excludedKeys, expected.excludedKeys, 'should have the same excludedKeys{}')
	test.deepEqual(actual.rootAliases, expected.rootAliases, 'should have the same rootAliases{}')
	test.deepEqual(actual.genomeFileKeys, expected.genomeFileKeys, 'should have the same genomeFileKeys{}' + hint)
	test.deepEqual(
		actual.genomeExcludedKeys,
		expected.genomeExcludedKeys,
		'should have the same genomeExcludedKeys{}' + hint
	)
	test.end()
})

// the reasons for which a key of dsFileKeys{} or genomeFileKeys{} is not valid as to its pathCheck
function pathCheckErrors(keyPath: string, k: any): string[] {
	const pathChecks = ['server', 'client', 'none']
	if (k.access == 'route') {
		// each route key states whether its path goes through a path check for a request, which decides whether
		// the path is an entry of the generated path list
		return pathChecks.includes(k.pathCheck) ? [] : [`${keyPath}: route without a pathCheck of ${pathChecks}`]
	}
	return 'pathCheck' in k ? [`${keyPath}: pathCheck without route`] : []
}

tape('the tables have valid entries', function (test) {
	const accesses = ['download', 'route', 'init']
	const dsTypes = ['mds3', 'mds', 'legacy']
	const invalid: string[] = []
	// as any object: the checks are also for a table that was not type checked
	for (const [keyPath, k] of Object.entries<any>(dsFileKeys)) {
		if (!/^[^.[\]]+(\[\])?(\.[^.[\]]+(\[\])?)*$/.test(keyPath)) invalid.push(`${keyPath}: key path syntax`)
		if (!accesses.includes(k.access)) invalid.push(`${keyPath}: access`)
		// a download key without a nameKey is a file or folder that is requested by its path
		if (k.access == 'download' && !k.kind) invalid.push(`${keyPath}: download without kind`)
		if (k.access != 'download' && (k.kind || k.nameKey || k.skipLoginKey))
			invalid.push(`${keyPath}: kind, nameKey or skipLoginKey without download`)
		if (k.dsTypes && (!k.dsTypes.length || k.dsTypes.some(t => !dsTypes.includes(t))))
			invalid.push(`${keyPath}: dsTypes`)
		if (keyPath in dsExcludedKeys) invalid.push(`${keyPath}: in both tables`)
		invalid.push(...pathCheckErrors(keyPath, k))
	}
	for (const [keyPath, reason] of Object.entries(dsExcludedKeys)) {
		if (!reason || typeof reason != 'string') invalid.push(`${keyPath}: excludedKeys reason`)
	}
	for (const [keyPath, k] of Object.entries({ ...dsFileKeys, ...genomeFileKeys })) {
		// a key that is named as a folder is one, so that its entry in the path list stands for its files
		const last = keyPath.split('.').pop() as string
		if (/folder|dir$/i.test(last) && !k.dir) invalid.push(`${keyPath}: named as a folder without dir=true`)
		if (k.dir && k.template) invalid.push(`${keyPath}: both dir and template`)
	}
	for (const [keyPath, k] of Object.entries(genomeFileKeys)) {
		if (!accesses.includes(k.access)) invalid.push(`${keyPath}: access`)
		if (k.dsTypes) invalid.push(`${keyPath}: dsTypes does not apply to a genome key`)
		if (keyPath in genomeExcludedKeys) invalid.push(`${keyPath}: in both genome tables`)
		invalid.push(...pathCheckErrors(keyPath, k))
	}
	test.deepEqual(invalid, [], 'should have no invalid entry')
	test.end()
})

tape('a route key states its pathCheck, which decides its list entry', function (test) {
	test.deepEqual(
		pathCheckErrors('k', { access: 'route' }),
		['k: route without a pathCheck of server,client,none'],
		'should not accept a route key without a pathCheck'
	)
	test.equal(pathCheckErrors('k', { access: 'route', pathCheck: 'yes' }).length, 1, 'should not accept another value')
	test.equal(
		pathCheckErrors('k', { access: 'init', pathCheck: 'none' }).length,
		1,
		'should not accept it on an init key'
	)
	test.equal(
		pathCheckErrors('k', { access: 'download', pathCheck: 'client' }).length,
		1,
		'should not accept it on a download key'
	)
	for (const pathCheck of ['server', 'client', 'none'])
		test.deepEqual(pathCheckErrors('k', { access: 'route', pathCheck }), [], `should accept pathCheck=${pathCheck}`)

	test.ok(isListedKey({ access: 'download', kind: 'json' }), 'should list a download key')
	test.notOk(isListedKey({ access: 'route', pathCheck: 'server' }), 'should not list a route key with pathCheck=server')
	test.ok(isListedKey({ access: 'route', pathCheck: 'client' }), 'should list a route key with pathCheck=client')
	test.notOk(isListedKey({ access: 'route', pathCheck: 'none' }), 'should not list a route key with pathCheck=none')
	// a key of a table that was not type checked
	test.notOk(isListedKey({ access: 'route' } as any), 'should not list a route key without a pathCheck')
	test.notOk(isListedKey({ access: 'init' }), 'should not list an init key')
	test.end()
})

tape('TermdbTest has no unclassified key path', function (test) {
	const ds = termdbTest()
	const result = walkDsFileKeys(ds)
	test.deepEqual(
		result.unclassified,
		[],
		'should classify every key path named like a file path, in dsFileKeys{} or dsExcludedKeys{} of src/tpFiles/dsFileKeys.ts'
	)
	test.notOk(result.truncated, 'should visit the whole dataset object')
	const byKeyPath = new Map(result.entries.map(e => [e.keyPath, e]))
	test.equal(byKeyPath.get('cohort.db.file')?.value, ds.cohort?.db?.file, 'should resolve cohort.db.file')
	const plot = result.entries.find(e => e.keyPath == 'cohort.matrixplots.plots[].file')
	test.deepEqual(
		plot?.access == 'download' && {
			access: plot.access,
			kind: plot.kind,
			name: plot.name,
			value: plot.value,
			dsPath: plot.dsPath
		},
		{
			access: 'download',
			kind: 'matrixPlot',
			name: ds.cohort?.matrixplots?.plots?.[0].name,
			value: ds.cohort?.matrixplots?.plots?.[0].file,
			dsPath: 'cohort.matrixplots.plots[0].file'
		},
		'should resolve a download entry with its kind and name'
	)
	test.end()
})

const tables: Parameters<typeof walkDsFileKeys>[1] = {
	fileKeys: {
		'cohort.db.file': { access: 'init' as const },
		'cohort.plots[].file': { access: 'download' as const, kind: 'matrixPlot' as const, nameKey: 'name' },
		'queries.bySample.*.folder': { access: 'route' as const, pathCheck: 'none' as const },
		'queries.special.folder': { access: 'init' as const },
		'queries.*.folder': { access: 'route' as const, pathCheck: 'none' as const },
		'queries.ref.*.samples': { access: 'route' as const, pathCheck: 'none' as const },
		'queries.byChr.chr2file.*': { access: 'route' as const, pathCheck: 'none' as const },
		'queries.list.files[]': { access: 'init' as const },
		'tracks[].file': { access: 'route' as const, pathCheck: 'none' as const, dsTypes: ['mds' as const] }
	},
	excludedKeys: { 'queries.*.fileSuffix': 'a suffix' }
}

tape('walkDsFileKeys() resolves arrays, maps and wildcards', function (test) {
	const ds = {
		isMds3: true,
		cohort: {
			db: { file: 'a/db' },
			plots: [{ name: 'p1', file: 'a/p1.json' }, { file: 'a/p2.json' }, null, 'x', { name: 'p3' }]
		},
		queries: {
			bySample: { k1: { folder: 'a/k1' }, k2: { folder: 'a/k2', other: 'x' } },
			special: { folder: 'a/special', fileSuffix: '.txt' },
			anything: { folder: 'a/any' },
			ref: { r1: { samples: 'a/samples' } },
			byChr: { chr2file: { chr1: 'a/chr1', chr2: 'a/chr2' } },
			list: { files: ['a/f1', 'a/f2'] }
		}
	}
	const result = walkDsFileKeys(ds, tables)
	test.deepEqual(result.unclassified, [], 'should have no unclassified key path')
	test.deepEqual(
		result.entries.map(e => `${e.dsPath}=${e.value}|${e.keyPath}|${e.access}|${downloadOf(e)}`).sort(),
		[
			'cohort.db.file=a/db|cohort.db.file|init||',
			'cohort.plots[0].file=a/p1.json|cohort.plots[].file|download|matrixPlot|p1',
			'cohort.plots[1].file=a/p2.json|cohort.plots[].file|download|matrixPlot|',
			'queries.anything.folder=a/any|queries.*.folder|route||',
			'queries.byChr.chr2file.chr1=a/chr1|queries.byChr.chr2file.*|route||',
			'queries.byChr.chr2file.chr2=a/chr2|queries.byChr.chr2file.*|route||',
			'queries.bySample.k1.folder=a/k1|queries.bySample.*.folder|route||',
			'queries.bySample.k2.folder=a/k2|queries.bySample.*.folder|route||',
			'queries.list.files[0]=a/f1|queries.list.files[]|init||',
			'queries.list.files[1]=a/f2|queries.list.files[]|init||',
			'queries.ref.r1.samples=a/samples|queries.ref.*.samples|route||',
			'queries.special.folder=a/special|queries.special.folder|init||'
		],
		'should resolve each key path, prefer an exact segment over a wildcard, and skip an excluded key'
	)
	test.end()
})

tape('walkDsFileKeys() reports unclassified key paths', function (test) {
	const ds = {
		isMds3: true,
		cohort: { db: { file: 'a/db', dbFile2: 'a/db2' }, plots: [{ dir: 'a/d1' }, { dir: 'a/d2' }] },
		queries: {
			a: { bcffile: 'a/bcf', DataFolder: 'a/folder', label: 'not a path', count: 3, file: '' },
			b: { chr2file: { chr1: 'a/chr1', nested: { label: 'x' } }, files: ['a/f1', { name: 'n', path: 'p' }] },
			profileForms: { title: 'not a path', profileFile: 'a/pf' }
		},
		tracks: [{ file: 'a/track' }]
	}
	const result = walkDsFileKeys(ds, tables)
	test.deepEqual(
		result.unclassified,
		[
			'cohort.db.dbFile2',
			'cohort.plots[].dir',
			'queries.a.DataFolder',
			'queries.a.bcffile',
			'queries.b.chr2file.chr1',
			'queries.b.files[]',
			'queries.profileForms.profileFile',
			'tracks[].file'
		],
		'should report each unclassified key path once, in any case, with [] for an array index'
	)
	test.deepEqual(
		result.entries.map(e => e.dsPath),
		['cohort.db.file'],
		'should still resolve the classified key paths'
	)
	test.deepEqual(
		walkDsFileKeys({ isMds: true, tracks: [{ file: 'a/track' }], cohort: { db: { file: 'a/db' } } }, tables),
		{
			entries: [
				{ keyPath: 'tracks[].file', dsPath: 'tracks[0].file', value: 'a/track', access: 'route', pathCheck: 'none' }
			],
			unclassified: ['cohort.db.file']
		},
		'should only apply a key path to its dataset formats'
	)
	// a table that was not type checked
	const untyped: any = {
		fileKeys: {
			'a.file': { access: 'other' },
			'b.file': { access: 'route' },
			'c.file': { access: 'download', kind: 'plot' }
		}
	}
	const loose = walkDsFileKeys({ isMds3: true, a: { file: 'x/a' }, b: { file: 'x/b' }, c: { file: 'x/c' } }, untyped)
	test.deepEqual(
		loose,
		{
			entries: [
				{ keyPath: 'a.file', dsPath: 'a.file', value: 'x/a', access: 'init' },
				{ keyPath: 'b.file', dsPath: 'b.file', value: 'x/b', access: 'route', pathCheck: undefined },
				{ keyPath: 'c.file', dsPath: 'c.file', value: 'x/c', access: 'download', kind: 'plot' }
			],
			unclassified: []
		},
		'should keep the path of a key with an access, a pathCheck or a kind that is not one of the table'
	)
	test.deepEqual(getListEntries(loose), ['x/c'], 'should give an entry of the path list only for the download key')
	test.deepEqual(
		getListEntries(loose, { withInit: true }),
		['x/a', 'x/b', 'x/c'],
		'should keep its path among the paths that the dataset declares'
	)
	test.end()
})

tape('walkDsFileKeys() applies the key paths of the target of a root alias', function (test) {
	const aliased = { ...tables, rootAliases: { plots2: 'cohort.plots', q: 'queries' } }
	const ds = {
		isMds3: true,
		plots2: [{ name: 'p1', file: 'a/p1.json', dir: 'a/d' }],
		q: { special: { folder: 'a/special', fileSuffix: '.txt', file: 'a/f' } },
		cohort: { plots: [{ name: 'p2', file: 'a/p2.json' }] }
	}
	const result = walkDsFileKeys(ds, aliased)
	test.deepEqual(
		result.entries.map(e => `${e.dsPath}|${e.keyPath}|${e.access == 'download' ? e.name || '' : ''}`).sort(),
		[
			'cohort.plots[0].file|cohort.plots[].file|p2',
			'plots2[0].file|cohort.plots[].file|p1',
			'q.special.folder|queries.special.folder|'
		],
		'should resolve under the root key and under its target'
	)
	test.deepEqual(
		result.unclassified,
		['plots2[].dir', 'q.special.file'],
		'should report an unclassified key path by its own path'
	)
	test.deepEqual(
		walkDsFileKeys(ds, tables).unclassified,
		['plots2[].dir', 'plots2[].file', 'q.special.file', 'q.special.fileSuffix', 'q.special.folder'],
		'should not resolve under the root key without the alias'
	)
	test.deepEqual(
		walkDsFileKeys({ ...ds, isMds3: false, isMds: true }, aliased).entries.map(e => e.dsPath),
		[],
		'should only apply an alias to an mds3 dataset'
	)

	const real = walkDsFileKeys({
		isMds3: true,
		termdb: { numericDictTermCluster: { plots: [{ name: 'n', file: 'a/n.json' }] } },
		scatterplots: { plots: [{ name: 's', file: 'a/s' }], bySample: { foldername: 'a/bySample' } }
	})
	test.deepEqual(real.unclassified, [], 'should classify the key paths under the root termdb and scatterplots keys')
	test.deepEqual(
		real.entries.map(e => `${e.dsPath}|${e.keyPath}|${e.access}`),
		[
			'termdb.numericDictTermCluster.plots[0].file|cohort.termdb.numericDictTermCluster.plots[].file|download',
			'scatterplots.plots[0].file|cohort.scatterplots.plots[].file|route',
			'scatterplots.bySample.foldername|cohort.scatterplots.bySample.foldername|route'
		],
		'should resolve them by the key paths under cohort'
	)
	test.end()
})

tape('walkDsFileKeys() skips what is not plain data', function (test) {
	class Connection {
		file = 'a/connection'
	}
	const cyclic: any = { file: 'a/cyclic' }
	cyclic.self = cyclic
	cyclic.list = [cyclic, { parent: cyclic }]
	const ds: any = {
		isMds3: true,
		genomeObj: { file: 'a/genome' },
		cohort: {
			db: { connection: new Connection(), file: 'a/db' },
			cache: new Map([['file', 'a/map']]),
			set: new Set(['a/set']),
			get: () => ({ file: 'a/function' }),
			buffer: Buffer.from('file'),
			date: new Date(),
			nothing: null,
			undef: undefined
		},
		cyclic
	}
	ds.cohort.ds = ds
	const result = walkDsFileKeys(ds, tables)
	test.deepEqual(
		result.entries.map(e => e.dsPath),
		['cohort.db.file'],
		'should resolve the plain values only'
	)
	test.deepEqual(result.unclassified, ['cyclic.file'], 'should visit a cyclic object once')

	const shared = { file: 'a/shared', fileSuffix: '.txt', sub: { folder: 'a/sub' } }
	const sharedResult = walkDsFileKeys(
		{ isMds3: true, cohort: { db: shared }, queries: { x: shared, y: shared } },
		tables
	)
	test.deepEqual(
		sharedResult.entries.map(e => e.dsPath),
		['cohort.db.file'],
		'should resolve a classified key path of an object that is also under other keys'
	)
	test.deepEqual(
		sharedResult.unclassified,
		[
			'cohort.db.fileSuffix',
			'cohort.db.sub.folder',
			'queries.x.file',
			'queries.x.sub.folder',
			'queries.y.file',
			'queries.y.sub.folder'
		],
		'should visit an object under each key that references it'
	)
	test.notOk(result.truncated, 'should not be truncated')

	test.deepEqual(
		walkDsFileKeys(undefined, tables),
		{ entries: [], unclassified: [] },
		'should accept a missing dataset'
	)
	test.deepEqual(walkDsFileKeys({}, tables), { entries: [], unclassified: [] }, 'should accept an empty dataset')

	let deep: any = { file: 'a/deep' }
	for (let i = 0; i < 30; i++) deep = { o: deep }
	const deepResult = walkDsFileKeys({ isMds3: true, deep }, tables)
	test.equal(deepResult.truncated, true, 'should stop at a depth limit and mark the result as truncated')
	test.end()
})

tape('trackDsFileKeys() keeps the result on the dataset and does not throw', function (test) {
	const warn = console.warn
	const warnings: string[] = []
	console.warn = (...args) => warnings.push(args.join(' '))
	try {
		const ds: any = {
			isMds3: true,
			label: 'test',
			genomename: 'hg38',
			cohort: { db: { file: 'a/db' } },
			x: { newFile: 'a/f' }
		}
		const result = trackDsFileKeys(ds)
		test.equal(ds.__fileKeys, result, 'should set ds.__fileKeys')
		test.notOk(Object.keys(ds).includes('__fileKeys'), 'should not be an enumerable key')
		test.deepEqual(result?.unclassified, ['x.newFile'], 'should return the unclassified key paths')
		test.equal(warnings.length, 1, 'should log one warning for the unclassified key paths')
		test.ok(
			warnings[0]?.includes('hg38/test') && warnings[0]?.includes('x.newFile'),
			'should name the dataset and key path'
		)
		trackDsFileKeys({ isMds3: true, cohort: { db: { file: 'a/db' } } })
		test.equal(warnings.length, 1, 'should not log when every key path is classified')
		test.doesNotThrow(() => trackDsFileKeys(Object.freeze({ isMds3: true })), 'should not throw for a frozen dataset')
		test.doesNotThrow(() => trackDsFileKeys(undefined), 'should not throw for a missing dataset')
	} finally {
		console.warn = warn
	}
	test.end()
})

tape('emitDsFileKeys() writes the tables only when the content changed', function (test) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsFileKeys-'))
	try {
		emitDsFileKeys(path.join(dir, 'missingDir/dsFileKeys.json'))
		test.notOk(fs.existsSync(path.join(dir, 'missingDir')), 'should not emit into a missing directory')
		const file = path.join(dir, 'dsFileKeys.json')
		emitDsFileKeys(file)
		test.deepEqual(
			JSON.parse(fs.readFileSync(file, { encoding: 'utf8' })),
			JSON.parse(JSON.stringify(getDsFileKeysJson())),
			'should emit the tables'
		)
		const mtime = fs.statSync(file).mtimeMs
		fs.utimesSync(file, new Date(0), new Date(0))
		emitDsFileKeys(file)
		test.equal(fs.statSync(file).mtimeMs, 0, 'should not rewrite a file with the same content')
		test.notEqual(mtime, 0, 'should have written the file the first time')
		fs.writeFileSync(file, '{}\n')
		emitDsFileKeys(file)
		test.notEqual(fs.readFileSync(file, { encoding: 'utf8' }), '{}\n', 'should rewrite a file with other content')
	} finally {
		fs.rmSync(dir, { recursive: true, force: true })
	}
	test.end()
})

tape('walkGenomeFileKeys() resolves the genome keys', function (test) {
	const genome = {
		label: 'gx',
		genomefile: '/tp/genomes/gx.gz',
		genedb: { dbfile: 'anno/genes.gx.db' },
		proteindomain: { dbfile: 'anno/db/proteindomain.db', statement: 'select 1' },
		snp: { bigbedfile: 'anno/dbsnp.gx.bb' },
		termdbs: { msigdb: { cohort: { db: { file: 'anno/msigdb/db' } } } },
		tracks: [{ file: 'anno/refGene.gx.gz' }, { file: 'anno/gencode.gx.gz' }],
		hicenzymefragment: [{ enzyme: 'MboI', file: 'anno/hicFragment/mboi.gz' }],
		hicdomain: { groups: { g1: { sets: { s1: { file: 'anno/hicTAD/s1.gz' } } } } },
		blacklists: [{ name: 'b', file: 'anno/blacklist.bed' }],
		driverKb: { file: 'genome/driverKb/index.json' },
		rawdslst: [{ name: 'D', jsfile: './dataset/d.js' }],
		// a dataset is walked on its own
		datasets: { D: { isMds3: true, cohort: { db: { file: 'files/gx/D/db' } } } },
		other: { somefile: 'x/y' }
	}
	const result = walkGenomeFileKeys(genome)
	test.deepEqual(
		result.entries.map(e => e.value).sort(),
		[
			'/tp/genomes/gx.gz',
			'anno/blacklist.bed',
			'anno/db/proteindomain.db',
			'anno/dbsnp.gx.bb',
			'anno/gencode.gx.gz',
			'anno/genes.gx.db',
			'anno/hicFragment/mboi.gz',
			'anno/hicTAD/s1.gz',
			'anno/msigdb/db',
			'anno/refGene.gx.gz'
		],
		'should resolve the genome keys, and not the excluded keys or the datasets'
	)
	test.deepEqual(result.unclassified, ['other.somefile'], 'should report an unclassified genome key')
	test.deepEqual(
		walkGenomeFileKeys({ genomefile: 'NA', genedb: { dbfile: 'anno/genes.gx.db' } }).entries.map(e => e.value),
		['anno/genes.gx.db'],
		'should not take genomefile="NA" as a path'
	)
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp' }).sort(),
		['anno/gencode.gx.gz', 'anno/hicFragment/mboi.gz', 'anno/refGene.gx.gz'],
		'should make an entry for each genome path that a request may name, relative to tpmasterdir'
	)
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp', withInit: true })
			.filter(e => !getListEntries(result, { tpmasterdir: '/tp' }).includes(e))
			.sort(),
		[
			'anno/blacklist.bed',
			'anno/db/proteindomain.db',
			'anno/dbsnp.gx.bb',
			'anno/genes.gx.db',
			'anno/hicTAD/s1.gz',
			'anno/msigdb/db',
			'genomes/gx.gz'
		],
		'should make no entry for a genome path that only the server reads, by the value in the genome'
	)
	test.end()
})

tape('getListEntries() makes file and folder entries', function (test) {
	const ds = {
		isMds3: true,
		cohort: { db: { file: 'files/x/db' }, matrixplots: { plots: [{ name: 'p', file: 'files/x/p.json' }] } },
		queries: {
			snvindel: { byrange: { bcffile: '/tp/files/x/a.bcf.gz' } },
			singleSampleMutation: { folder: 'files/x/ssm' },
			singleCell: { data: { plots: [{ folder: 'files/x/sc/' }] }, images: { folder: 'files/x/img/' } },
			singleSampleGbtk: { k1: { folder: '/tp/files/x/gbtk' }, k2: { folder: '/elsewhere/gbtk' } },
			junction: { sampleEvents: { folder: 'files/x/../../y' } },
			ld: { tracks: [{ file: './files/x//ld.gz' }] },
			cnv: { file: '/elsewhere/cnv.gz' },
			itd: { file: 'files/x/../../y.gz' },
			dnaMethylation: { cpgByChr: 'files/x/meth/{chr}.h5' },
			svfusion: { byrange: { file: './files/x//sv.gz' } }
		}
	}
	const result = walkDsFileKeys(ds)
	test.deepEqual(result.unclassified, [], 'should classify the keys of the test dataset')
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp', chrs: ['chr1', 'chrX'] }).sort(),
		['files/x/gbtk/', 'files/x/img/', 'files/x/p.json'],
		'should make a file entry for a file key and a folder entry for a dir key, of the keys that are listed'
	)
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp', chrs: ['chr1', 'chrX'], withInit: true }).sort(),
		[
			'files/x/a.bcf.gz',
			'files/x/db',
			'files/x/gbtk/',
			'files/x/img/',
			'files/x/ld.gz',
			'files/x/meth/chr1.h5',
			'files/x/meth/chrX.h5',
			'files/x/p.json',
			'files/x/sc/',
			'files/x/ssm/',
			'files/x/sv.gz'
		],
		'should make an entry for every key with withInit, and one per chr for a template'
	)
	const listed = getListEntries(result, { tpmasterdir: '/tp', chrs: ['chr1', 'chrX'] })
	test.notOk(listed.includes('files/x/db'), 'should make no entry for a key with access "init"')
	for (const p of ['files/x/a.bcf.gz', 'files/x/sv.gz', 'files/x/ld.gz', 'files/x/sc/', 'files/x/meth/chr1.h5'])
		test.notOk(listed.includes(p), `should make no entry for ${p}, of a route key with pathCheck "none"`)
	test.notOk(listed.includes('files/x/ssm/'), 'should make no entry for a route key with pathCheck "server"')
	test.deepEqual(
		getListEntries(result).sort(),
		['files/x/img/', 'files/x/p.json'],
		'should skip an absolute path without tpmasterdir'
	)
	test.deepEqual(
		getListEntries(result, { withInit: true }).filter(e => e.includes('meth')),
		[],
		'should skip a template without chrs'
	)
	test.deepEqual(
		getListEntries(
			{
				entries: [
					{
						keyPath: 'k',
						dsPath: 'k',
						access: 'route',
						pathCheck: 'client',
						value: 'files/x/{chr}/',
						isDir: true,
						isTemplate: true
					}
				],
				unclassified: []
			},
			{ chrs: ['chr1', '', 'a/b'] }
		),
		['files/x/chr1/'],
		'should skip a chromosome name that is empty or has a slash'
	)
	test.deepEqual(getListEntries(undefined), [], 'should return no entry for no result')
	test.end()
})

tape('the files that a dataset has under filesByPath give list entries', function (test) {
	const ds = {
		isMds3: true,
		filesByPath: {
			jsonFiles: ['files/x/tk.json', '/tp/files/x/tracks/in.json', '/elsewhere/tk.json'],
			imageFiles: ['files/x/legend.png', 'files/x/tracks/in.png'],
			trackFiles: ['files/x/one.bam', ''],
			trackDirs: ['files/x/tracks', 'files/x/../../y']
		}
	}
	const result = walkDsFileKeys(ds)
	test.deepEqual(result.unclassified, [], 'should classify its keys')
	test.deepEqual(
		result.entries.map(e => [e.dsPath, e.access, e.access == 'download' ? e.kind : e.access == 'route' && e.pathCheck]),
		[
			['filesByPath.jsonFiles[0]', 'download', 'json'],
			['filesByPath.jsonFiles[1]', 'download', 'json'],
			['filesByPath.jsonFiles[2]', 'download', 'json'],
			['filesByPath.imageFiles[0]', 'download', 'image'],
			['filesByPath.imageFiles[1]', 'download', 'image'],
			['filesByPath.trackFiles[0]', 'route', 'client'],
			['filesByPath.trackDirs[0]', 'route', 'client'],
			['filesByPath.trackDirs[1]', 'route', 'client']
		],
		'should give an entry for each path: a json or image file as a file that is sent, the others as read by a route'
	)
	test.deepEqual(
		result.entries.filter(e => e.isDir).map(e => e.keyPath),
		['filesByPath.trackDirs[]', 'filesByPath.trackDirs[]'],
		'should give only the paths of trackDirs as folders'
	)
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp' }).sort(),
		[
			'files/x/legend.png',
			'files/x/one.bam',
			'files/x/tk.json',
			'files/x/tracks/',
			'files/x/tracks/in.json',
			'files/x/tracks/in.png'
		],
		'should make a file entry for each file and a folder entry for each folder that is under tpmasterdir'
	)
	test.deepEqual(
		walkDsFileKeys({ isMds: true, filesByPath: ds.filesByPath }).entries,
		[],
		'should give no entry for a dataset of another format'
	)
	test.end()
})

tape('toListEntry() and isSameOrUnderEntry()', function (test) {
	test.equal(toListEntry('a/b.gz'), 'a/b.gz', 'should keep a relative file path')
	test.equal(toListEntry('a/b', true), 'a/b/', 'should end a folder entry with a slash')
	test.equal(toListEntry('a/b/', true), 'a/b/', 'should not add a second slash')
	test.equal(toListEntry('a/b/'), 'a/b', 'should remove the trailing slash of a file entry')
	test.equal(toListEntry('./a//b'), 'a/b', 'should normalize a path')
	test.equal(toListEntry('/tp/a/b', false, '/tp'), 'a/b', 'should make an absolute path under tpmasterdir relative')
	test.equal(toListEntry('/tp/a/b', false, '/tp/'), 'a/b', 'should accept a tpmasterdir with a trailing slash')
	for (const [value, isDir, tp] of [
		['/tp2/a', false, '/tp'],
		['/tp', true, '/tp'],
		['/a/b', false, undefined],
		['a/../../b', false, undefined],
		['..', true, undefined],
		['.', true, undefined],
		['/', true, undefined],
		['', false, undefined],
		[undefined, false, undefined],
		[['a/b'], false, undefined]
	] as [any, boolean, string | undefined][]) {
		test.equal(toListEntry(value, isDir, tp), undefined, `should make no entry for value=${JSON.stringify(value)}`)
	}

	test.ok(isSameOrUnderEntry('a/b', 'a/b'), 'should match the same path')
	test.ok(isSameOrUnderEntry('a/b/c', 'a/b'), 'should match a path under an entry')
	test.ok(isSameOrUnderEntry('a/b/c', 'a/b/'), 'should match a path under an entry with a trailing slash')
	test.notOk(isSameOrUnderEntry('a/bc', 'a/b'), 'should not match a longer name')
	test.notOk(isSameOrUnderEntry('a/bc', 'a/b/'), 'should not match a longer name than an entry with a trailing slash')
	test.notOk(isSameOrUnderEntry('a', 'a/b'), 'should not match the parent of an entry')
	test.end()
})

tape('the generated path list is kept by source', function (test) {
	const a = getListSource({}, 'specA')
	const b = getListSource({}, 'specA')
	test.notEqual(a, b, 'should name the source per object, for two objects with the same label')
	const owner = {}
	test.equal(getListSource(owner, 'x'), getListSource(owner), 'should keep the source name of an object')
	try {
		setGeneratedPaths(a, ['s/a.gz', 's/dir/'])
		setGeneratedPaths(b, ['s/b.gz', 's/a.gz'])
		test.ok(
			isGeneratedPath('s/a.gz') && isGeneratedPath('s/b.gz') && isGeneratedPath('s/dir/x'),
			'should have the entries of both sources'
		)
		test.notOk(isGeneratedPath('s/c.gz'), 'should not have a path that no source has')
		test.notOk(isGeneratedPath(''), 'should not have an empty path')
		test.equal(getGeneratedPaths().filter(p => p == 's/a.gz').length, 1, 'should list an entry of two sources once')
		addGeneratedPaths(a, ['s/c.gz'])
		test.ok(isGeneratedPath('s/c.gz') && isGeneratedPath('s/dir/x'), 'should add to the entries of a source')
		setGeneratedPaths(a, ['s/d.gz'])
		test.notOk(isGeneratedPath('s/c.gz') || isGeneratedPath('s/dir/x'), 'should replace the entries of a source')
		removeGeneratedPaths(a)
		test.notOk(isGeneratedPath('s/d.gz'), 'should remove the entries of a source')
		test.ok(isGeneratedPath('s/a.gz'), 'should keep an entry that another source still has')
	} finally {
		removeGeneratedPaths(a)
		removeGeneratedPaths(b)
	}
	test.notOk(isGeneratedPath('s/a.gz'), 'should have no entry of the removed sources')
	test.end()
})

tape('the other file keys of a genome track give a list entry', function (test) {
	const genome = {
		label: 'gx',
		tracks: [
			{ type: 'bedj', file: 'anno/refGene.gx.gz' },
			{ type: 'hicstraw', name: 'hic 1', bedfile: 'gx/hic/overlay.gz' },
			{ type: 'mdsjunction', file2: 'gx/junction/j2.gz' },
			{ type: 'junction', tracks: [{ file: 'gx/junction/a.gz' }, { rnapegfile: 'gx/junction/b.rnapeg.gz' }] },
			{ type: 'bigwig', url: 'https://a.org/x.bw' }
		]
	}
	const result = walkGenomeFileKeys(genome)
	test.deepEqual(result.unclassified, [], 'should not report a file key of a track as unclassified')
	test.deepEqual(
		getListEntries(result, { tpmasterdir: '/tp' }).sort(),
		['anno/refGene.gx.gz', 'gx/hic/overlay.gz', 'gx/junction/a.gz', 'gx/junction/b.rnapeg.gz', 'gx/junction/j2.gz'],
		'should make an entry for each file of a track, also under bedfile, file2 and a member of a junction track'
	)
	test.end()
})

tape('addDsTrackFiles() adds the track files that a dataset declares in a file', function (test) {
	const ds = { label: 'specTracks' }
	const facets = [
		{
			isfacet: true,
			tracks: [
				{ type: 'bigwig', name: 'bw 1', file: 't/x/bw1.bw' },
				{ type: 'bedj', name: 'bed 1', file: '/tp/t/x/bed1.gz' },
				{ type: 'bigwig', name: 'by url', url: 'https://a.org/x.bw' },
				{ type: 'junction', tracks: [{ file: 't/x/j.gz' }] },
				{ type: 'junction', tracks: [{ rnapegfile: 't/x/rnapeg.gz' }] },
				{ type: 'mdsjunction', file2: 't/x/j2.gz' },
				{ type: 'hicstraw', file: 't/x/a.hic', bedfile: 't/x/hic.bed.gz' },
				{ type: 'bigwig', name: 'bad', file: '../outside.bw' }
			]
		}
	]
	try {
		test.deepEqual(
			addDsTrackFiles(ds, facets, '/tp').sort(),
			['t/x/a.hic', 't/x/bed1.gz', 't/x/bw1.bw', 't/x/hic.bed.gz', 't/x/j.gz', 't/x/j2.gz', 't/x/rnapeg.gz'],
			'should take the file of each track, and skip a url and a path outside of tpmasterdir'
		)
		test.ok(
			isGeneratedPath('t/x/j2.gz') && isGeneratedPath('t/x/rnapeg.gz') && isGeneratedPath('t/x/hic.bed.gz'),
			'should add the files under the other keys of a track that hold a path'
		)
		test.ok(isGeneratedPath('t/x/bw1.bw') && isGeneratedPath('t/x/j.gz'), 'should add the files to the list')
		test.notOk(isGeneratedPath('t/x/other.bw'), 'should not add the folder of a track file')
		test.deepEqual(addDsTrackFiles(ds, undefined), [], 'should add nothing for no track')
		const failedDs = { label: 'failed', init: { status: 'fatalError' } }
		addDsTrackFiles(failedDs, [{ file: 't/failed/a.gz' }], '/tp')
		test.notOk(isGeneratedPath('t/failed/a.gz'), 'should add nothing for a dataset whose init ended in a failure')
	} finally {
		removeGeneratedPaths(getListSource(ds))
	}
	test.end()
})

tape('the files of TermdbTest are in its list entries', function (test) {
	const ds: any = termdbTest()
	const entries = getListEntries(walkDsFileKeys(ds))
	const source = getListSource({}, 'specTermdbTest')
	// only the entries of this dataset, to not depend on what else is in the list
	const listed = (p: string) => entries.some(e => (e.endsWith('/') ? isSameOrUnderEntry(p, e) : p == e))
	try {
		test.ok(entries.length >= 2, 'should have entries')
		test.notOk(listed(ds.cohort.db.file), 'should not list the db file, which is read at init')
		// read by the dataset's own code, by the value in the dataset
		for (const file of [
			ds.queries.snvindel.byrange.bcffile,
			ds.queries.svfusion.byrange.file,
			ds.queries.cnv.file,
			ds.queries.geneExpression.file,
			ds.cohort.scatterplots.plots[0].file
		])
			test.notOk(listed(file), `should not list ${file}, which no request names by path`)
		// a path under it is given to the client, which requests it from a track route
		for (const k of Object.values(ds.queries.singleSampleGbtk) as any[]) {
			if (typeof k?.folder != 'string') continue
			test.ok(listed(k.folder.replace(/\/$/, '') + '/someSample.gz'), `should list a file under ${k.folder}`)
		}
		const matrixPlot = ds.cohort.matrixplots.plots[0].file
		test.ok(listed(matrixPlot), 'should list a file that is sent by the name of its entry, as a file')
		test.notOk(listed(matrixPlot + '.bak'), 'should not list a sibling of a file entry')
		const folder = ds.queries.singleSampleMutation.folder.replace(/\/$/, '')
		test.notOk(
			listed(folder + '/someSample'),
			'should not list a file under a folder that a route of the dataset reads by sample'
		)
		test.notOk(listed(folder), 'should not list a folder key as a file')
		test.notOk(listed('files/hg38/TermdbTest/notDeclared.txt'), 'should not list a file that no key declares')
		test.notOk(listed('files/hg38/TermdbTest'), 'should not list the dataset folder')
		test.notOk(listed('files/hg38/otherDataset/db'), 'should not list a path of another dataset')
		test.deepEqual(
			entries.filter(e => e.startsWith('/') || e.split('/').includes('..')),
			[],
			'should have only entries that are relative to tpmasterdir'
		)
	} finally {
		removeGeneratedPaths(source)
	}
	test.end()
})

// the kind and the name of a download entry, as kind|name; |, without them, for another entry
function downloadOf(e: DsFileEntry): string {
	return e.access == 'download' ? `${e.kind}|${e.name || ''}` : '|'
}
