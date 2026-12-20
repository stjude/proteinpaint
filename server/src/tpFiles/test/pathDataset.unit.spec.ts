import tape from 'tape'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { getPathDataset, isSameOrUnder } from '#src/tpFiles/pathDataset.ts'

/*
Tests:
	a path in no data folder
	a path in a data folder of one dataset, loaded or not
	a data folder with a trailing slash
	a path that is in a data folder only in another spelling
	two paths of one file, of which one is in a data folder only in another spelling
	a path that is not written in its shortest form
	datasets with the same genome and label
	a path in data folders of more than one dataset
	a dataset that is known by its name only
	a dataset with data folders above the folder of one that is known by its name
	a dataset of serverconfig that is not registered, with dataDirs in its entry
	isSameOrUnder() compares whole path segments
*/

/** registers a dataset as the server does before its init; a key path under dir, when given */
function register(label: string, dataDirs?: unknown, dir?: string): any {
	const ds: any = { isMds3: true, label, genomename: 'g' }
	if (dir) ds.cohort = { db: { file: `${dir}/db` } }
	if (dataDirs !== undefined) ds.dataDirs = dataDirs
	setDsTpFiles(ds, walkDsFileKeys(ds))
	return ds
}

function reset() {
	clearTpFileRegistry()
	clearGeneratedPaths()
}

const config = (datasets: any[]) => ({ tpmasterdir: '/tp', genomes: [{ name: 'g', datasets }] })
const entry = (name: string, more: any = {}) => ({ name, jsfile: `${name}.js`, ...more })
const genomesOf = (datasets: any) => ({ g: { datasets } })

const none = { datasets: 'none' }
const one = (dslabel: string, loaded = true, spelling = 'asWritten') => ({
	datasets: 'one',
	dataset: { by: 'dataDirs', genome: 'g', dslabel, loaded, spelling }
})
const byName = (dslabel: string) => ({ datasets: 'one', dataset: { by: 'name', genome: 'g', dslabel } })

tape('\n', test => {
	test.comment('-***- tpFiles/pathDataset specs -***-')
	test.end()
})

tape('a path in no data folder', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38/ppp']), K: register('K', undefined, 'files/hg38/kkk') })
	const serverconfig = config([entry('P'), entry('K')])
	const of = (file: unknown) => getPathDataset(file, serverconfig, genomes)
	test.deepEqual(of('files/hg38/pub/t.bw'), none, 'should find no dataset for a path outside of every folder')
	test.deepEqual(of('files/hg38/ppp2/t.bw'), none, 'should not take a folder whose name starts with a data folder')
	test.deepEqual(of('files/hg38'), none, 'should not take a folder above a data folder')
	test.deepEqual(of('files/hg38/kkk/db'), none, 'should not find a loaded dataset by a path of its keys')
	test.deepEqual(of('files/hg38/K/x'), none, 'should not find a loaded dataset by a folder with its name')
	for (const file of ['', undefined, 7, null]) test.deepEqual(of(file), none, 'should find none for no path')
	test.deepEqual(getPathDataset('a/b', undefined, undefined), none, 'should find none without serverconfig')
	reset()
	test.end()
})

tape('a path in a data folder of one dataset, loaded or not', test => {
	reset()
	const p = register('P', ['files/hg38/ppp', 'files/hg38/more'])
	// registered, and then not loaded: such as a dataset whose init failed
	register('F', ['files/hg38/fff'])
	const serverconfig = config([entry('P'), entry('F')])
	const of = (file: string) => getPathDataset(file, serverconfig, genomesOf({ P: p }))
	test.deepEqual(of('files/hg38/ppp/t.bw'), one('P'), 'should find the loaded dataset of the folder')
	test.deepEqual(of('files/hg38/more/a/b/c'), one('P'), 'should find it for a path deep under another of its folders')
	test.deepEqual(of('files/hg38/ppp'), one('P'), 'should find it for the folder itself')
	test.deepEqual(of('files/hg38/fff/t.bw'), one('F', false), 'should find a registered dataset that is not loaded')
	test.deepEqual(
		getPathDataset('files/hg38/ppp/t.bw', serverconfig, genomesOf({ P: { label: 'P' } })),
		one('P', false),
		'should not take another dataset object under the same label as the loaded one'
	)
	test.deepEqual(
		getPathDataset('files/hg38/ppp/t.bw', serverconfig, undefined),
		one('P', false),
		'should find it as not loaded without genomes'
	)
	reset()
	test.end()
})

tape('a data folder with a trailing slash', test => {
	for (const dir of ['files/hg38/ppp/', 'files/hg38/ppp//', 'files/hg38//ppp/']) {
		reset()
		const genomes = genomesOf({ P: register('P', [dir]) })
		test.deepEqual(
			getPathDataset('files/hg38/ppp/t.bw', config([entry('P')]), genomes),
			one('P'),
			`should still find the dataset, as written: ${dir}`
		)
	}
	reset()
	test.deepEqual(
		getPathDataset('files/hg38/sss/t.bw', config([entry('S', { skip: true, dataDirs: ['files/hg38/sss/'] })]), {}),
		one('S', false),
		'should find a dataset that is not loaded by such a folder of its serverconfig entry'
	)
	reset()
	test.end()
})

tape('a path that is in a data folder only in another spelling', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38/ppp']), S: register('S', ['files/hg38/sss']) })
	const serverconfig = config([entry('P'), entry('S')])
	const of = (file: string) => getPathDataset(file, serverconfig, genomes)
	test.deepEqual(of('files/hg38/PPP/t.bw'), one('P', true, 'folded'), 'should say so for other letter case')
	test.deepEqual(of('FILES/hg38/ppp/t.bw'), one('P', true, 'folded'), 'should say so for a folder above it')
	test.deepEqual(
		of('files/hg38/ſſſ/x.dat'),
		one('S', true, 'folded'),
		'should say so for a letter that has the folder name as its upper case'
	)
	test.deepEqual(
		of('files/hg38/ｐｐｐ/t.bw'),
		one('P', true, 'folded'),
		'should say so for the compatibility form of the letters'
	)
	test.deepEqual(of('files/hg38/ppp/T.BW'), one('P'), 'should not say so for the part under the folder')

	reset()
	// a folder that is written in upper case
	const upper = genomesOf({ U: register('U', ['files/hg38/UUU', 'files/hg38/uuu2']) })
	const ofUpper = (file: string) => getPathDataset(file, config([entry('U')]), upper)
	test.deepEqual(ofUpper('files/hg38/UUU/t.bw'), one('U'), 'should find a folder in upper case as written')
	test.deepEqual(ofUpper('files/hg38/uuu/t.bw'), one('U', true, 'folded'), 'should say so for its lower case')
	reset()
	test.end()
})

tape('two paths of one file, of which one is in a data folder only in another spelling', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38/ppp']) })
	const of = (file: string) => getPathDataset(file, config([entry('P')]), genomes)
	// the lookup is of one path, and no file is read here: a request for a link has two paths, the one as
	// written and the one on disk, and each is looked up by itself
	const cases: [string, string, string, string][] = [
		['the first in other letter case, the second as the folder', 'PPP', 'ppp', 'as written'],
		['the first as the folder, the second in other letter case', 'ppp', 'PPP', 'on disk']
	]
	for (const [name, written, onDisk, which] of cases) {
		const spellings = [written, onDisk].map(dir => {
			const found = of(`files/hg38/${dir}/t.bw`)
			return found.datasets == 'one' && found.dataset.by == 'dataDirs' && found.dataset.spelling
		})
		test.deepEqual(
			spellings,
			which == 'as written' ? ['folded', 'asWritten'] : ['asWritten', 'folded'],
			`should say so only for that path: ${name}`
		)
	}
	reset()
	test.end()
})

tape('a path that is not written in its shortest form', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38/ppp']) })
	const of = (file: string) => getPathDataset(file, config([entry('P')]), genomes)
	for (const file of ['files//hg38/ppp/t.bw', 'files/./hg38/ppp/t.bw', './files/hg38/ppp/t.bw', 'files/hg38/ppp/']) {
		test.deepEqual(of(file), one('P'), `should find the dataset as for the shortest form: ${file}`)
	}
	for (const file of ['files/hg38/ppp/../ppp/t.bw', '/files/hg38/ppp/t.bw', '..']) {
		test.deepEqual(of(file), none, `should find none for a path that is not under tpmasterdir as written: ${file}`)
	}
	reset()
	test.end()
})

tape('datasets with the same genome and label', test => {
	reset()
	const serverconfig = config([
		entry('S', { skip: true, dataDirs: ['files/s1'] }),
		entry('S', { skip: true, dataDirs: ['files/s2'] })
	])
	for (const file of ['files/s1/x', 'files/s2/x']) {
		test.deepEqual(
			getPathDataset(file, serverconfig, genomesOf({})),
			one('S', false),
			`should find a dataset by a folder of each of its entries: ${file}`
		)
	}
	test.deepEqual(
		getPathDataset('files/N/x', config([entry('N', { skip: true }), entry('N', { skip: true })]), genomesOf({})),
		byName('N'),
		'should find a dataset once by its name, for two entries with that name'
	)
	// two entries with one name, of which one has a data folder: the dataset has a data folder
	const mixed = config([entry('M', { skip: true, dataDirs: ['files/mdata'] }), entry('M', { skip: true })])
	test.deepEqual(getPathDataset('files/mdata/x', mixed, genomesOf({})), one('M', false), 'should find it by the folder')
	test.deepEqual(getPathDataset('other/M/x', mixed, genomesOf({})), none, 'should then not find it by its name')
	// registered and then not loaded, with another entry of the same name that has another folder
	register('R', ['files/r1'])
	const twoEntries = config([entry('R'), entry('R', { skip: true, dataDirs: ['files/r2'] })])
	for (const file of ['files/r1/x', 'files/r2/x']) {
		test.deepEqual(
			getPathDataset(file, twoEntries, genomesOf({})),
			one('R', false),
			`should find a registered dataset also by a folder of another entry with its name: ${file}`
		)
	}
	reset()
	// registered twice: once and then not loaded, and once loaded
	register('A', ['files/a', 'files/a1'])
	const a = register('A', ['files/a', 'files/a2'])
	const of = (file: string) => getPathDataset(file, config([entry('A')]), genomesOf({ A: a }))
	test.deepEqual(of('files/a/x'), one('A'), 'should find a dataset that is registered twice once, as loaded')
	test.deepEqual(of('files/a1/x'), one('A'), 'should find it by a folder of the one that is not loaded')
	reset()
	test.end()
})

tape('a path in data folders of more than one dataset', test => {
	reset()
	const genomes = genomesOf({ A: register('A', ['files/shared']), B: register('B', ['files/shared/b']) })
	const serverconfig = config([entry('A'), entry('B'), entry('C', { skip: true, dataDirs: ['FILES/Shared/b/c'] })])
	const of = (file: string) => getPathDataset(file, serverconfig, genomes)
	const a = { by: 'dataDirs', genome: 'g', dslabel: 'A', loaded: true, spelling: 'asWritten' }
	const b = { by: 'dataDirs', genome: 'g', dslabel: 'B', loaded: true, spelling: 'asWritten' }
	const c = { by: 'dataDirs', genome: 'g', dslabel: 'C', loaded: false, spelling: 'folded' }
	test.deepEqual(of('files/shared/x'), { datasets: 'one', dataset: a }, 'should find one above the inner folder')
	test.deepEqual(of('files/shared/b/x'), { datasets: 'several', all: [a, b] }, 'should find both in the inner one')
	test.deepEqual(
		of('files/shared/b/c/x'),
		{ datasets: 'several', all: [a, b, c] },
		'should find a dataset that is not loaded as well, with the spelling of each'
	)
	reset()
	test.end()
})

tape('a dataset that is known by its name only', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38/ppp']) })
	const serverconfig = config([entry('P'), entry('NNN', { skip: true }), entry('Straße', { skip: true })])
	const of = (file: string) => getPathDataset(file, serverconfig, genomes)
	test.deepEqual(of('files/hg38/NNN/t.bw'), byName('NNN'), 'should find it by a folder that has its name')
	test.deepEqual(of('files/hg38/nnn/t.bw'), byName('NNN'), 'should find it without regard to letter case')
	test.deepEqual(of('nnn/a/b/t.bw'), byName('NNN'), 'should find it by any folder of the path')
	test.deepEqual(of('files/hg38/STRASSE/t.bw'), byName('Straße'), 'should find it in another spelling of its name')
	test.deepEqual(of('files/hg38/nnn'), none, 'should not take the last name of the path, which is of a file')
	test.deepEqual(of('files/hg38/nnnn/t.bw'), none, 'should not take a part of a folder name')
	test.deepEqual(
		of('nnn/straße/t.bw'),
		{
			datasets: 'several',
			all: [
				{ by: 'name', genome: 'g', dslabel: 'NNN' },
				{ by: 'name', genome: 'g', dslabel: 'Straße' }
			]
		},
		'should find two such datasets for a path with a folder of each'
	)

	reset()
	// a loaded dataset whose keys were not all read and that has no data folder: its files are not known
	const cut: any = { isMds3: true, label: 'Cut', genomename: 'g' }
	setDsTpFiles(cut, undefined)
	test.deepEqual(
		getPathDataset('files/cut/x', config([entry('Cut')]), genomesOf({ Cut: cut })),
		byName('Cut'),
		'should find a loaded dataset whose keys were not all read by its name'
	)
	reset()
	test.end()
})

tape('a dataset with data folders above the folder of one that is known by its name', test => {
	reset()
	const genomes = genomesOf({ P: register('P', ['files/hg38']) })
	const serverconfig = config([entry('P'), entry('nnn', { skip: true })])
	const of = (file: string) => getPathDataset(file, serverconfig, genomes)
	test.deepEqual(of('files/hg38/nnn/t.bw'), one('P'), 'should find only the dataset of the data folder')
	test.deepEqual(of('FILES/hg38/nnn/t.bw'), one('P', true, 'folded'), 'should also in another spelling of it')
	test.deepEqual(of('other/nnn/t.bw'), byName('nnn'), 'should find the other one outside of the data folder')
	reset()
	test.end()
})

tape('a dataset of serverconfig that is not registered, with dataDirs in its entry', test => {
	reset()
	// F is registered with the dataDirs of its entry, as the server does, and is then not loaded
	const f: any = { isMds3: true, label: 'F', genomename: 'g' }
	setDsTpFiles(f, walkDsFileKeys(f), { tpmasterdir: '/tp', dataDirs: ['files/fff'] })
	const serverconfig = config([
		entry('S', { skip: true, dataDirs: ['files/Sdata', '/tp/abs/s'] }),
		entry('F', { dataDirs: ['files/fff'] })
	])
	const of = (file: string) => getPathDataset(file, serverconfig, genomesOf({}))
	test.deepEqual(of('files/Sdata/x'), one('S', false), 'should find it by a folder of its entry')
	test.deepEqual(of('abs/s/x'), one('S', false), 'should find it by a folder that is written as an absolute path')
	test.deepEqual(of('files/sdata/x'), one('S', false, 'folded'), 'should say when that is in another spelling')
	test.deepEqual(of('files/S/x'), none, 'should not find it by its name')
	test.deepEqual(of('files/fff/x'), one('F', false), 'should find a dataset once that is registered and has an entry')
	reset()
	test.end()
})

tape('isSameOrUnder() compares whole path segments', test => {
	test.equal(isSameOrUnder('a/b', 'a/b'), true, 'should be true for the folder')
	test.equal(isSameOrUnder('a/b/c', 'a/b'), true, 'should be true for a path under it')
	test.equal(isSameOrUnder('a/bc', 'a/b'), false, 'should be false for a name that starts with the folder name')
	test.equal(isSameOrUnder('a', 'a/b'), false, 'should be false for a folder above it')
	test.end()
})
