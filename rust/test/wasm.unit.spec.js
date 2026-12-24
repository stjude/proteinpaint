import tape from 'tape'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'

/* run_rust() runs a wasm module in the node process when the permission model does not allow a child process.
The checks run in a node process with that permission model, see runChecks() below. The modules are built with the
command in wasm/Cargo.toml, and these tests are skipped without them. */

const rustDir = path.join(import.meta.dirname, '..')
const wasmDir = path.join(rustDir, 'target/wasm')
const hasModules = ['fisher', 'wilcoxon'].every(n => fs.existsSync(path.join(wasmDir, n + '.wasm')))

// runs the checks code in a node process without the child process permission; returns its exit status and output
function runChecks(checks, permissionFlags = []) {
	const tmpdir = fs.realpathSync(os.tmpdir())
	const code = `
		import assert from 'node:assert/strict'
		import { Readable } from 'node:stream'
		import { run_rust, canRunRust } from ${JSON.stringify(path.join(rustDir, 'index.js'))}
		${checks}
		console.log('checks passed')`
	// no write path, since a module's stdin, stdout and stderr are in memory
	const args = ['--permission', `--allow-fs-read=${rustDir}`, `--allow-fs-read=${tmpdir}`]
	return spawnSync(process.execPath, [...args, ...permissionFlags, '--input-type=module', '-e', code], {
		encoding: 'utf8',
		env: { ...process.env, TMPDIR: tmpdir }
	})
}

tape(
	'run_rust runs a wasm module in the node process when a child process is not allowed',
	{ skip: !hasModules },
	test => {
		const result = runChecks(`
		const input = [
			{ index: 0, n1: 605, n2: 2050, n3: 503, n4: 1895 },
			{ index: 1, n1: 1047, n2: 1351, n3: 1083, n4: 1572 }
		]
		const out = JSON.parse(await run_rust('fisher', JSON.stringify({ input })))
		assert.deepEqual(out.map(r => r.p_value), [0.12552895565046274, 0.04001628331711651])
		// a stream input
		assert.deepEqual(JSON.parse(await run_rust('fisher', Readable.from([JSON.stringify({ input })]))), out)
		const w = JSON.parse(await run_rust('wilcoxon', JSON.stringify([{
			group1_id: 'a', group1_values: [-1.1621, 0.2767, -1.5272, -0.4731, -0.5174, 2.0375, -0.1718, 1.4165, 0.7075, 0.7725],
			group2_id: 'b', group2_values: [0.3328, 0.1301, 0.4578, 0.3028, 0.7232, 0.7841, 0.6581, 0.0636, 0.0791, 0.8617]
		}])))
		// the R wilcox.test() p-value, see wilcoxonTest.unit.spec.js
		assert.equal(Math.round(w[0].pvalue * 1000) / 1000, 0.393)
		// a panic rejects with the panic message, and the process keeps running
		await assert.rejects(run_rust('fisher', '{"input":[{"index":0,"n1":"x"}]}'), /non-zero status[^]*panicked/)
		await assert.rejects(run_rust('DEanalysis', '{}'), /^this server build does not support this data computation request$/)
		await assert.rejects(run_rust('../fisher', '{}'), /invalid rust binary name/)
		// an abort stops a stream input that does not end, and destroys it
		const stalled = new Readable({ read() {} })
		stalled.push('{"input":')
		const controller = new AbortController()
		setTimeout(() => controller.abort(), 50)
		await assert.rejects(run_rust('fisher', stalled, [], { signal: controller.signal }), /run_rust\\('fisher'\\): aborted$/)
		assert.ok(stalled.destroyed, 'the stalled input is destroyed')`)
		test.equal(result.status, 0, result.stderr)
		test.ok(result.stdout.includes('checks passed'), 'the checks ran')
		test.end()
	}
)

tape(
	'a module that does not compile rejects before a stream input is read, and is compiled again by a later call',
	{ skip: !hasModules },
	test => {
		// a module name that no binary has, which the checks replace with a module that compiles
		const name = 'pp_test_invalid_module'
		const modpath = path.join(wasmDir, name + '.wasm')
		fs.writeFileSync(modpath, 'not a wasm module')
		try {
			const result = runChecks(
				`
			const stalled = new Readable({ read() {} })
			stalled.push('{"input":')
			await assert.rejects(run_rust('${name}', stalled), WebAssembly.CompileError)
			assert.equal(stalled.readableDidRead, false, 'the stream input is not read')
			const fs = await import('node:fs')
			fs.copyFileSync(${JSON.stringify(path.join(wasmDir, 'fisher.wasm'))}, ${JSON.stringify(modpath)})
			const input = [{ index: 0, n1: 605, n2: 2050, n3: 503, n4: 1895 }]
			const out = JSON.parse(await run_rust('${name}', JSON.stringify({ input })))
			assert.deepEqual(out.map(r => r.p_value), [0.12552895565046274])`,
				[`--allow-fs-write=${wasmDir}`]
			)
			test.equal(result.status, 0, result.stderr)
			test.ok(result.stdout.includes('checks passed'), 'the checks ran')
		} finally {
			fs.rmSync(modpath, { force: true })
		}
		test.end()
	}
)

tape('each wasm module instantiates without the --allow-wasi permission', { skip: !hasModules }, test => {
	const names = fs
		.readdirSync(wasmDir)
		.filter(f => f.endsWith('.wasm'))
		.map(f => f.slice(0, -5))
	// each module instantiates, runs, and reports the invalid input, either in its stdout or by exiting with an error,
	// such as hclust, instead of failing to compile or instantiate
	const result = runChecks(`
		for (const name of ${JSON.stringify(names)}) {
			const out = await run_rust(name, 'x').catch(e => e)
			assert.ok(
				typeof out == 'string' && (out.startsWith('Incorrect json:') || out.includes(\`spawned '\${name}' exited with a non-zero status\`)),
				name + ': ' + out
			)
		}`)
	test.equal(result.status, 0, result.stderr)
	test.ok(result.stdout.includes('checks passed'), 'the checks ran')
	test.end()
})

tape('a wasm module that imports another function does not instantiate', { skip: !hasModules }, test => {
	const name = 'pp_test_other_import'
	const modpath = path.join(wasmDir, name + '.wasm')
	// a module whose only import is the given function, with no params and no results: another WASI function, or the
	// name of an inherited property at either level of the import object; a missing import module is a TypeError
	const str = s => [s.length, ...Buffer.from(s)]
	const moduleBytes = (mod, field) => {
		const imp = [1, ...str(mod), ...str(field), 0, 0]
		return Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, imp.length, ...imp])
	}
	try {
		for (const [mod, field, error] of [
			['wasi_snapshot_preview1', 'path_open', 'WebAssembly.LinkError'],
			['wasi_snapshot_preview1', 'toString', 'WebAssembly.LinkError'],
			['wasi_snapshot_preview1', 'hasOwnProperty', 'WebAssembly.LinkError'],
			['constructor', 'call', 'TypeError']
		]) {
			fs.writeFileSync(modpath, moduleBytes(mod, field))
			const result = runChecks(`await assert.rejects(run_rust('${name}', '{}'), ${error})`)
			test.equal(result.status, 0, `${mod}.${field}: ${result.stderr}`)
			test.ok(result.stdout.includes('checks passed'), `${mod}.${field}: the checks ran`)
		}
	} finally {
		fs.rmSync(modpath, { force: true })
	}
	test.end()
})

tape(
	'a binary with a wasm module runs it when a child process is allowed, and another binary is spawned',
	{ skip: !hasModules },
	test => {
		// a module name that no binary has, so that only its wasm module can give the fisher output
		const name = 'pp_test_wasm_first'
		const modpath = path.join(wasmDir, name + '.wasm')
		fs.copyFileSync(path.join(wasmDir, 'fisher.wasm'), modpath)
		try {
			// without the permission model, so that a child process is allowed
			const result = spawnSync(
				process.execPath,
				[
					'--input-type=module',
					'-e',
					`
		import assert from 'node:assert/strict'
		import { run_rust } from ${JSON.stringify(path.join(rustDir, 'index.js'))}
		const input = [{ index: 0, n1: 605, n2: 2050, n3: 503, n4: 1895 }]
		const out = JSON.parse(await run_rust('${name}', JSON.stringify({ input })))
		assert.deepEqual(out.map(r => r.p_value), [0.12552895565046274])
		// a binary without a wasm module is spawned, and does not have the neutral error of a missing wasm module
		const err = await run_rust('DEanalysis', '{}').then(() => '', e => String(e?.message || e))
		assert.doesNotMatch(err, /this server build does not support this data computation request/)
		console.log('checks passed')`
				],
				{ encoding: 'utf8' }
			)
			test.equal(result.status, 0, `the checks exit cleanly ${result.status ? result.stderr : ''}`)
			test.ok(result.stdout.includes('checks passed'), 'the checks ran')
		} finally {
			fs.rmSync(modpath, { force: true })
		}
		test.end()
	}
)

tape('canRunRust is true for a binary with a wasm module, or any binary when a child process is allowed', test => {
	const result = runChecks(`
		assert.equal(canRunRust('DEanalysis'), false, 'a binary without a wasm module cannot run without a child process')
		assert.equal(canRunRust('../fisher'), false, 'an invalid binary name cannot run')
		${hasModules ? "assert.equal(canRunRust('fisher'), true, 'a binary with a wasm module can run')" : ''}`)
	test.equal(result.status, 0, `the checks exit cleanly ${result.status ? result.stderr : ''}`)
	test.ok(result.stdout.includes('checks passed'), 'the checks ran')
	const allowed = runChecks(`assert.equal(canRunRust('DEanalysis'), true)`, ['--allow-child-process'])
	test.equal(allowed.status, 0, `a child process allows any binary ${allowed.status ? allowed.stderr : ''}`)
	test.end()
})

tape('preferSpawn runs the binary instead of the wasm module, when a child process is allowed', async test => {
	// a copy of index.js, with a module that writes nothing, and a script as the binary, that writes "spawned"
	const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pp_test_rust_'))
	const str = s => [s.length, ...Buffer.from(s)]
	const exports = [2, ...str('memory'), 2, 0, ...str('_start'), 0, 0]
	const moduleBytes = Buffer.from([
		...[0, 0x61, 0x73, 0x6d, 1, 0, 0, 0],
		...[1, 4, 1, 0x60, 0, 0], // a type without params and results
		...[3, 2, 1, 0], // a function of this type
		...[5, 3, 1, 0, 1], // a memory of 1 page
		...[7, exports.length, ...exports],
		...[10, 4, 1, 2, 0, 0x0b] // the empty function body
	])
	try {
		fs.mkdirSync(path.join(dir, 'target/wasm'), { recursive: true })
		fs.mkdirSync(path.join(dir, 'target/release'))
		fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
		fs.copyFileSync(path.join(rustDir, 'index.js'), path.join(dir, 'index.js'))
		for (const name of ['both', 'moduleonly']) fs.writeFileSync(path.join(dir, `target/wasm/${name}.wasm`), moduleBytes)
		fs.writeFileSync(path.join(dir, 'target/release/both'), '#!/bin/sh\ncat > /dev/null\nprintf spawned\n', {
			mode: 0o755
		})

		const { run_rust } = await import(path.join(dir, 'index.js'))
		const opts = { preferSpawn: true }
		test.equal(await run_rust('both', '{}'), '', 'should run the module by default')
		test.equal(await run_rust('both', '{}', [], opts), 'spawned', 'should spawn the binary with preferSpawn')
		test.equal(await run_rust('moduleonly', '{}', [], opts), '', 'should run the module when the binary is not built')

		const result = spawnSync(
			process.execPath,
			[
				'--permission',
				`--allow-fs-read=${dir}`,
				'--input-type=module',
				'-e',
				`import { run_rust } from ${JSON.stringify(path.join(dir, 'index.js'))}
				console.log(JSON.stringify(await run_rust('both', '{}', [], { preferSpawn: true })))`
			],
			{ encoding: 'utf8' }
		)
		test.equal(result.stdout.trim(), '""', `should run the module when a child process is not allowed ${result.stderr}`)
	} finally {
		fs.rmSync(dir, { recursive: true, force: true })
	}
	test.end()
})
