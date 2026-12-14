import tape from 'tape'
import { walkDsFileKeys } from '#src/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { getUnloadedDatasets, getUnloadedDatasetOfPath, reportDsDataDirs } from '#src/tpFiles/unloadedDatasets.ts'

/*
Tests:
	getUnloadedDatasets() lists the datasets of serverconfig that are not loaded
	getUnloadedDatasetOfPath() finds a path in a data folder of a dataset that is not loaded
	reportDsDataDirs() reports the datasets that are not loaded, and dataDirs that do not fit
*/

const loaded = (label: string, dir: string) => {
	const ds: any = { isMds3: true, label, genomename: 'g', cohort: { db: { file: `${dir}/db` } } }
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
			{ genome: 'g', dslabel: 'B', dirs: undefined },
			{ genome: 'g', dslabel: 'C', dirs: ['files/g/cdata', 'other/c'] },
			{ genome: 'g', dslabel: 'D', dirs: undefined },
			{ genome: 'g', dslabel: 'constructor', dirs: undefined },
			{ genome: 'g2', dslabel: 'A', dirs: undefined }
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
	console.warn = () => {}
	try {
		const genomes = {
			g: { datasets: { A: loaded('A', 'files/a'), F: loaded('F', 'files/f'), O: loaded('O', 'files/elsewhere') } }
		}
		const messages = reportDsDataDirs(
			config([
				{ name: 'A', jsfile: 'a.js' },
				{ name: 'F', jsfile: 'f.js', dataDirs: ['files/F'] },
				{ name: 'O', jsfile: 'o.js', dataDirs: ['files/o'] },
				{ name: 'B', jsfile: 'b.js' },
				{ name: 'C', jsfile: 'c.js', dataDirs: ['files/c', 'more/c/'] },
				{ name: 'D', jsfile: 'd.js', dataDirs: 'files/d' }
			]),
			genomes
		)
		test.deepEqual(
			messages,
			[
				'g/O: dataDirs in serverconfig does not have 1 of its paths, such as "files/elsewhere/db"',
				'g/B is not loaded: the termdb/file route sends no file without a dataset from a folder named "B", since its serverconfig entry has no dataDirs',
				'g/C is not loaded: the termdb/file route sends no file without a dataset from "files/c/", "more/c/"',
				'g/D: dataDirs in serverconfig must be an array of folders under tpmasterdir',
				'g/D is not loaded: the termdb/file route sends no file without a dataset from a folder named "D", since its serverconfig entry has no dataDirs'
			],
			'should report them, and nothing for a loaded dataset without dataDirs or with all paths in them'
		)
		test.deepEqual(reportDsDataDirs({}, genomes), [], 'should report nothing without dataset entries')
	} finally {
		console.warn = warn
		reset()
	}
	test.end()
})
