import tape from 'tape'
import fs from 'fs'
import path from 'path'
import { checkWhiteListPaths, allPathsEntry } from '../listEntries.js'

/*
Specs for the check of serverconfig.whiteListPaths[] when the server starts, see checkWhiteListPaths().

A config is loaded with an override in process.env.PP_SERVERCONFIG_OVERRIDES, which is applied as if in
serverconfig.json, by importing serverconfig.js with a unique query string, which evaluates a new instance of
that module. The check is then called on that config, as launch() in app.ts does.
*/

tape('serverconfig.whiteListPaths: must be an array', async test => {
	for (const [i, whiteListPaths] of ['a/b', { a: 1 }, null, 1].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths })
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=invalid-${i}`)).default)
			test.fail(`should throw for ${JSON.stringify(whiteListPaths)}`)
		} catch (e) {
			test.equal(
				String(e.message || e),
				'serverconfig.whiteListPaths must be an array',
				`should throw the expected message for ${JSON.stringify(whiteListPaths)}`
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	for (const [i, whiteListPaths] of [[], ['a/b', 'c/']].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths })
		try {
			const { default: config } = await import(`../../serverconfig.js?white_list_paths=valid-${i}`)
			checkWhiteListPaths(config)
			// in debugmode with the test genome, the folder of the test track files is added after the given entries
			test.deepEqual(
				config.whiteListPaths.slice(0, whiteListPaths.length),
				whiteListPaths,
				`should accept ${JSON.stringify(whiteListPaths)}`
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	// every entry must be a non-empty string
	for (const [i, entry] of [['!a/b'], 1, null, '', {}].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths: ['x', entry] })
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=not-a-string-${i}`)).default)
			test.fail(`should throw for the entry ${JSON.stringify(entry)}`)
		} catch (e) {
			test.equal(
				String(e.message || e),
				'serverconfig.whiteListPaths: every entry must be a non-empty string',
				`should throw for the entry ${JSON.stringify(entry)}`
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	// an entry that is not negated is a literal path
	for (const [i, entry] of ['a/*.txt', 'a/**', 'a/?', 'a/[bc]', 'a/b]', 'a/{b,c}', 'a/b}', '*', 'a*/b'].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths: ['x', entry, 'y/'] })
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=pattern-${i}`)).default)
			test.fail(`should throw for the entry ${entry}`)
		} catch (e) {
			test.equal(
				String(e.message || e),
				`serverconfig.whiteListPaths: "${entry}" has a pattern character (* ? [ ] { }), ` +
					`an entry must be the literal path of a file or of a folder, relative to tpmasterdir`,
				`should throw for the entry ${entry}, which has a pattern character`
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	// a negated entry must start with a folder
	for (const [i, entry] of ['!*.txt', '!**/x.bam', '!./a/**', '!/a', '!', '! a/b'].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths: ['x', entry] })
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=negated-invalid-${i}`)).default)
			test.fail(`should throw for the negated entry ${entry}`)
		} catch (e) {
			test.match(
				String(e.message || e),
				/^serverconfig.whiteListPaths: ".*" must be "!" and then a folder path/,
				`should throw for the negated entry ${entry}`
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	{
		// a negated entry that starts with a folder and does not name one is reported
		const whiteListPaths = ['!a/b', '!a/b/*.txt', '!c/d//e', '!f/**/']
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths })
		const warn = console.warn
		const warned = []
		console.warn = line => warned.push(String(line))
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=negated-reported`)).default)
		} finally {
			console.warn = warn
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
		test.deepEqual(
			warned.filter(line => line.includes('whiteListPaths')),
			[
				'serverconfig.whiteListPaths: "!a/b/*.txt" does not name a folder, so no file path under "a/b/" is allowed',
				'serverconfig.whiteListPaths: "!c/d//e" does not name a folder, so no file path under "c/d/" is allowed',
				'serverconfig.whiteListPaths: "!f/**/" does not name a folder, so no file path under "f/" is allowed'
			],
			'should report a negated entry that does not name a folder, with the folder that it starts with'
		)
	}
	{
		const whiteListPaths = ['!a/b', '!a/b/', '!a/b/**', '!a/(b)/**', 'c/(d)/', 'e/f.txt', 'g/h+i@j', 'k']
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths })
		try {
			const { default: config } = await import(`../../serverconfig.js?white_list_paths=negated-valid`)
			checkWhiteListPaths(config)
			test.deepEqual(
				config.whiteListPaths.slice(0, whiteListPaths.length),
				whiteListPaths,
				'should accept negated entries that name a folder, and literal entries'
			)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	{
		const { default: config } = await import(`../../serverconfig.js?white_list_paths=default`)
		checkWhiteListPaths(config)
		test.true(Array.isArray(config.whiteListPaths), 'should be an array when not set by an override')
	}
	test.end()
})

tape('serverconfig.whiteListPaths: white space around an entry and characters that are not visible', test => {
	// [entry, the code in the message, the position of that character in the entry]
	const unusable = [
		// before the "!" of a negated entry
		[' !a/b', 'U+0020', 1],
		['\t!a/b', 'U+0009', 1],
		['\u200b!a/b', 'U+200B', 1],
		['\u034f!a/b', 'U+034F', 1],
		['\ufeff!a/b', 'U+FEFF', 1],
		// after the "!"
		['!\u200ba/b', 'U+200B', 2],
		['!\u0301a/b', 'U+0301', 2],
		// at the start of an entry
		[' a/b', 'U+0020', 1],
		['\u00a0a/b', 'U+00A0', 1],
		['\ufeffa/b', 'U+FEFF', 1],
		['\u0301a/b', 'U+0301', 1],
		// at the end of an entry
		['a/b ', 'U+0020', 4],
		['a/b\n', 'U+000A', 4],
		['a/b/ ', 'U+0020', 5],
		['a/b\u200b', 'U+200B', 4],
		['!a/b ', 'U+0020', 5],
		['!a/b\u200b', 'U+200B', 5],
		['!a/b\u00ad', 'U+00AD', 5],
		['!a/b/**\u2060', 'U+2060', 8],
		// inside of a name
		['a/b\u200bc/d', 'U+200B', 4],
		['a/b\u00adc', 'U+00AD', 4],
		['!a/\u034fb', 'U+034F', 4],
		['a/b\tc', 'U+0009', 4],
		['a/b\u00a0c', 'U+00A0', 4],
		['a/b\u2028c', 'U+2028', 4],
		['a/b\u202ec', 'U+202E', 4],
		['a/b\ufe0f', 'U+FE0F', 4],
		['a/b\x00', 'U+0000', 4],
		['a/b\ue000', 'U+E000', 4],
		['a/b\ud800', 'U+D800', 4],
		['a/b\udc00', 'U+DC00', 4],
		['a/b\u200dc', 'U+200D', 4],
		['a/b\u3164', 'U+3164', 4],
		['a/b\u0085c', 'U+0085', 4],
		['a/b\u3000c', 'U+3000', 4],
		['a/b\u2066c', 'U+2066', 4],
		['a/b\u2800c', 'U+2800', 4],
		['a/b\ufffc', 'U+FFFC', 4],
		['!\ta/b', 'U+0009', 2],
		// a combining mark that does not follow a letter, a digit or a mark
		['a/\u0301b', 'U+0301', 3],
		['!a/\u0301b', 'U+0301', 4],
		['a \u0301b', 'U+0301', 3],
		['a/b.\u0301txt', 'U+0301', 5],
		// the first such character is the one in the message
		['a/e\u0301\u200b\u00ad ', 'U+200B', 5],
		// before the check of a pattern character, and of the entry for all paths
		['a/*\u200b', 'U+200B', 4],
		[allPathsEntry + ' ', 'U+0020', allPathsEntry.length + 1],
		// the position counts a character outside of the basic plane as one
		['a/\u{1f600}\u{e0001}', 'U+E0001', 4]
	]
	for (const [entry, code, position] of unusable) {
		const shown = JSON.stringify(entry)
		try {
			checkWhiteListPaths({ whiteListPaths: ['x/y', entry, 'z'] })
			test.fail(`should throw for the entry ${shown}`)
		} catch (e) {
			test.equal(
				String(e.message || e),
				`serverconfig.whiteListPaths: entry 2 has the character ${code} as its character ${position}: ` +
					`an entry must not start or end with white space, or have a character that is not visible`,
				`should throw for the entry ${shown}, with the number of the entry, ${code} and its position`
			)
		}
	}

	const usable = [
		'a',
		'a/b',
		'a/b/',
		'a/b.c-d_e.txt',
		'!a/b',
		'!a/b/',
		'!a/b/**',
		// a space inside of a name
		'a b/c d.txt',
		'a/ b/c',
		'a /b',
		// letters and marks that are visible
		'a/\u00e9t\u00e9/',
		'a/e\u0301',
		'!a/e\u0301\u0302/**',
		'a/1\u20e3',
		'a/\u1112\u1161\u11ab',
		'a/\u0915\u094d\u0937',
		'a/\u65e5\u672c\u8a9e/b.bw',
		'!a/\u65e5\u672c\u8a9e',
		'!\u00e9/b',
		'a/\u{1f600}',
		'a/\u{1f44d}\u{1f3fd}',
		"a/(b)+c@d,e;f=g'h~i!j"
	]
	const warn = console.warn
	const warned = []
	console.warn = line => warned.push(String(line))
	try {
		for (const entry of usable) {
			try {
				checkWhiteListPaths({ whiteListPaths: ['x/y', entry] })
				test.pass(`should accept the entry ${JSON.stringify(entry)}`)
			} catch (e) {
				test.fail(`should accept the entry ${JSON.stringify(entry)}: ${e.message || e}`)
			}
		}
	} finally {
		console.warn = warn
	}
	test.deepEqual(warned, [], 'should not report any of them')
	test.end()
})

tape('serverconfig.whiteListPaths: a list that is not set is reported', test => {
	const warn = console.warn
	function warned(config) {
		const lines = []
		console.warn = line => lines.push(String(line))
		try {
			checkWhiteListPaths(config)
		} finally {
			console.warn = warn
		}
		return lines.filter(line => line.includes('whiteListPaths is not set'))
	}
	const config = {}
	const lines = warned(config)
	test.equal(lines.length, 1, 'should report a list that is not set')
	test.match(lines[0] || '', /relative to tpmasterdir/, 'should say how to allow a file path')
	test.match(lines[0] || '', /session file/, 'should give an example of a request that is not allowed')
	test.match(lines[0] || '', /\n\s*\(A\) an array [^\n]*\n\s*\(B\) \[[^\n]*\n\s*\(C\) \[\]/, 'should list the options')
	test.true(lines[0]?.includes(`(B) ["${allPathsEntry}"]`), 'should name the entry for all paths')
	test.deepEqual(config.whiteListPaths, [], 'should set an empty list')
	test.deepEqual(warned({ whiteListPaths: [] }), [], 'should not report an empty list')
	test.deepEqual(warned({ whiteListPaths: ['a/b'] }), [], 'should not report a list with an entry')
	test.end()
})

tape('serverconfig.whiteListPaths: the entry for all paths', async test => {
	const message = `serverconfig.whiteListPaths: "${allPathsEntry}" must be the only entry`
	for (const [i, whiteListPaths] of [
		[allPathsEntry, 'a/b'],
		['a/b', allPathsEntry],
		[allPathsEntry, '!a/b'],
		[allPathsEntry, allPathsEntry]
	].entries()) {
		process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths })
		try {
			checkWhiteListPaths((await import(`../../serverconfig.js?white_list_paths=all-paths-invalid-${i}`)).default)
			test.fail(`should throw for ${JSON.stringify(whiteListPaths)}`)
		} catch (e) {
			test.equal(String(e.message || e), message, `should throw for ${JSON.stringify(whiteListPaths)}`)
		} finally {
			delete process.env.PP_SERVERCONFIG_OVERRIDES
		}
	}
	process.env.PP_SERVERCONFIG_OVERRIDES = JSON.stringify({ whiteListPaths: [allPathsEntry] })
	const warn = console.warn
	const warned = []
	console.warn = line => warned.push(String(line))
	try {
		const { default: config } = await import(`../../serverconfig.js?white_list_paths=all-paths`)
		checkWhiteListPaths(config)
		console.warn = warn
		// also in debugmode with the test genome, where the folder of the test track files is otherwise added
		test.deepEqual(config.whiteListPaths, [allPathsEntry], 'should leave the list with its only entry')
		test.equal(
			warned.filter(line => line.includes(allPathsEntry)).length,
			1,
			'should report that the path list is not checked'
		)
	} finally {
		console.warn = warn
		delete process.env.PP_SERVERCONFIG_OVERRIDES
		// so that the specs that follow in this process check the list
		checkWhiteListPaths({ whiteListPaths: [] })
	}
	test.end()
})

tape('the check runs when the server starts', test => {
	const src = fs.readFileSync(path.join(import.meta.dirname, '../../app.ts'), 'utf8')
	const launch = src.slice(src.indexOf('export async function launch()'))
	const check = launch.indexOf('checkWhiteListPaths(serverconfig)')
	test.true(check != -1, 'launch() should call checkWhiteListPaths() with serverconfig')
	test.equal(
		launch
			.slice(launch.indexOf('try {') + 'try {'.length, check)
			.replace(/\/\/.*$/gm, '')
			.trim(),
		'',
		'launch() should call the check as its first statement'
	)
	for (const later of [
		'new CacheManager(',
		'extractValidatedCreds(',
		'initGenomesDs(',
		'lockServerconfig(',
		'setAppMiddlewares(',
		'.listen('
	]) {
		const i = launch.indexOf(later)
		test.true(i != -1 && check < i, `launch() should call the check before ${later})`)
	}
	test.end()
})
