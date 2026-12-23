import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig from '#src/serverconfig.js'
import { trackDsFileKeys, addDsTrackFiles } from '#src/tpFiles/dsFileKeys.ts'
import { startPathList, setDsListEntries } from '#src/tpFiles/initPathList.js'
import { clearGeneratedPaths, setGeneratedPaths, removeGeneratedPaths, getListSource } from '#src/tpFiles/pathList.ts'
import { checkWhiteListPaths } from '#src/tpFiles/listEntries.js'
import { clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { checkTpPath, resolveTpFileRequest, type TpFileLogin, type TpPathCheck } from '#src/tpFiles/fileRequest.ts'
import {
	checkUnclaimedPath,
	isRefusedUnclaimedPath,
	isDeclaredByClosedDataset,
	type UnclaimedRequest
} from '#src/tpFiles/unclaimedPath.ts'

/*
Tests:
	a path in no data folder of claims: the table of the cases
	checkUnclaimedPath(): one request of each kind
	isRefusedUnclaimedPath() and isDeclaredByClosedDataset()

The table has one row per combination of the inputs of a case, see Case. Each row is asked of checkTpPath()
with the registry, the path list and the files of the case, and is compared with expected(), which states
the answer on the inputs alone. A row that differs is listed with its inputs and the line of expected()
that decides it.
*/

const genome = 'g'

const saved = {
	tpmasterdir: serverconfig.tpmasterdir,
	whiteListPaths: serverconfig.whiteListPaths,
	maxTpFileBytes: serverconfig.maxTpFileBytes,
	genomes: serverconfig.genomes
}

type Declaration = 'none' | 'plot' | 'session' | 'sessionSkip' | 'track'

/** How the dataset of the request, R, is: credential says which of these objects it is */
type RState = { credential: 'none' } | { credential: 'has' } | { credential: 'required' }

/** Another dataset, X, that may declare the path: declares says which of these objects it is */
type XState =
	| { declares: 'none' }
	| { declares: 'track' | 'plot'; loaded: boolean; credential: 'none' | 'has' | 'required' }

/** The path on disk of the path of the request */
type Disk = 'same' | 'missing' | 'linkUnclaimed' | 'linkNamedFolder' | 'linkClosed'

/** The host and the datasets of a case */
type State = {
	/** the path list of the host is not checked */
	openHost: boolean
	/** the hand-written entry for the folder of the path, on a host whose path list is checked */
	hand: 'none' | 'allow' | 'negated'
	/** a genome has an entry for the folder of the path */
	genomeEntry: boolean
	r: RState
	rDecl: Declaration
	x: XState
	/** a third loaded dataset that declares the path */
	gDecl: 'none' | 'openTrack' | 'openPlot' | 'closedTrack'
	disk: Disk
}

/** A request of a case */
type Ask = {
	use: 'file' | 'track'
	named: 'none' | 'R'
	by: 'path' | 'nameOk' | 'nameWrong'
}

type Case = State & Ask

/** the path of the request, by what it is on disk */
const pathOf: { [disk in Disk]: string } = {
	same: 'pub/w.json',
	missing: 'pub/none.json',
	linkUnclaimed: 'pub/toFree.json',
	linkNamedFolder: 'pub/toNamed.json',
	linkClosed: 'pub/toClosed.json'
}

const useOfDeclaration: { [d in Declaration]: 'file' | 'track' | undefined } = {
	none: undefined,
	plot: 'file',
	session: 'file',
	sessionSkip: 'file',
	track: 'track'
}

const kindOfDeclaration = { plot: 'matrixPlot', session: 'massSession', sessionSkip: 'massSession' }

/**
 The answer that the rules give, on the inputs of a case: "allow" or "refuse", with the line that decides.
 As the function of the same name of the prototype of the rules gives it for a path of no dataset, with
 the lines of this server that refuse more, each marked "server".
*/
function expected(c: Case): { answer: 'allow' | 'refuse'; by: string } {
	const refuse = (by: string) => ({ answer: 'refuse' as const, by })
	const allow = (by: string) => ({ answer: 'allow' as const, by })
	const hand = { none: undefined, allow: true, negated: false }[c.hand]
	const xDeclares = c.x.declares != 'none' && c.x.loaded
	const xDecl = c.x.declares
	const rOpen = c.r.credential == 'none'
	const xOpen = c.x.declares == 'none' || c.x.credential == 'none'

	// the path list
	const generated = c.genomeEntry || c.rDecl != 'none' || c.gDecl != 'none' || xDeclares
	if (!c.openHost && !(hand ?? generated)) return refuse('the path list')

	// the path on disk
	if (c.disk == 'missing') return refuse('the path on disk: missing')
	if (c.disk == 'linkNamedFolder') return refuse('the path on disk: a folder with the name of a dataset')
	if (c.disk == 'linkClosed') return refuse('the path on disk: a dataset that is not open declares it')

	// not a path that a dataset that is not open declares
	if (c.rDecl != 'none' && !rOpen) return refuse('declared by R, which is not open')
	if (xDeclares && !xOpen) return refuse('declared by X, which is not open')
	// decided 2026-12-22: the rule text and the prototype are to change
	if (c.x.declares != 'none' && !c.x.loaded && !xOpen) return refuse('server: declared by X, not open and not loaded')
	if (c.gDecl == 'closedTrack') return refuse('declared by a third dataset, which is not open')

	if (c.by != 'path') {
		const ok = c.named == 'R' && c.use == 'file' && c.by == 'nameOk' && rOpen && c.rDecl == 'plot'
		return ok ? allow('by name: the plot of R') : refuse('by name')
	}

	// the kinds as which the open datasets send the file
	const kinds = new Set<string>()
	if (rOpen && c.rDecl in kindOfDeclaration) kinds.add(kindOfDeclaration[c.rDecl])
	if (xDeclares && xOpen && xDecl in kindOfDeclaration) kinds.add(kindOfDeclaration[xDecl])
	if (c.gDecl == 'openPlot') kinds.add('matrixPlot')
	if (c.use == 'file' && kinds.size > 1) return refuse('server: declared as more than one kind')
	if (c.use == 'file' && c.named == 'R' && kinds.size == 0) return refuse('server: with a dataset, no kind is known')

	if (c.openHost || hand === true || c.genomeEntry) return allow('listed without a dataset')
	if (rOpen && useOfDeclaration[c.rDecl] == c.use) return allow('a key of R, which is open')
	if (xDeclares && xOpen && useOfDeclaration[xDecl] == c.use) return allow('a key of X, which is open')
	if (c.gDecl == 'openTrack' && c.use == 'track') return allow('a key of a third dataset, which is open')
	if (c.gDecl == 'openPlot' && c.use == 'file') return allow('a key of a third dataset, which is open')
	return refuse('no entry and no key for the use')
}

// true when a dataset that is not open declares the path of the request: such a row is refused, also with
// the session of that dataset
function isClosedDeclared(c: State): boolean {
	if (c.rDecl != 'none' && c.r.credential != 'none') return true
	if (c.x.declares != 'none' && c.x.credential != 'none') return true
	return c.gDecl == 'closedTrack'
}

type Ctx = { tp: string; done: () => void }

/** a data directory with the files and the links of every case */
function makeTp(): Ctx {
	const tp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unclaimedPathSpec-')))
	for (const file of ['pub/w.json', 'elsewhere/t.json', 'nnn/t.json', 'ccc/data/t.json']) {
		fs.mkdirSync(path.dirname(path.join(tp, file)), { recursive: true })
		fs.writeFileSync(path.join(tp, file), '{}')
	}
	fs.symlinkSync('../elsewhere/t.json', path.join(tp, pathOf.linkUnclaimed))
	fs.symlinkSync('../nnn/t.json', path.join(tp, pathOf.linkNamedFolder))
	fs.symlinkSync('../ccc/data/t.json', path.join(tp, pathOf.linkClosed))
	serverconfig.tpmasterdir = tp
	delete serverconfig.maxTpFileBytes
	const done = () => {
		clearTpFileRegistry()
		clearGeneratedPaths()
		serverconfig.whiteListPaths = []
		checkWhiteListPaths(serverconfig)
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete serverconfig[key]
			else serverconfig[key] = value
		}
		fs.rmSync(tp, { recursive: true, force: true })
	}
	return { tp, done }
}

/** a dataset object that declares the path in one way */
function makeDs(label: string, file: string, declaration: Declaration, more: any = {}): any {
	const ds: any = { isMds3: true, label, genomename: genome, cohort: {}, ...more }
	if (declaration == 'plot') ds.cohort.matrixplots = { plots: [{ name: 'm', file }] }
	if (declaration == 'session') ds.cohort.massSessionDirs = [{ dir: path.posix.dirname(file) }]
	if (declaration == 'sessionSkip') ds.cohort.massSessionDirs = [{ dir: path.posix.dirname(file), skipLogin: true }]
	return ds
}

/** the server as a case has it: the genomes, and the login of a request without a session */
function build(c: State): { genomes: any; login: TpFileLogin } {
	const file = pathOf[c.disk]
	// a host whose path list is not checked has no other entry
	serverconfig.whiteListPaths = c.openHost
		? ['ALLOW_ALL_TP_PATHS']
		: c.hand == 'allow'
		? ['pub/']
		: c.hand == 'negated'
		? ['!pub']
		: []
	checkWhiteListPaths(serverconfig)
	// NNN is not loaded and has no claims: a folder with its name holds its files
	serverconfig.genomes = [{ name: genome, datasets: ['RRR', 'XXX', 'GGG', 'CCC', 'NNN'].map(name => ({ name })) }]
	const genomes: any = { [genome]: { datasets: {} } }
	startPathList({}, serverconfig)
	if (c.genomeEntry) setGeneratedPaths(getListSource(genomes[genome], genome), ['pub/'])
	const withCredential = new Set<string>(['CCC'])
	const register = (ds: any, declaration: string, credential: string, loaded = true) => {
		if (credential == 'has') withCredential.add(ds.label)
		if (credential == 'required') ds.requiresAuthCred = true
		setDsListEntries(ds, {}, trackDsFileKeys(ds))
		if (declaration == 'track') addDsTrackFiles(ds, [{ file }])
		if (loaded) genomes[genome].datasets[ds.label] = ds
		// as for a dataset whose init failed, see initGenomesDs.js
		else removeGeneratedPaths(getListSource(ds))
	}
	register(makeDs('RRR', file, c.rDecl), c.rDecl, c.r.credential)
	if (c.x.declares != 'none') register(makeDs('XXX', file, c.x.declares), c.x.declares, c.x.credential, c.x.loaded)
	if (c.gDecl != 'none') {
		const declaration = c.gDecl == 'openPlot' ? 'plot' : 'track'
		register(makeDs('GGG', file, declaration), declaration, c.gDecl == 'closedTrack' ? 'has' : 'none')
	}
	// a loaded dataset with a credential, whose folder has the file of a link
	register(makeDs('CCC', 'ccc/data/s.json', 'session'), 'session', 'has')
	const has = (d: { dslabel: string }) => withCredential.has(d.dslabel)
	const login: TpFileLogin = {
		require: d => (has(d) ? { ok: false, status: 401, error: 'no session' } : { ok: true }),
		has,
		asks: has,
		forbids: () => false
	}
	return { genomes, login }
}

/** the answer of checkTpPath() for a request of a case: "allow", "refuse", or what else it gave */
async function asked(c: Case, genomes: any, login: TpFileLogin): Promise<string> {
	const file = pathOf[c.disk]
	const dataset = { genome, dslabel: 'RRR', ds: genomes[genome].datasets.RRR }
	try {
		let check: TpPathCheck
		if (c.use == 'track') {
			check = { use: 'track', resolved: c.named == 'R' ? { by: 'dsPath', file, dataset } : { by: 'path', file } }
		} else if (c.by != 'path') {
			const name = c.by == 'nameOk' ? 'm' : 'other'
			const q = { by: 'name' as const, genome, dslabel: 'RRR', kind: 'matrixPlot' as const, name }
			check = { use: 'file', resolved: resolveTpFileRequest(q, genomes) }
		} else {
			check = {
				use: 'file',
				resolved: c.named == 'R' ? { by: 'dsPath', file, dataset } : { by: 'path', file, format: 'json' }
			}
		}
		const checked = await checkTpPath(check, genomes, login)
		const isFile = c.use == 'file' && checked.from == 'file' && checked.file == file
		const isTrack = c.use == 'track' && checked.from == 'track' && checked.file == file
		return isFile || isTrack ? 'allow' : `gave ${JSON.stringify(checked)}`
	} catch (e: any) {
		return e?.kind == 'error' && typeof e.status == 'number' && e.status >= 400
			? 'refuse'
			: `threw ${JSON.stringify(e)}`
	}
}

function* product<T extends { [key: string]: readonly any[] }>(lists: T): Generator<{ [K in keyof T]: T[K][number] }> {
	const keys = Object.keys(lists)
	const item: any = {}
	function* at(i: number): Generator<any> {
		if (i == keys.length) return yield { ...item }
		for (const value of lists[keys[i]]) {
			item[keys[i]] = value
			yield* at(i + 1)
		}
	}
	yield* at(0)
}

const rStates: RState[] = [{ credential: 'none' }, { credential: 'has' }, { credential: 'required' }]
const xStates: XState[] = [
	{ declares: 'none' },
	{ declares: 'track', loaded: true, credential: 'none' },
	{ declares: 'plot', loaded: true, credential: 'none' },
	{ declares: 'track', loaded: true, credential: 'has' },
	{ declares: 'plot', loaded: true, credential: 'required' },
	{ declares: 'track', loaded: false, credential: 'none' },
	{ declares: 'plot', loaded: false, credential: 'has' }
]

/** the hosts and datasets of the table: every combination for a path that is not a link, and the paths on
 * disk with fewer of the other inputs */
function* allStates(): Generator<State> {
	const host = { openHost: [false, true], hand: ['none', 'allow', 'negated'], genomeEntry: [false, true] } as const
	yield* product({
		...host,
		r: rStates,
		rDecl: ['none', 'plot', 'session', 'sessionSkip', 'track'],
		x: xStates,
		gDecl: ['none', 'openTrack', 'openPlot', 'closedTrack'],
		disk: ['same']
	} as const)
	yield* product({
		...host,
		r: rStates,
		rDecl: ['none', 'plot', 'track'],
		x: [xStates[0], xStates[1], xStates[3]],
		gDecl: ['none', 'openPlot'],
		disk: ['missing', 'linkUnclaimed', 'linkNamedFolder', 'linkClosed']
	} as const)
}

const asks: Ask[] = [
	{ use: 'track', named: 'none', by: 'path' },
	{ use: 'track', named: 'R', by: 'path' },
	{ use: 'file', named: 'none', by: 'path' },
	{ use: 'file', named: 'R', by: 'path' },
	{ use: 'file', named: 'R', by: 'nameOk' },
	{ use: 'file', named: 'R', by: 'nameWrong' }
]

tape('\n', test => {
	test.comment('-***- tpFiles/unclaimedPath specs -***-')
	test.end()
})

tape('a path in no data folder of claims: the table of the cases', async test => {
	const ctx = makeTp()
	const rows = { all: 0, allow: 0, refuse: 0, closed: 0 }
	const byLine = new Map<string, number>()
	const differing: string[] = []
	try {
		for (const state of allStates()) {
			const { genomes, login } = build(state)
			for (const ask of asks) {
				const c = { ...state, ...ask }
				const { answer, by } = expected(c)
				const got = await asked(c, genomes, login)
				rows.all++
				rows[answer]++
				if (isClosedDeclared(state)) {
					rows.closed++
					// also with the session of every dataset
					const withSession = await asked(c, genomes, { ...login, require: () => ({ ok: true }) })
					if (withSession != 'refuse')
						differing.push(`${withSession} with a session, expected refuse: ${JSON.stringify(c)}`)
				}
				byLine.set(by, (byLine.get(by) || 0) + 1)
				if (got != answer) differing.push(`${got}, expected ${answer} by "${by}": ${JSON.stringify(c)}`)
			}
		}
	} finally {
		ctx.done()
	}
	test.deepEqual(differing.slice(0, 20), [], `should answer each of the ${rows.all} rows as the rules do`)
	test.equal(differing.length, 0, 'should have no row that differs')
	test.ok(rows.allow > 1000 && rows.refuse > 1000, `should have rows of both answers: ${JSON.stringify(rows)}`)
	test.ok(rows.closed > 1000, 'should have rows for a path that a dataset which is not open declares')
	const lines = [
		'the path list',
		'the path on disk: missing',
		'the path on disk: a folder with the name of a dataset',
		'the path on disk: a dataset that is not open declares it',
		'declared by R, which is not open',
		'declared by X, which is not open',
		'server: declared by X, not open and not loaded',
		'declared by a third dataset, which is not open',
		'by name: the plot of R',
		'by name',
		'server: declared as more than one kind',
		'server: with a dataset, no kind is known',
		'listed without a dataset',
		'a key of R, which is open',
		'a key of X, which is open',
		'a key of a third dataset, which is open',
		'no entry and no key for the use'
	]
	for (const line of lines) test.ok(byLine.get(line), `should have rows that are decided by: ${line}`)
	test.end()
})

tape('checkUnclaimedPath(): one request of each kind', test => {
	const ctx = makeTp()
	try {
		const state: State = {
			openHost: false,
			hand: 'none',
			genomeEntry: false,
			r: { credential: 'none' },
			rDecl: 'plot',
			x: { declares: 'track', loaded: true, credential: 'none' },
			gDecl: 'none',
			disk: 'same'
		}
		const { genomes, login } = build(state)
		const dataset = { genome, dslabel: 'RRR', ds: genomes[genome].datasets.RRR }
		const other = { genome, dslabel: 'XXX', ds: genomes[genome].datasets.XXX }
		const check = (request: UnclaimedRequest, file = 'pub/w.json') => checkUnclaimedPath(file, request, login, genomes)
		const file = { answer: 'file', kind: 'matrixPlot' }
		const refused = { answer: 'refused' }
		test.deepEqual(check({ for: 'plot', dataset, kind: 'matrixPlot' }), file, 'should send a plot of the dataset')
		test.deepEqual(check({ for: 'plot', dataset, kind: 'massSession' }), refused, 'should not as another kind')
		test.deepEqual(
			check({ for: 'plot', dataset: other, kind: 'matrixPlot' }),
			refused,
			'should not send a plot for a dataset that does not declare it as one'
		)
		test.deepEqual(check({ for: 'dsFile' }), file, 'should send a path with a dataset as the kind of the declaration')
		test.deepEqual(check({ for: 'file', format: 'json' }), file, 'should send a path alone as that kind')
		test.deepEqual(check({ for: 'file', format: 'text' }), refused, 'should not send it as another format')
		test.deepEqual(check({ for: 'track' }), { answer: 'track' }, 'should allow it as a track file of a dataset')

		// a file that no dataset declares, under a hand-written entry
		build({ ...state, hand: 'allow', rDecl: 'none', x: { declares: 'none' } })
		fs.writeFileSync(path.join(ctx.tp, 'pub/a.png'), '')
		fs.writeFileSync(path.join(ctx.tp, 'pub/a.txt'), '')
		for (const [name, format, answer] of [
			['pub/a.png', 'image', { answer: 'file', kind: 'image' }],
			['pub/a.png', 'text', refused],
			['pub/a.PNG', 'json', refused],
			['pub/a.txt', 'text', { answer: 'file', kind: 'text' }],
			['pub/a.txt', 'json', { answer: 'file', kind: 'json' }],
			['pub/a.txt', 'image', refused]
		] as const) {
			test.deepEqual(
				check({ for: 'file', format }, name),
				answer,
				`should answer for ${name} as ${format}: only a file with the extension of an image is sent as an image`
			)
		}
		test.deepEqual(check({ for: 'dsFile' }, 'pub/a.txt'), refused, 'should not send it with a dataset, without a kind')
		test.deepEqual(check({ for: 'track' }, 'pub/a.txt'), { answer: 'track' }, 'should allow it as a track file')
		test.deepEqual(check({ for: 'file', format: 'text' }, 'other/a.txt'), refused, 'should not send an unlisted file')
		test.deepEqual(
			checkUnclaimedPath('pub/a.txt', { for: 'file', format: 'text' }, login, undefined),
			{ answer: 'file', kind: 'text' },
			'should answer for a hand-written entry without genomes'
		)
	} finally {
		ctx.done()
	}
	test.end()
})

tape('isRefusedUnclaimedPath() and isDeclaredByClosedDataset()', test => {
	const ctx = makeTp()
	try {
		const { genomes, login } = build({
			openHost: true,
			hand: 'allow',
			genomeEntry: true,
			r: { credential: 'required' },
			rDecl: 'plot',
			x: { declares: 'track', loaded: false, credential: 'has' },
			gDecl: 'openPlot',
			disk: 'same'
		})
		// with one dataset that is open and declares it too
		test.equal(isDeclaredByClosedDataset('pub/w.json', login), true, 'should find a path that such datasets declare')
		test.equal(isDeclaredByClosedDataset('PUB/W.JSON', login), true, 'should find it in another letter case')
		test.equal(isDeclaredByClosedDataset('pub/w.json/x', login), true, 'should find a path under a declared one')
		test.equal(isDeclaredByClosedDataset('pub', login), false, 'should not find a path above a declared one')
		test.equal(isDeclaredByClosedDataset('pub/other.json', login), false, 'should not find another path')
		test.equal(isDeclaredByClosedDataset('ccc/data/any/t.json', login), true, 'should find a path in a declared folder')
		const open: TpFileLogin = { ...login, has: () => false, asks: () => false }
		test.equal(
			isDeclaredByClosedDataset('pub/w.json', open),
			true,
			'should find it for a dataset that requires a credential and has none'
		)
		test.equal(isDeclaredByClosedDataset('ccc/data/t.json', open), false, 'should not find it without a credential')
		const asks: TpFileLogin = { ...open, asks: d => d.dslabel == 'CCC' }
		test.equal(isDeclaredByClosedDataset('ccc/data/t.json', asks), true, 'should find it for a login that asks')
		const forbids: TpFileLogin = { ...open, forbids: d => d.dslabel == 'CCC' }
		test.equal(isDeclaredByClosedDataset('ccc/data/t.json', forbids), true, 'and for one that forbids')

		for (const [file, expected] of [
			['pub/w.json', true],
			['ccc/data/t.json', true],
			['nnn/t.json', true],
			['a/NNN/b/t.json', true],
			['nnn', false],
			['rrr/t.json', false],
			['elsewhere/t.json', false]
		] as const) {
			test.equal(isRefusedUnclaimedPath(file, login, genomes), expected, `should give ${expected} for ${file}`)
		}
	} finally {
		ctx.done()
	}
	test.end()
})
