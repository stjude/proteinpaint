/*
	Runs a tape test command, streams its output as-is, and prints a summary at the end:
	the test totals (all, pass, fail), a per-group breakdown, and the failed assertions,
	so that they don't have to be searched for in a long test output.

	Usage, from the server dir:
	node test/tapSummary.js [--each "<file glob>"] -- <command> [args...]

	- without --each, the command runs once, as one group
	- with --each, the command runs once per matched file, which is appended to its args,
	  and each file is a group, such as for specs that each launch their own server

	Exits with code 1 if any command exits with a non-zero code, or reports a failed assertion.
*/

import fs from 'fs'
import { spawn } from 'child_process'
import { StringDecoder } from 'string_decoder'

const SUMMARY_LINE = /^# (tests|pass|fail|ok|todo|skip)\b/
// a spec's section banner, from either test.comment() or test.pass()
const SECTION = /^(?:# |ok \d+ )-\*\*\*- (.+) -\*\*\*-$/

const { each, command } = parseArgs(process.argv.slice(2))
const runs = each
	? fs
			.globSync(each)
			.sort()
			.map(file => ({ group: file, args: [...command.slice(1), file] }))
	: [{ group: command.join(' '), args: command.slice(1) }]

if (!runs.length) {
	console.error(`no files match --each "${each}"`)
	process.exit(1)
}

const results = []
for (const run of runs) results.push(await runGroup(command[0], run))
console.log(formatSummary(results))
const runPassed = results.every(
	r => r.exitCode === 0 && r.parsed.hasTotals && !r.parsed.fail && !r.parsed.failures.length
)
// not process.exit(), which may cut off the piped output that is still being written
process.exitCode = runPassed ? 0 : 1

function parseArgs(argv) {
	const i = argv.indexOf('--')
	const opts = i == -1 ? [] : argv.slice(0, i)
	const command = i == -1 ? argv : argv.slice(i + 1)
	if (!command.length) {
		console.error('Usage: node test/tapSummary.js [--each "<file glob>"] -- <command> [args...]')
		process.exit(1)
	}
	const j = opts.indexOf('--each')
	return { each: j == -1 ? undefined : opts[j + 1], command }
}

// runs a command, echoes its output, and parses the TAP lines of its stdout
function runGroup(cmd, { group, args }) {
	return new Promise(resolve => {
		const parser = createTapParser()
		let buffered = ''
		// keeps a multi-byte character that is split across chunks, which a plain Buffer-to-string would garble
		const decoder = new StringDecoder('utf8')
		const child = spawn(cmd, args, { stdio: ['inherit', 'pipe', 'inherit'] })
		child.stdout.on('data', chunk => {
			process.stdout.write(chunk)
			const lines = (buffered + decoder.write(chunk)).split('\n')
			buffered = lines.pop()
			for (const line of lines) parser.add(line)
		})
		const done = (exitCode, error) => {
			buffered += decoder.end()
			if (buffered) parser.add(buffered)
			resolve({ group, exitCode, error, parsed: parser.result() })
		}
		child.on('error', e => done(1, e.message))
		child.on('close', (code, signal) => done(code ?? 1, signal ? `killed by ${signal}` : ''))
	})
}

// tracks the tape totals, and each failed assertion with its test name and YAML details
function createTapParser() {
	const result = { tests: 0, pass: 0, fail: 0, hasTotals: false, failures: [] }
	const totals = new Set() // the total lines seen, since tape omits `# fail` when there are none
	let section = ''
	let testName = ''
	let current // the failure whose YAML block may follow
	let yaml // { key } while parsing a YAML block

	function add(line) {
		if (yaml) return addYamlLine(line)
		let m
		if ((m = /^not ok \d+ ?(.*)$/.exec(line))) {
			current = { section, testName, message: m[1], details: {} }
			result.failures.push(current)
			return
		}
		if (current && line.trim() == '---') {
			yaml = { key: '' }
			return
		}
		current = undefined
		if ((m = /^# (tests|pass|fail)\s+(\d+)/.exec(line))) {
			result[m[1]] = +m[2]
			totals.add(m[1])
		} else if ((m = SECTION.exec(line))) {
			section = m[1].trim()
			testName = ''
		} else if (line.startsWith('# ') && !SUMMARY_LINE.test(line)) {
			testName = line.slice(2).trim()
		}
	}

	// `key: value` lines and multi-line `key: |-` blocks, until the closing `...`
	function addYamlLine(line) {
		if (line.trim() == '...') {
			yaml = undefined
			current = undefined
			return
		}
		const m = /^ {4}([A-Za-z_]+):\s?(.*)$/.exec(line)
		if (m) {
			yaml.key = m[1]
			current.details[m[1]] = ['|', '|-', '>-'].includes(m[2]) ? '' : m[2]
		} else if (yaml.key) {
			const text = line.trim()
			const prev = current.details[yaml.key]
			current.details[yaml.key] = prev ? `${prev}\n${text}` : text
		}
	}

	function getResult() {
		// complete and consistent totals, so that a truncated TAP output is not reported as passed
		result.hasTotals = totals.has('tests') && totals.has('pass') && result.pass + result.fail == result.tests
		return result
	}

	return { add, result: getResult }
}

function formatSummary(results) {
	const bar = '='.repeat(64)
	const lines = ['', bar, 'TEST SUMMARY', bar]
	let tests = 0,
		pass = 0,
		fail = 0
	const groupRows = []
	const failures = []
	const erroredGroups = []
	for (const r of results) {
		const p = r.parsed
		tests += p.tests
		pass += p.pass
		fail += p.fail
		for (const f of p.failures) failures.push({ ...f, group: r.group })
		// a non-zero exit or missing totals without a failed assertion, such as from a thrown error or a crash
		const errored = !p.hasTotals || (r.exitCode !== 0 && !p.fail && !p.failures.length)
		if (errored) erroredGroups.push(r)
		const status = p.fail || p.failures.length ? 'FAIL' : errored ? 'ERR ' : ' ok '
		const counts = p.hasTotals
			? `${p.pass}/${p.tests}${p.fail ? ` (${p.fail} failed)` : ''}`
			: 'incomplete or no TAP totals'
		const note = errored ? ` [exit code ${r.exitCode}${r.error ? `, ${r.error}` : ''}]` : ''
		groupRows.push(`  ${status}  ${r.group}  —  ${counts}${note}`)
	}

	lines.push('', `tests:  ${tests}`, `pass:   ${pass}`, `fail:   ${fail}`)
	if (results.length > 1) lines.push('', `groups: ${results.length}`, ...groupRows)
	else if (erroredGroups.length) lines.push('', ...groupRows)

	if (failures.length) {
		const dash = '-'.repeat(64)
		lines.push('', dash, `FAILED TESTS (${failures.length})`, dash)
		for (const f of failures) {
			const prefix = results.length > 1 ? `[${f.group}] ` : ''
			const names = [f.section, f.testName].filter(Boolean).join(' › ')
			lines.push('', `  ${prefix}${names ? names + ' › ' : ''}${f.message || '(no message)'}`)
			const { operator, expected, actual, at } = f.details
			if (operator && operator != 'fail') lines.push(`        operator: ${operator}`)
			if (expected !== undefined) lines.push(`        expected: ${truncate(expected)}`)
			if (actual !== undefined) lines.push(`        actual:   ${truncate(actual)}`)
			if (at) lines.push(`        at: ${at}`)
		}
	}
	if (erroredGroups.length) {
		lines.push('', `!!! ${erroredGroups.length} group(s) exited with an error, see the output above !!!`)
	}
	lines.push(bar, '')
	return lines.join('\n')
}

// collapses whitespace, since a large expected/actual value may be a multi-line object
function truncate(value, maxLength = 200) {
	const text = String(value).replace(/\s+/g, ' ').trim()
	return text.length > maxLength ? `${text.slice(0, maxLength)}... (${text.length} chars)` : text
}
