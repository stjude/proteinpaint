import tape from 'tape'
import path from 'path'
import {
	readDsClaims,
	getEntryClaims as claimsOfEntry,
	getDataDirsError,
	getClaimsOverlapError,
	getDsEntryErrors,
	getClaimedDirOverlaps,
	getDsFile,
	clearDsClaims,
	checkClaims
} from '#src/tpFiles/claims.ts'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { clearGeneratedPaths } from '#src/tpFiles/pathList.ts'
import { setDsTpFiles, clearTpFileRegistry, getDsDataDirs, getDeclaringDatasets } from '#src/tpFiles/registry.ts'
import { getUnloadedDatasetOfPath, getAllDataDirs } from '#src/tpFiles/unloadedDatasets.ts'
import { getPathDataset } from '#src/tpFiles/pathDataset.ts'
import { startPathList } from '#src/tpFiles/initPathList.js'

/*
Tests:
	checkClaims(): the folders of dataDirs
	checkClaims(): requiresAuthCred, and properties that are not known
	checkClaims(): the forms of a share
	readDsClaims(): a dataset file without the export
	readDsClaims(): the export of a dataset file, by genome and name
	readDsClaims(): an entry that is skipped or filtered out, and entries of one file
	readDsClaims(): a .cjs file, whose export is a property of what it exports by default
	readDsClaims(): values that change or throw when they are read
	readDsClaims(): an export that cannot be used
	readDsClaims(): a dataset file that cannot be imported
	readDsClaims(): claimsOverride replaces the properties that it has
	readDsClaims(): a claimsOverride that cannot be used
	readDsClaims(): entries with the same genome and name
	readDsClaims(): data folders that overlap
	readDsClaims(): data folders that overlap, for entries with one name or one key
	getDsEntryErrors(): claims that are not usable, and a dataset file that cannot be imported
	getDsEntryErrors(): the names of the entries, and entries with one genome and name
	getClaimedDirOverlaps() finds the list entries that are a data folder of claims, or are under or above one
	a path in data folders that overlap
	readDsClaims(): the dataset files of the test datasets
	getDsFile() finds a dataset file under the working directory or under binpath
	getDataDirsError() names a dataDirs outside of the claims
	the data folders of a registered dataset with claims
	the data folders of a dataset with claims that is not loaded
	the claims are removed when the path list is started
*/

const DIR = 'files/hg38/ppp'

/** a serverconfig with one genome; binpath is where a dataset file that is not in the working directory is */
const config = (datasets: any[], more: any = {}) => ({
	tpmasterdir: '/tp',
	binpath: '/bin',
	genomes: [{ name: 'hg38', datasets }],
	...more
})
const entry = (name: string, more: any = {}) => ({ name, jsfile: `./dataset/${name}.js`, ...more })

/** an import of the files of entry(): modules is by the name of the entry; a file that is not there throws */
function importer(modules: { [name: string]: any }) {
	const imported: string[] = []
	const importFile = async (file: string) => {
		imported.push(file)
		const name = path.basename(file).replace(/\.(js|cjs)$/, '')
		if (!Object.hasOwn(modules, name)) throw new Error(`Cannot find module '${file}'\nimported from here`)
		return modules[name]
	}
	return { importFile, imported }
}

/** the last message of readDsClaims() when the entries cannot be relied on, for a number of reasons */
const notAnswered = (reasons: number) =>
	`requests for files under tpmasterdir are answered with status 500: the dataset entries of serverconfig ` +
	`cannot be relied on, see the ${reasons} message${reasons > 1 ? 's' : ''} above. Correct them and restart the server`

/** runs fn without the messages that it logs */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
	const { warn, log } = console
	console.warn = () => {}
	console.log = () => {}
	try {
		return await fn()
	} finally {
		console.warn = warn
		console.log = log
	}
}

// the serverconfig that was read last
let lastConfig: any

const readWith = (serverconfig: any, importFile?: (file: string) => Promise<any>) => {
	lastConfig = serverconfig
	return quiet(() => readDsClaims(serverconfig, importFile))
}

const read = (serverconfig: any, modules: { [name: string]: any }) =>
	readWith(serverconfig, importer(modules).importFile)

/** the claims of an entry of the serverconfig that was read last; index: among the entries of that name */
function getEntryClaims(genome: string, name: string, index = 0) {
	const entries = lastConfig?.genomes?.find((g: any) => g.name == genome)?.datasets || []
	return claimsOfEntry(entries.filter((e: any) => e?.name == name)[index])
}

/** the error of a value that is not usable as claims, or '' */
function errorOf(value: unknown): string {
	const checked = checkClaims(value)
	return checked.of == 'error' ? checked.error : ''
}

function valueOf(value: unknown) {
	const checked = checkClaims(value)
	if (checked.of == 'error') throw checked.error
	return checked.value
}

const share = (s: any) => ({ dataDirs: [DIR], shares: [s] })

/** a list of two items whose first one is a hole */
function withHole(item: unknown): unknown[] {
	const list = new Array(2)
	list[1] = item
	return list
}

tape('\n', test => {
	test.comment('-***- tpFiles/claims specs -***-')
	test.end()
})

tape('checkClaims(): the folders of dataDirs', test => {
	test.deepEqual(
		valueOf({ dataDirs: [DIR] }),
		{ dataDirs: [DIR], shares: [], requiresAuthCred: false },
		'should accept claims with dataDirs only, without shares and with requiresAuthCred false'
	)
	test.deepEqual(valueOf({ dataDirs: [] }).dataDirs, [], 'should accept an empty dataDirs')
	test.deepEqual(valueOf({ dataDirs: [`${DIR}/`] }).dataDirs, [DIR], 'should accept a folder with a trailing slash')
	test.deepEqual(valueOf({ dataDirs: [`${DIR}//`] }).dataDirs, [DIR], 'should accept a folder with trailing slashes')
	test.deepEqual(
		valueOf({ dataDirs: [DIR, `${DIR}/`, 'files/hg38/other'] }).dataDirs,
		[DIR, 'files/hg38/other'],
		'should keep a folder once'
	)
	const unusable: [string, unknown][] = [
		['dataDirs that starts with a slash', [`/${DIR}`]],
		['dataDirs with a "." folder', [`./${DIR}`]],
		['dataDirs with a ".." folder', ['files/../files/hg38/ppp']],
		['dataDirs with an empty folder name', ['files//hg38']],
		['dataDirs with a backslash', ['files\\hg38']],
		['dataDirs as a string', DIR],
		['an empty folder', ['']],
		['a folder that is not a string', [DIR, 7]],
		['a list of folders with a hole', withHole(DIR)],
		['a list of folders with another property', Object.assign([DIR], { more: 1 })]
	]
	for (const [name, dataDirs] of unusable) {
		test.match(errorOf({ dataDirs }), /dataDirs must be an array of folders/, `should not accept ${name}`)
	}
	test.match(errorOf({}), /dataDirs must be an array/, 'should not accept claims without dataDirs')
	test.match(errorOf({ shares: [] }), /dataDirs must be an array/, 'should not accept shares without dataDirs')
	for (const [name, value] of [
		['a list', [DIR]],
		['a string', DIR],
		['undefined', undefined],
		['null', null],
		['a Map', new Map([['dataDirs', [DIR]]])],
		['an object that inherits its dataDirs', Object.create({ dataDirs: [DIR] })]
	] as [string, unknown][]) {
		test.equal(errorOf(value), 'must be an object', `should not accept ${name} as claims`)
	}
	test.end()
})

tape('checkClaims(): requiresAuthCred, and properties that are not known', test => {
	test.equal(valueOf({ dataDirs: [DIR], requiresAuthCred: true }).requiresAuthCred, true, 'should keep true')
	test.equal(valueOf({ dataDirs: [DIR], requiresAuthCred: false }).requiresAuthCred, false, 'should keep false')
	for (const value of [0, 1, 'true', 'false', null, []]) {
		test.match(
			errorOf({ dataDirs: [DIR], requiresAuthCred: value }),
			/requiresAuthCred must be true or false/,
			`should not accept requiresAuthCred ${JSON.stringify(value)}`
		)
	}
	test.match(
		errorOf({ dataDirs: [DIR], dataDir: [DIR] }),
		/has the property "dataDir"/,
		'should not accept a property that is not known'
	)
	test.match(
		errorOf(JSON.parse(`{ "dataDirs": ["${DIR}"], "__proto__": { "requiresAuthCred": true } }`)),
		/has the property "__proto__"/,
		'should not accept a __proto__ property of parsed JSON'
	)
	test.end()
})

tape('checkClaims(): the forms of a share', test => {
	test.deepEqual(
		valueOf(share({ path: `${DIR}/tracks`, with: ['OOO', 'hg19/OOO'], onlyIfProtected: true })).shares,
		[{ path: `${DIR}/tracks`, with: ['OOO', 'hg19/OOO'], onlyIfProtected: true }],
		'should keep a share of a folder under dataDirs, with names and a genome/name, and its flag'
	)
	test.deepEqual(
		valueOf(share({ path: DIR, with: '*' })).shares,
		[{ path: DIR, with: '*' }],
		'should keep a share of a whole data folder with "*", without a flag'
	)
	test.deepEqual(
		valueOf(share({ path: `${DIR}/`, with: ['OOO'] })).shares,
		[{ path: DIR, with: ['OOO'] }],
		'should accept a share with a trailing slash'
	)
	test.deepEqual(
		valueOf({ dataDirs: [`${DIR}/`], shares: [{ path: `${DIR}/sub`, with: '*' }] }).shares,
		[{ path: `${DIR}/sub`, with: '*' }],
		'should accept a share under a data folder that is written with a trailing slash'
	)
	test.deepEqual(
		valueOf(share({ path: `${DIR}/*`, with: '*' })).shares,
		[{ path: `${DIR}/*`, with: '*' }],
		'should keep a share that is written as a pattern as the path that it is'
	)
	test.deepEqual(valueOf(share({ path: DIR, with: [] })).shares, [{ path: DIR, with: [] }], 'should accept no name')
	const notUnder = /must be a file or folder under a folder of dataDirs/
	for (const [name, sharedPath] of [
		['the share in other letter case', 'files/hg38/PPP'],
		['the share of a folder above the data folder', 'files/hg38'],
		['the share of a folder next to the data folder', 'files/hg38/ppp2'],
		['the share of another folder', 'files/hg38/ooo'],
		['a share with a ".." folder', `${DIR}/../ooo`],
		['a share with a "." folder', `./${DIR}`],
		['a share that starts with a slash', `/${DIR}`],
		['an empty share', '']
	]) {
		test.match(errorOf(share({ path: sharedPath, with: '*' })), notUnder, `should not accept ${name}`)
	}
	test.match(
		errorOf({ dataDirs: [], shares: [{ path: DIR, with: '*' }] }),
		notUnder,
		'should not accept a share without a data folder'
	)
	test.match(
		errorOf(share({ path: 7, with: '*' })),
		/path of a share must be a string/,
		'should not accept a path that is not a string'
	)
	test.match(
		errorOf(share({ with: '*' })),
		/path of a share must be a string/,
		'should not accept a share without a path'
	)
	const withError = /"with" of the share of ".*" must be "\*" or an array of dataset names/
	test.match(errorOf(share({ path: DIR, with: 'OOO' })), withError, 'should not accept "with" as a string')
	test.match(errorOf(share({ path: DIR })), withError, 'should not accept a share without "with"')
	test.match(
		errorOf(share({ path: DIR, with: ['OOO', 7] })),
		withError,
		'should not accept a name that is not a string'
	)
	test.match(errorOf(share({ path: DIR, with: withHole('OOO') })), withError, 'should not accept names with a hole')
	test.match(
		errorOf(share({ path: DIR, with: ['OOO'], onlyIfProtected: 0 })),
		/onlyIfProtected of the share of ".*" must be true or false/,
		'should not accept an onlyIfProtected that is not a boolean'
	)
	test.match(
		errorOf(share({ path: DIR, with: '*', not: true })),
		/a share has the property "not"/,
		'should not accept another property'
	)
	const sharesError = /shares must be an array of objects/
	test.match(
		errorOf({ dataDirs: [DIR], shares: { path: DIR, with: '*' } }),
		sharesError,
		'should not accept shares that are not a list'
	)
	test.match(
		errorOf({ dataDirs: [DIR], shares: withHole({ path: DIR, with: ['OOO'] }) }),
		sharesError,
		'should not accept shares with a hole'
	)
	test.match(
		errorOf({ dataDirs: [DIR], shares: [DIR] }),
		sharesError,
		'should not accept a share that is not an object'
	)
	test.end()
})

tape('readDsClaims(): a dataset file without the export', async test => {
	const called: string[] = []
	const modules = {
		Fn: { default: () => called.push('Fn') },
		Obj: { default: { isMds3: true } },
		Twice: { default: { default: () => called.push('Twice') } },
		Empty: {}
	}
	const messages = await read(config(Object.keys(modules).map(name => entry(name))), modules)
	for (const name of Object.keys(modules)) {
		test.deepEqual(getEntryClaims('hg38', name), { claims: 'none' }, `should give no claims for ${name}`)
	}
	test.deepEqual(messages, [], 'should log nothing')
	test.deepEqual(called, [], 'should not call a function that a dataset file exports')
	test.deepEqual(
		getEntryClaims('hg38', 'NotAnEntry'),
		{ claims: 'none' },
		'should give no claims for a name that is not an entry'
	)
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): the export of a dataset file, by genome and name', async test => {
	const called: string[] = []
	const claims = {
		'hg38/A': { dataDirs: [`${DIR}/`], shares: [{ path: `${DIR}/demo/`, with: '*' }], requiresAuthCred: true },
		'hg19/A': { dataDirs: ['files/hg19/ppp'] }
	}
	const serverconfig = {
		tpmasterdir: '/tp',
		binpath: '/bin',
		genomes: [
			{ name: 'hg38', datasets: [entry('A'), entry('B', { jsfile: './dataset/A.js' })] },
			{ name: 'hg19', datasets: [entry('A')] },
			{ name: 'mm10', datasets: [entry('A')] }
		]
	}
	const messages = await read(serverconfig, { A: { default: () => called.push('A'), claims: Object.freeze(claims) } })
	test.deepEqual(
		getEntryClaims('hg38', 'A'),
		{ claims: 'stated', dataDirs: [DIR], shares: [{ path: `${DIR}/demo`, with: '*' }], requiresAuthCred: true },
		'should give the claims of the key of the genome and name, without trailing slashes'
	)
	test.deepEqual(
		getEntryClaims('hg19', 'A'),
		{ claims: 'stated', dataDirs: ['files/hg19/ppp'], shares: [], requiresAuthCred: false },
		'should give the claims of the same name under another genome'
	)
	test.deepEqual(
		getEntryClaims('hg38', 'B'),
		{ claims: 'invalid', reason: 'the claims of its dataset file have no "hg38/B"' },
		'should not accept an entry whose name is not a key of the export of its file'
	)
	test.equal(getEntryClaims('mm10', 'A').claims, 'invalid', 'should not accept an entry whose genome is not in a key')
	test.deepEqual(
		messages,
		[
			'hg38/B: the claims of its dataset file have no "hg38/B"',
			'mm10/A: the claims of its dataset file have no "mm10/A"',
			notAnswered(2)
		],
		'should report the entries that have no key'
	)
	test.deepEqual(called, [], 'should not call the function that the dataset file exports')

	await read(config([entry('A')]), { A: { claims: { A: { dataDirs: [DIR] }, 'hg38/a': { dataDirs: [DIR] } } } })
	test.equal(
		getEntryClaims('hg38', 'A').claims,
		'invalid',
		'should not read a key without a genome, or in other letter case'
	)
	await read(config([entry('A')]), { A: { claims: Object.create({ 'hg38/A': { dataDirs: [DIR] } }) } })
	test.equal(getEntryClaims('hg38', 'A').claims, 'invalid', 'should not read a key that the export inherits')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): an entry that is skipped or filtered out, and entries of one file', async test => {
	const claims = { 'hg38/Skipped': { dataDirs: ['a/skipped'] }, 'hg38/Filtered': { dataDirs: ['a/filtered'] } }
	const serverconfig = config(
		[entry('Loaded'), entry('Skipped', { skip: true }), entry('Filtered', { jsfile: './dataset/Skipped.js' })],
		{ features: { dslabelFilter: ['Loaded'] } }
	)
	const { importFile, imported } = importer({ Loaded: { default: {} }, Skipped: { default: {}, claims } })
	await readWith(serverconfig, importFile)
	test.deepEqual(getEntryClaims('hg38', 'Skipped').claims, 'stated', 'should read the claims of an entry with skip')
	test.deepEqual(
		getEntryClaims('hg38', 'Filtered'),
		{ claims: 'stated', dataDirs: ['a/filtered'], shares: [], requiresAuthCred: false },
		'should read the claims of an entry that dslabelFilter leaves out'
	)
	test.deepEqual(
		imported,
		['/bin/dataset/Loaded.js', '/bin/dataset/Skipped.js'],
		'should import a file once, from binpath when it is not in the working directory'
	)

	// an entry without a file is passed over: the loader reports it
	const messages = await read(config([{ name: 'NoFile' }, entry('Loaded')]), { Loaded: {} })
	test.deepEqual(messages, [], 'should pass over an entry without a file')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): a .cjs file, whose export is a property of what it exports by default', async test => {
	const claims = {
		'hg38/Fn': { dataDirs: ['a/fn'] },
		'hg38/Obj': { dataDirs: ['a/obj'] },
		'hg38/Twice': { dataDirs: ['a/twice'] }
	}
	const called: string[] = []
	const modules = {
		// module.exports = function, with module.exports.claims
		Fn: { default: Object.assign(() => called.push('Fn'), { claims }) },
		// module.exports = { ..., claims }
		Obj: { default: { isMds3: true, claims } },
		// a file that was built as exports.default and exports.claims
		Twice: { default: { default: () => called.push('Twice'), claims } }
	}
	const cjs = (name: string) => entry(name, { jsfile: `./dataset/${name}.cjs` })
	await read(config(Object.keys(modules).map(cjs)), modules)
	test.deepEqual(getEntryClaims('hg38', 'Fn').claims, 'stated', 'should read a property of an exported function')
	test.deepEqual(
		getEntryClaims('hg38', 'Obj'),
		{ claims: 'stated', dataDirs: ['a/obj'], shares: [], requiresAuthCred: false },
		'should read a property of an exported object'
	)
	test.deepEqual(getEntryClaims('hg38', 'Twice').claims, 'stated', 'should read a property next to a default property')
	test.deepEqual(called, [], 'should not call a function')

	// the same modules as files that are not .cjs: a property of the default export is not the export
	await read(config(Object.keys(modules).map(name => entry(name))), modules)
	test.deepEqual(
		Object.keys(modules).map(name => getEntryClaims('hg38', name).claims),
		['none', 'none', 'none'],
		'should not read a property of the default export of a file that is not .cjs'
	)

	await read(config([cjs('Both')]), {
		Both: {
			claims: { 'hg38/Both': { dataDirs: ['a/named'] } },
			default: { claims: { 'hg38/Both': { dataDirs: ['a/default'] } } }
		}
	})
	const both = getEntryClaims('hg38', 'Both')
	test.deepEqual(both.claims == 'stated' && both.dataDirs, ['a/named'], 'should read the named export first')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): an export that cannot be used', async test => {
	const modules = {
		List: { claims: [{ dataDirs: [DIR] }] },
		Text: { claims: 'hg38/Text' },
		Null: { claims: null },
		NoDirs: { claims: { 'hg38/NoDirs': { shares: [] } } },
		BadShare: { claims: { 'hg38/BadShare': { dataDirs: [DIR], shares: [{ path: 'files/hg38', with: '*' }] } } },
		NotObject: { claims: { 'hg38/NotObject': [DIR] } }
	}
	const messages = await read(config(Object.keys(modules).map(name => entry(name))), modules)
	const reasons = Object.keys(modules).map(name => {
		const claims = getEntryClaims('hg38', name)
		return claims.claims == 'invalid' ? claims.reason : claims.claims
	})
	test.deepEqual(
		reasons,
		[
			'the claims of its dataset file must be an object',
			'the claims of its dataset file must be an object',
			'the claims of its dataset file must be an object',
			'its claims: dataDirs must be an array of folders relative to tpmasterdir, such as ["files/hg38/abc"]',
			'its claims: the path "files/hg38" of a share must be a file or folder under a folder of dataDirs',
			'its claims: must be an object'
		],
		'should give the reason for each entry'
	)
	test.equal(messages.length, 7, 'should report each entry, and that requests for files are not answered')
	test.equal(messages[0], 'hg38/List: the claims of its dataset file must be an object', 'should name the entry')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): a dataset file that cannot be imported', async test => {
	const serverconfig = config([entry('Gone', { skip: true }), entry('Here')])
	const messages = await read(serverconfig, { Here: { claims: { 'hg38/Here': { dataDirs: [DIR] } } } })
	test.deepEqual(
		getEntryClaims('hg38', 'Gone'),
		{ claims: 'unreadable', reason: "Cannot find module '/bin/dataset/Gone.js'" },
		'should keep the first line of the error for the entry'
	)
	test.deepEqual(
		messages,
		[
			"hg38/Gone: the claims of ./dataset/Gone.js cannot be read: Cannot find module '/bin/dataset/Gone.js'",
			notAnswered(1)
		],
		'should report the entry'
	)
	test.equal(getEntryClaims('hg38', 'Here').claims, 'stated', 'should read the claims of the other entries')

	const throwing = {
		get claims() {
			throw 'no claims today'
		}
	}
	await read(config([entry('Getter')]), { Getter: throwing })
	test.deepEqual(
		getEntryClaims('hg38', 'Getter'),
		{ claims: 'invalid', reason: 'the claims of its dataset file cannot be read: no claims today' },
		'should take an export that throws when it is read as claims that cannot be used'
	)

	// what a file throws may not be an error, or may not be usable as a string
	const odd: [string, unknown][] = [
		['an object without a prototype', Object.create(null)],
		[
			'an object whose message throws',
			{
				get message() {
					throw 'no message'
				}
			}
		],
		['undefined', undefined],
		['a number', 7]
	]
	for (const [name, thrown] of odd) {
		const sc = config([entry('Odd', { skip: true }), entry('Here')])
		const importFile = async (file: string) => {
			if (file.endsWith('Odd.js')) throw thrown
			return { claims: { 'hg38/Here': { dataDirs: [DIR] } } }
		}
		await readWith(sc, importFile)
		test.deepEqual(
			[getEntryClaims('hg38', 'Odd').claims, getEntryClaims('hg38', 'Here').claims],
			['unreadable', 'stated'],
			`should not throw for a file that throws ${name}`
		)
	}
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): values that change or throw when they are read', async test => {
	// a property that gives a usable value when it is first read, and another one afterwards
	const changing = (first: unknown, later: unknown) => {
		let reads = 0
		return () => (reads++ ? later : first)
	}
	const dirs = changing([DIR], ['/abs', '../up'])
	const names = changing(['OOO'], 'OOO')
	const flag = changing(true, 'yes')
	const claims = {
		get dataDirs() {
			return dirs()
		},
		get requiresAuthCred() {
			return flag()
		},
		shares: [
			{
				path: DIR,
				get with() {
					return names()
				}
			}
		]
	}
	test.deepEqual(
		checkClaims(claims),
		{
			of: 'value',
			value: { dataDirs: [DIR], shares: [{ path: DIR, with: ['OOO'] }], requiresAuthCred: true }
		},
		'should keep the values that it checked, of properties that are read once'
	)

	// a list whose items or methods give other values than the ones that are checked
	class OtherMap extends Array<string> {
		map<U>(): U[] {
			return ['../up'] as U[]
		}
	}
	test.match(errorOf({ dataDirs: OtherMap.from([DIR]) }), /^$/, 'should accept a list of another class')
	test.deepEqual(valueOf({ dataDirs: OtherMap.from([DIR]) }).dataDirs, [DIR], 'should not use a method of the list')
	const item = changing(DIR, '../up')
	const proxy = new Proxy([DIR], {
		get: (target, key, receiver) => (key === '0' ? item() : Reflect.get(target, key, receiver))
	})
	test.deepEqual(valueOf({ dataDirs: proxy }).dataDirs, [DIR], 'should read an item of a list once')

	const throwing = {
		'hg38/Throws': {
			get dataDirs() {
				throw new Error('no folders today')
			}
		},
		'hg38/Fine': { dataDirs: [DIR] }
	}
	const messages = await read(config([entry('Throws'), entry('Fine', { jsfile: './dataset/Throws.js' })]), {
		Throws: { claims: throwing }
	})
	test.deepEqual(
		getEntryClaims('hg38', 'Throws'),
		{ claims: 'invalid', reason: 'its claims cannot be read: no folders today' },
		'should not accept claims with a property that throws when it is read'
	)
	test.equal(getEntryClaims('hg38', 'Fine').claims, 'stated', 'should read the claims of another entry of that file')
	test.deepEqual(messages.slice(1), [notAnswered(1)], 'should report the entry')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): claimsOverride replaces the properties that it has', async test => {
	const fileClaims = {
		'hg38/A': { dataDirs: [DIR], shares: [{ path: `${DIR}/demo`, with: '*' }], requiresAuthCred: true },
		'hg38/B': { dataDirs: ['files/hg38/b'] },
		'hg38/C': { dataDirs: ['files/hg38/c'], shares: [{ path: 'files/hg38/c/demo', with: '*' }] }
	}
	const modules = { A: { claims: fileClaims }, None: { default: {} } }
	const serverconfig = config(
		[
			entry('A'),
			entry('B', { jsfile: './dataset/A.js' }),
			entry('C', { jsfile: './dataset/A.js' }),
			entry('D', { jsfile: './dataset/A.js' }),
			entry('None'),
			entry('Partial', { jsfile: './dataset/None.js' }),
			entry('Same', { jsfile: './dataset/A.js' })
		],
		{
			claimsOverride: {
				'hg38/A': { dataDirs: [DIR, 'files/hg38/more'] },
				'hg38/B': { requiresAuthCred: true, shares: [{ path: 'files/hg38/b', with: ['A'] }] },
				'hg38/C': { dataDirs: ['files/hg38/moved'] },
				'hg38/D': { dataDirs: ['files/hg38/d'] },
				'hg38/None': { dataDirs: ['files/hg38/none'] },
				'hg38/Partial': { requiresAuthCred: true },
				'hg38/Same': {},
				'hg19/A': { dataDirs: [] }
			}
		}
	)
	const messages = await read(serverconfig, modules)
	test.deepEqual(
		getEntryClaims('hg38', 'A'),
		{
			claims: 'stated',
			dataDirs: [DIR, 'files/hg38/more'],
			shares: [{ path: `${DIR}/demo`, with: '*' }],
			requiresAuthCred: true
		},
		'should replace dataDirs, and keep the shares and the flag of the dataset file'
	)
	test.deepEqual(
		getEntryClaims('hg38', 'B'),
		{
			claims: 'stated',
			dataDirs: ['files/hg38/b'],
			shares: [{ path: 'files/hg38/b', with: ['A'] }],
			requiresAuthCred: true
		},
		'should add shares and the flag, and keep the dataDirs of the dataset file'
	)
	test.deepEqual(
		getEntryClaims('hg38', 'C'),
		{
			claims: 'invalid',
			reason: 'its claims: the path "files/hg38/c/demo" of a share must be a file or folder under a folder of dataDirs'
		},
		'should check the result: a share of the dataset file that is no longer under dataDirs'
	)
	test.deepEqual(
		getEntryClaims('hg38', 'D'),
		{ claims: 'stated', dataDirs: ['files/hg38/d'], shares: [], requiresAuthCred: false },
		'should give claims to an entry whose name is not a key of the export of its file'
	)
	test.deepEqual(
		getEntryClaims('hg38', 'None'),
		{ claims: 'stated', dataDirs: ['files/hg38/none'], shares: [], requiresAuthCred: false },
		'should give claims to an entry whose file has no export'
	)
	test.equal(
		getEntryClaims('hg38', 'Partial').claims,
		'invalid',
		'should not accept claims without dataDirs for such an entry'
	)
	test.equal(
		getEntryClaims('hg38', 'Same').claims,
		'invalid',
		'should not give claims by an empty value to an entry whose name is not a key of the export'
	)
	test.deepEqual(
		messages.filter(m => m.includes('claimsOverride')),
		[
			'serverconfig.claimsOverride: "hg19/A" is not a dataset of serverconfig',
			'hg38/A: dataDirs from serverconfig.claimsOverride',
			'hg38/B: requiresAuthCred, shares from serverconfig.claimsOverride',
			'hg38/D: dataDirs from serverconfig.claimsOverride',
			'hg38/None: dataDirs from serverconfig.claimsOverride'
		],
		'should log each use that gives claims, and a key that is not an entry'
	)
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): a claimsOverride that cannot be used', async test => {
	const modules = { A: { claims: { 'hg38/A': { dataDirs: [DIR] } } }, Gone: undefined as any }
	delete modules.Gone
	for (const [name, claimsOverride] of [
		['a list', [{ dataDirs: [DIR] }]],
		['a string', 'hg38/A'],
		['null', null]
	] as [string, unknown][]) {
		try {
			await read(config([entry('A')], { claimsOverride }), modules)
			test.fail(`should throw for a claimsOverride that is ${name}`)
		} catch (e) {
			test.equal(
				e,
				'serverconfig.claimsOverride must be an object',
				`should throw for a claimsOverride that is ${name}`
			)
		}
	}
	for (const key of ['A', 'hg38/', '/A', 'hg38/A/b', 'hg38//A', '']) {
		try {
			await read(config([entry('A')], { claimsOverride: { [key]: { dataDirs: [DIR] } } }), modules)
			test.fail(`should throw for the key "${key}"`)
		} catch (e) {
			test.match(
				String(e),
				/must be the name of a genome and of a dataset, such as "hg38\/ABC"/,
				`should throw for the key "${key}"`
			)
		}
	}
	for (const [name, value, reason] of [
		['a list', [DIR], 'its value in claimsOverride must be an object'],
		['null', null, 'its value in claimsOverride must be an object'],
		[
			'a value with a property that is not known',
			{ dataDir: [DIR] },
			'its claims: has the property "dataDir", which is not one of dataDirs, shares, requiresAuthCred'
		],
		[
			'a value with a dataDirs that is not usable',
			{ dataDirs: DIR },
			'its claims: dataDirs must be an array of folders relative to tpmasterdir, such as ["files/hg38/abc"]'
		]
	] as [string, unknown, string][]) {
		await read(config([entry('A')], { claimsOverride: { 'hg38/A': value } }), modules)
		test.deepEqual(getEntryClaims('hg38', 'A'), { claims: 'invalid', reason }, `should not accept ${name} for an entry`)
	}
	await read(config([entry('Gone')], { claimsOverride: { 'hg38/Gone': { dataDirs: [DIR] } } }), modules)
	test.equal(
		getEntryClaims('hg38', 'Gone').claims,
		'unreadable',
		'should not give claims to an entry whose dataset file cannot be imported'
	)
	await read(config([entry('List')], { claimsOverride: { 'hg38/List': { dataDirs: [DIR] } } }), {
		List: { claims: [] }
	})
	test.equal(
		getEntryClaims('hg38', 'List').claims,
		'invalid',
		'should not give claims to an entry whose dataset file has an export that is not an object'
	)
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): entries with the same genome and name', async test => {
	const modules = {
		First: { claims: { 'hg38/Same': { dataDirs: ['a/first'] } } },
		Second: { claims: { 'hg38/Same': { dataDirs: ['a/second'] } } }
	}
	const serverconfig = config([
		{ name: 'Same', jsfile: './dataset/First.js' },
		{ name: 'Same', jsfile: './dataset/Second.js' }
	])
	const { importFile, imported } = importer(modules)
	await readWith(serverconfig, importFile)
	test.deepEqual(
		[0, 1].map(i => {
			const claims = getEntryClaims('hg38', 'Same', i)
			return claims.claims == 'stated' && claims.dataDirs
		}),
		[['a/first'], ['a/second']],
		'should keep for each entry the claims of its own file'
	)
	test.deepEqual(imported, ['/bin/dataset/First.js', '/bin/dataset/Second.js'], 'should import the file of each entry')
	test.deepEqual(
		claimsOfEntry({ ...serverconfig.genomes[0].datasets[0] }),
		{ claims: 'none' },
		'should give no claims for a copy of an entry'
	)
	clearDsClaims()
	test.end()
})

/** the reason that an entry of the serverconfig that was read last is not loaded for its data folders, or '' */
function overlapOf(genome: string, name: string, index = 0): string {
	const entries = lastConfig?.genomes?.find((g: any) => g.name == genome)?.datasets || []
	return getClaimsOverlapError(entries.filter((e: any) => e?.name == name)[index])
}

/** a module whose export has the data folders of each key */
const claimsOf = (dirs: { [key: string]: string[] }) => ({
	claims: Object.fromEntries(Object.entries(dirs).map(([key, dataDirs]) => [key, { dataDirs }]))
})

const OVERLAP = 'the data folders of its claims overlap those of another dataset, see the messages of the server'

/** the messages of a read about data folders that overlap, without their start */
const overlapMessages = (messages: string[]) =>
	messages.filter(m => m.includes(' is not loaded: ')).map(m => m.replace(' is not loaded: its data folder ', ': '))

tape('readDsClaims(): data folders that overlap', async test => {
	const modules = {
		A: claimsOf({ 'hg38/A': ['files/one'] }),
		B: claimsOf({ 'hg38/B': ['files/b', 'files/one/'] }),
		Inner: claimsOf({ 'hg38/Inner': ['files/c/inner'] }),
		Outer: claimsOf({ 'hg38/Outer': ['files/c'] }),
		Cased: claimsOf({ 'hg38/Cased': ['files/D'] }),
		Wide: claimsOf({ 'hg38/Wide': ['files/ｄ/x'] }),
		Alone: claimsOf({ 'hg38/Alone': ['files/onely', 'files/on', 'files/e'] }),
		Empty: claimsOf({ 'hg38/Empty': [] }),
		Plain: { default: {} },
		Bad: { claims: { 'hg38/Bad': { dataDirs: 'files/one' } } }
	}
	const names = Object.keys(modules)
	const serverconfig = config([
		...names.map(name => entry(name)),
		// without claims, with the dataDirs of the entry
		{ name: 'ByEntry', jsfile: './dataset/Plain.js', dataDirs: ['files/one'] }
	])
	const messages = await read(serverconfig, modules)
	test.deepEqual(
		overlapMessages(messages),
		[
			'hg38/A: "files/one/" overlaps "files/one/" of hg38/B',
			'hg38/B: "files/one/" overlaps "files/one/" of hg38/A',
			'hg38/Inner: "files/c/inner/" overlaps "files/c/" of hg38/Outer',
			'hg38/Outer: "files/c/" overlaps "files/c/inner/" of hg38/Inner',
			'hg38/Cased: "files/D/" overlaps "files/ｄ/x/" of hg38/Wide',
			'hg38/Wide: "files/ｄ/x/" overlaps "files/D/" of hg38/Cased'
		],
		'should log a message for each entry with a folder that is the same as, in or above a folder of another ' +
			'one, on whole path segments and without regard to letter case or to the compatibility form'
	)
	test.deepEqual(
		names.filter(name => overlapOf('hg38', name)),
		['A', 'B', 'Inner', 'Outer', 'Cased', 'Wide'],
		'should give a reason for each such entry, and for no other'
	)
	test.equal(overlapOf('hg38', 'A'), OVERLAP, 'should give a reason that names no folder and no dataset')
	test.equal(overlapOf('hg38', 'ByEntry'), '', 'should not compare the dataDirs of an entry without claims')
	test.deepEqual(
		['A', 'B', 'Inner'].map(name => {
			const claims = getEntryClaims('hg38', name)
			return claims.claims == 'stated' && claims.dataDirs
		}),
		[['files/one'], ['files/b', 'files/one'], ['files/c/inner']],
		'should keep the claims of such an entry'
	)
	test.equal(getClaimsOverlapError({ ...serverconfig.genomes[0].datasets[0] }), '', 'should give none for a copy')
	test.equal(getClaimsOverlapError(undefined), '', 'should give none for a value that is not an entry')

	// entries with skip, another genome, more than two datasets, and claimsOverride
	const several = {
		tpmasterdir: '/tp',
		binpath: '/bin',
		genomes: [
			{ name: 'hg38', datasets: [entry('A'), entry('Skipped', { skip: true }), entry('Wide'), entry('Moved')] },
			{ name: 'hg19', datasets: [entry('Other')] }
		],
		claimsOverride: { 'hg38/Moved': { dataDirs: ['files/one/moved'] } }
	}
	const severalMessages = await read(several, {
		A: claimsOf({ 'hg38/A': ['files/a', 'files/one'] }),
		Skipped: claimsOf({ 'hg38/Skipped': ['files/a/skipped'] }),
		Wide: claimsOf({ 'hg38/Wide': ['files'] }),
		Moved: claimsOf({ 'hg38/Moved': ['files2/moved'] }),
		Other: claimsOf({ 'hg19/Other': ['files/one/other'] })
	})
	test.deepEqual(
		overlapMessages(severalMessages),
		[
			'hg38/A: "files/a/" overlaps "files/a/skipped/" of hg38/Skipped, ' +
				'and data folders of hg38/Wide, hg38/Moved, hg19/Other',
			'hg38/Skipped: "files/a/skipped/" overlaps "files/a/" of hg38/A, and data folders of hg38/Wide',
			'hg38/Wide: "files/" overlaps "files/a/" of hg38/A, and data folders of hg38/Skipped, hg38/Moved, hg19/Other',
			'hg38/Moved: "files/one/moved/" overlaps "files/one/" of hg38/A, and data folders of hg38/Wide',
			'hg19/Other: "files/one/other/" overlaps "files/one/" of hg38/A, and data folders of hg38/Wide'
		],
		'should compare an entry to one that is skipped, to one of another genome, and to the folders that ' +
			'claimsOverride gives and not to those that it replaced, and name each other dataset'
	)
	test.ok(
		overlapOf('hg38', 'A') && overlapOf('hg38', 'Skipped') && overlapOf('hg19', 'Other'),
		'should give a reason for each of them'
	)

	// read again without the overlap
	await read(config([entry('A')]), { A: claimsOf({ 'hg38/A': ['files/one'] }) })
	test.equal(overlapOf('hg38', 'A'), '', 'should give no reason once the claims are read again')
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): data folders that overlap, for entries with one name or one key', async test => {
	// two entries with one genome and name are not compared with each other
	const sameEntries = () => [
		{ name: 'Same', jsfile: './dataset/First.js', skip: true },
		{ name: 'Same', jsfile: './dataset/Second.js' },
		{ name: 'Same', jsfile: './dataset/Plain.js' },
		entry('Third')
	]
	const messages = await read(config(sameEntries()), {
		First: claimsOf({ 'hg38/Same': ['files/one'] }),
		Second: claimsOf({ 'hg38/Same': ['files/one', 'files/two'] }),
		Plain: { default: {} },
		Third: claimsOf({ 'hg38/Third': ['files/three'] })
	})
	test.deepEqual(
		[0, 1, 2].map(i => overlapOf('hg38', 'Same', i)).concat(overlapOf('hg38', 'Third')),
		['', '', '', ''],
		'should not compare two entries with the same genome and name'
	)
	const threeEntries = 'the dataset "Same" of the genome "hg38" has 3 entries in serverconfig'
	test.deepEqual(messages, [threeEntries, notAnswered(1)], 'should log no data folder for them')

	const otherMessages = await read(config(sameEntries()), {
		First: claimsOf({ 'hg38/Same': ['files/one'] }),
		Second: claimsOf({ 'hg38/Same': ['files/two'] }),
		Plain: { default: {} },
		Third: claimsOf({ 'hg38/Third': ['files/two/three'] })
	})
	test.deepEqual(
		[0, 1, 2].map(i => overlapOf('hg38', 'Same', i)).concat(overlapOf('hg38', 'Third')),
		[OVERLAP, OVERLAP, OVERLAP, OVERLAP],
		'should give a reason for every entry of a name when the folders of one of them overlap those of another ' +
			'dataset, also for one without claims'
	)
	test.deepEqual(
		otherMessages,
		[
			'hg38/Same is not loaded: its data folder "files/two/" overlaps "files/two/three/" of hg38/Third',
			'hg38/Third is not loaded: its data folder "files/two/three/" overlaps "files/two/" of hg38/Same',
			'hg38/Same is not loaded: another entry with its name has such a data folder',
			'hg38/Same is not loaded: another entry with its name has such a data folder',
			threeEntries,
			notAnswered(1)
		],
		'should log the folders of the entry that has them, and a message for each other entry of the name'
	)

	// two datasets whose genome and name give one key: the genome a/b with c, and the genome a with b/c
	const oneKey = {
		tpmasterdir: '/tp',
		binpath: '/bin',
		genomes: [
			{ name: 'a/b', datasets: [{ name: 'c', jsfile: './dataset/K.js' }] },
			{ name: 'a', datasets: [{ name: 'b/c', jsfile: './dataset/K.js' }, entry('Free'), entry('Third')] }
		]
	}
	const keyMessages = await read(oneKey, {
		K: claimsOf({ 'a/b/c': ['files/k'] }),
		Free: claimsOf({ 'a/Free': ['files/free'] }),
		Third: claimsOf({ 'a/Third': ['files/k/third'] })
	})
	test.deepEqual(
		[overlapOf('a/b', 'c'), overlapOf('a', 'b/c'), overlapOf('a', 'Free'), overlapOf('a', 'Third')],
		[OVERLAP, OVERLAP, '', OVERLAP],
		'should compare two datasets with one key as two datasets, and to a third one'
	)
	const abc = 'the dataset "c" of the genome "a/b"'
	const abSlashC = 'the dataset "b/c" of the genome "a"'
	test.deepEqual(
		overlapMessages(keyMessages),
		[
			`${abc}: "files/k/" overlaps "files/k/" of ${abSlashC}, and data folders of a/Third`,
			`${abSlashC}: "files/k/" overlaps "files/k/" of ${abc}, and data folders of a/Third`,
			`a/Third: "files/k/third/" overlaps "files/k/" of ${abc}, and data folders of ${abSlashC}`
		],
		'should log one message for each of them, which tells the two datasets with one key apart and names both ' +
			'for the third one'
	)
	clearDsClaims()
	test.end()
})

tape('getDsEntryErrors(): claims that are not usable, and a dataset file that cannot be imported', async test => {
	clearDsClaims()
	test.deepEqual(getDsEntryErrors(), [], 'should give nothing before the claims are read')

	const fine = { claims: { 'hg38/Fine': { dataDirs: [DIR] } } }
	await read(config([entry('Fine'), entry('Plain'), entry('Empty', { skip: true })]), {
		Fine: fine,
		Plain: { default: {} },
		Empty: { claims: { 'hg38/Empty': { dataDirs: [] } } }
	})
	test.deepEqual(getDsEntryErrors(), [], 'should give nothing for claims that are stated, and for a file without them')

	// each with another entry whose claims are stated
	const share = (s: any) => ({ dataDirs: [DIR], shares: s })
	const unusable: [string, any][] = [
		['dataDirs that starts with a slash', { dataDirs: [`/${DIR}`] }],
		['dataDirs with a "." folder', { dataDirs: [`./${DIR}`] }],
		['dataDirs as a string', { dataDirs: DIR }],
		['claims without dataDirs', {}],
		['dataDirs with an empty folder', { dataDirs: [''] }],
		// eslint-disable-next-line no-sparse-arrays
		['a list of folders with a hole', { dataDirs: [, DIR] }],
		['requiresAuthCred that is not a boolean', { dataDirs: [DIR], requiresAuthCred: 0 }],
		['"with" as a string', share([{ path: DIR, with: 'OOO' }])],
		['shares that are not a list', share({ path: DIR, with: '*' })],
		// eslint-disable-next-line no-sparse-arrays
		['shares with a hole', share([, { path: DIR, with: ['OOO'] }])],
		['onlyIfProtected that is not a boolean', share([{ path: DIR, with: ['OOO'], onlyIfProtected: 0 }])],
		['a property that is not known', { dataDirs: [DIR], other: 1 }],
		['a share outside of the data folders', share([{ path: 'files/hg38', with: '*' }])]
	]
	for (const [name, claims] of unusable) {
		for (const skip of [false, true]) {
			await read(config([entry('Fine'), entry('Bad', { skip })]), {
				Fine: fine,
				Bad: { claims: { 'hg38/Bad': claims } }
			})
			test.equal(getEntryClaims('hg38', 'Bad').claims, 'invalid', `should not use ${name}`)
			test.equal(getDsEntryErrors().length, 1, `should give a reason for ${name}${skip ? ', of a skipped entry' : ''}`)
		}
	}
	test.match(getDsEntryErrors()[0], /^hg38\/Bad: its claims: /, 'should give the message of the entry as the reason')

	await read(config([entry('Fine'), entry('Other')]), { Fine: fine, Other: fine })
	test.deepEqual(
		getDsEntryErrors(),
		['hg38/Other: the claims of its dataset file have no "hg38/Other"'],
		'should give a reason for an entry whose name is not a key of the export of its file'
	)
	await read(config([entry('Fine'), entry('Bad')], { claimsOverride: { 'hg38/Bad': [] } }), { Fine: fine, Bad: {} })
	test.equal(getDsEntryErrors().length, 1, 'should give a reason for a value of claimsOverride that is not usable')

	for (const more of [{}, { skip: true }]) {
		await read(
			config([entry('Fine'), entry('Gone', more)], more.skip ? {} : { features: { dslabelFilter: ['Fine'] } }),
			{
				Fine: fine
			}
		)
		test.deepEqual(
			getDsEntryErrors(),
			["hg38/Gone: the claims of ./dataset/Gone.js cannot be read: Cannot find module '/bin/dataset/Gone.js'"],
			`should give a reason for a dataset file that cannot be imported, of an entry that is ` +
				(more.skip ? 'skipped' : 'filtered out')
		)
	}

	const messages = await read(config([entry('Fine'), entry('Gone'), entry('Bad')]), { Fine: fine, Bad: { claims: 7 } })
	test.equal(getDsEntryErrors().length, 2, 'should give a reason per entry')
	test.deepEqual(
		messages,
		[...getDsEntryErrors(), notAnswered(2)],
		'should log each reason, and then that requests are not answered'
	)
	const errors = getDsEntryErrors()
	errors.length = 0
	test.equal(getDsEntryErrors().length, 2, 'should give a copy of the reasons')
	await quiet(() =>
		readDsClaims(config([entry('Fine')], { claimsOverride: 7 }), importer({ Fine: fine }).importFile).catch(() => {})
	)
	test.deepEqual(
		getDsEntryErrors(),
		['the dataset entries of serverconfig were not read'],
		'should give a reason when the entries were not read to the end'
	)

	await read(config([entry('Fine')]), { Fine: fine })
	test.deepEqual(getDsEntryErrors(), [], 'should give nothing once the claims are read again without such an entry')
	await read(config([entry('Gone')]), {})
	clearDsClaims()
	test.deepEqual(getDsEntryErrors(), [], 'should give nothing once the claims are removed')
	test.end()
})

tape('getDsEntryErrors(): the names of the entries, and entries with one genome and name', async test => {
	const modules = { A: {}, B: {}, a: {} }
	const errorsOf = async (genomes: any[]) => {
		await read({ tpmasterdir: '/tp', binpath: '/bin', genomes }, modules)
		return getDsEntryErrors()
	}
	const genome = (name: any, datasets: any[]) => ({ name, datasets })
	const notOneName = (name: string, g = '"hg38"') =>
		`the dataset ${name} of the genome ${g}: the name of a dataset and of its genome must be one name, without a slash`

	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A'), entry('B', { skip: true })]), genome('hg19', [entry('A')])]),
		[],
		'should give nothing for entries with a name each, also with one name under two genomes'
	)
	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A'), entry('a')])]),
		[],
		'should take names in other letter case as two names'
	)

	const noName = ['a dataset entry of the genome "hg38" has no name']
	for (const [what, item] of [
		['without a name', { jsfile: './dataset/A.js' }],
		['without a name, that is skipped', { jsfile: './dataset/A.js', skip: true }],
		['with an empty name', { name: '', jsfile: './dataset/A.js' }],
		['with a name that is not a string', { name: 7, jsfile: './dataset/A.js' }],
		['that is not an object', null]
	] as [string, any][]) {
		test.deepEqual(
			await errorsOf([genome('hg38', [entry('A'), item])]),
			noName,
			`should give a reason for an entry ${what}`
		)
	}

	for (const name of ['a/b', 'a\u2100b', 'a\uff0fb', '.', '..', 'a\\b', 'a\0b']) {
		for (const skip of [false, true]) {
			test.deepEqual(
				await errorsOf([genome('hg38', [entry('A'), { name, jsfile: './dataset/B.js', skip }])]),
				[notOneName(JSON.stringify(name))],
				`should give a reason for the name ${JSON.stringify(name)}${skip ? ' of a skipped entry' : ''}`
			)
		}
	}
	test.deepEqual(
		await errorsOf([genome('a/b', [entry('A')])]),
		[notOneName('"A"', '"a/b"')],
		'should give a reason for an entry of a genome whose name has a slash'
	)
	for (const datasets of [[], undefined]) {
		test.deepEqual(
			await errorsOf([genome('a/b', datasets as any), genome('hg38', [entry('A')])]),
			['the genome "a/b": the name of a genome must be one name, without a slash'],
			'should give a reason for a genome without a dataset entry whose name has a slash'
		)
	}
	test.deepEqual(
		await errorsOf([genome('hg19', []), genome('hg38', [entry('A')])]),
		[],
		'should give nothing for a genome without a dataset entry'
	)
	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A', { noFile: 1, jsfile: undefined }), { name: 'x/y' }])]),
		[notOneName('"x/y"')],
		'should read the name of an entry without a dataset file'
	)

	const twoEntries = ['the dataset "A" of the genome "hg38" has 2 entries in serverconfig']
	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A'), entry('A')])]),
		twoEntries,
		'should give a reason for two entries with one genome and name'
	)
	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A', { skip: true }), entry('B'), entry('A')])]),
		twoEntries,
		'should give it when one of the two is skipped'
	)
	test.deepEqual(
		await errorsOf([genome('hg38', [entry('A')]), genome('hg38', [entry('A')])]),
		twoEntries,
		'should give it for entries of two genomes with one name'
	)
	test.deepEqual(
		await errorsOf([
			genome('a/b', [{ name: 'c', jsfile: './dataset/A.js' }]),
			genome('a', [{ name: 'b/c', jsfile: './dataset/A.js' }])
		]),
		[notOneName('"c"', '"a/b"'), notOneName('"b/c"', '"a"')],
		'should not take two datasets whose names give one key as one dataset'
	)
	clearDsClaims()
	test.end()
})

tape(
	'getClaimedDirOverlaps() finds the list entries that are a data folder of claims, or are under or above one',
	async test => {
		const serverconfig = config([
			entry('Skipped', { skip: true }),
			entry('Filtered'),
			entry('Loaded'),
			entry('Plain', { dataDirs: ['files/hg38/plain'] }),
			entry('Bad'),
			entry('Empty')
		])
		await read(serverconfig, {
			Skipped: claimsOf({ 'hg38/Skipped': ['files/hg38/skipped', 'other/skipped'] }),
			Filtered: claimsOf({ 'hg38/Filtered': ['files/hg38/Filtered'] }),
			Loaded: claimsOf({ 'hg38/Loaded': ['files/hg38/loaded'] }),
			Plain: { default: {} },
			Bad: { claims: { 'hg38/Bad': { dataDirs: 'files/hg38/bad' } } },
			Empty: claimsOf({ 'hg38/Empty': [] })
		})
		const found = (entries: any[], c = serverconfig) =>
			getClaimedDirOverlaps(entries, c).map(o => `${o.entry} ${o.genome}/${o.dslabel} ${o.dir}`)

		test.deepEqual(
			found(['files/hg38/skipped']),
			['files/hg38/skipped hg38/Skipped files/hg38/skipped'],
			'should find a data folder'
		)
		test.deepEqual(
			found(['files/hg38/skipped/']),
			['files/hg38/skipped/ hg38/Skipped files/hg38/skipped'],
			'also with a trailing slash'
		)
		test.deepEqual(found(['files/hg38/skipped/a/b.txt']).length, 1, 'should find a path under a data folder')
		test.deepEqual(
			found(['files']),
			[
				'files hg38/Skipped files/hg38/skipped',
				'files hg38/Filtered files/hg38/Filtered',
				'files hg38/Loaded files/hg38/loaded'
			],
			'should find a folder above data folders, once per dataset, with its first such folder'
		)
		test.deepEqual(found(['other', 'files/hg38/loaded']).length, 2, 'should find every entry')
		test.deepEqual(found(['FILES/HG38/filtered/x']).length, 1, 'should compare without regard to letter case')
		test.deepEqual(found(['./files//hg38/skipped']).length, 1, 'should compare an entry as a path of the list')
		test.deepEqual(found(['/tp/files/hg38/skipped']).length, 1, 'should find an absolute entry under tpmasterdir')
		test.deepEqual(found(['files/hg38/skip', 'files/hg38/skipped2', 'file']), [], 'should compare whole path segments')
		test.deepEqual(
			found(['files/hg38/plain', 'files/hg38/bad', 'files/hg38/Empty', 'elsewhere']),
			[],
			'should not find a folder of an entry without claims, with claims that are not usable, or with no folder'
		)
		test.deepEqual(found([7, '', undefined]), [], 'should pass over a value that is not an entry')
		const twice = config([entry('Skipped', { skip: true }), entry('Skipped')])
		await read(twice, { Skipped: claimsOf({ 'hg38/Skipped': ['files/hg38/skipped'] }) })
		test.deepEqual(found(['files'], twice).length, 1, 'should give a dataset of two entries once')
		test.deepEqual(found(['files'], {}), [], 'should find nothing without dataset entries')
		clearDsClaims()
		test.deepEqual(found(['files']), [], 'should find nothing once the claims are removed')
		test.end()
	}
)

tape('a path in data folders that overlap', async test => {
	clearTpFileRegistry()
	clearGeneratedPaths()
	// as the datasets of the folder "two": one claims it, and one claims it with a folder of its own
	const serverconfig = config([entry('ZZZ'), entry('YYY'), entry('GGG')])
	await read(serverconfig, {
		ZZZ: claimsOf({ 'hg38/ZZZ': ['files/hg38/zzz', 'files/hg38/two'] }),
		YYY: claimsOf({ 'hg38/YYY': ['files/hg38/two', 'files/hg38/xxx'] }),
		GGG: claimsOf({ 'hg38/GGG': ['files/hg38/ggg'] })
	})
	// neither of the two is loaded, see initGenomesDs()
	const genomes = { hg38: { datasets: {} } }
	const found = (dslabel: string, spelling = 'asWritten') => ({
		by: 'dataDirs',
		genome: 'hg38',
		dslabel,
		loaded: false,
		spelling
	})
	test.ok(overlapOf('hg38', 'ZZZ') && overlapOf('hg38', 'YYY'), 'should give a reason for both datasets')
	test.equal(overlapOf('hg38', 'GGG'), '', 'should give none for the third one')
	test.deepEqual(
		getPathDataset('files/hg38/two/t.dat', serverconfig, genomes),
		{ datasets: 'several', all: [found('ZZZ'), found('YYY')] },
		'should find both datasets for a path in the folder of both'
	)
	test.deepEqual(
		getPathDataset('files/hg38/TWO/t.dat', serverconfig, genomes),
		{ datasets: 'several', all: [found('ZZZ', 'folded'), found('YYY', 'folded')] },
		'should find both in another letter case'
	)
	test.deepEqual(
		getPathDataset('files/hg38/zzz/t.dat', serverconfig, genomes),
		{ datasets: 'one', dataset: found('ZZZ') },
		'should find one dataset, which is not loaded, for a path in a folder of one of them'
	)
	test.deepEqual(
		getPathDataset('files/hg38/xxx/t.dat', serverconfig, genomes),
		{ datasets: 'one', dataset: found('YYY') },
		'should find the other one for a path in its own folder'
	)
	for (const file of ['files/hg38/two/t.dat', 'files/hg38/zzz/t.dat', 'files/hg38/xxx/t.dat']) {
		test.ok(
			getUnloadedDatasetOfPath(file, serverconfig, genomes),
			`should give a dataset that is not loaded for ${file}`
		)
	}
	clearDsClaims()
	test.end()
})

tape('readDsClaims(): the dataset files of the test datasets', async test => {
	const binpath = path.join(import.meta.dirname, '../../..')
	const serverconfig = {
		binpath,
		genomes: [
			{
				name: 'hg38-test',
				datasets: [
					{ name: 'TermdbTest', jsfile: './dataset/termdb.test.ts' },
					{ name: 'ProtectedTest', jsfile: './dataset/protected.test.ts', skip: true },
					{ name: 'ClinVar', jsfile: './dataset/clinvar.hg38.ts' },
					{ name: 'Other', jsfile: './dataset/termdb.test.ts' }
				]
			}
		]
	}
	const messages = await readWith(serverconfig)
	test.deepEqual(
		getEntryClaims('hg38-test', 'TermdbTest'),
		{ claims: 'stated', dataDirs: ['files/hg38/TermdbTest'], shares: [], requiresAuthCred: false },
		'should read the claims of TermdbTest by a dynamic import'
	)
	test.deepEqual(
		getEntryClaims('hg38-test', 'ProtectedTest'),
		{ claims: 'stated', dataDirs: ['files/hg38/ProtectedTest'], shares: [], requiresAuthCred: false },
		'should read the claims of ProtectedTest'
	)
	test.deepEqual(
		getEntryClaims('hg38-test', 'ClinVar'),
		{ claims: 'none' },
		'should give no claims for a file without the export'
	)
	test.deepEqual(
		messages,
		['hg38-test/Other: the claims of its dataset file have no "hg38-test/Other"', notAnswered(1)],
		'should report an entry of termdb.test.ts under another name'
	)
	clearDsClaims()
	test.end()
})

tape('getDsFile() finds a dataset file under the working directory or under binpath', test => {
	const inCwd = path.join(process.cwd(), 'dataset/here.js')
	const seen: string[] = []
	const exists = (file: string) => (seen.push(file), file == inCwd)
	test.equal(
		getDsFile('./dataset/here.js', { binpath: '/bin' }, exists),
		inCwd,
		'should give a file that is under the working directory'
	)
	test.equal(
		getDsFile('./dataset/not-here.js', { binpath: '/bin' }, exists),
		'/bin/dataset/not-here.js',
		'should give the file under binpath otherwise'
	)
	test.deepEqual(
		seen,
		[inCwd, path.join(process.cwd(), 'dataset/not-here.js')],
		'should look for the file under the working directory only'
	)
	test.end()
})

tape('getDataDirsError() names a dataDirs outside of the claims', test => {
	const stated = { claims: 'stated' as const, dataDirs: [DIR], shares: [], requiresAuthCred: false }
	test.equal(
		getDataDirsError({ label: 'A' }, { name: 'A' }, stated),
		'',
		'should give nothing without another dataDirs'
	)
	test.equal(
		getDataDirsError({ label: 'A', dataDirs: [DIR] }, { name: 'A' }, stated),
		'A: dataDirs of its dataset object must be removed, since the dataset has claims',
		'should name the dataDirs of the dataset object, also when it has the same folders'
	)
	test.equal(
		getDataDirsError({ label: 'A' }, { name: 'A', dataDirs: [] }, stated),
		'A: dataDirs of its entry in serverconfig must be removed, since the dataset has claims',
		'should name the dataDirs of the serverconfig entry, also when it is empty'
	)
	test.equal(
		getDataDirsError({ label: 'A', dataDirs: null }, { name: 'A', dataDirs: [DIR] }, stated),
		'A: dataDirs of its dataset object and of its entry in serverconfig must be removed, since the dataset has claims',
		'should name both'
	)
	for (const claims of [{ claims: 'none' as const }, { claims: 'unreadable' as const, reason: 'x' }]) {
		test.equal(
			getDataDirsError({ label: 'A', dataDirs: [DIR] }, { name: 'A', dataDirs: [DIR] }, claims),
			'',
			`should give nothing for a dataset whose claims are ${claims.claims}`
		)
	}
	test.end()
})

tape('the data folders of a registered dataset with claims', test => {
	clearTpFileRegistry()
	clearGeneratedPaths()
	const ds: any = { isMds3: true, label: 'A', genomename: 'hg38', dataDirs: ['files/hg38/object'] }
	ds.cohort = { db: { file: 'files/hg38/elsewhere/db' } }
	setDsTpFiles(ds, walkDsFileKeys(ds), { dataDirs: ['files/hg38/entry'], claimsDataDirs: [DIR] })
	test.deepEqual(getDsDataDirs(ds).dirs, [DIR], 'should have the folders of the claims only')
	test.equal(getDeclaringDatasets(`${DIR}/any.txt`).length, 1, 'should declare a file under a folder of the claims')
	test.equal(getDeclaringDatasets('files/hg38/object/any.txt').length, 0, 'should not declare a file under ds.dataDirs')
	test.equal(
		getDeclaringDatasets('files/hg38/entry/any.txt').length,
		0,
		'should not declare a file under the dataDirs of the entry'
	)
	test.equal(getDeclaringDatasets('files/hg38/elsewhere/db').length, 1, 'should still declare the path of a key')

	const none: any = { isMds3: true, label: 'B', genomename: 'hg38', dataDirs: ['files/hg38/object'] }
	setDsTpFiles(none, walkDsFileKeys(none), { claimsDataDirs: [] })
	test.equal(getDsDataDirs(none).dirs, undefined, 'should have no data folder for claims with an empty dataDirs')

	const without: any = { isMds3: true, label: 'C', genomename: 'hg38', dataDirs: ['files/hg38/c'] }
	setDsTpFiles(without, walkDsFileKeys(without), { dataDirs: ['files/hg38/c-entry'] })
	test.deepEqual(
		getDsDataDirs(without).dirs,
		['files/hg38/c', 'files/hg38/c-entry'],
		'should have the dataDirs of the dataset and of its entry for a dataset without claims'
	)
	clearTpFileRegistry()
	clearGeneratedPaths()
	test.end()
})

tape('the data folders of a dataset with claims that is not loaded', async test => {
	clearTpFileRegistry()
	clearGeneratedPaths()
	const modules = {
		Skipped: { claims: { 'hg38/Skipped': { dataDirs: ['files/hg38/its-data'] } } },
		Borrower: { claims: { 'hg38/Borrower': { dataDirs: [] } } },
		Plain: { default: {} }
	}
	const serverconfig = config([
		entry('Skipped', { skip: true }),
		entry('Borrower', { skip: true }),
		entry('Plain', { skip: true })
	])
	const genomes = { hg38: { datasets: {} } }
	await read(serverconfig, modules)
	test.deepEqual(
		getAllDataDirs(serverconfig, genomes),
		[{ genome: 'hg38', dslabel: 'Skipped', loaded: false, dirs: ['files/hg38/its-data'] }],
		'should list the folders of the claims of an entry that is not loaded, and not an entry whose claims have none'
	)
	test.deepEqual(
		getPathDataset('files/hg38/its-data/a.txt', serverconfig, genomes),
		{
			datasets: 'one',
			dataset: { by: 'dataDirs', genome: 'hg38', dslabel: 'Skipped', loaded: false, spelling: 'asWritten' }
		},
		'should find the dataset by a folder of its claims'
	)
	test.deepEqual(
		getPathDataset('files/hg38/Skipped/a.txt', serverconfig, genomes),
		{ datasets: 'none' },
		'should not find a dataset with claims by a folder that has its name'
	)
	test.deepEqual(
		getPathDataset('files/hg38/Borrower/a.txt', serverconfig, genomes),
		{ datasets: 'none' },
		'should not find a dataset whose claims have no folder by a folder that has its name'
	)
	test.deepEqual(
		getPathDataset('files/hg38/Plain/a.txt', serverconfig, genomes),
		{ datasets: 'one', dataset: { by: 'name', genome: 'hg38', dslabel: 'Plain' } },
		'should find a dataset without claims by a folder that has its name'
	)
	test.equal(
		getUnloadedDatasetOfPath('files/hg38/Its-Data/a.txt', serverconfig, genomes)?.dslabel,
		'Skipped',
		'should give the dataset for a file in a folder of its claims, without regard to letter case'
	)
	test.equal(
		getUnloadedDatasetOfPath('files/hg38/Skipped/a.txt', serverconfig, genomes),
		undefined,
		'should give no dataset for a folder that has the name of a dataset with claims'
	)

	// an entry with claims and with dataDirs of its own, next to an entry of a loaded dataset with its name
	const both = config([
		entry('Loaded', {}),
		entry('Loaded', { skip: true, dataDirs: ['files/hg38/of-entry'] }),
		entry('Skipped', { skip: true, dataDirs: ['files/hg38/of-entry2'] })
	])
	await read(both, {
		Loaded: { claims: { 'hg38/Loaded': { dataDirs: ['files/hg38/of-claims'] } } },
		Skipped: { claims: { 'hg38/Skipped': { dataDirs: ['files/hg38/its-data'] } } }
	})
	test.deepEqual(
		getAllDataDirs(both, { hg38: { datasets: { Loaded: {} } } }),
		[
			{ genome: 'hg38', dslabel: 'Loaded', loaded: false, dirs: ['files/hg38/of-claims'] },
			{ genome: 'hg38', dslabel: 'Skipped', loaded: false, dirs: ['files/hg38/its-data'] }
		],
		'should list the folders of the claims of an entry, and not the dataDirs of the entry, also for a loaded name'
	)
	test.deepEqual(
		getPathDataset('files/hg38/of-claims/a.txt', both, { hg38: { datasets: { Loaded: {} } } }),
		{
			datasets: 'one',
			dataset: { by: 'dataDirs', genome: 'hg38', dslabel: 'Loaded', loaded: false, spelling: 'asWritten' }
		},
		'should find by a folder of its claims a skipped entry that has the name of a loaded dataset'
	)
	test.equal(
		getUnloadedDatasetOfPath('files/hg38/of-entry2/a.txt', both, genomes),
		undefined,
		'should give no dataset for the dataDirs of an entry that has claims'
	)

	// claims that cannot be used: the entry is found as one without claims
	const invalid = config([entry('Skipped', { skip: true, dataDirs: ['files/hg38/of-entry'] })])
	await read(invalid, { Skipped: { claims: [] } })
	test.equal(getEntryClaims('hg38', 'Skipped').claims, 'invalid', 'should not use claims that are a list')
	test.equal(
		getUnloadedDatasetOfPath('files/hg38/of-entry/a.txt', invalid, genomes)?.dslabel,
		'Skipped',
		'should find an entry whose claims cannot be used by the dataDirs of its entry'
	)
	clearDsClaims()
	test.end()
})

tape('the claims are removed when the path list is started', async test => {
	await read(config([entry('A')]), { A: { claims: { 'hg38/A': { dataDirs: [DIR] } } } })
	test.equal(getEntryClaims('hg38', 'A').claims, 'stated', 'should have the claims that were read')
	startPathList({}, { tpmasterdir: '/tp' })
	test.deepEqual(getEntryClaims('hg38', 'A'), { claims: 'none' }, 'should have no claims afterwards')
	clearTpFileRegistry()
	clearGeneratedPaths()
	test.end()
})
