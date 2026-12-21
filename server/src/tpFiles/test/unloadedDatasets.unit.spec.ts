import tape from 'tape'
import path from 'path'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, addDsDeclaredPaths, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import {
	isInFolderNamedAsDataset,
	getAllDataDirs,
	reportDsDataDirs,
	getPathsOutsideClaims,
	getKeyPathsOutsideClaims
} from '#src/tpFiles/unloadedDatasets.ts'
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'

/*
Tests:
	isInFolderNamedAsDataset() finds a folder that has the name of a dataset whose files are not known
	a loaded dataset whose keys were not all read has files that are not known, unless it has claims
	reportDsDataDirs() reports the datasets that are not loaded, and data folders that do not fit
	reportDsDataDirs() reports a dataDirs that is not read
	getAllDataDirs() lists the data folders of every dataset, as written
	reportDsDataDirs() reports each pair of datasets whose data folders overlap
	reportDsDataDirs() reports a dataset with credentials and paths that are not its own
*/

/** registers a dataset as the server does before its init, with a key path under dir; claimsDataDirs: the
 * data folders of its claims */
const loaded = (label: string, dir: string, claimsDataDirs?: string[]) => {
	const ds: any = { isMds3: true, label, genomename: 'g', cohort: { db: { file: `${dir}/db` } } }
	setDsTpFiles(ds, walkDsFileKeys(ds), { claimsDataDirs })
	return ds
}

function reset() {
	clearTpFileRegistry()
	clearGeneratedPaths()
	clearDsClaims()
}

tape('\n', test => {
	test.comment('-***- tpFiles/unloadedDatasets specs -***-')
	test.end()
})

tape(
	'isInFolderNamedAsDataset() finds a folder that has the name of a dataset whose files are not known',
	async test => {
		reset()
		const genomes = { g: { datasets: { A: loaded('A', 'files/a') } } }
		const serverconfig = await withClaims(
			{ A: undefined, SJLife: undefined, Claimed: { dataDirs: ['files/claimed-data'] }, NoDirs: { dataDirs: [] } },
			{ OldStyle: { skip: true, dataDirs: ['files/old-data'] }, constructor: {} }
		)
		const of = (file: any) => isInFolderNamedAsDataset(file, serverconfig, genomes)

		for (const file of ['files/hg38/sjlife/db', 'files/hg38/SJLIFE/sub/x.json', 'SJLife/x', 'a/b/sjlife/c/d.txt']) {
			test.equal(of(file), true, `should find ${file} by the name of the dataset`)
		}
		for (const file of [
			'files/hg38/sjlife2/db',
			'files/hg38/sjlife',
			'sjlife',
			'files/sjlife.json',
			'files/xsjlife/y'
		]) {
			test.equal(of(file), false, `should not find ${file}`)
		}
		test.equal(of('files/constructor/x'), true, 'should find it for a dataset with the name of an object property')

		// a dataDirs of the entry is not read: the dataset is found by its name
		test.equal(of('files/oldstyle/x.json'), true, 'should find a folder with the name of an entry that has dataDirs')
		test.equal(of('files/old-data/x.json'), false, 'should not find a folder of the dataDirs of an entry')

		// with claims: the folders of the claims say whose files a folder holds
		for (const file of ['files/claimed/x', 'files/claimed-data/x', 'files/nodirs/x']) {
			test.equal(of(file), false, `should not find ${file}, of a dataset that has claims`)
		}

		// a loaded dataset
		for (const file of ['files/a/db', 'files/A/other.json', 'A/x']) {
			test.equal(of(file), false, `should not find ${file}, of a dataset that is loaded`)
		}
		test.equal(isInFolderNamedAsDataset('files/A/x', serverconfig, undefined), true, 'should find it without genomes')
		for (const file of ['', undefined, 7, null]) test.equal(of(file), false, 'should not find a value that is no path')
		for (const config of [undefined, {}, { genomes: 'g' }, { genomes: [{ name: 'g', datasets: 'A' }, null] }]) {
			test.equal(isInFolderNamedAsDataset('files/A/x', config, genomes), false, 'should find none without entries')
		}
		const other = { genomes: [{ name: 'g2', datasets: [{ name: 'A', jsfile: 'a.js' }] }] }
		test.equal(
			isInFolderNamedAsDataset('files/A/x', other, genomes),
			true,
			'should find it for a dataset of another genome that has the name of a loaded one'
		)
		reset()
		test.end()
	}
)

tape('a loaded dataset whose keys were not all read has files that are not known, unless it has claims', async test => {
	reset()
	const warn = console.warn
	console.warn = () => {}
	try {
		const make = (label: string, result: any, claimsDataDirs?: string[]) => {
			const ds: any = { isMds3: true, label, genomename: 'g' }
			setDsTpFiles(ds, result, { claimsDataDirs })
			return ds
		}
		const cut = { entries: [], unclassified: [], truncated: true }
		const genomes = {
			g: {
				datasets: {
					Failed: make('Failed', undefined),
					Cut: make('Cut', cut),
					Known: make('Known', undefined, ['files/known-data']),
					Unregistered: { isMds3: true, label: 'Unregistered' },
					Whole: make('Whole', { entries: [], unclassified: [] }),
					CutNoDirs: make('CutNoDirs', cut, [])
				}
			}
		}
		const serverconfig = await withClaims({
			Failed: undefined,
			Cut: undefined,
			Known: { dataDirs: ['files/known-data'] },
			Unregistered: undefined,
			Whole: undefined,
			CutNoDirs: { dataDirs: [] }
		})
		const of = (file: string) => isInFolderNamedAsDataset(file, serverconfig, genomes)
		test.equal(of('files/failed/x.json'), true, 'should find a folder with the name of one whose keys were not read')
		test.equal(of('files/cut/x.json'), true, 'should find a folder with the name of one whose keys were cut')
		test.equal(of('files/unregistered/x.json'), true, 'should find a folder with the name of one not registered')
		test.equal(of('files/known/x.json'), false, 'should not find a folder with the name of one that has claims')
		test.equal(of('files/cutnodirs/x.json'), false, 'nor of one whose claims have no data folder')
		test.equal(of('files/whole/x.json'), false, 'should not find a folder of a dataset whose keys were read')
		test.deepEqual(
			reportDsDataDirs(serverconfig, genomes),
			[
				'g/Failed has paths that are not known: the termdb/file route sends no file without a dataset from a folder named "Failed", since it has no claims',
				'g/Cut has paths that are not known: the termdb/file route sends no file without a dataset from a folder named "Cut", since it has no claims',
				'g/Unregistered has paths that are not known: the termdb/file route sends no file without a dataset from a folder named "Unregistered", since it has no claims',
				'g/CutNoDirs has paths that are not known: the termdb/file route sends no file without a dataset from no folder, since its claims have no dataDirs'
			],
			'should report them'
		)
	} finally {
		console.warn = warn
		reset()
	}
	test.end()
})

tape('reportDsDataDirs() reports the datasets that are not loaded, and data folders that do not fit', async test => {
	reset()
	const genomes = {
		g: {
			datasets: {
				A: loaded('A', 'files/a'),
				F: loaded('F', 'files/f', ['files/F']),
				O: loaded('O', 'files/elsewhere', ['files/o']),
				P: loaded('P', 'files/p', ['files/p', 'files/p2']),
				E: loaded('E', 'files/e', []),
				N: { isMds3: true, label: 'N', genomename: 'g' }
			}
		}
	}
	setDsTpFiles(genomes.g.datasets.N, walkDsFileKeys(genomes.g.datasets.N))
	const serverconfig = await withClaims({
		A: undefined,
		F: { dataDirs: ['files/F'] },
		O: { dataDirs: ['files/o'] },
		P: { dataDirs: ['files/p', 'files/p2'] },
		E: { dataDirs: [] },
		N: undefined,
		B: undefined,
		C: { dataDirs: ['files/c', 'more/c/'] }
	})
	const { messages, warned, logged } = report(serverconfig, genomes)
	test.deepEqual(
		messages,
		[
			'g/O: dataDirs does not have 1 of its paths, such as "files/elsewhere/db"',
			'datasets without dataDirs (2): g/A, g/E. Only the paths of their keys are known as their files',
			'datasets of serverconfig that are not loaded (2): g/B, g/C. The termdb/file route sends no file without a dataset from their data folders'
		],
		'should report them, with the datasets without data folders in one line and those that are not loaded in another, and nothing for a loaded dataset with all paths in its data folders, or without a path'
	)
	test.deepEqual(
		warned,
		messages.slice(0, -1).map(m => `!!! ${m}`),
		'should warn of each message but the last'
	)
	test.deepEqual(logged, messages.slice(-1), 'should log the line of the datasets that are not loaded')
	test.deepEqual(report({}, genomes).messages, [], 'should report nothing without dataset entries')
	reset()
	test.end()
})

tape('reportDsDataDirs() reports a dataDirs that is not read', async test => {
	reset()
	const inFile: any = loaded('InFile', 'files/infile')
	inFile.dataDirs = ['files/infile']
	const claimed: any = loaded('Claimed', 'files/claimed', ['files/claimed'])
	const genomes = { g: { datasets: { InFile: inFile, Plain: loaded('Plain', 'files/plain'), Claimed: claimed } } }
	const serverconfig = await withClaims(
		{ InFile: undefined, Plain: undefined, Claimed: { dataDirs: ['files/claimed'] } },
		{ InEntry: { skip: true, dataDirs: ['files/inentry'] }, Odd: { skip: true, dataDirs: 'files/odd' } }
	)
	const line = (id: string) =>
		`${id}: its dataDirs is not read. The data folders of a dataset are the dataDirs of its claims`
	const { messages, warned } = report(serverconfig, genomes)
	test.deepEqual(
		messages.filter(m => m.includes('is not read')),
		[line('g/InFile'), line('g/InEntry'), line('g/Odd')],
		'should report a dataset without claims that has dataDirs in its dataset file or in its entry, whatever its value'
	)
	test.ok(
		[line('g/InFile'), line('g/InEntry'), line('g/Odd')].every(m => warned.includes(`!!! ${m}`)),
		'should print each one as a warning'
	)
	test.deepEqual(
		getAllDataDirs(serverconfig, genomes),
		[{ genome: 'g', dslabel: 'Claimed', loaded: true, dirs: ['files/claimed'] }],
		'should not take such a dataDirs as a data folder'
	)
	reset()
	test.end()
})

/** the messages of reportDsDataDirs(), with what it printed as a warning and what it logged */
function report(serverconfig: any, genomes: any, hasCredentials?: (dslabel: string) => boolean) {
	const warn = console.warn
	const log = console.log
	const warned: string[] = []
	const logged: string[] = []
	console.warn = (m: string) => warned.push(m)
	console.log = (m: string) => logged.push(m)
	try {
		return { messages: reportDsDataDirs(serverconfig, genomes, hasCredentials), warned, logged }
	} finally {
		console.warn = warn
		console.log = log
	}
}

tape('getAllDataDirs() lists the data folders of every dataset, as written', async test => {
	reset()
	const a = loaded('A', 'files/Adata', ['files/Adata/', 'more/A'])
	// registered and then not loaded
	const f: any = { isMds3: true, label: 'F', genomename: 'g' }
	setDsTpFiles(f, walkDsFileKeys(f), { tpmasterdir: '/tp', claimsDataDirs: ['files/Fdata'] })
	const genomes = { g: { datasets: { A: a, K: loaded('K', 'files/k') } } }
	const serverconfig = await withClaims(
		{
			A: { dataDirs: ['files/Adata/', 'more/A'] },
			F: { dataDirs: ['files/Fdata'] },
			S: { dataDirs: ['files/Sdata/'] }
		},
		{ N: { skip: true } }
	)
	test.deepEqual(
		getAllDataDirs(serverconfig, genomes),
		[
			{ genome: 'g', dslabel: 'A', loaded: true, dirs: ['files/Adata', 'more/A'] },
			{ genome: 'g', dslabel: 'F', loaded: false, dirs: ['files/Fdata'] },
			{ genome: 'g', dslabel: 'S', loaded: false, dirs: ['files/Sdata'] }
		],
		'should list each dataset with a data folder once, registered or by its claims, and whether it is loaded'
	)
	test.deepEqual(
		getAllDataDirs(undefined, undefined),
		[
			{ genome: 'g', dslabel: 'A', loaded: false, dirs: ['files/Adata', 'more/A'] },
			{ genome: 'g', dslabel: 'F', loaded: false, dirs: ['files/Fdata'] }
		],
		'should list the registered ones as not loaded without serverconfig and genomes'
	)
	reset()
	// registered twice: with a data folder and then not loaded, and without one and loaded
	loaded('R', 'files/r', ['files/r'])
	const second = loaded('R', 'files/r')
	test.deepEqual(
		getAllDataDirs(await withClaims({ R: undefined }), { g: { datasets: { R: second, K: loaded('K', 'files/k') } } }),
		[{ genome: 'g', dslabel: 'R', loaded: true, dirs: ['files/r'] }],
		'should list a dataset that is registered twice as loaded when the loaded one has no data folder'
	)
	reset()
	test.end()
})

tape('reportDsDataDirs() reports each pair of datasets whose data folders overlap', async test => {
	reset()
	const genomes = {
		g: {
			datasets: {
				A: loaded('A', 'files/one', ['files/one']),
				B: loaded('B', 'files/one', ['files/one/']),
				C: loaded('C', 'files/c', ['files/c', 'files/ONE/inner']),
				D: loaded('D', 'files/d', ['files/d', 'files/one2'])
			}
		}
	}
	const serverconfig = await withClaims({
		A: { dataDirs: ['files/one'] },
		B: { dataDirs: ['files/one/'] },
		C: { dataDirs: ['files/c', 'files/ONE/inner'] },
		D: { dataDirs: ['files/d', 'files/one2'] },
		S: { dataDirs: ['files'] }
	})
	const { messages, warned } = report(serverconfig, genomes)
	const overlaps = [
		'g/A and g/B have data folders that overlap: "files/one/" and "files/one/"',
		'g/A and g/C have data folders that overlap: "files/one/" and "files/ONE/inner/"',
		'g/A and g/S have data folders that overlap: "files/one/" and "files/"',
		'g/B and g/C have data folders that overlap: "files/one/" and "files/ONE/inner/"',
		'g/B and g/S have data folders that overlap: "files/one/" and "files/"',
		'g/C and g/S have data folders that overlap: "files/c/" and "files/"',
		'g/D and g/S have data folders that overlap: "files/d/" and "files/"'
	]
	test.deepEqual(
		messages.filter(m => m.includes('overlap')),
		overlaps,
		'should report each pair once, for the same folder or one inside the other, in any letter case, loaded or not'
	)
	test.deepEqual(
		warned.filter(m => m.includes('overlap')),
		overlaps.map(m => `!!! ${m}`),
		'should print each one as a warning'
	)

	reset()
	const apart = {
		g: { datasets: { A: loaded('A', 'files/a', ['files/a']), B: loaded('B', 'files/ab', ['files/ab']) } }
	}
	test.deepEqual(
		report(await withClaims({ A: { dataDirs: ['files/a'] }, B: { dataDirs: ['files/ab'] } }), apart).messages,
		[],
		'should report nothing for folders that are apart, also when one name starts with the other'
	)
	reset()
	test.end()
})

tape('reportDsDataDirs() reports a dataset with credentials and paths that are not its own', async test => {
	reset()
	// In: its path is in a folder of its claims. Out: in no folder of claims. NoClaims: without claims, with
	// dataDirs in its dataset file. Lent: in a folder that the claims of In share with it. NotLent: in a
	// folder of the claims of In that is not shared with it. Case: in its folder only in other letter case.
	// Two: in folders of the claims of two datasets. Open: as Out, without credentials.
	const genomes = {
		g: {
			datasets: {
				In: loaded('In', 'files/in'),
				Out: loaded('Out', 'files/elsewhere'),
				NoClaims: loaded('NoClaims', 'files/noclaims'),
				Lent: loaded('Lent', 'files/in/lent'),
				NotLent: loaded('NotLent', 'files/in/own'),
				Case: loaded('Case', 'files/CASE'),
				Two: loaded('Two', 'files/two/in'),
				Open: loaded('Open', 'files/other')
			}
		}
	}
	const serverconfig = await withClaims({
		In: { dataDirs: ['files/in'], shares: [{ path: 'files/in/lent', with: ['Lent'], onlyIfProtected: true }] },
		Out: { dataDirs: ['files/out'] },
		NoClaims: undefined,
		Lent: { dataDirs: [] },
		NotLent: { dataDirs: ['files/notlent'] },
		Case: { dataDirs: ['files/case'] },
		Two: { dataDirs: ['files/two'] },
		Open: { dataDirs: ['files/open'] },
		Skipped: { dataDirs: ['files/two/in'] }
	})
	const line = (name: string, n: number, path: string) =>
		`g/${name} has credentials, and ${n} of its paths are not its own by the claims of the datasets, such as "${path}"`
	const asked: string[] = []
	const hasCredentials = (dslabel: string) => (asked.push(dslabel), dslabel != 'Open')
	const without = report(serverconfig, genomes)
	const withCreds = report(serverconfig, genomes, hasCredentials)
	const added = [
		line('Out', 1, 'files/elsewhere/db'),
		line('NoClaims', 1, 'files/noclaims/db'),
		line('NotLent', 1, 'files/in/own/db'),
		line('Case', 1, 'files/CASE/db'),
		line('Two', 1, 'files/two/in/db')
	]
	test.deepEqual(
		withCreds.messages.filter(m => !without.messages.includes(m)),
		added,
		'should report a dataset with credentials for a path that is not in a folder of its claims, or shared with it'
	)
	test.deepEqual(
		withCreds.messages.filter(m => !added.includes(m)),
		without.messages,
		'should leave every other message as it is without the function'
	)
	test.ok(
		added.every(m => withCreds.warned.includes(`!!! ${m}`)),
		'should print each one as a warning'
	)
	test.deepEqual(
		asked,
		['Out', 'NoClaims', 'NotLent', 'Case', 'Two', 'Open'],
		'should ask only for a loaded dataset with such a path'
	)
	test.equal(
		without.messages.some(m => m.includes('credentials')),
		false,
		'should not report it without the function'
	)
	const failing = report(serverconfig, genomes, () => {
		throw 'cannot be read'
	})
	test.equal(
		failing.messages.filter(m => m.includes('has credentials')).length,
		6,
		'should not throw, and report the dataset, when its credentials cannot be determined'
	)
	const ds = (dslabel: string) => [genomes.g.datasets[dslabel], { genome: 'g', dslabel }, serverconfig] as const
	test.deepEqual(getPathsOutsideClaims(...ds('In')), [], 'should give no path for a dataset whose paths are its own')
	test.deepEqual(getPathsOutsideClaims(...ds('Lent')), [], 'nor for one whose paths are shared with it')
	test.deepEqual(getPathsOutsideClaims(...ds('Open')), ['files/other/db'], 'should give the paths that are not')
	test.deepEqual(
		['In', 'Lent', 'Open', 'NoClaims'].map(name => getKeyPathsOutsideClaims(...ds(name))),
		['In', 'Lent', 'Open', 'NoClaims'].map(name => getPathsOutsideClaims(...ds(name))),
		'should give the same paths as those of the keys, for a dataset that added none'
	)
	test.ok(
		getKeyPathsOutsideClaims(...ds('NoClaims')).length,
		'should give each path of a key of a dataset without claims'
	)
	test.deepEqual(
		getPathsOutsideClaims(genomes.g.datasets.In, { genome: 'h', dslabel: 'In' }, serverconfig),
		['files/in/db'],
		'should not take the claims of a dataset with its name of another genome'
	)
	test.deepEqual(
		getPathsOutsideClaims({}, { genome: 'g', dslabel: 'In' }, serverconfig),
		[],
		'should give none for a dataset that is not registered'
	)
	clearDsClaims()
	test.equal(
		report(serverconfig, genomes, () => true).messages.filter(m => m.includes('has credentials')).length,
		8,
		'should report every dataset that declares a path, after the claims are cleared'
	)

	reset()
	// a dataset whose key paths are in a folder of its claims, and that adds paths during its init
	const tracks = loaded('Tracks', 'files/tracks')
	const one = await withClaims({ Tracks: { dataDirs: ['files/tracks'] } })
	const loadedOne = { g: { datasets: { Tracks: tracks } } }
	const credentials = (messages: string[]) => messages.filter(m => m.includes('has credentials'))
	test.deepEqual(
		credentials(report(one, loadedOne, () => true).messages),
		[],
		'should report nothing while all are inside'
	)
	addDsDeclaredPaths(tracks, ['files/tracks/a.bw', 'files/tracks', 'other/b.bw', 'other/dir/'])
	test.deepEqual(
		credentials(report(one, loadedOne, () => true).messages),
		[line('Tracks', 2, 'other/b.bw')],
		'should report the paths outside that the dataset added during its init'
	)
	test.deepEqual(credentials(report(one, loadedOne).messages), [], 'should not report them without the function')
	const tracksDs = [tracks, { genome: 'g', dslabel: 'Tracks' }, one] as const
	test.deepEqual(
		[getPathsOutsideClaims(...tracksDs), getKeyPathsOutsideClaims(...tracksDs)],
		[['other/b.bw', 'other/dir'], []],
		'should give such a path as one of all paths of the dataset, and not as a path of its keys'
	)

	reset()
	// a dataset whose keys were not all read
	const partial: any = { isMds3: true, label: 'Partial', genomename: 'g', cohort: { db: { file: 'files/partial/db' } } }
	setDsTpFiles(partial, { ...walkDsFileKeys(partial), truncated: true } as any)
	const two = await withClaims({ Partial: undefined })
	const messages = report(two, { g: { datasets: { Partial: partial } } }, () => true).messages
	test.deepEqual(
		credentials(messages),
		[line('Partial', 1, 'files/partial/db')],
		'should report the paths that are known of a dataset whose keys were not all read'
	)
	test.equal(messages.length, 2, 'should report it after the line about its paths that are not known')
	clearDsClaims()
	reset()
	test.end()
})

/** a serverconfig whose dataset entries have these claims, read as the server does before it loads a dataset
 * claims{}: dataset name => its claims, or undefined for a dataset file without the export
 * more{}: dataset name => other properties of an entry, for a dataset without claims */
async function withClaims(claims: { [name: string]: any }, more: { [name: string]: any } = {}) {
	const serverconfig: any = {
		binpath: '/bin',
		tpmasterdir: '/tp',
		genomes: [
			{
				name: 'g',
				datasets: [
					...Object.keys(claims).map(name => ({ name, jsfile: `${name}.js` })),
					...Object.keys(more).map(name => ({ name, jsfile: `${name}.js`, ...more[name] }))
				]
			}
		]
	}
	const warn = console.warn
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => {
			const name = path.basename(file, '.js')
			return claims[name] ? { claims: { [`g/${name}`]: claims[name] } } : {}
		})
	} finally {
		console.warn = warn
	}
	return serverconfig
}
