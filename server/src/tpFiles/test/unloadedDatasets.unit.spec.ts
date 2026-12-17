import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { getUnloadedDatasets, getUnloadedDatasetOfPath, reportDsDataDirs } from '#src/tpFiles/unloadedDatasets.ts'

/*
Tests:
	getUnloadedDatasets() lists the datasets of serverconfig that are not loaded
	getUnloadedDatasetOfPath() finds a path in a data folder of a dataset that is not loaded
	reportDsDataDirs() reports the datasets that are not loaded, and dataDirs that do not fit
	a loaded dataset whose keys were not all read is taken as not loaded, unless it has dataDirs
	a folder of dataDirs may be written with tpmasterdir as it is on disk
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
				'g/A has no dataDirs: only the paths of its keys are known as its files',
				'g/O: dataDirs does not have 1 of its paths, such as "files/elsewhere/db"',
				'g/P: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'g/E has no dataDirs: only the paths of its keys are known as its files',
				'g/D: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'datasets of serverconfig that are not loaded (3): g/B, g/C, g/D. The termdb/file route sends no file without a dataset from their data folders'
			],
			'should report them, with the datasets that are not loaded in one line, and nothing for a loaded dataset with all paths in its dataDirs, or without a path'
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
