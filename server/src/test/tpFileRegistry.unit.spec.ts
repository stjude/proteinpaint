import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { walkDsFileKeys, addDsTrackFiles } from '#src/dsFileKeys.ts'
import { clearGeneratedPaths, setGeneratedPaths, getListSource } from '#src/tpFiles/pathList.ts'
import {
	setDsTpFiles,
	clearTpFileRegistry,
	getDsDeclaration,
	getDeclaringDatasets,
	getSharedTpFiles
} from '#src/tpFiles/registry.ts'

/*
Tests:
	getDsDeclaration() gives the kind of a path that a dataset declares for the route
	the closest declared path of a dataset decides
	a session folder is sent without the login only when every entry of that folder says so
	getDeclaringDatasets() lists the datasets that declare a path under any key
	a path that a dataset adds to the path list during its init is declared, without a kind
	a registration is by dataset object, and is kept until the registry is cleared
	cohort.massSessionDirs must be an array of objects with a dir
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
	test.deepEqual(getDsDeclaration(ds, 'a/m.json'), { kind: 'matrixPlot' }, 'should give the kind of a named file')
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/x.json'),
		{ kind: 'massSession' },
		'should give the kind of a file in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/sub/x.json'),
		{ kind: 'massSession' },
		'should give the kind of a file in a folder under a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/open/x.json'),
		{ kind: 'massSession', skipLogin: true },
		'should say that a file of a folder with skipLogin: true is sent without the login'
	)
	test.deepEqual(getDsDeclaration(ds, 'a/img/s1/x.png'), { kind: 'image' }, 'should give the kind of an image folder')
	for (const file of ['a/db', 'a/bySample/s1', 'a/db/x', 'a/m.json/x'])
		test.deepEqual(getDsDeclaration(ds, file), { kind: undefined }, `should give no kind for ${file}`)
	for (const file of ['a/other.json', 'a/sessionsX/x.json', 'a/SESSIONS/x.json', 'a/m.jsonx', 'b/m.json', 'a', ''])
		test.equal(getDsDeclaration(ds, file), undefined, `should not declare "${file}"`)
	test.equal(
		getDsDeclaration({}, 'a/m.json'),
		undefined,
		'should not declare a path for an object that is not registered'
	)

	reset()
	const withChrs = register('A', { queries: { dnaMethylation: { cpgByChr: 'a/cpg/{chr}.h5' } } }, { chrs: ['chr1'] })
	test.deepEqual(labels('a/cpg/chr1.h5'), ['A'], 'should declare a path template for each chromosome')
	test.deepEqual(getDsDeclaration(withChrs, 'a/cpg/chr2.h5'), undefined, 'should not declare it for another name')

	reset()
	const abs = register(
		'A',
		{ cohort: { massSessionDirs: [{ dir: '/tp/a/sessions' }, { dir: '/other/sessions' }, { dir: 'a/../b' }] } },
		{ tpmasterdir: '/tp' }
	)
	test.deepEqual(
		getDsDeclaration(abs, 'a/sessions/x.json'),
		{ kind: 'massSession' },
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
		{ kind: 'massSession' },
		'should give the kind of a folder that is under a folder of another key'
	)
	test.deepEqual(getDsDeclaration(ds, 'a/x.json'), { kind: undefined }, 'should give no kind in the outer folder')
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/private/db'),
		{ kind: undefined },
		'should give no kind for a file of another key in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/img/x.json'),
		{ kind: undefined },
		'should give no kind in a folder of another key in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/m.json'),
		{ kind: 'matrixPlot' },
		'should give the kind of a named file in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/both/x.json'),
		{ kind: undefined },
		'should give no kind for a folder that two keys declare as different kinds'
	)

	reset()
	const tie = register('A', {
		cohort: { massSessionDirs: [{ dir: 'a/s' }] },
		queries: { images: { folder: 'a/s' } }
	})
	test.deepEqual(
		getDsDeclaration(tie, 'a/s/x.json'),
		{ kind: undefined },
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
	test.deepEqual(skip([{ dir: 'a/s', skipLogin: true }]), { kind: 'massSession', skipLogin: true }, 'should for true')
	for (const value of ['true', 1, {}, [], false, null])
		test.deepEqual(
			skip([{ dir: 'a/s', skipLogin: value }]),
			{ kind: 'massSession' },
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
			{ kind: 'massSession' },
			`should keep the login when the folder is declared twice: ${JSON.stringify(dirs)}`
		)
	test.deepEqual(
		skip([{ dir: 'a', skipLogin: true }, { dir: 'a/s' }]),
		{ kind: 'massSession' },
		'should keep the login of a folder under a folder with skipLogin'
	)
	test.deepEqual(
		skip([{ dir: 'a' }, { dir: 'a/s', skipLogin: true }]),
		{ kind: 'massSession', skipLogin: true },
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
		{ kind: 'matrixPlot' },
		'should keep the login of a named file in a folder with skipLogin'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/open/img/x.png'),
		{ kind: 'image' },
		'should keep the login of a folder of another key in a folder with skipLogin'
	)
	test.deepEqual(getDsDeclaration(ds, 'a/n.json'), { kind: 'matrixPlot' }, 'should not read the flag at another key')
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
	test.deepEqual(getDsDeclaration(ds, 'a/sessions/t.json'), { kind: 'massSession' }, 'should have the kind before')
	addDsTrackFiles(ds, [{ file: 'a/tracks/t.bw' }, { file: 'a/sessions/t.json' }])
	test.deepEqual(labels('a/tracks/t.bw'), ['A'], 'should list the dataset for an added path')
	test.deepEqual(getDsDeclaration(ds, 'a/tracks/t.bw'), { kind: undefined }, 'should give no kind for an added path')
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/t.json'),
		{ kind: undefined },
		'should give no kind for an added path in a session folder'
	)
	test.deepEqual(
		getDsDeclaration(ds, 'a/sessions/x.json'),
		{ kind: 'massSession' },
		'should keep the kind of the other files of the folder'
	)
	reset()
	test.end()
})

tape('a registration is by dataset object, and is kept until the registry is cleared', test => {
	reset()
	const first = register('A', { cohort: { massSessionDirs: [{ dir: 'a/sessions' }] } })
	const second = register('A', { cohort: { massSessionDirs: [{ dir: 'a2/sessions' }] } })
	test.deepEqual(getDsDeclaration(first, 'a/sessions/x.json'), { kind: 'massSession' }, 'should keep the first object')
	test.equal(getDsDeclaration(second, 'a/sessions/x.json'), undefined, 'should not give its paths to the second')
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
	test.equal(getDsDeclaration(first, 'a/sessions/x.json'), undefined, 'should not know the object after it is cleared')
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
			test.deepEqual(getDsDeclaration(ds, 'a/sessions/x.json'), { kind: undefined }, 'should give it no kind')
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
		test.deepEqual(getDsDeclaration(ds, 'a/sessions/x.json'), { kind: undefined }, 'should give it no kind')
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
		test.deepEqual(getDsDeclaration(a, 'real/data/m.json'), { kind: 'matrixPlot' }, 'should give the kind of a file')
		test.deepEqual(
			getDsDeclaration(a, 'real/data/sessions/x.json'),
			{ kind: 'massSession', skipLogin: true },
			'should give the kind and the flag of a folder'
		)
		test.deepEqual(getDsDeclaration(a, 'real/data/db'), { kind: undefined }, 'should give no kind for another key')
		test.deepEqual(
			getDsDeclaration(a, 'real/data/later/x.json'),
			{ kind: 'massSession' },
			'should resolve the part that exists of a path that does not exist'
		)
		test.equal(getDsDeclaration(a, 'real/data/other.json'), undefined, 'should not declare a file next to them')
		test.deepEqual(getDsDeclaration(a, 'a/m.json'), { kind: 'matrixPlot' }, 'should keep the path as written')
		test.deepEqual(labels('real/data/m.json'), ['A', 'B'], 'should list each dataset with a path to the file')
		test.deepEqual(getDsDeclaration(b, 'b/m.json'), { kind: 'matrixPlot' }, 'should keep the path of a link')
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
		test.deepEqual(getDsDeclaration(c, 'real/data/db'), { kind: undefined }, 'should declare an absolute path on disk')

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
				{ kind: 'massSession' },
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
		[{ kind: 'massSession' }, { kind: 'massSession', skipLogin: true }, undefined],
		'should have a declaration of both datasets at that path, and not at the upper one'
	)
	reset()
	test.deepEqual(getSharedTpFiles(), [], 'should list nothing without a dataset')
	test.end()
})
