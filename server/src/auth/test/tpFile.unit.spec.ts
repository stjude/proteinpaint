import tape from 'tape'
import path from 'path'
import { walkDsFileKeys } from '#src/tpFiles/dsFileKeys.ts'
import { setDsTpFiles, clearTpFileRegistry } from '#src/tpFiles/registry.ts'
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'
import { reportSharedTpFiles } from '#src/auth/tpFile.ts'

/*
Tests:
	reportSharedTpFiles() reports a path of two datasets that is in no data folder of claims
*/

tape('\n', test => {
	test.comment('-***- auth/tpFile specs -***-')
	test.end()
})

tape('reportSharedTpFiles() reports a path of two datasets that is in no data folder of claims', async test => {
	clearTpFileRegistry()
	// Both datasets declare a plot file in a data folder of the claims of With, and one in no such folder
	const plots = [
		{ name: 'in', file: 'files/with/m.json' },
		{ name: 'out', file: 'files/both/m.json' }
	]
	for (const label of ['With', 'Without']) {
		const ds: any = { isMds3: true, label, genomename: 'g', cohort: { matrixplots: { plots } } }
		setDsTpFiles(ds, walkDsFileKeys(ds))
	}
	const serverconfig = await withClaims({ With: { dataDirs: ['files/with'] }, Without: { dataDirs: [] } })
	const auth = { getMatchedDsEntries: (dslabel: string) => (dslabel == 'With' ? [{ termdb: { '*': {} } }] : []) }
	const warn = console.warn
	const warned: string[] = []
	console.warn = (m: string) => warned.push(m)
	try {
		const paths = (messages: string[]) => messages.map(m => m.split(' is also')[0]).sort()
		test.deepEqual(
			paths(reportSharedTpFiles(auth, serverconfig)),
			['g/With: "files/both/m.json"', 'g/Without: "files/both/m.json"'],
			'should report only the path that is in no data folder of claims'
		)
		test.equal(warned.length, 2, 'should print each message as a warning')
		test.deepEqual(
			paths(reportSharedTpFiles(auth)),
			[
				'g/With: "files/both/m.json"',
				'g/With: "files/with/m.json"',
				'g/Without: "files/both/m.json"',
				'g/Without: "files/with/m.json"'
			],
			'should report every such path without serverconfig'
		)
		clearDsClaims()
		test.equal(reportSharedTpFiles(auth, serverconfig).length, 4, 'and after the claims are cleared')
	} finally {
		console.warn = warn
		clearDsClaims()
		clearTpFileRegistry()
	}
	test.end()
})

async function withClaims(claims: { [name: string]: any }) {
	const serverconfig: any = {
		binpath: '/bin',
		tpmasterdir: '/tp',
		genomes: [{ name: 'g', datasets: Object.keys(claims).map(name => ({ name, jsfile: `${name}.js` })) }]
	}
	const warn = console.warn
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => {
			const name = path.basename(file, '.js')
			return { claims: { [`g/${name}`]: claims[name] } }
		})
	} finally {
		console.warn = warn
	}
	return serverconfig
}
