import tape from 'tape'
import serverconfig from '#src/serverconfig.js'
import {
	getLoadedDataset,
	isLoadedDataset,
	hasLogin,
	requiresCredential,
	isOpenDataset,
	setHasCredentials
} from '#src/tpFiles/loadedDataset.ts'
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'
import type { TpFileLogin } from '#src/tpFiles/fileRequest.ts'

/*
Tests:
	getLoadedDataset() and isLoadedDataset()
	hasLogin(), requiresCredential() and isOpenDataset()
*/

const noLogin: TpFileLogin = {
	require: () => ({ ok: true }),
	has: () => false,
	asks: () => false,
	forbids: () => false
}

tape('\n', test => {
	test.comment('-***- tpFiles/loadedDataset specs -***-')
	test.end()
})

tape('getLoadedDataset() and isLoadedDataset()', test => {
	const ds = { label: 'A' }
	const genomes = { g: { datasets: { A: ds, text: 'x', none: null } }, empty: {} }
	test.deepEqual(getLoadedDataset(genomes, 'g', 'A'), { genome: 'g', dslabel: 'A', ds }, 'should give the dataset')
	for (const [genome, dslabel] of [
		['g', 'B'],
		['h', 'A'],
		['g', 'text'],
		['g', 'none'],
		['g', 'constructor'],
		['constructor', 'A'],
		['empty', 'A'],
		[7, 'A'],
		['g', ['A']],
		[undefined, undefined]
	]) {
		test.equal(getLoadedDataset(genomes, genome, dslabel), undefined, `should give none for ${genome}, ${dslabel}`)
	}
	test.equal(getLoadedDataset(undefined, 'g', 'A'), undefined, 'should give none without genomes')

	test.equal(isLoadedDataset(genomes, { genome: 'g', dslabel: 'A', ds }), true, 'should be true for the loaded object')
	test.equal(
		isLoadedDataset(genomes, { genome: 'g', dslabel: 'A', ds: { label: 'A' } }),
		false,
		'should be false for another object under the same label'
	)
	test.equal(isLoadedDataset(genomes, { genome: 'h', dslabel: 'A', ds }), false, 'and for another genome')
	test.equal(isLoadedDataset(genomes, undefined), false, 'and without a dataset')
	test.end()
})

tape('hasLogin(), requiresCredential() and isOpenDataset()', async test => {
	const dataset = (dslabel: string, ds: any = {}) => ({ genome: 'g', dslabel, ds })
	const plain = dataset('Plain')
	for (const key of ['has', 'asks', 'forbids'] as const) {
		const login = { ...noLogin, [key]: d => d.dslabel == 'Plain' }
		test.equal(hasLogin(plain, login), true, `should have a login when the login ${key} for the dataset`)
		test.equal(isOpenDataset(plain, login), false, 'should then not be open')
		test.equal(hasLogin(dataset('Other'), login), false, 'should have none for another dataset')
	}
	test.equal(hasLogin(plain, noLogin), false, 'should have no login otherwise')
	test.equal(isOpenDataset(plain, noLogin), true, 'should be open without a login and without the requirement')

	const flagged = dataset('Flagged', { requiresAuthCred: true })
	test.equal(requiresCredential(flagged), true, 'should require a credential by its dataset object')
	test.equal(isOpenDataset(flagged, noLogin), false, 'should then not be open, also without a credential')
	test.equal(requiresCredential(plain), false, 'should not require one otherwise')

	// as kept when the server starts, for a dataset that the login of a request does not know
	const kept = dataset('Kept')
	setHasCredentials(kept.ds)
	test.equal(hasLogin(kept, noLogin), false, 'should have no login by the login of the request')
	test.equal(isOpenDataset(kept, noLogin), false, 'should not be open when its credentials were kept at the start')
	test.equal(isOpenDataset(dataset('Kept'), noLogin), true, 'should be open as another dataset object of that name')

	// by the claims of the dataset file
	const saved = serverconfig.genomes
	const warn = console.warn
	console.warn = () => {}
	try {
		serverconfig.genomes = [{ name: 'g', datasets: [{ name: 'Claimed', jsfile: 'claimed.js' }] }]
		await readDsClaims(serverconfig, async () => ({
			claims: { 'g/Claimed': { dataDirs: ['claimed'], requiresAuthCred: true } }
		}))
		test.equal(requiresCredential(dataset('Claimed')), true, 'should require a credential by its claims')
		test.equal(isOpenDataset(dataset('Claimed'), noLogin), false, 'should then not be open')
		test.equal(requiresCredential(dataset('Plain')), false, 'should not for another dataset')
	} finally {
		console.warn = warn
		clearDsClaims()
		serverconfig.genomes = saved
	}
	test.end()
})
