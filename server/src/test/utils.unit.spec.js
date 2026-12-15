import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig, { lockServerconfig } from '../serverconfig.js'
import * as utils from '../utils.js'
import {
	negatedFolder,
	negatedBlockedFolder,
	hasPatternChars,
	allPathsEntry,
	checkWhiteListPaths
} from '../tpFiles/listEntries.js'
import { isListedPath, resetUnlistedPathLog } from '../tpFiles/listedPath.js'
import { setGeneratedPaths, removeGeneratedPaths, getGeneratedPaths } from '../tpFiles/pathList.ts'

/* test sections

stripJsScript
cachedFetch
validateRglst
illegalpath()
illegalpath() whitelist entry matches whole path segments
illegalpath() with the entry for all paths
illegalpath() with the generated path list
illegalpath() logs a path that is not in the list
illegalpath() callers check the path list
readTpFile()
doUpdateAttr
get_fasta
fileurl() argv safety
fileurl() url protocol and host
snpgtCacheFile()
*/

// the fileurl() specs exercise url handling, which only runs when remote files are allowed
const allowRemoteFile = serverconfig.features.ALLOW_remotefilefromurl

// the hand-written entries of the server config, to set back after a test replaced them
const whiteListPaths = serverconfig.whiteListPaths
function restoreWhiteListPaths() {
	if (whiteListPaths === undefined) delete serverconfig.whiteListPaths
	else serverconfig.whiteListPaths = whiteListPaths
}

tape('\n', function (test) {
	test.comment('-***- server/utils specs -***-')
	serverconfig.features.ALLOW_remotefilefromurl = true
	test.end()
})

tape('stripJsScript', test => {
	/*** ALLOWED ***/
	// allow any one-word gene symbol including the word 'on'
	test.equal(utils.stripJsScript('on'), 'on', "should not change the exact 'on' word")
	// allow 'on=', in case it ever matches an actual data value
	test.equal(utils.stripJsScript('on='), 'on=', "should not change the exact 'on' word immediately followed by '='")
	// allow 'on* [a-zA-Z] ='
	test.equal(
		utils.stripJsScript('onco test='),
		'onco test=',
		"should not change the exact 'onco' word when followed by intervening characters before ending with '='"
	)
	// allow 'pon1=' as a gene symbol with additional nomenclature symbols
	test.equal(utils.stripJsScript('pon1='), 'pon1=', "should not change the exact word 'pon1='")
	// allow TONSL as a gene symbol
	test.equal(
		utils.stripJsScript('TONSL\ttonSL-AS1'),
		'TONSL\ttonSL-AS1',
		'should not change words with the gene symbol TONSL'
	)
	// allow a very long on* word up to 41 characters
	const longword = 'onchangeeventonclickselectinputmouseoverx='
	test.equal(
		utils.stripJsScript(`t ${longword}`),
		`t ${longword}`,
		`should allow a very long word that starts with 'on' (tested length=${longword.length - 1})`
	)

	/*** FORBIDDEN ***/
	// remove script tag
	test.equal(utils.stripJsScript('<sCRipt> test()</script>'), ' _> test()</script>', 'should strip script tags')
	// remove on* event handle keywords, regardless of spacing
	test.equal(
		utils.stripJsScript(" onc='harm()' onerror  =  'harm()' "),
		"  _'harm()'  _  'harm()' ",
		'should strip any on* words that could match an event hande keyword'
	)
	// multiline text
	test.equal(
		utils.stripJsScript(`<script 
			onload='harm()'
		>`),
		` _ 
			 _'harm()'
		>`,
		'should script tag and event handle keyword from multiline text'
	)

	test.end()
})

tape('cachedFetch', async test => {
	const fakeResponse = { body: { test: 1 } }
	const use = {
		metaKey: 'info',
		client: {
			get(url, opts) {
				return fakeResponse
			}
		}
	}
	const { body } = await utils.cachedFetch(`http://fake.org/data?random=${Date.now()}` + Date, {}, use)
	const cachedBody = fs.existsSync(body.info.cacheFile) && fs.readFileSync(body.info.cacheFile).toString('utf-8').trim()
	delete body.info
	test.deepEqual(
		body,
		JSON.parse(cachedBody),
		'should create a cache file in the serverconfig.cachedir with the expected content'
	)
	test.end()
})

tape('validateRglst', test => {
	{
		const rglst = [{ chr: 'x', start: 1, stop: 2 }]
		const q = { rglst: JSON.stringify(rglst) }
		utils.validateRglst(q)
		test.deepEqual(q, { rglst }, 'updates q{} in place to parse stringified rglst')
	}

	test.throws(() => utils.validateRglst({ rglst: 11 }), /q\.rglst\[\] not array/, 'throws with rglst=1')

	test.throws(
		() => utils.validateRglst({ rglst: ['aa'] }),
		/element of q\.rglst\[\] not object/,
		'throws with rglst[0] not object'
	)

	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: 11 }] }),
		/q\.rglst\[\]\.chr not string/,
		'throws with rglst[0].chr not string'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: '1' }] }),
		/q\.rglst\[\]\.start not number/,
		'throws with rglst[0].start not number'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: -1 }] }),
		/q\.rglst\[\]\.start\<0/,
		'throws with rglst[0].start<0'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: -1 }] }),
		/q\.rglst\[\]\.stop\<0/,
		'throws with rglst[0].stop<0'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 10, stop: 1 }] }),
		/q\.rglst\[\]\.stop < start/,
		'throws with rglst[0].stop<start'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: 10, width: 'a' }] }),
		/q\.rglst\[\]\.width not number/,
		'throws with rglst[0].width not number'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: 10, width: -1 }] }),
		/q\.rglst\[\]\.width out of bound/,
		'throws with rglst[0].width<0'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: 10, width: 20001 }] }),
		/q\.rglst\[\]\.width out of bound/,
		'throws with rglst[0].width over the limit'
	)
	test.throws(
		() =>
			utils.validateRglst({
				rglst: [
					{ chr: '1', start: 1, stop: 10, width: 20000 },
					{ chr: '1', start: 1, stop: 10, width: 20000 },
					{ chr: '1', start: 1, stop: 10, width: 20000 }
				]
			}),
		/q\.rglst\[\]\.width total out of bound/,
		'throws when the region widths add up to over the limit'
	)
	test.throws(
		() => utils.validateRglst({ rglst: Array.from({ length: 1001 }, () => ({ chr: '1', start: 1, stop: 10 })) }),
		/q\.rglst\[\] too many regions/,
		'throws with too many regions'
	)
	test.doesNotThrow(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 0, stop: 248956422 }] }),
		'accepts a whole chr1 region'
	)
	test.throws(
		() =>
			utils.validateRglst({
				rglst: [
					{ chr: '1', start: 0, stop: 248956422 },
					{ chr: '2', start: 0, stop: 60000000 }
				]
			}),
		/q\.rglst\[\] total length out of bound/,
		'throws when the region lengths add up to over the limit'
	)
	test.throws(
		() => utils.validateRglst({ rglst: Array.from({ length: 2 }, () => ({ chr: '1', start: 0, stop: 248956422 })) }),
		/q\.rglst\[\] total length out of bound/,
		'throws with a repeated whole chromosome region'
	)
	test.doesNotThrow(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: 10, width: 800.5 }] }),
		'accepts a decimal width within the limit'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: '1', start: 1, stop: 10 }, {}] }),
		/q\.rglst\[\]\.chr not string/,
		'throws with 2nd region err'
	)

	const genome = {
		chrlookup: { XX: { len: 10 } }
	}
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: 'yy' }] }, genome),
		/q\.rglst\[\]\.chr invalid chr name/,
		'throws with rglst[0].chr invalid'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: 'xx', start: 99 }] }, genome),
		/q\.rglst\[\]\.start out of bound/,
		'throws with rglst[0].start out of bound'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: 'xx', start: 1, stop: 99 }] }, genome),
		/q\.rglst\[\]\.stop out of bound/,
		'throws with rglst[0].stop out of bound'
	)
	test.throws(
		() => utils.validateRglst({ rglst: [{ chr: 'xx', start: 1, stop: 10 }, { chr: 'yy' }] }, genome),
		/q\.rglst\[\]\.chr invalid chr name/,
		'throws with 2nd region err'
	)
	test.end()
})

tape('illegalpath()', test => {
	// argument must be sub path relative to tp; returns true for bad path
	test.notOk(utils.illegalpath('ab/cd/'), 'ab/cd/ good')
	test.notOk(utils.illegalpath('!ab/cd/'), '!ab/cd/ good')
	test.notOk(utils.illegalpath('<ab/cd/'), '<ab/cd/ good')
	test.notOk(utils.illegalpath('>ab/cd/'), '>ab/cd/ good')
	test.notOk(utils.illegalpath('#ab/cd/'), '#ab/cd/ good')
	test.notOk(utils.illegalpath('*ab/cd'), '*ab/cd good')
	test.notOk(utils.illegalpath('\\ab/cd/'), '\\ab/cd/ good')

	// begin with root
	test.ok(utils.illegalpath('/ab/cd'), '/ab/cd bad')

	// tracing back with ..
	test.ok(utils.illegalpath('../ab/cd'), '../ab/cd bad')
	test.ok(utils.illegalpath('..ab/cd'), '..ab/cd bad')
	test.ok(utils.illegalpath('ab/../../../cd'), 'ab/../../../cd bad')

	// prohibited characters: " ' | & whitespace
	test.ok(utils.illegalpath('"a/b'), '"a/b bad')
	test.ok(utils.illegalpath("'a/b"), "'a/b bad")
	test.ok(utils.illegalpath('|ab/cd'), '|ab/cd bad')
	test.ok(utils.illegalpath('ab&/cd'), 'ab&/cd bad')
	test.ok(utils.illegalpath(' ab/cd'), ' ab/cd bad')

	test.ok(utils.illegalpath('ab\tcd'), 'tab bad')
	test.ok(utils.illegalpath('ab\ncd'), 'newline bad')
	test.ok(utils.illegalpath('ab\0cd'), 'null byte bad')

	// non-string or empty
	test.ok(utils.illegalpath(''), 'empty string bad')
	test.ok(utils.illegalpath(undefined), 'undefined bad')
	test.ok(utils.illegalpath(['ab/../../cd']), 'array bad')
	test.ok(utils.illegalpath({ ab: 1 }), 'object bad')

	// <script>
	test.ok(utils.illegalpath('<script>/cd'), '<script>/cd bad')
	test.ok(utils.illegalpath('ab/<sCripT>/cd'), 'ab/<sCripT>/cd bad')
	test.ok(utils.illegalpath('</script>/cd'), '</script>/cd bad')
	test.notOk(utils.illegalpath('<cript>/cd'), '<cript>/cd good')

	// by default whiteListPaths is missing; since serverconfig{} is modifiable, assign it
	serverconfig.whiteListPaths = [
		'a/b/c', // simple path
		'm/*/n/*', // an entry is a literal path, not a pattern
		// NOTE: entry order is relevant when a negated entry starts with a similar parent path as other entries
		'x/y/a', // will be allowed since it's listed before a negated entry in the same parent path
		'!x/y/**', // begins with ! for reverse match, will not be allowed
		'x/y/b' // will not be allowed since it's listed after a negated entry in the same parent path
	]
	test.notOk(utils.illegalpath('a/b/c/FI', true), 'a/b/c/FI in white list, good')
	test.ok(utils.illegalpath('m/x/n/FI', true), 'm/x/n/FI not allowed by an entry with wildcards, bad')
	test.ok(utils.illegalpath('b/c/FI', true), 'b/c/FI not in white list, bad')
	test.ok(utils.illegalpath('a/b/FI', true), 'a/b/FI not in white list, bad')
	test.ok(utils.illegalpath('x/y/FI', true), 'x/y/FI not allowed by reverse match, bad')
	test.notOk(utils.illegalpath('x/y/a/c', true), 'x/y/a/c allowed since it matched a non-negated pattern, good')
	// for safety, negated patterns are only used to identify illegal paths, not matching a negated pattern does NOT imply that a path is legal
	test.ok(
		utils.illegalpath('x/t/1', true),
		`x/t/1 not allowed since it is not explicitly allowed by a non-negated pattern, bad`
	)
	test.ok(
		utils.illegalpath('x/y/b/c', true),
		'x/y/b/c not allowed since it matched a negated pattern before matching an entry for a non-negated pattern, good'
	)

	// blacklist to protect files with certain extension
	test.ok(utils.illegalpath('a/b/c/FI.bam'), 'a/b/c/FI.bam not allowed by blacklisted extension, bad')

	// since serverconfig is loaded once in the same runtime,
	// must clear whitelistPaths that could affect other unit or integration specs
	restoreWhiteListPaths()

	test.end()
})

tape('illegalpath() whitelist entry matches whole path segments', test => {
	serverconfig.whiteListPaths = ['a/sessions', 'b/dir/', 'c/file.json', 'd/*.txt', '!e/**', 'e/x']
	test.notOk(utils.illegalpath('a/sessions', true), 'should allow the same path as an entry')
	test.notOk(utils.illegalpath('a/sessions/x', true), 'should allow a file under an entry')
	test.notOk(utils.illegalpath('a/sessions/x/y.json', true), 'should allow a nested file under an entry')
	test.ok(utils.illegalpath('a/sessions-other/x', true), 'should not allow a sibling dir with a longer name')
	test.ok(utils.illegalpath('a/sessions.json', true), 'should not allow a sibling file with a longer name')
	test.ok(utils.illegalpath('a/session', true), 'should not allow a shorter name')
	test.notOk(utils.illegalpath('b/dir/x', true), 'should allow a file under an entry with a trailing slash')
	test.ok(utils.illegalpath('b/dir-other/x', true), 'should not allow a sibling of an entry with a trailing slash')
	test.ok(utils.illegalpath('b/dirx', true), 'should not allow a longer name than an entry with a trailing slash')
	test.notOk(utils.illegalpath('c/file.json', true), 'should allow the file of a file entry')
	test.ok(utils.illegalpath('c/file.json.bak', true), 'should not allow a longer name than a file entry')
	// an entry is not a pattern
	test.ok(utils.illegalpath('d/x.txt', true), 'should not allow a path that an entry would match as a pattern')
	test.ok(utils.illegalpath('d/x.tsv', true), 'should not allow another path under the folder of such an entry')
	test.ok(utils.illegalpath('d/sub/x.txt', true), 'should not allow a deeper path under the folder of such an entry')
	for (const [entry, p] of [
		['d/**', 'd/x'],
		['d/*', 'd/x'],
		['d/?.txt', 'd/x.txt'],
		['d/[xy].txt', 'd/x.txt'],
		['d/{x,y}.txt', 'd/x.txt'],
		['d/+(x).txt', 'd/x.txt'],
		['d/x.(txt|tsv)', 'd/x.txt'],
		['**', 'd/x'],
		['*', 'd']
	]) {
		serverconfig.whiteListPaths = [entry]
		test.ok(utils.illegalpath(p, true), `should not allow ${p} by the entry ${entry}`)
	}
	serverconfig.whiteListPaths = ['a/sessions', 'b/dir/', 'c/file.json', 'd/*.txt', '!e/**', 'e/x']
	test.ok(utils.illegalpath('e/x', true), 'should not allow a path that a negated entry matches first')
	test.ok(utils.illegalpath('!e/x', true), 'should not allow a path that starts like a negated entry')

	serverconfig.whiteListPaths = ['']
	test.ok(utils.illegalpath('a/b', true), 'should not allow a path by an empty entry')

	restoreWhiteListPaths()
	test.end()
})

tape('illegalpath() with the entry for all paths', test => {
	const paths = ['allPathsSpec/x', 'allPathsSpec/a/b.txt', 'allPathsSpec//x', 'allPathsSpec/./x', 'allPathsSpec/x/']
	serverconfig.whiteListPaths = []
	for (const p of paths) test.ok(utils.illegalpath(p, true, false), `should not allow ${p} without the entry`)
	// the entry applies as of the check of the list, which runs when the server starts
	serverconfig.whiteListPaths = [allPathsEntry]
	test.ok(utils.illegalpath('allPathsSpec/x', true, false), 'should not allow a path by a list that is not checked')
	const warn = console.warn
	console.warn = () => {}
	try {
		checkWhiteListPaths(serverconfig)
	} finally {
		console.warn = warn
	}
	try {
		for (const p of paths) test.notOk(utils.illegalpath(p, true, false), `should allow ${p} with the entry alone`)
		test.ok(utils.illegalpath('allPathsSpec/../x', true, false), 'should still apply the other path rules')
		test.ok(utils.illegalpath('/allPathsSpec/x', true, false), 'should still not allow an absolute path')
		test.ok(utils.illegalpath('', true, false), 'should still not allow an empty path')
		for (const entries of [
			[allPathsEntry, 'allPathsSpec/other'],
			[allPathsEntry, '!allPathsSpec/other']
		]) {
			test.throws(
				() => checkWhiteListPaths({ whiteListPaths: entries }),
				/must be the only entry/,
				`should throw for ${JSON.stringify(entries)}`
			)
			test.ok(utils.illegalpath('allPathsSpec/x', true, false), 'should not allow a path after such a list')
		}
		for (const entries of [[allPathsEntry.toLowerCase()], ['!' + allPathsEntry]]) {
			serverconfig.whiteListPaths = entries
			checkWhiteListPaths({ whiteListPaths: entries })
			test.ok(utils.illegalpath('allPathsSpec/x', true, false), `should not allow a path by ${JSON.stringify(entries)}`)
		}
	} finally {
		// so that the specs that follow in this process check the list
		checkWhiteListPaths({ whiteListPaths: [] })
		restoreWhiteListPaths()
	}
	test.end()
})

tape('illegalpath() with the generated path list', test => {
	const source = 'utils.unit.spec'
	// the entries of other sources, such as of a spec that ran before in the same process, are not changed
	const paths = ['g/file.gz', 'g/dir/x', 'g/dir/sub/y.json', 'g/dirx', 'g/file.gz.tbi', 'h/x']
	const notListed = paths.filter(p => !isListedPath(p))
	test.deepEqual(notListed, paths, 'should not have the test paths in the list at the start')

	// no entry
	test.ok(utils.illegalpath('g/file.gz', true, false), 'should not allow a path when the list has no entry for it')
	test.notOk(utils.illegalpath('g/file.gz', false, false), 'should allow the path when the list is not checked')
	serverconfig.whiteListPaths = []
	test.ok(utils.illegalpath('g/file.gz', true, false), 'should not allow a path with an empty whiteListPaths[]')
	restoreWhiteListPaths()

	// generated entries: a file and a folder
	setGeneratedPaths(source, ['g/file.gz', 'g/dir/'])
	test.ok(getGeneratedPaths().includes('g/dir/'), 'should have the entries in the generated list')
	test.notOk(utils.illegalpath('g/file.gz', true, false), 'should allow the file of a file entry')
	test.ok(utils.illegalpath('g/file.gz.tbi', true, false), 'should not allow a longer name than a file entry')
	test.ok(utils.illegalpath('g/file.gz/x', true, false), 'should not allow a path under a file entry')
	test.ok(utils.illegalpath('g/file', true, false), 'should not allow a shorter name than a file entry')
	test.notOk(utils.illegalpath('g/dir/x', true, false), 'should allow a file under a folder entry')
	test.notOk(utils.illegalpath('g/dir/sub/y.json', true, false), 'should allow a nested file under a folder entry')
	test.ok(utils.illegalpath('g/dirx', true, false), 'should not allow a longer name than a folder entry')
	test.ok(utils.illegalpath('g/dir', true, false), 'should not allow the folder of a folder entry as a file')
	test.ok(utils.illegalpath('g', true, false), 'should not allow the parent of an entry')
	test.ok(utils.illegalpath('h/x', true, false), 'should not allow a path that no entry has')

	// the other rules still apply to a listed path
	test.ok(utils.illegalpath('g/dir/../../x', true, false), 'should not allow ".." under a folder entry')
	test.ok(utils.illegalpath('/g/file.gz', true, false), 'should not allow an absolute path')
	test.ok(utils.illegalpath('g/dir/a b', true, false), 'should not allow whitespace under a folder entry')
	test.ok(utils.illegalpath(['g/file.gz'], true, false), 'should not allow an array')
	test.ok(utils.illegalpath('g/file.gz', true, true), 'should apply the extension blacklist to a listed path')

	// combined with the hand-written entries
	serverconfig.whiteListPaths = ['h']
	test.notOk(utils.illegalpath('h/x', true, false), 'should allow a path of a hand-written entry')
	test.notOk(utils.illegalpath('g/file.gz', true, false), 'should allow a path of a generated entry as well')
	test.ok(utils.illegalpath('i/x', true, false), 'should not allow a path that is in neither')
	serverconfig.whiteListPaths = ['']
	test.notOk(utils.illegalpath('g/file.gz', true, false), 'should skip an empty hand-written entry')
	serverconfig.whiteListPaths = ['g/dir/sub', '!g/dir/**', 'h']
	test.ok(utils.illegalpath('g/dir/x', true, false), 'should not allow a generated path that a negated entry rejects')
	test.notOk(
		utils.illegalpath('g/dir/sub/y.json', true, false),
		'should allow a path that an entry before the negated entry allows'
	)
	test.notOk(utils.illegalpath('g/file.gz', true, false), 'should allow a generated path that no negated entry rejects')
	test.notOk(utils.illegalpath('h/x', true, false), 'should allow a hand-written path after a negated entry')
	restoreWhiteListPaths()

	// a path is matched as it is written
	serverconfig.whiteListPaths = ['h', 'k']
	for (const p of [
		'g/dir//x',
		'g/dir/./x',
		'g/dir/.',
		'g/dir/',
		'./g/file.gz',
		'g//file.gz',
		'h//x',
		'h/./x',
		'h/',
		'k//x'
	])
		test.ok(utils.illegalpath(p, true, false), `should not allow ${p}, with an empty or "." segment`)
	test.notOk(
		utils.illegalpath('g/dir/.x', true, false),
		'should allow a name that starts with a dot under a folder entry'
	)
	test.notOk(
		utils.illegalpath('g/dir//x', false, false),
		'should not apply the segment rule when the list is not checked'
	)

	// a negated entry, for each way that a path under its folder may be written
	for (const whiteListPaths of [['!g/dir/**'], ['!g/dir/**', 'g'], ['!g/dir/**', 'g/'], ['!g/dir/sub/**', 'g']]) {
		serverconfig.whiteListPaths = whiteListPaths
		for (const p of [
			'g/dir/sub/y.json',
			'g/dir/sub/./y.json',
			'g/dir/sub//y.json',
			'g/dir/./sub/y.json',
			'g/dir//sub/y.json',
			'g//dir/sub/y.json',
			'g/./dir/sub/y.json',
			'g/dir/sub/.y',
			'g/dir/sub/.z/y'
		])
			test.ok(utils.illegalpath(p, true, false), `should not allow ${p} with ${JSON.stringify(whiteListPaths)}`)
		test.notOk(utils.illegalpath('g/file.gz', true, false), 'should allow a path that is not under the negated folder')
	}

	// the forms of a negated entry that name a folder
	for (const negated of ['!g/dir', '!g/dir/', '!g/dir/**']) {
		serverconfig.whiteListPaths = [negated]
		for (const p of ['g/dir/x', 'g/dir/sub/y.json', 'g/dir/sub/.z/y'])
			test.ok(utils.illegalpath(p, true, false), `should not allow ${p} with ${negated}`)
		test.notOk(utils.illegalpath('g/file.gz', true, false), `should allow a path outside the folder with ${negated}`)
	}
	test.deepEqual(
		['!a/b', '!a/b/', '!a/b/**', '!a/(b)/**', '!a/[x]/', '!a/{x,y}', '!!a/**', '!a+b@c'].map(p => negatedFolder(p)),
		['a/b', 'a/b', 'a/b', 'a/(b)', 'a/[x]', 'a/{x,y}', '!a', 'a+b@c'],
		'negatedFolder() should return the folder of a negated entry, as it is written'
	)
	for (const p of [
		'!',
		'!/',
		'!/a/**',
		'!a/*',
		'!a/*.txt',
		'!**',
		'!a/**/',
		'!a/***',
		'!a/b//',
		'!a//b/**',
		'!./a/**',
		'!a/./b',
		'!a/../b',
		'!a/\\(v2\\)/**',
		'!a/b?',
		'!a/b ',
		'! a/b',
		'a/b',
		undefined
	])
		test.equal(negatedFolder(p), undefined, `negatedFolder() should return no folder for ${JSON.stringify(p)}`)

	// a folder name with glob characters, in a negated entry
	setGeneratedPaths(source, ['g/file.gz', 'g/(v2)/', 'g/v2/', 'g/[x]/'])
	serverconfig.whiteListPaths = ['!g/(v2)/**', '!g/[x]']
	test.ok(utils.illegalpath('g/(v2)/f', true, false), 'should not allow a path under a negated folder with parentheses')
	test.ok(utils.illegalpath('g/[x]/f', true, false), 'should not allow a path under a negated folder with brackets')
	test.notOk(
		utils.illegalpath('g/v2/f', true, false),
		'should allow another folder, which the name would match as a glob'
	)
	test.notOk(utils.illegalpath('g/file.gz', true, false), 'should allow a path outside of the negated folders')

	// a negated entry that does not name a folder allows no path under the folders that it starts with
	test.deepEqual(
		['!a/b/**', '!a/b/*.txt', '!a/b//c', '!a/b/**/', '!a/b/c d', '!a/\\(b\\)/**', '!a/*', '!a/./b'].map(p =>
			negatedBlockedFolder(p)
		),
		['a/b', 'a/b', 'a/b', 'a/b', 'a/b', 'a', 'a', 'a'],
		'negatedBlockedFolder() should return the folders that an entry starts with'
	)
	for (const p of ['!', '!/', '!/a/**', '!*', '!*.txt', '!**/x', '!./a/**', '!../a', '! a/b', 'a/b', undefined])
		test.equal(negatedBlockedFolder(p), undefined, `negatedBlockedFolder() should return no folder for ${p}`)
	setGeneratedPaths(source, ['g/file.gz', 'g/dir/', 'g/other/'])
	for (const negated of ['!g/dir/*.json', '!g/dir/**/', '!g/dir//x', '!g/dir/a b']) {
		serverconfig.whiteListPaths = [negated]
		test.ok(utils.illegalpath('g/dir/x', true, false), `should not allow a path under g/dir with ${negated}`)
		test.ok(utils.illegalpath('g/dir/a.json', true, false), `should not allow another path under g/dir with ${negated}`)
		test.notOk(utils.illegalpath('g/other/x', true, false), `should allow a path under another folder with ${negated}`)
	}
	// an entry after the negated one does not allow a path under the folder, and a folder is not a name prefix
	serverconfig.whiteListPaths = ['!g/dir/*.json', 'g', '!h/b', 'h']
	test.ok(utils.illegalpath('g/dir/x', true, false), 'should not allow a path of a later entry under the folder')
	test.notOk(utils.illegalpath('g/dirs/x', true, false), 'should allow a path of a folder with a longer name')
	test.ok(utils.illegalpath('h/b/x', true, false), 'should not allow a path under a negated folder')
	test.notOk(utils.illegalpath('h/b.gz', true, false), 'should allow a file that starts with the folder name')
	test.notOk(utils.illegalpath('h/bc/x', true, false), 'should allow a path of a folder that starts with the name')
	// the folder of a negated entry is compared without regard to letter case, unicode form and ignorable
	// code points: the spellings that a file system may take as the same name
	for (const s of ['h/B/x', 'H/b/x', 'G/Dir/x'])
		test.ok(utils.illegalpath(s, true, false), `should not allow ${s}, another letter case of a negated folder`)
	serverconfig.whiteListPaths = ['!h/\u00e9', 'h']
	test.ok(utils.illegalpath('h/e\u0301/x', true, false), 'should not allow another unicode form of a negated folder')
	for (const [folder, spelling] of [
		['secret', '\u017fecret'],
		['secret', 'SECRET'],
		['class', 'cla\u00df'],
		['class', 'CLA\u1e9e'],
		['files', '\ufb01les'],
		['\u03b1\u03c3', '\u0391\u03a3'],
		['\u03b1\u03c3', '\u03b1\u03c2'],
		['\u03bc', '\u00b5'],
		['k', '\u212a']
	]) {
		serverconfig.whiteListPaths = [`!h/${folder}`, 'h']
		test.ok(utils.illegalpath(`h/${spelling}/x`, true, false), `should not allow h/${spelling}/x with !h/${folder}`)
		serverconfig.whiteListPaths = [`!h/${spelling}`, 'h']
		test.ok(utils.illegalpath(`h/${folder}/x`, true, false), `should not allow h/${folder}/x with !h/${spelling}`)
	}
	serverconfig.whiteListPaths = ['!h/secret', 'h']
	test.notOk(utils.illegalpath('h/secrets/x', true, false), 'should allow a folder with a longer name')
	// a code point that is not visible is in no path
	for (const c of ['\u200b', '\u200c', '\u200d', '\u200e', '\u202e', '\u2060', '\ufeff']) {
		const hex = c.codePointAt(0).toString(16)
		test.ok(utils.illegalpath(`h/sec${c}ret/x`, true, false), `should not allow a path with u+${hex}`)
		test.ok(utils.illegalpath(`g/other/x${c}`, true, false), `should not allow a generated path with u+${hex}`)
	}
	test.deepEqual(
		['a/b', 'a/(v2)', 'a/run+1', 'a@b', 'a/x(1)', 'a/\u00e9', 'a/b!'].map(hasPatternChars),
		[false, false, false, false, false, false, false],
		'hasPatternChars() should be false for a folder name that is not written as a pattern'
	)
	test.deepEqual(
		['a/{b,c}', 'a/[bc]', '!a', 'a/+(b)', 'a/@(b)', 'a/!(b)', 'a/b|c', 'a/b\u200b', 'a/b\u0001'].map(hasPatternChars),
		[true, true, true, true, true, true, true, true, true],
		'hasPatternChars() should be true for a folder that is written as a pattern, or has a character that is not visible'
	)
	// without a folder that it starts with: the server does not start with such an entry, see the serverconfig spec
	for (const negated of ['!*.json', '!./g/dir/**', '!/g/dir', '!']) {
		serverconfig.whiteListPaths = ['h', negated]
		test.notOk(utils.illegalpath('h/x', true, false), `should allow a path of an entry before ${negated}`)
		test.ok(utils.illegalpath('g/file.gz', true, false), `should not allow a generated path after ${negated}`)
	}
	setGeneratedPaths(source, ['g/file.gz', 'g/dir/'])

	// a folder name with parentheses, in an entry that is not negated
	serverconfig.whiteListPaths = ['h/(v2)/', 'h/x(1)']
	test.notOk(utils.illegalpath('h/(v2)/x', true, false), 'should allow a path under a folder entry with parentheses')
	test.notOk(utils.illegalpath('h/x(1)/y', true, false), 'should allow a path under another such folder entry')
	test.ok(utils.illegalpath('h/v2/x', true, false), 'should not allow another folder by that entry')
	restoreWhiteListPaths()

	// length
	setGeneratedPaths(source, ['g/file.gz', 'g/dir/'])
	test.notOk(
		utils.illegalpath('g/dir/' + ('a'.repeat(99) + '/').repeat(40) + 'x', true, false),
		'should allow a long path under a folder entry'
	)
	test.ok(
		utils.illegalpath('g/dir/' + ('a'.repeat(99) + '/').repeat(41) + 'x', true, false),
		'should not allow a path over the length limit'
	)
	test.ok(utils.illegalpath('g/' + 'a'.repeat(4096), false, false), 'should apply the length limit without the list')
	test.notOk(utils.illegalpath('g/dir/' + 'a'.repeat(255), true, false), 'should allow a segment of 255 characters')
	test.ok(utils.illegalpath('g/dir/' + 'a'.repeat(256), true, false), 'should not allow a longer segment')

	// entries that stand for all of tpmasterdir are not kept
	setGeneratedPaths(source, ['/', '', undefined, 'g/dir/'])
	test.deepEqual(getGeneratedPaths(source), ['g/dir/'], 'should not keep an entry that is empty or "/"')
	test.ok(utils.illegalpath('h/x', true, false), 'should not allow a path by an unusable entry')

	removeGeneratedPaths(source)
	test.ok(utils.illegalpath('g/dir/x', true, false), 'should not allow a path after its entries are removed')
	test.end()
})

tape('illegalpath() logs a path that is not in the list', test => {
	// the lines that a call logs; console.log is set back before an assertion, since tape prints with it
	const log = console.log
	function logged(call) {
		const lines = []
		console.log = line => lines.push(line)
		try {
			call()
		} finally {
			console.log = log
		}
		return lines
	}
	const prefix = 'file path is not in the path list: '
	const now = Date.now
	// the log has a limit per time window, which may hold paths of the specs that ran before in this process
	resetUnlistedPathLog()
	try {
		const long = 'logSpec/' + 'a'.repeat(3000)
		test.deepEqual(
			logged(() => {
				utils.illegalpath(long, true, false)
				utils.illegalpath(long + 'b', true, false)
			}),
			[prefix + long.slice(0, 300)],
			'should log the start of a long path, one time for paths with the same start'
		)
		test.deepEqual(
			logged(() => utils.illegalpath('logSpec/\u0085x\u00e9', true, false)),
			[prefix + 'logSpec/\\u{85}x\\u{e9}'],
			'should log the code of a character that is not printable ASCII'
		)
		test.deepEqual(
			logged(() => utils.illegalpath('logSpec/../x', true, false)),
			[],
			'should not log a path that another rule rejects'
		)
		// 2 paths are logged above
		const lines = logged(() => {
			for (let i = 0; i < 1100; i++) utils.illegalpath('logSpec/n' + i, true, false)
		})
		test.equal(lines.length, 499, 'should log up to the limit of 500 paths, and one more line')
		test.match(String(lines.at(-1)), /no more are logged/, 'should log that the limit is reached')
		test.deepEqual(
			logged(() => utils.illegalpath('logSpec/afterLimit', true, false)),
			[],
			'should not log a path after the limit'
		)
		const later = now() + 61 * 60 * 1000
		Date.now = () => later
		test.deepEqual(
			logged(() => utils.illegalpath('logSpec/afterLimit', true, false)),
			[prefix + 'logSpec/afterLimit'],
			'should log again after the time window'
		)
	} finally {
		Date.now = now
		// so that a path that a later spec is missing in the list is logged
		resetUnlistedPathLog()
	}
	test.end()
})

tape('illegalpath() callers check the path list', async test => {
	const source = 'utils.unit.spec'
	const listed = 'g/tracks/x.gz'
	const notListed = 'g/other/x.gz'
	setGeneratedPaths(source, ['g/tracks/'])
	try {
		test.equal(utils.fileurl({ query: { file: listed } })[0], null, 'fileurl() should allow a listed file')
		test.equal(
			utils.fileurl({ query: { file: notListed } })[0],
			'illegal file path',
			'fileurl() should not allow a file that is not listed'
		)
		test.doesNotThrow(() => utils.checkTrackFile(listed), 'checkTrackFile() should allow a listed file')
		test.throws(
			() => utils.checkTrackFile(notListed),
			/illegal file path/,
			'checkTrackFile() should not allow a file that is not listed'
		)
		test.doesNotThrow(() => utils.checkTrackFile(''), 'checkTrackFile() should allow an empty value')
		try {
			await utils.readTpFile(notListed, { checkBlackList: false })
			test.fail('readTpFile() should not read a file that is not listed')
		} catch (e) {
			test.equal(e, 'illegal file path', 'readTpFile() should not read a file that is not listed')
		}
		test.notOk(utils.illegalPathSegment('x.gz'), 'illegalPathSegment() should not check the list')
	} finally {
		removeGeneratedPaths(source)
	}
	test.end()
})

tape('readTpFile()', async test => {
	// real files and symlinks: root/tp is tpmasterdir, root/outside is not under it
	const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'readTpFile-'))
	const tp = path.join(root, 'tp')
	const tpmasterdir = serverconfig.tpmasterdir
	const maxTpFileBytes = serverconfig.maxTpFileBytes
	const rejects = async (promise, expected, msg) => {
		try {
			await promise
			test.fail(msg)
		} catch (e) {
			test.equal(e, expected, msg)
			test.notOk(String(e).includes(root), 'the error should not have the full path')
		}
	}
	try {
		await fs.promises.mkdir(path.join(tp, 'a/sessions'), { recursive: true })
		await fs.promises.mkdir(path.join(tp, 'a/sessions-other'))
		await fs.promises.mkdir(path.join(root, 'outside/dir'), { recursive: true })
		await fs.promises.writeFile(path.join(tp, 'a/sessions/x.txt'), 'inside')
		await fs.promises.writeFile(path.join(tp, 'a/sessions-other/x.txt'), 'other')
		await fs.promises.writeFile(path.join(tp, 'a/x.bam'), 'bam')
		await fs.promises.writeFile(path.join(tp, 'a/x.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
		await fs.promises.writeFile(path.join(root, 'outside/x.txt'), 'outside')
		await fs.promises.writeFile(path.join(root, 'outside/dir/x.txt'), 'outside')
		await fs.promises.symlink(path.join(tp, 'a/sessions/x.txt'), path.join(tp, 'a/linkInside.txt'))
		await fs.promises.symlink(path.join(tp, 'a/sessions'), path.join(tp, 'a/dirLinkInside'))
		await fs.promises.symlink(path.join(root, 'outside/x.txt'), path.join(tp, 'a/linkOutside.txt'))
		await fs.promises.symlink(path.join(root, 'outside/dir'), path.join(tp, 'a/dirLinkOutside'))
		await fs.promises.symlink(tp, path.join(root, 'tpLink'))
		// a sibling of tp whose name starts with the name of tp
		await fs.promises.mkdir(path.join(root, 'tp2'))
		await fs.promises.writeFile(path.join(root, 'tp2/x.txt'), 'outside')
		await fs.promises.symlink(path.join(root, 'tp2/x.txt'), path.join(tp, 'a/linkSibling.txt'))

		serverconfig.tpmasterdir = tp
		delete serverconfig.maxTpFileBytes
		await rejects(utils.readTpFile('a/sessions/x.txt'), 'illegal file path', 'should reject a file that is not listed')
		// the files of this test are in the path list, except where the hand-written entries are tested
		setGeneratedPaths('readTpFile.spec', ['a/'])
		test.equal(await utils.readTpFile('a/sessions/x.txt'), 'inside', 'should read a file inside tp as text')
		const buf = await utils.readTpFile('a/x.png', { encoding: null })
		test.ok(Buffer.isBuffer(buf) && buf.length == 4 && buf[0] == 0x89, 'should read a file as a Buffer')
		test.equal(await utils.readTpFile('a/linkInside.txt'), 'inside', 'should read a symlink to a file inside tp')
		test.equal(
			await utils.readTpFile('a/dirLinkInside/x.txt'),
			'inside',
			'should read a file under a symlink to a dir inside tp'
		)
		{
			// a negated entry also applies to the path that a link resolves to
			const whiteListPaths = serverconfig.whiteListPaths
			serverconfig.whiteListPaths = ['!a/sessions']
			try {
				await rejects(
					utils.readTpFile('a/linkInside.txt'),
					'illegal file path',
					'should reject a symlink to a file under a negated folder'
				)
				await rejects(
					utils.readTpFile('a/dirLinkInside/x.txt'),
					'illegal file path',
					'should reject a file under a symlink to a negated folder'
				)
				test.equal(await utils.readTpFile('a/x.bam', { checkBlackList: false }), 'bam', 'should read another file')
				serverconfig.whiteListPaths = ['a/sessions', '!a/sessions']
				test.equal(
					await utils.readTpFile('a/linkInside.txt'),
					'inside',
					'should read a symlink to a file that an entry before the negated one allows'
				)
			} finally {
				serverconfig.whiteListPaths = whiteListPaths
			}
		}
		await rejects(
			utils.readTpFile('a/linkOutside.txt'),
			'file is not under tpmasterdir',
			'should reject a symlink to a file outside tp'
		)
		await rejects(
			utils.readTpFile('a/dirLinkOutside/x.txt'),
			'file is not under tpmasterdir',
			'should reject a file under a symlink to a dir outside tp'
		)
		await rejects(
			utils.readTpFile('a/linkSibling.txt'),
			'file is not under tpmasterdir',
			'should reject a symlink to a file in a sibling dir whose name starts with the name of tp'
		)
		await rejects(utils.readTpFile('a/sessions'), 'cannot read file', 'should reject a directory')
		await rejects(utils.readTpFile('a/dirLinkInside'), 'cannot read file', 'should reject a symlink to a directory')
		await rejects(utils.readTpFile('a/missing.txt'), 'cannot read file', 'should reject a missing file')
		for (const f of [
			'../outside/x.txt',
			'a/../../outside/x.txt',
			path.join(root, 'outside/x.txt'),
			'',
			undefined,
			['a']
		])
			await rejects(utils.readTpFile(f), 'illegal file path', `should reject path=${JSON.stringify(f)}`)

		// size cap
		await rejects(
			utils.readTpFile('a/sessions/x.txt', { maxBytes: 5 }),
			'file is too large',
			'should reject a file over opts.maxBytes'
		)
		test.equal(
			await utils.readTpFile('a/sessions/x.txt', { maxBytes: 6 }),
			'inside',
			'should read a file of opts.maxBytes'
		)
		serverconfig.maxTpFileBytes = 5
		await rejects(
			utils.readTpFile('a/sessions/x.txt'),
			'file is too large',
			'should reject a file over serverconfig.maxTpFileBytes'
		)
		await rejects(
			utils.readTpFile('a/linkInside.txt'),
			'file is too large',
			'should apply the size cap to the target of a symlink'
		)
		serverconfig.maxTpFileBytes = 6
		test.equal(
			await utils.readTpFile('a/sessions/x.txt'),
			'inside',
			'should read a file of serverconfig.maxTpFileBytes'
		)
		delete serverconfig.maxTpFileBytes
		test.ok(utils.defaultMaxTpFileBytes > 6, 'should have a default size cap')

		// extension blacklist and whitelist options
		await rejects(utils.readTpFile('a/x.bam'), 'illegal file path', 'should reject a blacklisted extension by default')
		test.equal(
			await utils.readTpFile('a/x.bam', { checkBlackList: false }),
			'bam',
			'should skip the extension blacklist by option'
		)
		removeGeneratedPaths('readTpFile.spec')
		serverconfig.whiteListPaths = ['a/sessions']
		test.equal(await utils.readTpFile('a/sessions/x.txt'), 'inside', 'should read a file under a whitelist entry')
		await rejects(
			utils.readTpFile('a/sessions-other/x.txt'),
			'illegal file path',
			'should reject a file in a sibling dir with a longer name than a whitelist entry'
		)
		await rejects(
			utils.readTpFile('a/linkInside.txt'),
			'illegal file path',
			'should reject a file that is not in the whitelist'
		)
		test.equal(
			await utils.readTpFile('a/sessions-other/x.txt', { checkWhiteList: false }),
			'other',
			'should skip the whitelist by option'
		)
		restoreWhiteListPaths()
		setGeneratedPaths('readTpFile.spec', ['a/'])

		// tpmasterdir is a symlink
		serverconfig.tpmasterdir = path.join(root, 'tpLink')
		test.equal(await utils.readTpFile('a/sessions/x.txt'), 'inside', 'should read a file when tpmasterdir is a symlink')
		test.equal(
			await utils.readTpFile('a/linkInside.txt'),
			'inside',
			'should read a symlink to a file inside tp when tpmasterdir is a symlink'
		)
		await rejects(
			utils.readTpFile('a/linkOutside.txt'),
			'file is not under tpmasterdir',
			'should reject a symlink to a file outside tp when tpmasterdir is a symlink'
		)

		// the target of the tpmasterdir symlink changes
		await fs.promises.mkdir(path.join(root, 'tpNew/a/sessions'), { recursive: true })
		await fs.promises.writeFile(path.join(root, 'tpNew/a/sessions/x.txt'), 'new')
		await fs.promises.rm(path.join(root, 'tpLink'))
		await fs.promises.symlink(path.join(root, 'tpNew'), path.join(root, 'tpLink'))
		test.equal(
			await utils.readTpFile('a/sessions/x.txt'),
			'new',
			'should read from the current target of a tpmasterdir symlink'
		)

		// a file that is larger than one read
		const large = Buffer.alloc(2 ** 20 * 2 + 5, 'a')
		await fs.promises.writeFile(path.join(tp, 'a/large.txt'), large)
		serverconfig.tpmasterdir = tp
		test.ok(
			large.equals(await utils.readTpFile('a/large.txt', { encoding: null })),
			'should read a file that is larger than one read'
		)
		test.equal(
			(await utils.readTpFile('a/large.txt', { maxBytes: large.length })).length,
			large.length,
			'should read a file of opts.maxBytes that is larger than one read'
		)
		await rejects(
			utils.readTpFile('a/large.txt', { maxBytes: large.length - 1 }),
			'file is too large',
			'should reject a file over opts.maxBytes that is larger than one read'
		)
		await fs.promises.writeFile(path.join(tp, 'a/empty.txt'), '')
		test.equal(await utils.readTpFile('a/empty.txt'), '', 'should read an empty file')
	} finally {
		removeGeneratedPaths('readTpFile.spec')
		restoreWhiteListPaths()
		serverconfig.tpmasterdir = tpmasterdir
		if (maxTpFileBytes === undefined) delete serverconfig.maxTpFileBytes
		else serverconfig.maxTpFileBytes = maxTpFileBytes
		await fs.promises.rm(root, { recursive: true, force: true })
	}
	test.end()
})

tape('illegalPathSegment()', test => {
	test.notOk(utils.illegalPathSegment('abc'), 'abc good')
	test.notOk(utils.illegalPathSegment('a.b_at_c.org'), 'a.b_at_c.org good')
	test.notOk(utils.illegalPathSegment('localhost:3000'), 'localhost:3000 good')
	test.notOk(utils.illegalPathSegment('FI.bam'), 'FI.bam good, file extension is not checked')

	test.ok(utils.illegalPathSegment('.'), '. bad')
	test.ok(utils.illegalPathSegment('..'), '.. bad')
	test.ok(utils.illegalPathSegment('ab/cd'), 'ab/cd bad')
	test.ok(utils.illegalPathSegment('ab\\cd'), 'ab\\cd bad')
	test.ok(utils.illegalPathSegment('/ab'), '/ab bad')
	test.ok(utils.illegalPathSegment(''), 'empty string bad')
	test.ok(utils.illegalPathSegment(undefined), 'undefined bad')
	test.ok(utils.illegalPathSegment(['ab']), 'array bad')
	test.end()
})

tape('doUpdateAttr', test => {
	{
		const obj = { key1: 'value1' }
		utils.doUpdateAttr(obj, [['key1', 'xxx']])
		test.equal(obj.key1, 'xxx', 'key1 updated to "xxx"')
		utils.doUpdateAttr(obj, [['key1', 1]])
		test.equal(obj.key1, 1, 'key1 updated to 1')
		utils.doUpdateAttr(obj, [['key1', 0]])
		test.equal(obj.key1, 0, 'key1 updated to 0')
		utils.doUpdateAttr(obj, [['key1', undefined]]) // deletion
		test.equal(obj.key1, undefined, 'key1 is set to undefined')
	}
	{
		// compound obj and multi line update instruction with array
		const obj = {
			key1: { key2: { key3: 'value1' } },
			key4: [{ key5: 'value5' }, { key6: 'value6' }]
		}
		utils.doUpdateAttr(obj, [
			['key1', 'key2', 'key3', 'xxx'],
			['key4', 1, 'key6', 'zzz']
		])
		test.equal(obj.key1.key2.key3, 'xxx', 'key1.key2.key3 updated to "xxx"')
		test.equal(obj.key4[1].key6, 'zzz', 'key4[1].key6 updated to "zzz"')
		utils.doUpdateAttr(obj, [['key1', 'key2', 'xxx']]) // truncation
		test.equal(obj.key1.key2, 'xxx', 'key1.key2 updated to "xxx" replacing {key3:value}')
	}
	{
		// an object value is copied, so that what dataset code adds to it is not in the serverconfig updateAttr
		const updateAttr = [['cohort', 'db', { file: '/path/to/db' }]]
		const sc = { features: {}, genomes: [{ datasets: [{ name: 'ds', updateAttr }] }] }
		const ds = { cohort: { db: { file: 'files/db' } } }
		utils.doUpdateAttr(ds, updateAttr)
		test.deepEqual(ds.cohort.db, { file: '/path/to/db' }, 'should set the object value')
		test.notEqual(ds.cohort.db, updateAttr[0][2], 'should not share the object value with updates[]')
		// a non-plain object, like the db connection that dataset init adds
		ds.cohort.db.connection = new Map()
		test.equal(updateAttr[0][2].connection, undefined, 'should not add the connection to updates[]')
		test.doesNotThrow(() => lockServerconfig(sc), 'should lock a serverconfig whose updateAttr object value was used')
	}

	test.end()
})

tape('get_fasta', async test => {
	const g = { genomefile: 'NA', chrlookup: { CHR1: { name: 'chr1', len: 1000 } } }
	test.equal(await utils.get_fasta(g, 'chr1:2-4'), '>chr1:2-4\nNNN', 'should return sequence for a valid coord')
	test.equal(await utils.get_fasta(g, 'CHR1:2-4'), '>chr1:2-4\nNNN', 'should use the canonical chr name')
	for (const coord of [
		'-cr/etc/passwd',
		'--fai-idx=/tmp/x',
		'chrX:1-2',
		'chr1',
		'chr1:-5-10',
		'chr1:5--10',
		'chr1:5-2000',
		'chr1:10-5',
		'chr1:1-2 -o/tmp/x',
		undefined
	]) {
		try {
			await utils.get_fasta(g, coord)
			test.fail(`should reject coord=${coord}`)
		} catch (e) {
			test.equal(e, 'invalid coordinate', `should reject coord=${coord}`)
		}
	}
	test.end()
})

tape('fileurl() argv safety', test => {
	test.deepEqual(
		utils.fileurl({ query: { url: '-o/tmp/x://abcde' } }),
		['url must not start with "-"'],
		'should reject url starting with "-"'
	)
	test.deepEqual(
		utils.fileurl({ query: { url: ['-o/tmp/x', 'https://a.org/b.bam'] } }),
		['url must be a string'],
		'should reject url from a repeated query parameter'
	)
	test.equal(
		utils.fileurl({ query: { url: 'https://a.org/b.bam' } })[1],
		'https://a.org/b.bam',
		'should accept a normal url'
	)
	test.end()
})

tape('fileurl() url protocol and host', test => {
	for (const url of ['/etc/passwd.bb', 'x/y.hic', 'file:///etc/x.bb', 'data://text/plain,abcde'])
		test.equal(utils.fileurl({ query: { url } }).length, 1, `should reject url=${url}`)
	for (const url of [
		'http://localhost/x.bb',
		'http://a.localhost/x.bb',
		'http://localhost./x.bb', // a trailing dot resolves the same as localhost
		'http://a.localhost./x.bb',
		'http://127.0.0.1./x.bb',
		'http://127.0.0.1:3000/x.bb',
		'http://2130706433/x.bb', // decimal form of 127.0.0.1
		'http://0x7f.1/x.bb',
		'http://169.254.169.254/latest/meta-data',
		'http://10.1.2.3/x.bb',
		'http://172.16.0.1/x.bb',
		'http://192.168.1.1/x.bb',
		'http://0.0.0.0/x.bb',
		'http://[::1]/x.bb',
		'http://[::ffff:127.0.0.1]/x.bb',
		'http://[fe80::1]/x.bb',
		'http://[fd00::1]/x.bb',
		// other ranges that are not globally reachable
		'http://192.0.0.1/x.bb',
		'http://192.0.2.1/x.bb',
		'http://198.18.0.1/x.bb',
		'http://198.19.255.255/x.bb',
		'http://198.51.100.1/x.bb',
		'http://203.0.113.5/x.bb',
		'http://224.0.0.1/x.bb',
		'http://255.255.255.255/x.bb',
		'http://[64:ff9b::7f00:1]/x.bb', // translates to 127.0.0.1
		'http://[2002:7f00:1::]/x.bb', // 6to4 of 127.0.0.1
		'http://[2001:db8::1]/x.bb',
		'http://[fec0::1]/x.bb',
		'http://[ff02::1]/x.bb'
	])
		test.deepEqual(utils.fileurl({ query: { url } }), ['url host is not allowed'], `should reject url=${url}`)
	for (const url of [
		'https://a.org/b.bb',
		'ftp://ftp.a.org/b.bb',
		'http://8.8.8.8/b.hic',
		'http://172.32.0.1/b.bb',
		'http://198.20.0.1/b.bb', // just outside the benchmarking range 198.18.0.0/15
		'http://[2606:4700::1111]/b.bb'
	])
		test.equal(utils.fileurl({ query: { url } })[1], url, `should accept url=${url}`)

	// another url parser may read a backslash as part of the user info, and the text after @ as the host
	for (const url of [
		'http://a.org\\@127.0.0.1/x.bb',
		'http://a.org\\x.bb',
		'http://a.org/x\t.bb',
		'http://a.org/x\n.bb'
	])
		test.deepEqual(
			utils.fileurl({ query: { url } }),
			['url must not contain a backslash, whitespace, or control character'],
			`should reject url=${JSON.stringify(url)}`
		)

	serverconfig.urlHosts = ['a.org', '.b.org', '127.0.0.1']
	for (const url of ['https://a.org/x.bb', 'https://a.org./x.bb', 'https://c.b.org/x.bb', 'http://127.0.0.1:3000/x.bb'])
		test.equal(utils.fileurl({ query: { url } })[1], url, `should accept url=${url} listed in serverconfig.urlHosts`)
	for (const url of [
		'https://c.a.org/x.bb',
		'https://b.org/x.bb',
		'https://xb.org/x.bb',
		'http://localhost/x.bb',
		'http://localhost./x.bb'
	])
		test.deepEqual(
			utils.fileurl({ query: { url } }),
			['url host is not allowed'],
			`should reject url=${url} not listed in serverconfig.urlHosts`
		)
	test.deepEqual(
		utils.fileurl({ query: { url: 'http://a.org\\@10.0.0.1/x.bb' } }),
		['url must not contain a backslash, whitespace, or control character'],
		'should reject a url with a backslash even if its WHATWG host a.org is listed in serverconfig.urlHosts'
	)
	delete serverconfig.urlHosts
	test.end()
})

tape('snpgtCacheFile()', test => {
	const ds = { genomename: 'hg38', label: 'SJLife' }
	const cacheid = 'hg38_SJLife_1760000000000_1234'
	test.equal(
		utils.snpgtCacheFile(cacheid, ds),
		`${serverconfig.cachedir}/snpgt/${cacheid}`,
		'should return the file path directly under the snpgt cache subdir'
	)
	test.equal(
		utils.snpgtCacheFile('hg38_test_a_b_c_1_2', { genomename: 'hg38-test', label: 'a.b-c' }),
		`${serverconfig.cachedir}/snpgt/hg38_test_a_b_c_1_2`,
		'should accept a cacheid with . and - in the genome and dslabel replaced with _'
	)
	for (const [id, _ds] of [
		['hg19_SJLife_1760000000000_1234', ds],
		['hg38_Other_1760000000000_1234', ds],
		['hg38_SJLife_x_1760000000000_1234', ds],
		['hg38_SJLife_1760000000000', ds],
		['hg38_SJLife_1760000000000_1234_5', ds],
		['hg38_SJLife', ds],
		[cacheid, { genomename: 'hg38', label: 'SJLife_x' }],
		[cacheid, { genomename: 'hg38', label: 'SJ' }],
		[cacheid, {}],
		[cacheid, undefined]
	]) {
		test.throws(
			() => utils.snpgtCacheFile(id, _ds),
			/invalid cacheid|does not support/,
			`should reject cacheid=${id} for ds=${JSON.stringify(_ds)}`
		)
	}
	for (const cacheid of [
		'../../etc/passwd',
		'a/b',
		'..',
		'.',
		'/etc/passwd',
		'a\\b',
		'',
		undefined,
		['a'],
		['hg38_SJLife_1760000000000_1234'],
		'hg38-test_ds_1_2',
		'a.b'
	]) {
		test.throws(
			() => utils.snpgtCacheFile(cacheid, ds),
			/invalid cacheid/,
			`should reject cacheid=${JSON.stringify(cacheid)}`
		)
	}
	test.end()
})

tape('snpgtCacheidPrefix()', test => {
	const genomeObj = { datasets: {} }
	const addDs = label => (genomeObj.datasets[label] = { genomename: 'hg38', label, genomeObj })
	const ds = addDs('a-b')
	addDs('SJLife')
	test.equal(utils.snpgtCacheidPrefix(ds), 'hg38_a_b_', 'should accept a dslabel with a distinct prefix in the genome')

	const ds2 = addDs('a.b')
	for (const _ds of [ds, ds2]) {
		test.throws(
			() => utils.snpgtCacheidPrefix(_ds),
			/is not distinct/,
			`should reject dslabel='${_ds.label}' that has the same prefix as another dataset of the genome`
		)
	}
	test.throws(
		() => utils.snpgtCacheFile('hg38_a_b_1760000000000_1234', ds2),
		/is not distinct/,
		'should reject a cacheid for a dataset whose prefix is not distinct'
	)
	test.equal(
		utils.snpgtCacheidPrefix(genomeObj.datasets.SJLife),
		'hg38_SJLife_',
		'should accept another dataset of the same genome'
	)
	test.end()
})

tape('spawn helpers reject when the process cannot be spawned', async test => {
	// a nonexistent cwd makes spawn() emit 'error', which crashes the process if nothing listens for it
	const dir = `/nonexistent-${Date.now()}`
	const cacheDir = path.join(serverconfig.cachedir, `nonexistent-${Date.now()}`)
	const x_gz = path.join(serverconfig.tpmasterdir, 'x.gz')
	const helpers = {
		get_lines_txtfile: () => utils.get_lines_txtfile({ args: ['x.txt'], dir, callback: () => {} }),
		get_header_txt: () => utils.get_header_txt('x.txt', dir)
	}
	for (const [name, fn] of Object.entries(helpers)) {
		try {
			await fn()
			test.fail(`${name}() should reject`)
		} catch (e) {
			test.equal(e?.code, 'ENOENT', `${name}() should reject with the spawn error`)
		}
	}
	test.end()
})

tape('cleanup', test => {
	if (allowRemoteFile === undefined) delete serverconfig.features.ALLOW_remotefilefromurl
	else serverconfig.features.ALLOW_remotefilefromurl = allowRemoteFile
	test.end()
})
