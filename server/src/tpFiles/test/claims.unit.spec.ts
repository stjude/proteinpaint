import tape from 'tape'
import path from 'path'
import {
	readDsClaims,
	getEntryClaims as claimsOfEntry,
	getDataDirsError,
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
			'mm10/A: the claims of its dataset file have no "mm10/A"'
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

	// entries that cannot be loaded are passed over: the loader reports them
	const messages = await read(config([{ name: 'NoFile' }, { jsfile: './dataset/NoName.js' }, null, entry('Loaded')]), {
		Loaded: {}
	})
	test.deepEqual(messages, [], 'should pass over an entry without a name or without a file')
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
	test.equal(messages.length, 6, 'should report each entry')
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
		["hg38/Gone: the claims of ./dataset/Gone.js cannot be read: Cannot find module '/bin/dataset/Gone.js'"],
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
	test.equal(messages.length, 1, 'should report the entry')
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
		['hg38-test/Other: the claims of its dataset file have no "hg38-test/Other"'],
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
