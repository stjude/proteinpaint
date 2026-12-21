import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { walkDsFileKeys, addDsTrackFiles } from '#src/tpFiles/dsFileKeys.ts'
import {
	clearGeneratedPaths,
	setGeneratedPaths,
	removeGeneratedPaths,
	isGeneratedPath,
	getListSource
} from '#src/tpFiles/pathList.ts'
import {
	setDsTpFiles,
	clearTpFileRegistry,
	getDsDeclaration,
	getDeclaringDatasets,
	getDsDataDirs,
	getDsDeclaredPaths,
	getDataDirOverlaps,
	getSharedTpFiles
} from '#src/tpFiles/registry.ts'

/*
Tests:
	getDsDeclaration() gives the kind of a path that a dataset declares for the route
	the closest declared path of a dataset decides
	a session folder is sent without the login only when every entry of that folder says so
	a declared path is a folder only when every entry of that path is one
	getDeclaringDatasets() lists the datasets that declare a path under any key
	a path that a dataset adds to the path list during its init is declared, without a kind
	a path that the client requests from a track route is declared as a track file
	a registration is by dataset object, and is kept until the registry is cleared
	cohort.massSessionDirs must be an array of objects with a dir
	a data folder of a dataset is declared without a kind
	dataDirs must be an array of folders under tpmasterdir
	a data folder is also declared by its path on disk
	getDataDirOverlaps() finds the paths that are a data folder, or are under or above one
	getSharedTpFiles() lists the paths that a dataset sends and another dataset declares
*/

const genome = 'g'

/** a dataset object, registered as before its init; returns the dataset */
function register(dslabel: string, ds: any, opts: any = {}) {
	ds.isMds3 = true
	ds.label = dslabel
	ds.genomename = genome
	setDsTpFiles(ds, walkDsFileKeys(ds), opts)
	return ds
}

function reset() {
	clearTpFileRegistry()
	clearGeneratedPaths()
}

const labels = (file: string) =>
	getDeclaringDatasets(file)
		.map(d => d.dslabel)
		.sort()

tape('\n', test => {
	test.comment('-***- tpFiles/registry specs -***-')
	test.end()
})

tape('getDsDeclaration() gives the kind of a path that a dataset declares for the route', test => {
	reset()
	const ds = register('A', {
		cohort: {
			db: { file: 'a/db' },
			matrixplots: { plots: [{ name: 'm', file: 'a/m.json' }] },
			massSessionDirs: [{ dir: 'a/sessions' }, { dir: 'a/open/', skipLogin: true }]
		},
		queries: {
			singleSampleMutation: { folder: 'a/bySample' },
			singleCell: { images: { folder: 'a/img' } },
			dnaMethylation: { cpgByChr: 'a/cpg/{chr}.h5' }
		}
	})
	test.deepEqual(
		getDsDeclaration(ds, 'a/m.json'),
		{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
		'should give the kind of a named file'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should give the kind of a file in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/sub/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should give the kind of a file in a folder under a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/open/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should say that a file of a folder with skipLogin: true is sent without the login'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/img/s1/x.png'),
		{ as: 'download', kind: 'image', skipLogin: false, isDir: true },
		'should give the kind of an image folder'
	)
	for (const file of ['a/db', 'a/bySample/s1', 'a/db/x', 'a/m.json/x'])
		test.deepEqual(getDsDeclaration(ds, file), { as: 'other' }, `should give no kind for ${file}`)
	for (const file of ['a/other.json', 'a/sessionsX/x.json', 'a/SESSIONS/x.json', 'a/m.jsonx', 'b/m.json', 'a', ''])
		test.deepEqual(getDsDeclaration(ds, file), { as: 'none' }, `should not declare "${file}"`)
	test.deepEqual(
		getDsDeclaration({}, 'a/m.json'),
		{ as: 'none' },
		'should not declare a path for an object that is not registered'
	)

	reset()
	const withChrs = register('A', { queries: { dnaMethylation: { cpgByChr: 'a/cpg/{chr}.h5' } } }, { chrs: ['chr1'] })
	test.deepEqual(labels('a/cpg/chr1.h5'), ['A'], 'should declare a path template for each chromosome')
	test.deepEqual(getDsDeclaration(withChrs, 'a/cpg/chr2.h5'), { as: 'none' }, 'should not declare it for another name')

	reset()
	const abs = register(
		'A',
		{ cohort: { massSessionDirs: [{ dir: '/tp/a/sessions' }, { dir: '/other/sessions' }, { dir: 'a/../b' }] } },
		{ tpmasterdir: '/tp' }
	)
	test.deepEqual(
		getDsDeclaration(abs, 'a/sessions/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should declare an absolute path under the data directory by its relative path'
	)
	test.deepEqual(labels('other/sessions/x.json'), [], 'should not declare a path outside of the data directory')
	test.deepEqual(labels('b/x.json'), [], 'should not declare a path with a ".." segment')
	reset()
	test.end()
})

tape('the closest declared path of a dataset decides', test => {
	reset()
	const ds = register('A', {
		cohort: {
			db: { file: 'a/sessions/private/db' },
			cumburden: { dir: 'a' },
			matrixplots: { plots: [{ name: 'm', file: 'a/sessions/m.json' }] },
			massSessionDirs: [{ dir: 'a/sessions' }, { dir: 'a/both' }]
		},
		queries: { singleCell: { images: { folder: 'a/both/' } }, images: { folder: 'a/sessions/img' } }
	})
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should give the kind of a folder that is under a folder of another key'
	)
	test.deepEqual(getDsDeclaration(ds, 'a/x.json'), { as: 'other' }, 'should give no kind in the outer folder')
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/private/db'),
		{ as: 'other' },
		'should give no kind for a file of another key in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/img/x.json'),
		{ as: 'other' },
		'should give no kind in a folder of another key in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/m.json'),
		{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
		'should give the kind of a named file in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/both/x.json'),
		{ as: 'other' },
		'should give no kind for a folder that two keys declare as different kinds'
	)

	reset()
	const tie = register('A', {
		cohort: { massSessionDirs: [{ dir: 'a/s' }] },
		queries: { images: { folder: 'a/s' } }
	})
	test.deepEqual(
		getDsDeclaration(tie, 'a/s/x.json'),
		{ as: 'other' },
		'should give no kind for a folder that a key of the route and another key declare'
	)
	reset()
	test.end()
})

tape('a session folder is sent without the login only when every entry of that folder says so', test => {
	const skip = (dirs: any[]) => {
		reset()
		return getDsDeclaration(register('A', { cohort: { massSessionDirs: dirs } }), 'a/s/x.json')
	}
	test.deepEqual(
		skip([{ dir: 'a/s', skipLogin: true }]),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should for true'
	)
	for (const value of ['true', 1, {}, [], false, null])
		test.deepEqual(
			skip([{ dir: 'a/s', skipLogin: value }]),
			{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
			`should keep the login for skipLogin: ${JSON.stringify(value)}`
		)
	for (const dirs of [
		[{ dir: 'a/s', skipLogin: true }, { dir: 'a/s' }],
		[{ dir: 'a/s' }, { dir: 'a/s', skipLogin: true }],
		[{ dir: 'a/s/', skipLogin: true }, { dir: 'a//s' }],
		[{ dir: 'a/s', skipLogin: true }, { dir: './a/s/' }]
	])
		test.deepEqual(
			skip(dirs),
			{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
			`should keep the login when the folder is declared twice: ${JSON.stringify(dirs)}`
		)
	test.deepEqual(
		skip([{ dir: 'a', skipLogin: true }, { dir: 'a/s' }]),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should keep the login of a folder under a folder with skipLogin'
	)
	test.deepEqual(
		skip([{ dir: 'a' }, { dir: 'a/s', skipLogin: true }]),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should skip the login of a folder with skipLogin under a folder without it'
	)
	reset()
	// the flag is of a session folder only
	const ds = register('A', {
		cohort: {
			massSessionDirs: [{ dir: 'a/open', skipLogin: true }],
			matrixplots: {
				plots: [
					{ name: 'm', file: 'a/open/m.json' },
					{ name: 'n', file: 'a/n.json', skipLogin: true }
				]
			}
		},
		queries: { singleCell: { images: { folder: 'a/open/img', skipLogin: true } } }
	})
	test.deepEqual(
		getDsDeclaration(ds, 'a/open/m.json'),
		{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
		'should keep the login of a named file in a folder with skipLogin'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/open/img/x.png'),
		{ as: 'download', kind: 'image', skipLogin: false, isDir: true },
		'should keep the login of a folder of another key in a folder with skipLogin'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/n.json'),
		{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
		'should not read the flag at another key'
	)
	reset()
	test.end()
})

tape('a declared path is a folder only when every entry of that path is one', test => {
	reset()
	const ds: any = { isMds3: true, label: 'A', genomename: genome }
	const sent = (value: string, isDir?: true) => ({
		keyPath: 'k',
		dsPath: 'k',
		value,
		access: 'download',
		kind: 'json',
		isDir
	})
	const read = (value: string, isDir?: true) => ({
		keyPath: 'k',
		dsPath: 'k',
		value,
		access: 'route',
		pathCheck: 'client',
		isDir
	})
	setDsTpFiles(ds, {
		entries: [
			sent('a/d', true),
			sent('a/f'),
			sent('a/both', true),
			sent('a/both'),
			read('a/t', true),
			read('a/u'),
			read('a/tu', true),
			read('a/tu')
		],
		unclassified: []
	} as any)
	const isDir = (file: string) => (getDsDeclaration(ds, file) as any).isDir
	test.equal(isDir('a/d/x.json'), true, 'should say so for a file of a folder that the route sends')
	test.equal(isDir('a/d'), true, 'also for the folder itself')
	test.equal(isDir('a/f'), false, 'should not for a path that is declared as one file')
	test.equal(isDir('a/both'), false, 'should not for a path that is declared as a folder and as one file')
	test.equal(isDir('a/t/x.gz'), true, 'should say so for a file of a folder of track files')
	test.equal(isDir('a/u'), false, 'should not for one track file')
	test.equal(isDir('a/tu'), false, 'should not for a track path that is declared as a folder and as one file')
	test.deepEqual(
		getDsDeclaration(ds, 'a/f/x'),
		{ as: 'other' },
		'should not have it for a path that is not sent or read'
	)
	reset()
	test.end()
})

tape('getDeclaringDatasets() lists the datasets that declare a path under any key', test => {
	reset()
	const a = register('A', {
		cohort: { db: { file: 'a/db' }, massSessionDirs: [{ dir: 'shared/sessions' }] },
		queries: { snvindel: { byrange: { bcffile: 'a/x.bcf.gz' } }, singleSampleMutation: { folder: 'a/bySample' } }
	})
	register('B', { cohort: { db: { file: 'b/db' }, massSessionDirs: [{ dir: 'shared/sessions' }] } })
	test.deepEqual(labels('a/db'), ['A'], 'should list the dataset of a file of an init key')
	test.deepEqual(labels('a/x.bcf.gz'), ['A'], 'should list the dataset of a file of a route key that is not listed')
	test.deepEqual(labels('a/bySample/s1'), ['A'], 'should list the dataset of a file in a folder')
	test.deepEqual(labels('a/db/x'), ['A'], 'should list the dataset for a path under a declared file')
	test.deepEqual(labels('shared/sessions/x.json'), ['A', 'B'], 'should list every dataset that declares a path')
	test.equal(getDeclaringDatasets('a/db')[0].ds, a, 'should give the dataset object')
	test.equal(getDeclaringDatasets('a/db')[0].genome, genome, 'should give the genome')
	for (const file of ['a/db-wal', 'a/x.bcf.gz.csi', 'a/bySampleX/s1', 'A/db', 'a', 'c/db', ''])
		test.deepEqual(labels(file), [], `should list no dataset for "${file}"`)
	reset()
	test.end()
})

tape('a path that a dataset adds to the path list during its init is declared, without a kind', test => {
	reset()
	const ds = register('A', { cohort: { massSessionDirs: [{ dir: 'a/sessions' }] } })
	// as setDsListEntries() does, then as the init of the dataset does for the tracks of a file that it names
	setGeneratedPaths(getListSource(ds, 'g/A'), ['a/sessions/'])
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/t.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should have the kind before'
	)
	addDsTrackFiles(ds, [{ file: 'a/tracks/t.bw' }, { file: 'a/sessions/t.json' }])
	test.deepEqual(labels('a/tracks/t.bw'), ['A'], 'should list the dataset for an added path')
	test.deepEqual(
		getDsDeclaration(ds, 'a/tracks/t.bw'),
		{ as: 'track', isDir: false },
		'should declare an added path as a track file'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/t.json'),
		{ as: 'track', isDir: false },
		'should declare an added path in a session folder as a track file'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should keep the kind of the other files of the folder'
	)
	// the entries of a dataset whose init failed are removed from the list
	removeGeneratedPaths(getListSource(ds, 'g/A'))
	test.deepEqual(
		labels('a/tracks/t.bw'),
		['A'],
		'should keep an added path when the entries of the dataset are removed'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/t.json'),
		{ as: 'track', isDir: false },
		'should keep it as a track file'
	)
	const failed = register('B', {})
	setGeneratedPaths(getListSource(failed, 'g/B'), [])
	addDsTrackFiles(failed, [{ file: 'b/tracks/t.bw' }])
	removeGeneratedPaths(getListSource(failed, 'g/B'))
	test.deepEqual(labels('b/tracks/t.bw'), ['B'], 'should keep one that was not asked for before they were removed')
	failed.init = { status: 'fatalError' }
	addDsTrackFiles(failed, [{ file: 'b/tracks/late.bw' }])
	test.deepEqual(labels('b/tracks/late.bw'), ['B'], 'should declare one that is added after the init failed')
	test.notOk(isGeneratedPath('b/tracks/late.bw'), 'should not list it')
	reset()
	test.end()
})

tape('a path that the client requests from a track route is declared as a track file', test => {
	reset()
	const ds = register('A', {
		dataDirs: ['a'],
		cohort: {
			db: { file: 'a/db' },
			matrixplots: { plots: [{ name: 'm', file: 'a/m.json' }] },
			massSessionDirs: [{ dir: 'a/both' }]
		},
		queries: {
			// a key whose path the server gives to the client
			singleSampleGbtk: { m: { folder: 'a/gbtk' }, n: { folder: 'a/both' } },
			// keys whose file only the code of the dataset reads: of a track that is requested by its name, and
			// of the variants
			ld: { tracks: [{ name: 'x', file: 'a/ld.gz' }] },
			snvindel: { byrange: { bcffile: 'a/x.bcf.gz' } }
		}
	})
	setGeneratedPaths(getListSource(ds, 'g/A'), ['a/gbtk/'])
	// with a file that another key declares
	addDsTrackFiles(ds, [{ file: 'a/facet/t.bw' }, { file: 'a/x.bcf.gz' }])
	for (const file of ['a/gbtk', 'a/gbtk/1.gz', 'a/gbtk/sub/1.gz', 'a/facet/t.bw']) {
		// of a folder of track files, or the one file that the dataset added
		const isDir = file.startsWith('a/gbtk')
		test.deepEqual(getDsDeclaration(ds, file), { as: 'track', isDir }, `should declare ${file} as a track file`)
	}
	for (const file of [
		// under a track file, and next to one
		'a/facet/t.bw/x',
		'a/facet/t.bw.tbi',
		'a/facet/other.bw',
		// of a key that is not requested by path, of a data folder
		'a/ld.gz',
		'a/db',
		'a/other.bw',
		// declared as a track file and by another key
		'a/x.bcf.gz',
		'a/both/1.gz'
	]) {
		test.deepEqual(getDsDeclaration(ds, file), { as: 'other' }, `should not declare ${file} as a track file`)
	}
	test.deepEqual(
		getDsDeclaration(ds, 'a/m.json'),
		{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
		'should keep the kind of a file that the route sends'
	)
	test.deepEqual(getDsDeclaration(ds, 'b/gbtk/1.gz'), { as: 'none' }, 'should not declare a path of no key')
	test.deepEqual(
		getSharedTpFiles().map(f => f.path),
		[],
		'should not list a track file as a file that the route sends'
	)
	reset()
	test.end()
})

tape('a registration is by dataset object, and is kept until the registry is cleared', test => {
	reset()
	const first = register('A', { cohort: { massSessionDirs: [{ dir: 'a/sessions' }] } })
	const second = register('A', { cohort: { massSessionDirs: [{ dir: 'a2/sessions' }] } })
	test.deepEqual(
		getDsDeclaration(first, 'a/sessions/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should keep the first object'
	)
	test.deepEqual(
		getDsDeclaration(second, 'a/sessions/x.json'),
		{ as: 'none' },
		'should not give its paths to the second'
	)
	test.deepEqual(
		getDeclaringDatasets('a/sessions/x.json').map(d => d.ds),
		[first],
		'should list the object that declares the path'
	)
	// as when the init of the dataset failed
	first.init = { status: 'fatalError' }
	test.deepEqual(labels('a/sessions/x.json'), ['A'], 'should still list a dataset whose init failed')

	register('A', first)
	test.deepEqual(labels('a/sessions/x.json'), ['A'], 'should replace the registration of the same object')
	clearTpFileRegistry()
	test.deepEqual(labels('a/sessions/x.json'), [], 'should declare nothing after it is cleared')
	test.deepEqual(
		getDsDeclaration(first, 'a/sessions/x.json'),
		{ as: 'none' },
		'should not know the object after it is cleared'
	)
	reset()
	test.end()
})

tape('cohort.massSessionDirs must be an array of objects with a dir', test => {
	for (const dirs of [
		['a/sessions'],
		'a/sessions',
		{ dir: 'a/sessions' },
		[{ dir: 'a/sessions' }, 'a/more'],
		[{}],
		[null]
	]) {
		reset()
		const ds: any = { cohort: { massSessionDirs: dirs, db: { file: 'a/db' } } }
		test.throws(
			() => register('A', ds),
			/cohort.massSessionDirs must be an array of objects with a dir/,
			`should throw for ${JSON.stringify(dirs)}`
		)
		test.deepEqual(labels('a/db'), ['A'], 'should still declare the other paths of the dataset')
		if (JSON.stringify(dirs).includes('a/sessions')) {
			test.deepEqual(labels('a/sessions/x.json'), ['A'], 'should declare the folder that can be read from the value')
			test.deepEqual(getDsDeclaration(ds, 'a/sessions/x.json'), { as: 'other' }, 'should give it no kind')
		}
	}
	// a folder that the key table does not give as a session folder
	class Dir {
		dir = 'a/sessions'
	}
	for (const [title, ds] of [
		[
			'a dataset of a type that the key is not read for',
			{ isMds: true, cohort: { massSessionDirs: [{ dir: 'a/sessions' }] } }
		],
		['an entry that is not a plain object', { isMds3: true, cohort: { massSessionDirs: [new Dir()] } }]
	] as [string, any][]) {
		reset()
		ds.label = 'A'
		ds.genomename = genome
		test.throws(
			() => setDsTpFiles(ds, walkDsFileKeys(ds)),
			/cohort.massSessionDirs has a dir that cannot be used as a session folder/,
			`should throw for ${title}`
		)
		test.deepEqual(labels('a/sessions/x.json'), ['A'], 'should declare the folder')
		test.deepEqual(getDsDeclaration(ds, 'a/sessions/x.json'), { as: 'other' }, 'should give it no kind')
	}
	reset()
	test.doesNotThrow(
		() => register('A', { cohort: { massSessionDirs: [{ dir: '/outside/sessions' }, { dir: 'a/../b' }] } }),
		'should accept a dir that is not a path under the data directory, which is in no list'
	)
	reset()
	test.doesNotThrow(() => register('A', { cohort: { massSessionDirs: [] } }), 'should accept an empty array')
	test.doesNotThrow(() => register('B', { cohort: {} }), 'should accept a dataset without the key')
	reset()
	test.end()
})

tape('a data folder of a dataset is declared without a kind', test => {
	reset()
	const a = register('A', {
		dataDirs: ['files/a', 'files/a2/', 'files/a'],
		cohort: {
			db: { file: 'files/a/db' },
			massSessionDirs: [{ dir: 'files/a/sessions' }, { dir: 'other/sessions', skipLogin: true }]
		}
	})
	for (const file of ['files/a', 'files/a/readme.txt', 'files/a/deep/er/x.json', 'files/a2/x', 'files/a/db-wal']) {
		test.deepEqual(labels(file), ['A'], `should give the dataset for ${file}`)
		test.deepEqual(getDsDeclaration(a, file), { as: 'other' }, 'should give no kind for it')
	}
	for (const file of ['files/ab/x', 'files/A/x', 'files', 'files/a3/x', 'x']) {
		test.deepEqual(labels(file), [], `should give no dataset for ${file}`)
		test.deepEqual(getDsDeclaration(a, file), { as: 'none' }, 'should give no declaration for it')
	}
	test.deepEqual(getDsDeclaration(a, 'files/a/db'), { as: 'other' }, 'should give no kind for a file of another key')
	test.deepEqual(
		getDsDeclaration(a, 'files/a/sessions/s.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should give the kind of a key under a data folder'
	)
	test.deepEqual(
		getDsDeclaration(a, 'other/sessions/s.json'),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should give the kind of a key outside of the data folders'
	)
	test.deepEqual(
		getDsDataDirs(a),
		{ dirs: ['files/a', 'files/a2'], incomplete: false },
		'should give the data folders as written, each one once'
	)
	test.deepEqual(
		getDsDeclaredPaths(a),
		['files/a/db', 'files/a/sessions', 'other/sessions'],
		'should give the paths of the keys without the data folders'
	)

	// with tpmasterdir, a folder that is written as an absolute path under it
	reset()
	const abs = register('Abs', { dataDirs: ['/tp/files/abs'] }, { tpmasterdir: '/tp' })
	test.deepEqual(labels('files/abs/x'), ['Abs'], 'should take a data folder that is an absolute path under tpmasterdir')
	test.deepEqual(getDsDataDirs(abs).dirs, ['files/abs'], 'should give it relative to tpmasterdir')

	// the dataDirs of the serverconfig entry, besides those of the dataset
	reset()
	const more = register('More', { dataDirs: ['files/m'] }, { dataDirs: ['more/m', 'files/m'] })
	test.deepEqual(getDsDataDirs(more).dirs, ['files/m', 'more/m'], 'should add the folders of the entry')
	test.deepEqual(labels('more/m/x'), ['More'], 'should declare them')
	const only = register('Only', {}, { dataDirs: ['only/o'] })
	test.deepEqual(getDsDataDirs(only).dirs, ['only/o'], 'should take them for a dataset without dataDirs')
	test.doesNotThrow(() => register('NoDirs', {}, { dataDirs: [] }), 'should take an empty dataDirs of the entry')
	const bad: any = { dataDirs: 'files/bad' }
	test.throws(
		() => register('Bad', bad, { dataDirs: ['more/bad'] }),
		/Bad: dataDirs must be an array/,
		'should throw for a dataDirs that is not an array, also with folders of the entry'
	)
	test.deepEqual(bad.dataDirs, 'files/bad', 'should not change the dataDirs of the dataset')
	test.throws(
		() => register('Both', { dataDirs: 'files/both' }, { dataDirs: 'more/both' }),
		/Both: dataDirs must be an array/,
		'should name the dataDirs of the dataset when neither is an array'
	)
	for (const entryDirs of ['more/e', ['more/e', '../x'], ['more/e', 7], [null, 'more/e']] as any[]) {
		reset()
		const ds: any = { dataDirs: ['files/e'] }
		test.throws(
			() => register('E', ds, { dataDirs: entryDirs }),
			/E: dataDirs of its entry in serverconfig must be an array of folders under tpmasterdir/,
			`should throw for ${JSON.stringify(entryDirs)} as the dataDirs of the entry`
		)
		test.deepEqual(labels('more/e/x'), ['E'], 'should declare the folder that can be read from it')
		test.deepEqual(labels('files/e/x'), ['E'], 'should declare the folders of the dataset')
		test.deepEqual(ds.dataDirs, ['files/e'], 'should not change the dataDirs of the dataset')
	}

	// a data folder that is also the path of a key
	reset()
	const same = register('Same', {
		dataDirs: ['s', 'o'],
		cohort: { massSessionDirs: [{ dir: 's' }, { dir: 'o', skipLogin: true }] }
	})
	test.deepEqual(
		getDsDeclaration(same, 's/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
		'should let the key decide the kind'
	)
	test.deepEqual(
		getDsDeclaration(same, 'o/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should let the key decide the login'
	)

	// a data folder under a folder of a key
	reset()
	const under = register('Under', {
		dataDirs: ['s/kept'],
		cohort: { massSessionDirs: [{ dir: 's', skipLogin: true }] }
	})
	test.deepEqual(getDsDeclaration(under, 's/kept/x.json'), { as: 'other' }, 'should give no kind under the data folder')
	test.deepEqual(
		getDsDeclaration(under, 's/x.json'),
		{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
		'should give the kind beside the data folder'
	)

	// a dataset without a data folder
	reset()
	const none = register('None', { cohort: { db: { file: 'files/n/db' } } })
	test.deepEqual(labels('files/n/other'), [], 'should give no dataset for an undeclared path, without dataDirs')
	test.deepEqual(getDsDataDirs(none), { dirs: undefined, incomplete: false }, 'should give no folder')
	const empty = register('Empty', { dataDirs: [], cohort: { db: { file: 'files/e/db' } } })
	test.deepEqual(getDsDataDirs(empty).dirs, undefined, 'should give no folder for an empty dataDirs')
	test.deepEqual(
		getDsDataDirs({}),
		{ dirs: undefined, incomplete: true },
		'should give incomplete for one that is not registered'
	)

	// the keys of the dataset were not read, or not all of them
	reset()
	const failed: any = { isMds3: true, label: 'Failed', genomename: genome, dataDirs: ['files/f'] }
	setDsTpFiles(failed, undefined)
	test.deepEqual(
		labels('files/f/x'),
		['Failed'],
		'should declare the data folders of a dataset whose keys were not read'
	)
	test.deepEqual(getDsDataDirs(failed), { dirs: ['files/f'], incomplete: true }, 'should say that it is incomplete')
	const cut: any = { isMds3: true, label: 'Cut', genomename: genome }
	setDsTpFiles(cut, { entries: [], unclassified: [], truncated: true })
	test.equal(getDsDataDirs(cut).incomplete, true, 'should say so for keys that were not all read')

	// entries that were not type checked
	reset()
	const loose: any = { isMds3: true, label: 'Loose', genomename: genome }
	const entry = (value: string, kind?: string) => ({ keyPath: 'k', dsPath: 'k', value, access: 'download', kind })
	setDsTpFiles(loose, {
		entries: [entry('l/a.json', 'plot'), entry('l/b.json'), entry('l/c.json', 'toString'), entry('l/d.json', 'json')],
		unclassified: []
	} as any)
	for (const file of ['l/a.json', 'l/b.json', 'l/c.json'])
		test.deepEqual(
			getDsDeclaration(loose, file),
			{ as: 'other' },
			`should not declare ${file} as sent, without a kind of file`
		)
	test.deepEqual(
		getDsDeclaration(loose, 'l/d.json'),
		{ as: 'download', kind: 'json', skipLogin: false, isDir: false },
		'should declare a download entry with a kind of file as sent'
	)

	// another dataset sends a path under the data folder
	reset()
	register('Owner', { dataDirs: ['shared'] })
	register('Sender', { cohort: { massSessionDirs: [{ dir: 'shared/sessions' }] } })
	test.deepEqual(
		getSharedTpFiles().map(s => `${s.dataset.dslabel} ${s.other.dslabel} ${s.path}`),
		['Sender Owner shared/sessions'],
		'should list a path that a dataset sends from the data folder of another dataset'
	)
	reset()
	register('One', { dataDirs: ['both'], cohort: { db: { file: 'both/db' } } })
	register('Two', { dataDirs: ['both/two'] })
	test.deepEqual(getSharedTpFiles(), [], 'should list nothing for data folders from which no file is sent')
	test.deepEqual(labels('both/two/x'), ['One', 'Two'], 'should give both datasets for a path under both data folders')
	reset()
	test.end()
})

tape('dataDirs must be an array of folders under tpmasterdir', test => {
	const message = /dataDirs must be an array of folders under tpmasterdir/
	// the value, and whether a folder can be read from it
	for (const [dataDirs, readable] of [
		['files/a', true],
		[['files/a', null], true],
		[['files/a', '../x'], true],
		[['/elsewhere', 'files/a/'], true],
		[{ dir: 'files/a' }, false],
		[[7], false],
		[[''], false],
		[['.'], false],
		[['../x'], false],
		[['files/a/../b'], false],
		[['/elsewhere'], false],
		[['/tp'], false],
		[null, false],
		[7, false]
	] as [any, boolean][]) {
		reset()
		const ds: any = { dataDirs, cohort: { db: { file: 'files/a/db' } } }
		test.throws(
			() => register('A', ds, { tpmasterdir: '/tp' }),
			message,
			`should throw for ${JSON.stringify(dataDirs)}`
		)
		test.deepEqual(labels('files/a/db'), ['A'], 'should keep the paths of its keys declared')
		test.deepEqual(
			labels('files/a/other'),
			readable ? ['A'] : [],
			readable ? 'should declare the folder that can be read from it' : 'should declare no data folder'
		)
	}
	for (const dataDirs of [[], ['files/a'], ['/tp/files/a']]) {
		reset()
		test.doesNotThrow(
			() => register('A', { dataDirs }, { tpmasterdir: '/tp' }),
			`should not throw for ${JSON.stringify(dataDirs)}`
		)
	}

	// with a cohort.massSessionDirs that is not usable either: what can be read from both is declared
	for (const massSessionDirs of ['z/sessions', ['z/sessions'], [{ dir: 'z/sessions' }, 7]] as any[]) {
		reset()
		test.throws(
			() => register('Z', { dataDirs: 'y', cohort: { massSessionDirs } }),
			message,
			`should throw for dataDirs first, with massSessionDirs ${JSON.stringify(massSessionDirs)}`
		)
		test.deepEqual(labels('z/sessions/s.json'), ['Z'], 'should declare the session folder that can be read')
		test.deepEqual(labels('y/x'), ['Z'], 'should declare the data folder that can be read')
	}
	reset()
	test.throws(
		() => register('Z', { dataDirs: ['y'], cohort: { massSessionDirs: 'z/sessions' } }),
		/cohort\.massSessionDirs must be an array/,
		'should throw for massSessionDirs when dataDirs is usable'
	)
	test.deepEqual(labels('y/x'), ['Z'], 'should declare the data folder then')
	reset()
	test.end()
})

tape('a data folder is also declared by its path on disk', test => {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpFileRegistrySpec-')))
	try {
		fs.mkdirSync(path.join(tp, 'real/data'), { recursive: true })
		fs.writeFileSync(path.join(tp, 'real/data/x.txt'), '')
		fs.symlinkSync('real/data', path.join(tp, 'a'))
		reset()
		const a = register('A', { dataDirs: ['a'] }, { tpmasterdir: tp })
		for (const file of ['a/x.txt', 'real/data/x.txt', 'real/data/none.txt']) {
			test.deepEqual(labels(file), ['A'], `should give the dataset for ${file}`)
			test.deepEqual(getDsDeclaration(a, file), { as: 'other' }, 'should give no kind for it')
		}
		test.deepEqual(labels('real/x.txt'), [], 'should give no dataset for a path beside the folder on disk')
		test.deepEqual(getDsDataDirs(a).dirs, ['a'], 'should give the data folder as it is written')

		// tpmasterdir is a link, and a data folder is an absolute path under tpmasterdir as it is on disk
		const tpLink = path.join(os.tmpdir(), `tpFileRegistrySpecLink-${process.pid}`)
		fs.symlinkSync(tp, tpLink)
		try {
			reset()
			const abs = register('Abs', { dataDirs: [path.join(tp, 'real/data')] }, { tpmasterdir: tpLink })
			test.deepEqual(getDsDataDirs(abs).dirs, ['real/data'], 'should take an absolute path under tpmasterdir on disk')
		} finally {
			fs.rmSync(tpLink, { force: true })
		}
	} finally {
		reset()
		fs.rmSync(tp, { recursive: true, force: true })
	}
	test.end()
})

tape('getDataDirOverlaps() finds the paths that are a data folder, or are under or above one', test => {
	reset()
	register('A', { dataDirs: ['files/hg38/a', 'more/a'], cohort: { db: { file: 'elsewhere/a/db' } } })
	register('B', { dataDirs: ['files/hg38/b'] })
	register('None', { cohort: { massSessionDirs: [{ dir: 'files/hg38/none/sessions' }] } })
	const found = (entries: any[], tp?: string) =>
		getDataDirOverlaps(entries, tp).map(o => `${o.entry} ${o.dataset.genome}/${o.dataset.dslabel} ${o.dir}`)
	for (const [entry, expected] of [
		['files/hg38/a', ['A files/hg38/a']],
		['files/hg38/a/', ['A files/hg38/a']],
		['files/hg38/a/sessions/', ['A files/hg38/a']],
		['files/hg38/a/readme.txt', ['A files/hg38/a']],
		['files/hg38/A/x/', ['A files/hg38/a']],
		['FILES/HG38/', ['A files/hg38/a', 'B files/hg38/b']],
		['files/hg38/', ['A files/hg38/a', 'B files/hg38/b']],
		['files', ['A files/hg38/a', 'B files/hg38/b']],
		['more/', ['A more/a']],
		['/tp/more/a/x', ['A more/a']]
	] as [string, string[]][]) {
		test.deepEqual(
			found([entry], '/tp'),
			expected.map(e => `${entry} ${genome}/${e}`),
			`should find ${entry}`
		)
	}
	for (const entry of [
		'files/hg38/ab/',
		'files/hg38/a.txt',
		'files/hg3',
		'elsewhere/a/',
		'elsewhere/',
		'files/hg38/none/',
		'files/hg38/none/sessions/',
		'ALLOW_ALL_TP_PATHS',
		'',
		7,
		null
	] as any[]) {
		test.deepEqual(found([entry], '/tp'), [], `should not find ${JSON.stringify(entry)}`)
	}
	test.deepEqual(
		found(['free/', 'files/hg38/b/x', 'more/a/']),
		[`files/hg38/b/x ${genome}/B files/hg38/b`, `more/a/ ${genome}/A more/a`],
		'should give one item per entry that is found'
	)
	test.deepEqual(found([]), [], 'should find nothing without an entry')

	// other spellings that a file system may take as the same name, for a folder that is not on disk
	reset()
	register('Spelled', { dataDirs: ['files/stra\u00dfe/caf\u00e9'] })
	for (const entry of ['files/STRASSE/', 'files/stra\u00dfe/cafe\u0301/x/', 'files/stra\u200b\u00dfe/']) {
		test.equal(found([entry]).length, 1, `should find ${JSON.stringify(entry)}`)
	}
	test.deepEqual(found(['files/strase/']), [], 'should not find another name')
	reset()
	test.deepEqual(found(['files/hg38/a/']), [], 'should find nothing without a registered dataset')

	// by the path on disk of the entry, and of the data folder
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpFileRegistrySpec-')))
	try {
		fs.mkdirSync(path.join(tp, 'real/data/sub'), { recursive: true })
		fs.mkdirSync(path.join(tp, 'free'))
		fs.symlinkSync('real/data', path.join(tp, 'ds'))
		fs.symlinkSync('real/data/sub', path.join(tp, 'shortcut'))
		fs.symlinkSync('free', path.join(tp, 'other'))
		register('Real', { dataDirs: ['real/data'] }, { tpmasterdir: tp })
		test.deepEqual(
			found(['shortcut/'], tp),
			[`shortcut/ ${genome}/Real real/data`],
			'should find an entry that is a link into a data folder'
		)
		test.deepEqual(found(['other/', 'free/'], tp), [], 'should not find a link to another folder')
		reset()
		register('Linked', { dataDirs: ['ds'] }, { tpmasterdir: tp })
		test.deepEqual(
			found(['real/data/sub/'], tp),
			[`real/data/sub/ ${genome}/Linked ds`],
			'should find an entry under the place on disk of a data folder that is a link'
		)
		test.deepEqual(found(['real/'], tp).length, 1, 'should find an entry above that place')
	} finally {
		reset()
		fs.rmSync(tp, { recursive: true, force: true })
	}
	test.end()
})

tape('a declared path is also declared by its path on disk', test => {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpFileRegistrySpec-')))
	const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpFileRegistrySpecOutside-')))
	try {
		fs.mkdirSync(path.join(tp, 'real/data/sessions'), { recursive: true })
		fs.writeFileSync(path.join(tp, 'real/data/db'), '')
		fs.writeFileSync(path.join(tp, 'real/data/m.json'), '{}')
		fs.symlinkSync('real/data', path.join(tp, 'a'))
		fs.symlinkSync(outside, path.join(tp, 'out'))
		fs.mkdirSync(path.join(tp, 'b'))
		fs.symlinkSync('../real/data/m.json', path.join(tp, 'b/m.json'))
		reset()
		const a = register(
			'A',
			{
				cohort: {
					db: { file: 'a/db' },
					matrixplots: { plots: [{ name: 'm', file: 'a/m.json' }] },
					massSessionDirs: [{ dir: 'a/sessions', skipLogin: true }, { dir: 'a/later' }, { dir: 'out/sessions' }]
				}
			},
			{ tpmasterdir: tp }
		)
		const b = register(
			'B',
			{ cohort: { matrixplots: { plots: [{ name: 'm', file: 'b/m.json' }] } } },
			{ tpmasterdir: tp }
		)
		test.deepEqual(
			getDsDeclaration(a, 'real/data/m.json'),
			{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
			'should give the kind of a file'
		)
		test.deepEqual(
			getDsDeclaration(a, 'real/data/sessions/x.json'),
			{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
			'should give the kind and the flag of a folder'
		)
		test.deepEqual(getDsDeclaration(a, 'real/data/db'), { as: 'other' }, 'should give no kind for another key')
		test.deepEqual(
			getDsDeclaration(a, 'real/data/later/x.json'),
			{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
			'should resolve the part that exists of a path that does not exist'
		)
		test.deepEqual(
			getDsDeclaration(a, 'real/data/other.json'),
			{ as: 'none' },
			'should not declare a file next to them'
		)
		test.deepEqual(
			getDsDeclaration(a, 'a/m.json'),
			{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
			'should keep the path as written'
		)
		test.deepEqual(labels('real/data/m.json'), ['A', 'B'], 'should list each dataset with a path to the file')
		test.deepEqual(
			getDsDeclaration(b, 'b/m.json'),
			{ as: 'download', kind: 'matrixPlot', skipLogin: false, isDir: false },
			'should keep the path of a link'
		)
		test.deepEqual(
			getSharedTpFiles()
				.map(s => `${s.dataset.dslabel} ${s.path} ${s.other.dslabel}`)
				.sort(),
			['A real/data/m.json B', 'B real/data/m.json A'],
			'should take a file that two datasets reach by different paths as a path of both'
		)
		test.deepEqual(labels('sessions/x.json'), [], 'should not declare a path on disk outside of the data directory')

		// the data directory is a link, and a dataset writes an absolute path with its path on disk
		const tpLink = path.join(outside, 'tp')
		fs.symlinkSync(tp, tpLink)
		reset()
		const c = register('C', { cohort: { db: { file: path.join(tp, 'real/data/db') } } }, { tpmasterdir: tpLink })
		test.deepEqual(getDsDeclaration(c, 'real/data/db'), { as: 'other' }, 'should declare an absolute path on disk')

		// a file system that takes another letter case as the same name
		if (fs.existsSync(path.join(tp, 'REAL'))) {
			reset()
			const d = register(
				'D',
				{
					cohort: { massSessionDirs: [{ dir: 'real/data/sessions', skipLogin: true }, { dir: 'real/data/SESSIONS' }] }
				},
				{ tpmasterdir: tp }
			)
			test.deepEqual(
				getDsDeclaration(d, 'real/data/sessions/x.json'),
				{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
				'should keep the login of a folder that is declared twice, in another letter case'
			)
		}
	} finally {
		reset()
		fs.rmSync(tp, { recursive: true, force: true })
		fs.rmSync(outside, { recursive: true, force: true })
	}
	test.end()
})

tape('getSharedTpFiles() lists the paths that a dataset sends and another dataset declares', test => {
	reset()
	register('A', {
		cohort: {
			matrixplots: { plots: [{ name: 'm', file: 'shared/m.json' }] },
			massSessionDirs: [{ dir: 'a/sessions' }, { dir: 'shared/sessions' }]
		},
		queries: { snvindel: { byrange: { bcffile: 'shared/x.bcf.gz' } } }
	})
	register('B', {
		cohort: { matrixplots: { plots: [{ name: 'm', file: 'shared/m.json' }] }, cumburden: { dir: 'shared/sessions/b' } },
		queries: { snvindel: { byrange: { bcffile: 'shared/x.bcf.gz' } } }
	})
	register('C', { cohort: { db: { file: 'a/sessions/sub/db' } }, queries: { images: { folder: 'c' } } })
	const shared = getSharedTpFiles()
		.map(s => `${s.dataset.dslabel} ${s.path} ${s.other.dslabel}`)
		.sort()
	test.deepEqual(
		shared,
		['A a/sessions/sub/db C', 'A shared/m.json B', 'A shared/sessions/b B', 'B shared/m.json A'],
		'should list a file that both declare, and a path of the other dataset under a folder'
	)
	reset()
	register('A', { cohort: { massSessionDirs: [{ dir: 'all/a/sessions' }] } })
	register('B', { queries: { images: { folder: 'all' } } })
	test.deepEqual(
		getSharedTpFiles().map(s => `${s.dataset.dslabel} ${s.path} ${s.other.dslabel}`),
		['A all/a/sessions B'],
		'should list a folder that is under a folder of the other dataset'
	)
	reset()
	// the path of an item is where both declarations apply
	const a = register('A', { cohort: { massSessionDirs: [{ dir: 's' }] } })
	const b = register('B', { cohort: { massSessionDirs: [{ dir: 's/open', skipLogin: true }] } })
	const items = getSharedTpFiles()
	test.deepEqual(
		items.map(s => `${s.dataset.dslabel} ${s.path} ${s.other.dslabel}`).sort(),
		['A s/open B', 'B s/open A'],
		'should list the lower folder for a folder of one dataset under a folder of the other'
	)
	test.deepEqual(
		[getDsDeclaration(a, 's/open'), getDsDeclaration(b, 's/open'), getDsDeclaration(b, 's')],
		[
			{ as: 'download', kind: 'massSession', skipLogin: false, isDir: true },
			{ as: 'download', kind: 'massSession', skipLogin: true, isDir: true },
			{ as: 'none' }
		],
		'should have a declaration of both datasets at that path, and not at the upper one'
	)
	reset()
	test.deepEqual(getSharedTpFiles(), [], 'should list nothing without a dataset')
	test.end()
})
