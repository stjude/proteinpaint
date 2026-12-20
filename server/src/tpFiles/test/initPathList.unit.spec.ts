import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { initGenomesDs, genomes, trackedDatasets } from '#src/initGenomesDs.js'
import {
	isGeneratedPath,
	setGeneratedPaths,
	removeGeneratedPaths,
	clearGeneratedPaths,
	getListSource
} from '#src/tpFiles/pathList.ts'
import { mds3InitNonblocking } from '#src/mds3.init.nonblocking.js'

/*
Specs for how initGenomesDs() fills the generated path list, see tpFiles/pathList.ts.

initGenomesDs() is called with a genome file and dataset files that this spec writes to a temporary folder,
and an empty temporary tpmasterdir. The genome has no reference sequence and no db, and each dataset has only a
folder of track files by sample, so that they load without any data file or external tool. A file under that
folder is in the list, since the client requests it by its path, see pathCheck in dsFileKeys.ts.

Each dataset file calls globalThis.__initPathListSpec(ds) when its init runs, through a getter of a key that
the init reads first. That function, set by the test, records what is in the list at that time, and makes the
init of a dataset fail as its test case needs.

test sections:
- initGenomesDs() fills the generated path list
- a failed non-blocking init step removes the entries of its dataset
- initGenomesDs() throws for a negated entry that no dataset matches
- initGenomesDs() throws for an entry in, or above, a data folder of a dataset
*/

const genomeName = 'initPathListSpecGenome'
// the folder of the files by sample of a dataset, and one of these files, relative to tpmasterdir
const dsFolder = (label: string) => `initPathListSpec/${label}/bySample/`
const dsFile = (label: string) => dsFolder(label) + 's1'

/*
	label: dataset name
	extra: text of more keys of the dataset object
	init: the init options of the dataset entry in serverconfig
*/
const datasets: { label: string; extra?: string; init?: any }[] = [
	{ label: 'loaded' },
	{ label: 'failed' },
	{ label: 'noCredential', extra: 'requiresAuthCred: true,' },
	{ label: 'unreadableCredKey' },
	{ label: 'noEmbedder' },
	{ label: 'noEmbedderByPattern' },
	{ label: 'noEmbedderRequired', extra: 'requiresAuthCred: true,' },
	{ label: 'retryExhausted', init: { retryMax: 1, retryDelay: 30 } },
	{ label: 'retryFatal', init: { retryMax: 3, retryDelay: 30 } }
]

function genomeFileText() {
	return `export default {
	species: 'human',
	genomefile: 'NA',
	defaultcoord: { chr: 'chr1', start: 1, stop: 100 },
	majorchr: 'chr1 1000',
	tracks: [{ type: 'bedj', name: 'a', file: 'initPathListSpec/genomeTrack.gz' }]
}
`
}

function dsFileText(d: { label: string; extra?: string }) {
	return `export default {
	${d.extra || ''}
	isMds3: true,
	queries: { singleSampleGbtk: { spec: { folder: '${dsFolder(d.label)}', min: 0, max: 1 } } },
	// read at the start of the init of a dataset of this format
	get fetchOptionsByHostpath() {
		globalThis.__initPathListSpec?.(this)
		return undefined
	}
}
`
}

// resolves when check() returns true, or with false after the timeout
async function waitFor(check: () => boolean, timeout = 5000) {
	const start = Date.now()
	while (Date.now() - start < timeout) {
		if (check()) return true
		await new Promise(resolve => setTimeout(resolve, 20))
	}
	return false
}

tape('\n', function (test) {
	test.comment('-***- initGenomesDs path list specs -***-')
	test.end()
})

tape('initGenomesDs() fills the generated path list', async test => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'initPathListSpec-'))
	const tp = path.join(root, 'tp')
	await fs.promises.mkdir(tp)
	// a genome or dataset file of serverconfig is relative to the working dir, or to the server package
	const write = async (name: string, text: string) => {
		const file = path.join(root, name)
		await fs.promises.writeFile(file, text)
		return path.relative(process.cwd(), file)
	}

	const savedTracked = [...trackedDatasets]
	// the init code reads the data dir from the config that it is given, and also from the imported one
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = tp
	// by dataset label
	const listedAtInit: { [label: string]: boolean[] } = {}
	const initCalls: { [label: string]: number } = {}
	;(globalThis as any).__initPathListSpec = (ds: any) => {
		// the key is also read before the init, when the keys of the dataset are collected
		if (!ds.init) return
		// the init of a dataset with queries{} looks up a table of the gene db, which this genome does not have
		if (ds.genomeObj && !ds.genomeObj.genedb) ds.genomeObj.genedb = {}
		const label = ds.label
		initCalls[label] = (initCalls[label] || 0) + 1
		;(listedAtInit[label] ||= []).push(isGeneratedPath(dsFile(label)))
		if (label == 'loaded') return
		if (label == 'failed') throw 'spec: init fails'
		if (initCalls[label] == 1) {
			// the first attempt fails in a way that is tried again
			ds.init.recoverableError = 'spec: first attempt'
			throw 'spec: first attempt fails'
		}
		// retryExhausted: fails again in the same way, up to its number of retries
		// retryFatal: a retry fails in a way that is not tried again
		if (label == 'retryFatal') ds.init.status = 'spec'
		throw 'spec: retry fails'
	}

	try {
		const config = {
			...serverconfig,
			tpmasterdir: tp,
			// a negated entry that does not name a folder, and starts with the folder of one dataset
			whiteListPaths: ['!initPathListSpec/loaded/*.gz'],
			features: {
				...serverconfig.features,
				skip_checkDependenciesAndVersions: true,
				dslabelFilter: undefined
			},
			genomes: [
				{
					name: genomeName,
					file: await write('genome.mjs', genomeFileText()),
					// added to the tracks of the genome file
					tracks: [{ type: 'bedj', name: 'b', file: 'initPathListSpec/configTrack.gz' }],
					datasets: await Promise.all(
						datasets.map(async d => ({
							name: d.label,
							jsfile: await write(`${d.label}.mjs`, dsFileText(d)),
							init: d.init
						}))
					)
				}
			]
		}

		// an entry from before the call, such as of an earlier call in the same process
		setGeneratedPaths('initPathListSpec:before', ['initPathListSpec/before.gz'])

		const tracked = await initGenomesDs(config, {
			credDslabels: ['noembedderrequired'],
			unreadableCredDslabels: ['unreadable*'],
			// a key is matched as a pattern, without letter case
			noEmbedderCredDslabels: ['noEmbedder', 'noEmbedderBy*', 'noembedderrequired']
		})
		const g = genomes[genomeName]
		const status = (label: string) => tracked.find(ds => ds.label == label)?.init?.status

		test.notOk(isGeneratedPath('initPathListSpec/before.gz'), 'should remove the entries of before the call')

		// genome
		test.ok(isGeneratedPath('initPathListSpec/genomeTrack.gz'), 'should list a track file of the genome file')
		test.ok(isGeneratedPath('initPathListSpec/configTrack.gz'), 'should list a genome track file of serverconfig')
		test.notOk(isGeneratedPath('initPathListSpec/other.gz'), 'should not list a file that the genome does not declare')

		// a dataset that loads
		test.equal(status('loaded'), 'done', 'should load the first dataset')
		test.deepEqual(listedAtInit.loaded, [true], 'should list the file of a dataset before its init runs')
		test.ok(!!g.datasets.loaded && isGeneratedPath(dsFile('loaded')), 'should keep the entries of a loaded dataset')

		// datasets that are not kept
		test.equal(status('failed'), 'zeroRetries', 'should not load the dataset with a failed init')
		test.deepEqual(listedAtInit.failed, [true], 'should have listed its file before its init')
		test.notOk(isGeneratedPath(dsFile('failed')), 'should remove the entries of a dataset with a failed init')

		test.equal(status('noCredential'), 'fatalError', 'should not load the dataset that lacks a credential')
		test.notOk(initCalls.noCredential, 'should not run its init')
		test.notOk(
			isGeneratedPath(dsFile('noCredential')),
			'should remove the entries of a dataset that lacks a credential'
		)

		test.equal(
			status('unreadableCredKey'),
			'fatalError',
			'should not load the dataset whose credentials have a key that is not read as a host'
		)
		test.notOk(initCalls.unreadableCredKey, 'should not run its init')
		test.notOk(!!g.datasets.unreadableCredKey, 'should not keep the dataset')
		test.notOk(isGeneratedPath(dsFile('unreadableCredKey')), 'should remove the entries of that dataset')

		for (const label of ['noEmbedder', 'noEmbedderByPattern', 'noEmbedderRequired']) {
			const ds = tracked.find(ds => ds.label == label)
			test.equal(ds?.init?.status, 'fatalError', `${label}: should not load the dataset without an embedder entry`)
			test.match(String(ds?.init?.fatalError), /have no embedder entry, add one/, `${label}: should say what to fix`)
			test.notOk(initCalls[label], `${label}: should not run its init`)
			test.notOk(!!g.datasets[label], `${label}: should not keep the dataset`)
			test.notOk(isGeneratedPath(dsFile(label)), `${label}: should remove the entries of that dataset`)
		}

		// datasets that are tried again; the retries are not awaited by initGenomesDs()
		for (const label of ['retryExhausted', 'retryFatal']) {
			const ended = await waitFor(() => status(label) == 'fatalError')
			test.ok(ended, `${label}: should end its retries`)
			test.equal(listedAtInit[label]?.[0], true, `${label}: should have listed its file before its init`)
			test.equal(
				listedAtInit[label]?.[1],
				true,
				`${label}: should keep its entries between the first attempt and the retry`
			)
			test.notOk(isGeneratedPath(dsFile(label)), `${label}: should remove its entries when the retries end`)
		}
		test.equal(initCalls.retryExhausted, 2, 'retryExhausted: should stop at its number of retries')
		test.equal(initCalls.retryFatal, 2, 'retryFatal: should stop at a failure that is not tried again')

		test.ok(isGeneratedPath(dsFile('loaded')), 'should still have the entries of the loaded dataset at the end')

		// the negated entry of the config
		const warnings = (label: string) => tracked.find(ds => ds.label == label)?.init?.pathListWarnings
		test.equal(
			warnings('loaded'),
			1,
			'should report the number of such negated entries for the dataset that has a file under the folder'
		)
		test.notOk(
			JSON.stringify(tracked.map(ds => ds.init)).includes('initPathListSpec/loaded'),
			'should not have the entry or its folder in what the health check reports'
		)
		test.equal(warnings('failed'), undefined, 'should not report it for another dataset')
	} finally {
		delete (globalThis as any).__initPathListSpec
		serverconfig.tpmasterdir = tpmasterdir
		// this spec replaced what is shared in the process
		delete genomes[genomeName]
		trackedDatasets.splice(0, trackedDatasets.length, ...savedTracked)
		clearGeneratedPaths()
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	test.end()
})

tape('a failed non-blocking init step removes the entries of its dataset', async test => {
	const file = 'initPathListSpec/nonblocking/a.gz'
	// ends: how the step of the dataset ends
	for (const ends of ['throws', 'sets fatalError', 'sets the fatalError status', 'succeeds']) {
		const ds: any = {
			label: 'nonblocking',
			genomename: genomeName,
			preInit: {
				cacheSamples: async (ds: any) => {
					if (ends == 'throws') throw 'spec: step fails'
					if (ends == 'sets fatalError') ds.init.fatalError = 'spec: step fails'
					if (ends == 'sets the fatalError status') ds.init.status = 'fatalError'
				}
			}
		}
		const source = getListSource(ds, 'initPathListSpec/nonblocking')
		setGeneratedPaths(source, [file])
		const log = console.log
		console.log = () => {}
		let listed
		try {
			await mds3InitNonblocking(ds)
			listed = isGeneratedPath(file)
		} finally {
			console.log = log
			removeGeneratedPaths(source)
		}
		if (ends == 'succeeds') {
			test.ok(listed, 'should keep the entries of a dataset whose step succeeds')
		} else {
			test.equal(ds.init.status, 'fatalError', `${ends}: should end in a failure`)
			test.notOk(listed, `${ends}: should remove the entries of the dataset`)
		}
	}
	test.end()
})

tape('initGenomesDs() throws for a negated entry that no dataset matches', async test => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'initPathListSpec-'))
	const tp = path.join(root, 'tp')
	await fs.promises.mkdir(tp)
	await fs.promises.mkdir(path.join(tp, 'onDisk/{a,b}'), { recursive: true })
	const genomeFile = path.join(root, 'genome2.mjs')
	await fs.promises.writeFile(genomeFile, genomeFileText())
	await fs.promises.writeFile(
		path.join(root, 'noKeys.mjs'),
		`export default { get queries() { throw 'spec: cannot read the keys' } }\n`
	)
	const noKeysFile = path.relative(process.cwd(), path.join(root, 'noKeys.mjs'))
	const savedTracked = [...trackedDatasets]
	const name = genomeName + '2'
	const config = (whiteListPaths: string[], opts: { dslabelFilter?: string[]; datasets?: any[] } = {}) => ({
		...serverconfig,
		tpmasterdir: tp,
		whiteListPaths,
		features: {
			...serverconfig.features,
			skip_checkDependenciesAndVersions: true,
			dslabelFilter: opts.dslabelFilter
		},
		genomes: [{ name, file: path.relative(process.cwd(), genomeFile), datasets: opts.datasets }]
	})
	const log = console.log
	const warn = console.warn
	console.log = () => {}
	// returns the error of a call, and the lines that it reports for the entries
	const warned: string[] = []
	console.warn = (line: any) => warned.push(String(line))
	async function run(...args: Parameters<typeof config>) {
		warned.length = 0
		let error
		await initGenomesDs(config(...args)).catch(e => (error = e))
		return { error, warned: warned.filter(line => line.includes('whiteListPaths')) }
	}
	const none = (entry: string, folder: string, named = false) =>
		`serverconfig.whiteListPaths: "${entry}" ` +
		(named ? `names the folder "${folder}", and` : 'does not name a folder, and') +
		` no genome or dataset has a file under "${folder}/"`
	let results
	// the server passes this object to initGenomesDs(), which also reads it as a module
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = tp
	try {
		results = {
			unmatched: await run(['!initPathListSpecNone/*.gz']),
			// the genome has a track file under this folder
			genome: await run(['!initPathListSpec/*.gz']),
			named: await run(['!initPathListSpec/none/**']),
			pattern: await run(['!initPathListSpec/{a,b}/**']),
			negatedTwice: await run(['!!initPathListSpec']),
			// a folder name with such characters that is not written as a pattern
			plainChars: await run(['!initPathListSpec/run+1(a)@b']),
			// written as a pattern, and on disk as it is written
			onDisk: await run(['!onDisk/{a,b}/**']),
			// another letter case of the folder of the genome file: a request path is compared the same way
			otherCase: await run(['!INITPATHLISTSPEC/*.gz']),
			otherCaseNamed: await run(['!InitPathListSpec']),
			// a dataset whose paths cannot be collected
			noKeys: await run(['!initPathListSpecNone/*.gz'], { datasets: [{ name: 'noKeys', jsfile: noKeysFile }] }),
			filtered: await run(['!initPathListSpecNone/*.gz'], { dslabelFilter: ['someDataset'] }),
			skipped: await run(['!initPathListSpecNone/*.gz'], { datasets: [{ name: 'skipped', skip: true }] }),
			notLoaded: await run(['!initPathListSpecNone/*.gz'], {
				datasets: [{ name: 'notLoaded', jsfile: 'initPathListSpec/no-such-file.js' }]
			})
		}
	} finally {
		console.log = log
		console.warn = warn
		serverconfig.tpmasterdir = tpmasterdir
		delete genomes[name]
		trackedDatasets.splice(0, trackedDatasets.length, ...savedTracked)
		clearGeneratedPaths()
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	const unmatched = none('!initPathListSpecNone/*.gz', 'initPathListSpecNone')
	test.equal(
		results.unmatched.error,
		unmatched,
		'should throw for an entry that does not name a folder, without a match'
	)
	test.equal(results.genome.error, undefined, 'should not throw for such an entry with a genome file under its folder')
	test.equal(
		results.genome.warned.length,
		1,
		'should report such an entry for the genome that has a file under its folder'
	)
	test.equal(results.named.error, undefined, 'should not throw for an entry that names a folder, without a match')
	test.deepEqual(
		results.named.warned,
		['!!! ' + none('!initPathListSpec/none/**', 'initPathListSpec/none', true)],
		'should report an entry that names a folder, without a match'
	)
	test.equal(
		results.pattern.error,
		none('!initPathListSpec/{a,b}/**', 'initPathListSpec/{a,b}', true),
		'should throw for an entry that names a folder with a pattern character, without a match'
	)
	test.equal(
		results.negatedTwice.error,
		none('!!initPathListSpec', '!initPathListSpec', true),
		'should throw for an entry that starts with !!, without a match'
	)
	test.equal(results.plainChars.error, undefined, 'should not throw for a folder name that is not written as a pattern')
	test.equal(results.plainChars.warned.length, 1, 'should report such a folder name without a match')
	test.equal(results.onDisk.error, undefined, 'should not throw for a folder that is on disk as it is written')
	test.equal(results.onDisk.warned.length, 1, 'should report a folder that is on disk, without a match')
	test.equal(results.otherCase.error, undefined, 'should not throw for another letter case of a folder with a file')
	test.equal(results.otherCase.warned.length, 1, 'should report it for the genome that has a file under the folder')
	test.deepEqual(
		[results.otherCaseNamed.error, results.otherCaseNamed.warned],
		[undefined, []],
		'should not report an entry that names another letter case of a folder with a file'
	)
	test.equal(results.filtered.error, undefined, 'should not throw when only some of the datasets are loaded')
	test.deepEqual(results.filtered.warned, [], 'should not report an unmatched entry when only some datasets are loaded')
	for (const k of ['skipped', 'notLoaded', 'noKeys'] as const) {
		test.equal(results[k].error, undefined, `${k} dataset: should not throw for an entry without a match`)
		test.deepEqual(results[k].warned, ['!!! ' + unmatched], `${k} dataset: should report the entry`)
	}
	test.end()
})

tape('initGenomesDs() throws for an entry in, or above, a data folder of a dataset', async test => {
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'initPathListSpec-'))
	const tp = path.join(root, 'tp')
	await fs.promises.mkdir(tp)
	const genomeFile = path.join(root, 'genome3.mjs')
	await fs.promises.writeFile(genomeFile, genomeFileText())
	const write = async (name: string, text: string) => {
		await fs.promises.writeFile(path.join(root, name), text)
		return path.relative(process.cwd(), path.join(root, name))
	}
	const ownFile = await write('own.mjs', dsFileText({ label: 'own', extra: `dataDirs: ['own/data'],` }))
	const plainFile = await write('plain.mjs', dsFileText({ label: 'plain' }))
	// the keys of this dataset cannot be read
	const noKeysFile = await write(
		'noKeys3.mjs',
		`export default { dataDirs: ['nokeys/data'], get queries() { throw 'spec: cannot read the keys' } }\n`
	)
	const invalidFile = await write('invalid.mjs', dsFileText({ label: 'invalid', extra: `dataDirs: 'invalid/data',` }))
	const savedTracked = [...trackedDatasets]
	const name = genomeName + '3'
	const config = (whiteListPaths: string[], datasets: any[], dslabelFilter?: string[]) => ({
		...serverconfig,
		tpmasterdir: tp,
		whiteListPaths,
		features: { ...serverconfig.features, skip_checkDependenciesAndVersions: true, dslabelFilter },
		genomes: [{ name, file: path.relative(process.cwd(), genomeFile), datasets }]
	})
	const log = console.log
	const warn = console.warn
	console.log = () => {}
	console.warn = () => {}
	async function run(...args: Parameters<typeof config>) {
		let error
		await initGenomesDs(config(...args)).catch(e => (error = e))
		return error
	}
	// the init status of the dataset that was loaded last under a label, with its error
	const status = (label: string) => {
		const ds = trackedDatasets.filter(ds => !savedTracked.includes(ds) && ds.label == label).pop()
		return `${ds?.init?.status} ${ds?.init?.fatalError}`
	}
	const own = { name: 'own', jsfile: ownFile }
	const plain = { name: 'plain', jsfile: plainFile }
	// datasets whose data folders are in the claims of their files
	const claimsText = (label: string, dir: string) =>
		dsFileText({ label }) + `export const claims = { '${name}/${label}': { dataDirs: ['${dir}'] } }\n`
	const claimed = { name: 'claimed', jsfile: await write('claimed.mjs', claimsText('claimed', 'claimed/data')) }
	const claimedIn = {
		name: 'claimedIn',
		jsfile: await write('claimedIn.mjs', claimsText('claimedIn', 'claimed/data/in'))
	}
	const message = (...pairs: string[]) =>
		`serverconfig.whiteListPaths: ${pairs.join(
			', '
		)}: an entry must not be a data folder of a dataset, or be under or above one`
	const pair = (entry: string, dir: string, dslabel: string) =>
		`"${entry}" and the data folder "${dir}/" of ${name}/${dslabel}`
	let results
	const tpmasterdir = serverconfig.tpmasterdir
	serverconfig.tpmasterdir = tp
	try {
		results = {
			under: await run(['free/', 'own/data/tracks/'], [own, plain]),
			above: await run(['own/'], [own, plain]),
			free: await run(['free/', 'other/data/', '!own/data/'], [own, plain]),
			// a dataset without dataDirs
			plain: await run([dsFolder('plain')], [own, plain]),
			// dataDirs of the serverconfig entry are added to those of the dataset file
			added: await run(['more/own/x/'], [{ ...own, dataDirs: ['more/own'] }]),
			kept: await run(['own/data/x/'], [{ ...own, dataDirs: ['more/own'] }]),
			onlyConfig: await run(['more/plain/'], [{ ...plain, dataDirs: ['more/plain'] }]),
			// a dataset that is not loaded has no data folder
			filtered: await run(['own/data/'], [own, plain], ['plain']),
			// the datasets that are loaded are checked when others are filtered out
			filteredOther: await run(['own/data/'], [own, plain], ['own']),
			// an entry of serverconfig with a dataDirs that is not usable: the dataset does not load, and the
			// folders that can be read count
			entryInvalid: await run(['other/'], [{ ...own, dataDirs: ['../x', 7, 'other'] }]),
			entryInvalidStatus: status('own'),
			entryNotArray: await run(['other/'], [{ ...own, dataDirs: 'other' }]),
			entryNotArrayFree: await run(['free/'], [{ ...own, dataDirs: 'other' }]),
			entryNotArrayStatus: status('own'),
			// loading a dataset again does not add to its dataDirs
			twice: await run(['more/own/x/'], [own]),
			// the dataset of the cases above failed in its init, and its data folders counted
			failedStatus: status('own'),
			skipped: await run(['own/data/'], [{ ...own, skip: true }]),
			// the data folders of a dataset are known when its keys are not
			noKeys: await run(['nokeys/data/x/'], [{ name: 'noKeys', jsfile: noKeysFile }]),
			// a dataset with a dataDirs that is not an array does not load; the folder that can be read counts
			invalid: await run(['invalid/data/'], [{ name: 'invalid', jsfile: invalidFile }, plain]),
			invalidFree: await run(['free/'], [{ name: 'invalid', jsfile: invalidFile, dataDirs: ['more/invalid'] }, plain]),
			invalidStatus: trackedDatasets
				.filter(ds => !savedTracked.includes(ds) && ds.label == 'invalid')
				.map(ds => `${ds.init?.status} ${ds.init?.fatalError}`),
			// the data folders of claims count for a dataset that is not loaded
			claimedLoaded: await run(['claimed/data/'], [claimed, plain]),
			claimedSkipped: await run(['claimed/data/x/'], [{ ...claimed, skip: true }, plain]),
			claimedFiltered: await run(['claimed/'], [claimed, plain], ['plain']),
			claimedOverlap: await run(['claimed/data/in/x/'], [claimed, claimedIn, plain]),
			claimedOverlapStatus: [status('claimed'), status('claimedIn')],
			claimedFree: await run(['free/', 'claimed/other/'], [{ ...claimed, skip: true }, plain])
		}
	} finally {
		console.log = log
		console.warn = warn
		serverconfig.tpmasterdir = tpmasterdir
		delete genomes[name]
		trackedDatasets.splice(0, trackedDatasets.length, ...savedTracked)
		clearGeneratedPaths()
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	test.equal(
		results.under,
		message(pair('own/data/tracks/', 'own/data', 'own')),
		'should throw for an entry under a data folder'
	)
	test.equal(results.above, message(pair('own/', 'own/data', 'own')), 'should throw for an entry above a data folder')
	test.equal(results.free, undefined, 'should not throw for other entries, or for a negated entry')
	test.equal(results.plain, undefined, 'should not throw for an entry in the folder of a dataset without dataDirs')
	test.equal(
		results.added,
		message(pair('more/own/x/', 'more/own', 'own')),
		'should throw for an entry under a data folder of the serverconfig entry'
	)
	test.equal(
		results.kept,
		message(pair('own/data/x/', 'own/data', 'own')),
		'should keep the data folders of the dataset file when the serverconfig entry has some'
	)
	test.equal(
		results.onlyConfig,
		message(pair('more/plain/', 'more/plain', 'plain')),
		'should take the data folders of the serverconfig entry for a dataset file without them'
	)
	test.equal(results.filtered, undefined, 'should not throw for a dataset that is filtered out')
	test.equal(results.skipped, undefined, 'should not throw for a dataset that is skipped')
	test.equal(
		results.noKeys,
		message(pair('nokeys/data/x/', 'nokeys/data', 'noKeys')),
		'should throw for a data folder of a dataset whose keys cannot be read'
	)
	test.equal(
		results.invalid,
		message(pair('invalid/data/', 'invalid/data', 'invalid')),
		'should throw for the folder that can be read from a dataDirs that is not an array'
	)
	test.equal(results.invalidFree, undefined, 'should not throw for other entries then')
	test.equal(
		results.claimedLoaded,
		message(pair('claimed/data/', 'claimed/data', 'claimed')),
		'should throw once for a data folder of the claims of a loaded dataset'
	)
	test.equal(
		results.claimedSkipped,
		message(pair('claimed/data/x/', 'claimed/data', 'claimed')),
		'should throw for an entry under a data folder of the claims of a dataset that is skipped'
	)
	test.equal(
		results.claimedFiltered,
		message(pair('claimed/', 'claimed/data', 'claimed')),
		'should throw for an entry above a data folder of the claims of a dataset that is filtered out'
	)
	test.match(
		results.claimedOverlapStatus.join(' '),
		/^fatalError .*overlap.* fatalError .*overlap/,
		'should not load datasets whose claims overlap'
	)
	test.equal(
		results.claimedOverlap,
		message(
			pair('claimed/data/in/x/', 'claimed/data', 'claimed'),
			pair('claimed/data/in/x/', 'claimed/data/in', 'claimedIn')
		),
		'should throw for the data folders of the claims of such datasets'
	)
	test.equal(results.claimedFree, undefined, 'should not throw for an entry outside of the data folders of claims')
	test.equal(
		results.filteredOther,
		message(pair('own/data/', 'own/data', 'own')),
		'should throw for a loaded dataset when other datasets are filtered out'
	)
	test.equal(
		results.entryInvalid,
		message(pair('other/', 'other', 'own')),
		'should throw for a folder that can be read from a dataDirs of a serverconfig entry that is not usable'
	)
	test.equal(
		results.entryNotArray,
		message(pair('other/', 'other', 'own')),
		'should throw for the folder of a dataDirs of a serverconfig entry that is not an array'
	)
	test.equal(results.entryNotArrayFree, undefined, 'should not throw for other entries then')
	for (const key of ['entryInvalidStatus', 'entryNotArrayStatus']) {
		test.match(
			results[key],
			/^fatalError did not load .*own: dataDirs of its entry in serverconfig must be an array of folders under tpmasterdir/,
			`should not load the dataset: ${key}`
		)
	}
	test.equal(results.twice, undefined, 'should not keep the dataDirs of a serverconfig entry of an earlier load')
	test.match(results.failedStatus, /^fatalError /, 'should have a dataset that failed in its init in these cases')
	test.match(
		String(results.invalidStatus),
		/^fatalError did not load .*invalid: dataDirs must be an array of folders under tpmasterdir/,
		'should not load a dataset with such a dataDirs'
	)
	test.end()
})
