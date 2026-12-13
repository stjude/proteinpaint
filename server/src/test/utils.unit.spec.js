import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import serverconfig, { lockServerconfig } from '../serverconfig.js'
import * as utils from '../utils.js'

/* test sections

stripJsScript
cachedFetch
validateRglst
illegalpath()
illegalpath() whitelist entry matches whole path segments
readTpFile()
doUpdateAttr
get_fasta
fileurl() argv safety
fileurl() url protocol and host
snpgtCacheFile()
*/

// the fileurl() specs exercise url handling, which only runs when remote files are allowed
const allowRemoteFile = serverconfig.features.ALLOW_remotefilefromurl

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
		'm/*/n/*', // wildcard
		// NOTE: entry order is relevant when a negated pattern starts with a similar parent path as other entries
		'x/y/a/*', // will be allowed since it's listed before a negated pattern in the same parent path
		'!x/y/**', // begins with ! for reverse match, will not be allowed
		'x/y/b/*' // will not be allowed since it's listed after a negated pattern in the same parent path
	]
	test.notOk(utils.illegalpath('a/b/c/FI', true), 'a/b/c/FI in white list, good')
	test.notOk(utils.illegalpath('m/x/n/FI', true), 'm/x/n/FI allowed by wildcard, good')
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
	delete serverconfig.whiteListPaths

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
	test.notOk(utils.illegalpath('d/x.txt', true), 'should allow a glob match')
	test.ok(utils.illegalpath('d/x.tsv', true), 'should not allow a path that a glob entry does not match')
	test.ok(utils.illegalpath('d/sub/x.txt', true), 'should not allow a deeper path than a glob entry matches')
	test.ok(utils.illegalpath('e/x', true), 'should not allow a path that a negated entry matches first')
	test.ok(utils.illegalpath('!e/x', true), 'should not allow a path that starts like a negated entry')

	serverconfig.whiteListPaths = ['']
	test.ok(utils.illegalpath('a/b', true), 'should not allow a path by an empty entry')

	delete serverconfig.whiteListPaths
	test.notOk(utils.illegalpath('a/sessions-other/x', true), 'should allow a path when there is no whitelist')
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
		test.equal(await utils.readTpFile('a/sessions/x.txt'), 'inside', 'should read a file inside tp as text')
		const buf = await utils.readTpFile('a/x.png', { encoding: null })
		test.ok(Buffer.isBuffer(buf) && buf.length == 4 && buf[0] == 0x89, 'should read a file as a Buffer')
		test.equal(await utils.readTpFile('a/linkInside.txt'), 'inside', 'should read a symlink to a file inside tp')
		test.equal(
			await utils.readTpFile('a/dirLinkInside/x.txt'),
			'inside',
			'should read a file under a symlink to a dir inside tp'
		)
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
		delete serverconfig.whiteListPaths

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
		delete serverconfig.whiteListPaths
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
