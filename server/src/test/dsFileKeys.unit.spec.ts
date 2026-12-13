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
	emitDsFileKeys
} from '../dsFileKeys.ts'
import termdbTest from '../../dataset/termdb.test.ts'

/*
	server/test/dsFileKeys.json is emitted from the tables in src/dsFileKeys.ts when the server
	is launched in debugmode, and is git-tracked, so that adding a dataset key that holds a file path,
	or changing how one is classified, will fail this test, unless the change to dsFileKeys.json
	is also committed and therefore visible in code review.
*/
const jsonFile = path.join(import.meta.dirname, '../../test/dsFileKeys.json')
const hint = `, if intended, relaunch the server in debugmode to regenerate dsFileKeys.json and commit the change`

tape('\n', function (test) {
	test.comment('-***- server/src/dsFileKeys specs -***-')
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
	test.end()
})

tape('the tables have valid entries', function (test) {
	const accesses = ['download', 'route', 'init']
	const dsTypes = ['mds3', 'mds', 'legacy']
	const invalid: string[] = []
	for (const [keyPath, k] of Object.entries(dsFileKeys)) {
		if (!/^[^.[\]]+(\[\])?(\.[^.[\]]+(\[\])?)*$/.test(keyPath)) invalid.push(`${keyPath}: key path syntax`)
		if (!accesses.includes(k.access)) invalid.push(`${keyPath}: access`)
		if (k.access == 'download' && (!k.kind || !k.nameKey)) invalid.push(`${keyPath}: download without kind or nameKey`)
		if (k.access != 'download' && (k.kind || k.nameKey)) invalid.push(`${keyPath}: kind or nameKey without download`)
		if (k.dsTypes && (!k.dsTypes.length || k.dsTypes.some(t => !dsTypes.includes(t))))
			invalid.push(`${keyPath}: dsTypes`)
		if (keyPath in dsExcludedKeys) invalid.push(`${keyPath}: in both tables`)
	}
	for (const [keyPath, reason] of Object.entries(dsExcludedKeys)) {
		if (!reason || typeof reason != 'string') invalid.push(`${keyPath}: excludedKeys reason`)
	}
	test.deepEqual(invalid, [], 'should have no invalid entry')
	test.end()
})

tape('TermdbTest has no unclassified key path', function (test) {
	const ds = termdbTest()
	const result = walkDsFileKeys(ds)
	test.deepEqual(
		result.unclassified,
		[],
		'should classify every key path named like a file path, in dsFileKeys{} or dsExcludedKeys{} of src/dsFileKeys.ts'
	)
	test.notOk(result.truncated, 'should visit the whole dataset object')
	const byKeyPath = new Map(result.entries.map(e => [e.keyPath, e]))
	test.equal(byKeyPath.get('cohort.db.file')?.value, ds.cohort?.db?.file, 'should resolve cohort.db.file')
	const plot = result.entries.find(e => e.keyPath == 'cohort.matrixplots.plots[].file')
	test.deepEqual(
		plot && { access: plot.access, kind: plot.kind, name: plot.name, value: plot.value, dsPath: plot.dsPath },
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

const tables = {
	fileKeys: {
		'cohort.db.file': { access: 'init' as const },
		'cohort.plots[].file': { access: 'download' as const, kind: 'plot', nameKey: 'name' },
		'queries.bySample.*.folder': { access: 'route' as const },
		'queries.special.folder': { access: 'init' as const },
		'queries.*.folder': { access: 'route' as const },
		'queries.ref.*.samples': { access: 'route' as const },
		'queries.byChr.chr2file.*': { access: 'route' as const },
		'queries.list.files[]': { access: 'init' as const },
		'tracks[].file': { access: 'route' as const, dsTypes: ['mds' as const] }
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
		result.entries.map(e => `${e.dsPath}=${e.value}|${e.keyPath}|${e.access}|${e.kind || ''}|${e.name || ''}`).sort(),
		[
			'cohort.db.file=a/db|cohort.db.file|init||',
			'cohort.plots[0].file=a/p1.json|cohort.plots[].file|download|plot|p1',
			'cohort.plots[1].file=a/p2.json|cohort.plots[].file|download|plot|',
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
			entries: [{ keyPath: 'tracks[].file', dsPath: 'tracks[0].file', access: 'route', value: 'a/track' }],
			unclassified: ['cohort.db.file']
		},
		'should only apply a key path to its dataset formats'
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
		result.entries.map(e => `${e.dsPath}|${e.keyPath}|${e.name || ''}`).sort(),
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
