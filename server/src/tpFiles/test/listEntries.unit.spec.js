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
