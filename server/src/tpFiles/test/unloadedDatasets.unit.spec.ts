import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, addDsDeclaredPaths, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import {
	getUnloadedDatasets,
	getUnloadedDatasetsAsWritten,
	getUnloadedDatasetOfPath,
	getAllDataDirs,
	reportDsDataDirs,
	getPathsOutsideClaims
} from '#src/tpFiles/unloadedDatasets.ts'
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'

/*
Tests:
	getUnloadedDatasets() lists the datasets of serverconfig that are not loaded
	getUnloadedDatasetOfPath() finds a path in a data folder of a dataset that is not loaded
	reportDsDataDirs() reports the datasets that are not loaded, and dataDirs that do not fit
	a loaded dataset whose keys were not all read is taken as not loaded, unless it has dataDirs
	a folder of dataDirs may be written with tpmasterdir as it is on disk
	getAllDataDirs() lists the data folders of every dataset, as written
	reportDsDataDirs() reports each pair of datasets whose data folders overlap
	reportDsDataDirs() reports a dataset with credentials and paths outside of its data folders
*/

const loaded = (label: string, dir: string, dataDirs?: string[]) => {
	const ds: any = { isMds3: true, label, genomename: 'g', cohort: { db: { file: `${dir}/db` } } }
	if (dataDirs) ds.dataDirs = dataDirs
	setDsTpFiles(ds, walkDsFileKeys(ds))
	return ds
}

function reset() {
	clearTpFileRegistry()
	clearGeneratedPaths()
}

const config = (datasets: any[], more: any[] = []) => ({
	tpmasterdir: '/tp',
	genomes: [{ name: 'g', datasets }, ...more]
})

tape('\n', test => {
	test.comment('-***- tpFiles/unloadedDatasets specs -***-')
	test.end()
})

tape('getUnloadedDatasets() lists the datasets of serverconfig that are not loaded', test => {
	reset()
	const genomes = { g: { datasets: { A: loaded('A', 'files/a') } } }
	const serverconfig = config(
		[
			{ name: 'A', jsfile: 'a.js' },
			{ name: 'B', jsfile: 'b.js', skip: true },
			{ name: 'C', jsfile: 'c.js', dataDirs: ['files/G/Cdata/', '/tp/other/c', '../x', 7] },
			{ name: 'D', jsfile: 'd.js', dataDirs: 'files/d' },
			{ name: 'constructor', jsfile: 'e.js' },
			{ jsfile: 'nameless.js' },
			null
		],
		[{ name: 'g2', datasets: [{ name: 'A', jsfile: 'a.js' }] }, { name: 'g3' }, null]
	)
	test.deepEqual(
		getUnloadedDatasets(serverconfig, genomes),
		[
			{ by: 'name', genome: 'g', dslabel: 'B' },
			{ by: 'dataDirs', genome: 'g', dslabel: 'C', dirs: ['files/g/cdata', 'other/c'] },
			{ by: 'name', genome: 'g', dslabel: 'D' },
			{ by: 'name', genome: 'g', dslabel: 'constructor' },
			{ by: 'name', genome: 'g2', dslabel: 'A' }
		],
		'should list each one with the usable folders of its dataDirs, in lower case'
	)
	for (const serverconfig of [undefined, {}, { genomes: 'g' }, { genomes: [{ name: 'g', datasets: 'A' }] }]) {
		test.deepEqual(getUnloadedDatasets(serverconfig, genomes), [], 'should list none without dataset entries')
	}
	test.deepEqual(
		getUnloadedDatasets(config([{ name: 'A', jsfile: 'a.js' }]), undefined).map(d => d.dslabel),
		['A'],
		'should list every dataset without genomes'
	)
	reset()
	test.end()
})

tape('getUnloadedDatasetOfPath() finds a path in a data folder of a dataset that is not loaded', test => {
	reset()
	const genomes = { g: { datasets: { A: loaded('A', 'files/a') } } }
	const serverconfig = config([
		{ name: 'A', jsfile: 'a.js' },
		{ name: 'SJLife', jsfile: 'b.js' },
		{ name: 'Profile', jsfile: 'c.js', dataDirs: ['files/sjglobal-profile', 'shared/Profile2/'] }
	])
	const of = (file: string) => getUnloadedDatasetOfPath(file, serverconfig, genomes)?.dslabel

	// without dataDirs: a folder with the name of the dataset
	for (const file of ['files/hg38/sjlife/db', 'files/hg38/SJLIFE/sub/x.json', 'SJLife/x', 'a/b/sjlife/c/d.txt']) {
		test.equal(of(file), 'SJLife', `should find ${file} by the name of the dataset`)
	}
	for (const file of ['files/hg38/sjlife2/db', 'files/hg38/sjlife', 'sjlife', 'files/sjlife.json', 'files/xsjlife/y']) {
		test.equal(of(file), undefined, `should not find ${file}`)
	}

	// with dataDirs: only those folders
	for (const file of ['files/sjglobal-profile/db', 'files/SJGlobal-Profile/a/b.json', 'shared/profile2/x.json']) {
		test.equal(of(file), 'Profile', `should find ${file} in a folder of dataDirs`)
	}
	for (const file of ['files/profile/db', 'files/sjglobal-profile', 'files/sjglobal-profile2/db', 'profile/x']) {
		test.equal(of(file), undefined, `should not find ${file}`)
	}

	// a loaded dataset
	for (const file of ['files/a/db', 'files/A/other.json', 'A/x']) {
		test.equal(of(file), undefined, `should not find ${file}, of a dataset that is loaded`)
	}
	for (const file of ['', undefined, 7] as any[])
		test.equal(of(file), undefined, 'should not find a value that is no path')
	reset()
	test.end()
})

tape('reportDsDataDirs() reports the datasets that are not loaded, and dataDirs that do not fit', test => {
	reset()
	const warn = console.warn
	const log = console.log
	const warned: string[] = []
	const logged: string[] = []
	console.warn = (m: string) => warned.push(m)
	try {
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
		console.log = (m: string) => logged.push(m)
		const messages = reportDsDataDirs(
			config([
				{ name: 'A', jsfile: 'a.js' },
				{ name: 'F', jsfile: 'f.js' },
				{ name: 'O', jsfile: 'o.js' },
				{ name: 'P', jsfile: 'p.js', dataDirs: 'files/p' },
				// an empty dataDirs is usable
				{ name: 'E', jsfile: 'e.js', dataDirs: [] },
				{ name: 'N', jsfile: 'n.js' },
				{ name: 'B', jsfile: 'b.js' },
				{ name: 'C', jsfile: 'c.js', dataDirs: ['files/c', 'more/c/'] },
				{ name: 'D', jsfile: 'd.js', dataDirs: 'files/d' }
			]),
			genomes
		)
		console.log = log
		test.deepEqual(
			messages,
			[
				'g/O: dataDirs does not have 1 of its paths, such as "files/elsewhere/db"',
				'g/P: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'g/D: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'datasets without dataDirs (2): g/A, g/E. Only the paths of their keys are known as their files',
				'datasets of serverconfig that are not loaded (3): g/B, g/C, g/D. The termdb/file route sends no file without a dataset from their data folders'
			],
			'should report them, with the datasets without dataDirs in one line and those that are not loaded in another, and nothing for a loaded dataset with all paths in its dataDirs, or without a path'
		)
		test.deepEqual(
			warned,
			messages.slice(0, -1).map(m => `!!! ${m}`),
			'should warn of each message but the last'
		)
		test.deepEqual(logged, messages.slice(-1), 'should log the line of the datasets that are not loaded')
		test.deepEqual(reportDsDataDirs({}, genomes), [], 'should report nothing without dataset entries')
	} finally {
		console.warn = warn
		console.log = log
		reset()
	}
	test.end()
})

tape('a loaded dataset whose keys were not all read is taken as not loaded, unless it has dataDirs', test => {
	reset()
	const warn = console.warn
	console.warn = () => {}
	try {
		const make = (label: string, result: any, dataDirs?: string[], entryDataDirs?: string[]) => {
			const ds: any = { isMds3: true, label, genomename: 'g' }
			if (dataDirs) ds.dataDirs = dataDirs
			setDsTpFiles(ds, result, { dataDirs: entryDataDirs })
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
					// as the server registers it: with the data folders of its serverconfig entry
					CutWithDirs: make('CutWithDirs', cut, undefined, ['files/cwd-data'])
				}
			}
		}
		const serverconfig = config([
			{ name: 'Failed', jsfile: 'a.js' },
			{ name: 'Cut', jsfile: 'b.js', dataDirs: ['files/cut-data'] },
			{ name: 'Known', jsfile: 'c.js' },
			{ name: 'Unregistered', jsfile: 'd.js' },
			{ name: 'Whole', jsfile: 'e.js' },
			{ name: 'CutWithDirs', jsfile: 'f.js', dataDirs: ['files/cwd-data'] }
		])
		test.deepEqual(
			getUnloadedDatasets(serverconfig, genomes),
			[
				{ by: 'name', genome: 'g', dslabel: 'Failed' },
				{ by: 'dataDirs', genome: 'g', dslabel: 'Cut', dirs: ['files/cut-data'] },
				{ by: 'name', genome: 'g', dslabel: 'Unregistered' }
			],
			'should list the ones whose keys were not all read and that have no dataDirs of their own'
		)
		const of = (file: string) => getUnloadedDatasetOfPath(file, serverconfig, genomes)?.dslabel
		test.equal(of('files/failed/x.json'), 'Failed', 'should find a path in a folder with the name of such a dataset')
		test.equal(of('files/cut-data/x.json'), 'Cut', 'should find a path in the dataDirs of its serverconfig entry')
		test.equal(of('files/cut/x.json'), undefined, 'should not find a folder with its name then')
		test.equal(of('files/known/x.json'), undefined, 'should not find a folder with the name of one that has dataDirs')
		test.equal(of('files/whole/x.json'), undefined, 'should not find a folder of a dataset whose keys were read')
		test.equal(
			of('files/cwd-data/x.json'),
			undefined,
			'should not find a data folder of one that is registered with the data folders of its serverconfig entry'
		)
		test.deepEqual(
			reportDsDataDirs(serverconfig, genomes),
			[
				'g/Failed has paths that are not known: the termdb/file route sends no file without a dataset from a folder named "Failed", since its serverconfig entry has no dataDirs',
				'g/Cut has paths that are not known: the termdb/file route sends no file without a dataset from "files/cut-data/"',
				'g/Unregistered has paths that are not known: the termdb/file route sends no file without a dataset from a folder named "Unregistered", since its serverconfig entry has no dataDirs'
			],
			'should report them'
		)
	} finally {
		console.warn = warn
		reset()
	}
	test.end()
})

tape('a folder of dataDirs may be written with tpmasterdir as it is on disk', test => {
	reset()
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unloadedDatasetsSpec-')))
	const warn = console.warn
	console.warn = () => {}
	try {
		fs.mkdirSync(path.join(root, 'real/files/data1'), { recursive: true })
		fs.symlinkSync('real', path.join(root, 'link'))
		const tpmasterdir = path.join(root, 'link')
		const serverconfig = {
			tpmasterdir,
			genomes: [
				{
					name: 'g',
					datasets: [
						{ name: 'ABC', jsfile: 'a.js', dataDirs: [path.join(root, 'real/files/data1')] },
						{ name: 'Out', jsfile: 'o.js', dataDirs: [path.join(root, 'other/place')] }
					]
				}
			]
		}
		const abc: any = { isMds3: true, label: 'ABC', genomename: 'g' }
		const of = (file: string, genomes: any) => getUnloadedDatasetOfPath(file, serverconfig, genomes)?.dslabel
		test.equal(of('files/data1/x.json', { g: { datasets: {} } }), 'ABC', 'should find a path in such a folder')
		test.equal(of('other/place/x.json', { g: { datasets: {} } }), undefined, 'should not take a folder outside of it')
		// as the server registers it
		setDsTpFiles(abc, walkDsFileKeys(abc), { tpmasterdir, dataDirs: serverconfig.genomes[0].datasets[0].dataDirs })
		test.deepEqual(
			reportDsDataDirs(serverconfig, { g: { datasets: { ABC: abc } } }),
			[
				'g/Out: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'datasets of serverconfig that are not loaded (1): g/Out. The termdb/file route sends no file without a dataset from their data folders'
			],
			'should report nothing for the loaded dataset of such a folder'
		)

		// another tpmasterdir, which is not there at first
		const later = { ...serverconfig, tpmasterdir: path.join(root, 'later') }
		const ofLater = (file: string) => getUnloadedDatasetOfPath(file, later, { g: { datasets: {} } })?.dslabel
		test.equal(ofLater('files/data1/x.json'), undefined, 'should not find the path without the tpmasterdir')
		fs.symlinkSync('real', later.tpmasterdir)
		test.equal(ofLater('files/data1/x.json'), 'ABC', 'should find it once the tpmasterdir is there')
		test.equal(of('files/data1/x.json', { g: { datasets: {} } }), 'ABC', 'should find it for the first one again')
	} finally {
		console.warn = warn
		fs.rmSync(root, { recursive: true, force: true })
		reset()
	}
	test.end()
})

/** the messages of reportDsDataDirs(), with what it printed as a warning */
function report(serverconfig: any, genomes: any, hasCredentials?: (dslabel: string) => boolean) {
	const warn = console.warn
	const log = console.log
	const warned: string[] = []
	console.warn = (m: string) => warned.push(m)
	console.log = () => {}
	try {
		return { messages: reportDsDataDirs(serverconfig, genomes, hasCredentials), warned }
	} finally {
		console.warn = warn
		console.log = log
	}
}

tape('getAllDataDirs() lists the data folders of every dataset, as written', test => {
	reset()
	const a = loaded('A', 'files/Adata', ['files/Adata/', 'more/A'])
	// registered and then not loaded, with the dataDirs of its entry
	const f: any = { isMds3: true, label: 'F', genomename: 'g' }
	setDsTpFiles(f, walkDsFileKeys(f), { tpmasterdir: '/tp', dataDirs: ['files/Fdata'] })
	const serverconfig = config([
		{ name: 'A', jsfile: 'a.js' },
		{ name: 'F', jsfile: 'f.js', dataDirs: ['files/Fdata'] },
		{ name: 'S', jsfile: 's.js', skip: true, dataDirs: ['files/Sdata/'] },
		{ name: 'N', jsfile: 'n.js', skip: true }
	])
	const genomes = { g: { datasets: { A: a, K: loaded('K', 'files/k') } } }
	test.deepEqual(
		getAllDataDirs(serverconfig, genomes),
		[
			{ genome: 'g', dslabel: 'A', loaded: true, dirs: ['files/Adata', 'more/A'] },
			{ genome: 'g', dslabel: 'F', loaded: false, dirs: ['files/Fdata'] },
			{ genome: 'g', dslabel: 'S', loaded: false, dirs: ['files/Sdata'] }
		],
		'should list each dataset with a data folder once, registered or by its entry, and whether it is loaded'
	)
	test.deepEqual(
		getUnloadedDatasetsAsWritten(serverconfig, genomes),
		[
			{ by: 'dataDirs', genome: 'g', dslabel: 'F', dirs: ['files/Fdata'] },
			{ by: 'dataDirs', genome: 'g', dslabel: 'S', dirs: ['files/Sdata'] },
			{ by: 'name', genome: 'g', dslabel: 'N' }
		],
		'should list the datasets that are not loaded with their folders as written'
	)
	test.deepEqual(
		getUnloadedDatasets(serverconfig, genomes).map(d => (d.by == 'dataDirs' ? d.dirs : d.by)),
		[['files/fdata'], ['files/sdata'], 'name'],
		'should still list them in lower case for getUnloadedDatasets()'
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
	const twice = config([
		{ name: 'S', jsfile: 's.js', skip: true, dataDirs: ['files/s1'] },
		{ name: 'S', jsfile: 's.js', skip: true, dataDirs: ['files/s2', 'files/s1'] }
	])
	test.deepEqual(
		getAllDataDirs(twice, {}),
		[{ genome: 'g', dslabel: 'S', loaded: false, dirs: ['files/s1', 'files/s2'] }],
		'should list two entries with one name once, with the folders of both'
	)
	reset()
	// registered twice: with a data folder and then not loaded, and without one and loaded
	loaded('R', 'files/r', ['files/r'])
	const second = loaded('R', 'files/r')
	test.deepEqual(
		getAllDataDirs(config([{ name: 'R', jsfile: 'r.js' }]), {
			g: { datasets: { R: second, K: loaded('K', 'files/k') } }
		}),
		[{ genome: 'g', dslabel: 'R', loaded: true, dirs: ['files/r'] }],
		'should list a dataset that is registered twice as loaded when the loaded one has no data folder'
	)
	reset()
	// a loaded dataset, and another entry with its name that is skipped and has another folder
	const l = loaded('L', 'files/l', ['files/l'])
	const hidden = config([
		{ name: 'L', jsfile: 'l.js' },
		{ name: 'L', jsfile: 'l2.js', skip: true, dataDirs: ['files/l2'] },
		{ name: 'O', jsfile: 'o.js', skip: true, dataDirs: ['files/l2/o'] }
	])
	test.deepEqual(
		getAllDataDirs(hidden, { g: { datasets: { L: l } } }),
		[
			{ genome: 'g', dslabel: 'L', loaded: true, dirs: ['files/l', 'files/l2'] },
			{ genome: 'g', dslabel: 'O', loaded: false, dirs: ['files/l2/o'] }
		],
		'should list the folders of a skipped entry that has the name of a loaded dataset'
	)
	test.deepEqual(
		report(hidden, { g: { datasets: { L: l } } }).messages.filter(m => m.includes('overlap')),
		['g/L and g/O have data folders that overlap: "files/l2/" and "files/l2/o/"'],
		'should report an overlap with such a folder'
	)
	reset()
	test.deepEqual(
		report(twice, {}).messages.filter(m => m.includes('overlap')),
		[],
		'should not report such a dataset as a pair'
	)
	reset()
	test.end()
})

tape('reportDsDataDirs() reports each pair of datasets whose data folders overlap', test => {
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
	const serverconfig = config([
		{ name: 'A', jsfile: 'a.js' },
		{ name: 'B', jsfile: 'b.js' },
		{ name: 'C', jsfile: 'c.js' },
		{ name: 'D', jsfile: 'd.js' },
		{ name: 'S', jsfile: 's.js', skip: true, dataDirs: ['files'] }
	])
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
		report(
			config([
				{ name: 'A', jsfile: 'a.js' },
				{ name: 'B', jsfile: 'b.js' }
			]),
			apart
		).messages,
		[],
		'should report nothing for folders that are apart, also when one name starts with the other'
	)
	reset()
	test.end()
})

tape('reportDsDataDirs() reports a dataset with credentials and paths outside of its data folders', async test => {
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
				NoClaims: loaded('NoClaims', 'files/noclaims', ['files/noclaims']),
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
		`g/${name} has credentials, and ${n} of its paths are outside of its data folders, such as "${path}"`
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
 * claims{}: dataset name => its claims, or undefined for a dataset file without the export */
async function withClaims(claims: { [name: string]: any }) {
	const serverconfig: any = {
		binpath: '/bin',
		tpmasterdir: '/tp',
		genomes: [{ name: 'g', datasets: Object.keys(claims).map(name => ({ name, jsfile: `${name}.js` })) }]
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
