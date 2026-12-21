import tape from 'tape'
import { readDsClaims, clearDsClaims } from '#src/tpFiles/claims.ts'
import {
	getPathClaims,
	getRequestClaim,
	getLinkClaim,
	getPathAloneClaim,
	claimsRequireCredential
} from '#src/tpFiles/claimedPath.ts'

/*
Tests:
	getPathClaims(): a path in no data folder of claims
	getPathClaims(): a path in a data folder of the claims of one dataset
	getPathClaims(): a path in data folders of the claims of more than one dataset
	getPathClaims(): entries with the same genome and name
	getRequestClaim(): the dataset of the claims, and a dataset that they do not share with
	getRequestClaim(): the path of a share
	getRequestClaim(): the datasets that a share names
	getRequestClaim(): a share with onlyIfProtected
	getRequestClaim(): a path that is a path of no dataset
	getPathAloneClaim(): the dataset of the claims, for a request without a dataset
	claimsRequireCredential(): the claims of a dataset, by its genome and name
	getLinkClaim(): the path on disk of a link, for a request without a dataset
*/

const PPP = 'files/hg38/ppp'
const TRACK = `${PPP}/t.bw`

/*
	Reads the claims of the entries as the server does before it loads a dataset.
	genomes{}: genome name => { dataset name => claims, or undefined for a dataset file without the export };
	  an array of claims for entries with one name, each with its own dataset file
	more{}: per "genome/name", other properties of the entry, such as dataDirs
*/
async function setup(genomes: { [genome: string]: { [name: string]: any } }, more: { [key: string]: any } = {}) {
	const files: { [file: string]: any } = {}
	const serverconfig: any = { binpath: '/bin', tpmasterdir: '/tp', genomes: [] }
	for (const [genome, datasets] of Object.entries(genomes)) {
		const entries: any[] = []
		for (const [name, stated] of Object.entries(datasets)) {
			for (const [i, claims] of (Array.isArray(stated) ? stated : [stated]).entries()) {
				const jsfile = `${genome}.${name}.${i}.js`
				files[`/bin/${jsfile}`] = claims ? { claims: { [`${genome}/${name}`]: claims } } : {}
				entries.push({ name, jsfile, ...more[`${genome}/${name}`] })
			}
		}
		serverconfig.genomes.push({ name: genome, datasets: entries })
	}
	const { warn } = console
	console.warn = () => {}
	try {
		await readDsClaims(serverconfig, async file => {
			if (!Object.hasOwn(files, file)) throw `no file ${file}`
			return files[file]
		})
	} finally {
		console.warn = warn
	}
	return serverconfig
}

const ds = (dslabel: string, genome = 'hg38') => ({ genome, dslabel })
const sharedByPPP = { path: 'shared', by: { genome: 'hg38', dslabel: 'PPP' } }
const refused = { path: 'refused' }
const never = () => false

/** what the claims say of the track file of PPP for OOO, when PPP has these shares */
async function claimFor(shares: any, requestDs = ds('OOO'), hasCredential = never, file = TRACK) {
	const serverconfig = await setup({
		hg38: { PPP: { dataDirs: [PPP], shares }, OOO: { dataDirs: ['files/hg38/ooo'] } },
		hg19: { OOO: { dataDirs: ['files/hg19/ooo'] } }
	})
	return getRequestClaim(file, requestDs, hasCredential, serverconfig)
}

tape('\n', test => {
	test.comment('-***- tpFiles/claimedPath specs -***-')
	test.end()
})

tape('getPathClaims(): a path in no data folder of claims', async test => {
	const serverconfig = await setup(
		{ hg38: { PPP: { dataDirs: [PPP] }, Empty: { dataDirs: [] }, Plain: undefined, Bad: { dataDirs: 'files' } } },
		{ 'hg38/Plain': { dataDirs: ['files/hg38/plain'] } }
	)
	const none = { claimedBy: 'none' }
	const of = (file: unknown) => getPathClaims(file, serverconfig)
	test.deepEqual(of('files/hg38/pub/t.bw'), none, 'should find no dataset for a path outside of every folder')
	test.deepEqual(of('files/hg38/ppp2/t.bw'), none, 'should not take a folder whose name starts with the folder')
	test.deepEqual(of('files/hg38'), none, 'should not take a folder above the folder')
	test.deepEqual(of('files/hg38/plain/t.bw'), none, 'should not take dataDirs of an entry without claims')
	test.deepEqual(of('files/hg38/Plain/t.bw'), none, 'should not take a folder with the name of an entry')
	test.deepEqual(of('files/hg38/Empty/t.bw'), none, 'should not take such a folder for claims without a folder')
	test.deepEqual(of('files/t.bw'), none, 'should not take claims that cannot be used')
	for (const file of ['', undefined, 7, null, '/tp/x', `${PPP}/../x`]) {
		test.deepEqual(of(file), none, `should find none for ${JSON.stringify(file)}`)
	}
	test.deepEqual(getPathClaims(TRACK, undefined), none, 'should find none without serverconfig')
	test.deepEqual(
		getPathAloneClaim('files/hg38/pub/t.bw', serverconfig),
		{ path: 'unclaimed' },
		'should say that it is not claimed, for a request without a dataset'
	)
	test.deepEqual(
		getRequestClaim('files/hg38/plain/t.bw', ds('PPP'), never, serverconfig),
		{ path: 'unclaimed' },
		'should say that it is not claimed, for a dataset of a request'
	)
	clearDsClaims()
	test.deepEqual(of(TRACK), none, 'should find none after the claims are cleared')
	test.end()
})

tape('getPathClaims(): a path in a data folder of the claims of one dataset', async test => {
	const shares = [{ path: `${PPP}/demo`, with: '*' as const }]
	const serverconfig = await setup(
		{ hg38: { PPP: { dataDirs: [`${PPP}/`, 'files/hg38/more'], shares }, Skipped: { dataDirs: ['files/hg38/sss'] } } },
		{ 'hg38/Skipped': { skip: true } }
	)
	const one = (dslabel: string, spelling = 'asWritten', s: any[] = []) => ({
		claimedBy: 'one',
		dataset: { genome: 'hg38', dslabel, spelling, shares: s, requiresAuthCred: false }
	})
	const of = (file: string) => getPathClaims(file, serverconfig)
	test.deepEqual(of(TRACK), one('PPP', 'asWritten', shares), 'should find the dataset, with its shares')
	test.deepEqual(of(PPP), one('PPP', 'asWritten', shares), 'should find it for the folder itself')
	test.deepEqual(of('files/hg38/more/a/b'), one('PPP', 'asWritten', shares), 'should find it by another folder')
	test.deepEqual(of(`files//hg38/./ppp/t.bw`), one('PPP', 'asWritten', shares), 'should find it for a longer form')
	test.deepEqual(of('files/hg38/sss/t.bw'), one('Skipped'), 'should find a dataset that is skipped')
	test.deepEqual(
		getPathAloneClaim(TRACK, serverconfig),
		{ path: 'claimed', by: { genome: 'hg38', dslabel: 'PPP', requiresAuthCred: false } },
		'should give the dataset for a request without a dataset, without its shares'
	)
	test.deepEqual(
		getPathAloneClaim('files/hg38/sss/t.bw', serverconfig),
		{ path: 'claimed', by: { genome: 'hg38', dslabel: 'Skipped', requiresAuthCred: false } },
		'also a dataset that is skipped'
	)
	for (const file of ['files/hg38/PPP/t.bw', 'FILES/hg38/ppp/t.bw', 'files/hg38/ｐｐｐ/t.bw']) {
		test.deepEqual(of(file), one('PPP', 'folded', shares), `should find it in another spelling for ${file}`)
		test.deepEqual(getPathAloneClaim(file, serverconfig), { path: 'refused' }, 'should refuse that path')
	}
	clearDsClaims()
	test.end()
})

tape('getPathClaims(): a path in data folders of the claims of more than one dataset', async test => {
	// neither is then loaded, and each keeps its claims
	const serverconfig = await setup({
		hg38: { ZZZ: { dataDirs: ['files/hg38/two', 'files/hg38/zzz'] }, YYY: { dataDirs: ['files/hg38/TWO/in'] } }
	})
	const several = { claimedBy: 'several' }
	test.deepEqual(getPathClaims('files/hg38/two/in/t.dat', serverconfig), several, 'should find more than one')
	test.deepEqual(getPathClaims('files/hg38/TWO/in/t.dat', serverconfig), several, 'also in the other spelling')
	test.deepEqual(
		getPathAloneClaim('files/hg38/two/in/t.dat', serverconfig),
		{ path: 'refused' },
		'should refuse that path for a request without a dataset'
	)
	test.equal(getPathClaims('files/hg38/two/t.dat', serverconfig).claimedBy, 'one', 'should find one above it')
	for (const name of ['ZZZ', 'YYY', 'Other']) {
		test.deepEqual(
			getRequestClaim('files/hg38/two/in/t.dat', ds(name), () => true, serverconfig),
			refused,
			`should refuse it for a request of ${name}`
		)
	}
	clearDsClaims()
	test.end()
})

tape('getPathClaims(): entries with the same genome and name', async test => {
	const serverconfig = await setup({
		hg38: {
			Same: [
				{ dataDirs: ['files/hg38/s1'], shares: [{ path: 'files/hg38/s1/a', with: ['OOO'] }] },
				{ dataDirs: ['files/hg38/s1', 'files/hg38/s2'], shares: [{ path: 'files/hg38/s1/b', with: ['OOO'] }] },
				undefined
			]
		},
		hg19: { Same: { dataDirs: ['files/hg19/s'] } }
	})
	const claims = getPathClaims('files/hg38/s1/a/t.bw', serverconfig)
	test.equal(claims.claimedBy, 'one', 'should find them as one dataset')
	test.equal(claims.claimedBy == 'one' && claims.dataset.shares.length, 2, 'should have the shares of both')
	const of = (file: string, dataset: any) => getRequestClaim(file, dataset, never, serverconfig)
	test.deepEqual(of('files/hg38/s2/t.bw', ds('Same')), { path: 'own' }, 'should be the path of that dataset')
	test.deepEqual(of('files/hg38/s2/t.bw', ds('Same', 'hg19')), refused, 'should not be of its name in another genome')
	for (const dir of ['a', 'b']) {
		test.equal(of(`files/hg38/s1/${dir}/t.bw`, ds('OOO')).path, 'shared', `should share by the share of each: ${dir}`)
	}
	clearDsClaims()
	test.end()
})

tape('getRequestClaim(): the dataset of the claims, and a dataset that they do not share with', async test => {
	const serverconfig = await setup(
		{ hg38: { PPP: { dataDirs: [PPP] }, OOO: { dataDirs: ['files/hg38/ooo'] }, Skipped: { dataDirs: ['files/s'] } } },
		{ 'hg38/Skipped': { skip: true } }
	)
	const of = (file: string, dataset: any) => getRequestClaim(file, dataset, () => true, serverconfig)
	test.deepEqual(of(TRACK, ds('PPP')), { path: 'own' }, 'should be the path of the dataset of the claims')
	test.deepEqual(of(TRACK, ds('OOO')), refused, 'should not be a path of another dataset')
	test.deepEqual(of(TRACK, ds('ppp')), refused, 'should not be of a dataset whose name differs in letter case')
	test.deepEqual(of(TRACK, ds('PPP', 'hg19')), refused, 'should not be of a dataset of another genome')
	test.deepEqual(of('files/s/t.bw', ds('OOO')), refused, 'should not be of another one when its dataset is skipped')
	test.deepEqual(of('files/hg38/PPP/t.bw', ds('PPP')), refused, 'should not be its own path in another spelling')
	clearDsClaims()
	test.end()
})

tape('getRequestClaim(): the path of a share', async test => {
	test.deepEqual(await claimFor([{ path: PPP, with: ['OOO'] }]), sharedByPPP, 'should share a folder of dataDirs')
	test.deepEqual(await claimFor([{ path: `${PPP}/`, with: ['OOO'] }]), sharedByPPP, 'also with a trailing slash')
	test.deepEqual(await claimFor([{ path: TRACK, with: ['OOO'] }]), sharedByPPP, 'should share one file')
	test.deepEqual(await claimFor([{ path: `${PPP}/sub`, with: '*' }]), refused, 'should not share by another folder')
	test.deepEqual(await claimFor([{ path: `${PPP}/t`, with: '*' }]), refused, 'should compare whole path segments')
	test.deepEqual(await claimFor([{ path: `${PPP}/*`, with: '*' }]), refused, 'should not read a share as a pattern')
	test.deepEqual(await claimFor([]), refused, 'should not share without a share')
	test.deepEqual(await claimFor(undefined), refused, 'nor without shares')
	test.deepEqual(
		await claimFor([{ path: PPP, with: ['OOO'] }], ds('OOO'), never, 'files/hg38/PPP/t.bw'),
		refused,
		'should not share a path that is in the folder only in another spelling'
	)
	test.deepEqual(
		await claimFor([
			{ path: `${PPP}/sub`, with: '*' },
			{ path: PPP, with: ['OOO'] }
		]),
		sharedByPPP,
		'should share when any share has the path'
	)
	// claims with such a share cannot be used, so the folder is then in no claims
	for (const path of ['files/hg38/PPP', 'files/hg38', 'files/hg38/ooo']) {
		test.deepEqual(
			await claimFor([{ path, with: '*' }]),
			{ path: 'unclaimed' },
			`should have no claims with the share of "${path}"`
		)
	}
	clearDsClaims()
	test.end()
})

tape('getRequestClaim(): the datasets that a share names', async test => {
	const with_ = (names: any) => [{ path: PPP, with: names }]
	test.deepEqual(await claimFor(with_('*')), sharedByPPP, 'should share with every dataset by "*"')
	test.deepEqual(await claimFor(with_('*'), ds('Any', 'hg19')), sharedByPPP, 'also of another genome')
	test.deepEqual(await claimFor(with_(['OOO'])), sharedByPPP, 'should share with a dataset of its genome by name')
	test.deepEqual(await claimFor(with_(['OOO']), ds('OOO', 'hg19')), refused, 'not with that name in another genome')
	test.deepEqual(await claimFor(with_(['hg19/OOO']), ds('OOO', 'hg19')), sharedByPPP, 'should share by genome/name')
	test.deepEqual(await claimFor(with_(['hg19/OOO'])), refused, 'not with that name in its own genome')
	test.deepEqual(await claimFor(with_(['hg38/OOO'])), sharedByPPP, 'should share by genome/name in its own genome')
	test.deepEqual(
		await claimFor(with_(['ZZZ', 'ooo', 'OOO2'])),
		refused,
		'should not share with a dataset it does not name'
	)
	test.deepEqual(await claimFor(with_([])), refused, 'should not share with an empty list')
	test.deepEqual(await claimFor(with_(['*'])), refused, 'should not read "*" in a list as every dataset')
	test.deepEqual(await claimFor(with_(['x/B']), ds('B', 'x')), sharedByPPP, 'should share with the dataset B of x')
	clearDsClaims()
	test.end()
})

tape('getRequestClaim(): a share with onlyIfProtected', async test => {
	const shares = [{ path: PPP, with: ['OOO'], onlyIfProtected: true }]
	test.deepEqual(await claimFor(shares), refused, 'should not share with a dataset without a credential')
	test.deepEqual(await claimFor(shares, ds('OOO'), () => true), sharedByPPP, 'should share with one that has')
	test.deepEqual(
		await claimFor(shares, ds('OOO'), (() => 1) as any),
		refused,
		'should not for a value that is not true'
	)
	test.deepEqual(
		await claimFor([{ path: PPP, with: '*', onlyIfProtected: false }]),
		sharedByPPP,
		'should share without it when it is false'
	)
	let asked = 0
	const count = () => !!++asked
	await claimFor([{ path: PPP, with: ['OOO'] }], ds('OOO'), count)
	await claimFor(shares, ds('ZZZ'), count)
	await claimFor(shares, ds('PPP'), count)
	test.equal(asked, 0, 'should not ask for the credential when no share asks for it')
	clearDsClaims()
	test.end()
})

tape('getRequestClaim(): a path that is a path of no dataset', async test => {
	// ZZZ shares the folder that both have: it is still refused
	const serverconfig = await setup({
		hg38: {
			ZZZ: { dataDirs: ['files/hg38/two'], shares: [{ path: 'files/hg38/two', with: '*' }] },
			YYY: { dataDirs: ['files/hg38/two'] },
			PPP: { dataDirs: [PPP], shares: [{ path: PPP, with: '*' }] }
		}
	})
	const of = (file: string, name: string) => getRequestClaim(file, ds(name), () => true, serverconfig)
	for (const name of ['ZZZ', 'YYY', 'PPP']) {
		test.deepEqual(of('files/hg38/two/t.dat', name), refused, `should refuse a path of two datasets for ${name}`)
	}
	test.deepEqual(of('files/hg38/PPP/t.bw', 'ZZZ'), refused, 'should refuse a shared path in another spelling')
	test.deepEqual(of(TRACK, 'ZZZ'), sharedByPPP, 'should share it as written')
	clearDsClaims()
	test.end()
})

tape('getPathAloneClaim(): the dataset of the claims, for a request without a dataset', async test => {
	const serverconfig = await setup({
		hg38: {
			PPP: { dataDirs: [`${PPP}/`], shares: [{ path: PPP, with: '*' }], requiresAuthCred: true },
			OOO: { dataDirs: ['files/hg38/ooo'], requiresAuthCred: false },
			Plain: { dataDirs: ['files/hg38/plain'] },
			Twice: [{ dataDirs: ['files/hg38/one'] }, { dataDirs: ['files/hg38/other'], requiresAuthCred: true }]
		}
	})
	const by = (dslabel: string, requiresAuthCred: boolean) => ({
		path: 'claimed',
		by: { genome: 'hg38', dslabel, requiresAuthCred }
	})
	const of = (file: unknown) => getPathAloneClaim(file, serverconfig)
	test.deepEqual(of(TRACK), by('PPP', true), 'should give the dataset, and that its claims require a credential')
	test.deepEqual(of('files/hg38/ooo/t.bw'), by('OOO', false), 'should give that its claims do not')
	test.deepEqual(of('files/hg38/plain/t.bw'), by('Plain', false), 'also for claims that do not say')
	test.deepEqual(of('files/hg38/one/t.bw'), by('Twice', true), 'should take it from any entry with the name')
	test.deepEqual(of('files/hg38/other/t.bw'), by('Twice', true), 'also for the folder of that entry')
	test.deepEqual(of('files/hg38/PPP/t.bw'), refused, 'should refuse a path in a folder only in other letter case')
	test.deepEqual(of('files/hg38/ｏｏｏ/t.bw'), refused, 'also only in another form of its letters')
	for (const file of ['files/hg38/pub/t.bw', 'files/hg38', '', undefined, `${PPP}/../x`]) {
		test.deepEqual(of(file), { path: 'unclaimed' }, `should say that ${JSON.stringify(file)} is not claimed`)
	}
	clearDsClaims()
	test.end()
})

tape('claimsRequireCredential(): the claims of a dataset, by its genome and name', async test => {
	const serverconfig = await setup(
		{
			hg38: {
				PPP: { dataDirs: [PPP], requiresAuthCred: true },
				OOO: { dataDirs: ['files/hg38/ooo'], requiresAuthCred: false },
				Plain: { dataDirs: [] },
				Empty: { dataDirs: [], requiresAuthCred: true },
				None: undefined,
				Bad: { dataDirs: 'files', requiresAuthCred: true },
				Twice: [{ dataDirs: ['files/hg38/one'] }, { dataDirs: ['files/hg38/other'], requiresAuthCred: true }]
			},
			hg19: { PPP: { dataDirs: ['files/hg19/ppp'] } }
		},
		{ 'hg38/None': { requiresAuthCred: true } }
	)
	const of = (dslabel: string, genome?: string) => claimsRequireCredential(ds(dslabel, genome), serverconfig)
	test.equal(of('PPP'), true, 'should be true for claims that say so')
	test.equal(of('OOO'), false, 'should be false for claims that say that it does not')
	test.equal(of('Plain'), false, 'also for claims that do not say')
	test.equal(of('Empty'), true, 'should be true for claims without a data folder')
	test.equal(of('Twice'), true, 'should take it from any entry with the name')
	test.equal(of('PPP', 'hg19'), false, 'should not take it from a dataset with that name of another genome')
	test.equal(of('ppp'), false, 'nor from one whose name differs in letter case')
	test.equal(of('None'), false, 'should be false for an entry without claims, whatever the entry says')
	test.equal(of('Bad'), false, 'also for claims that cannot be used')
	test.equal(of('Unknown'), false, 'also for a dataset that is no entry')
	test.equal(claimsRequireCredential(ds('PPP'), undefined), false, 'also without serverconfig')
	clearDsClaims()
	test.equal(of('PPP'), false, 'should be false after the claims are cleared')
	test.end()
})

tape('getLinkClaim(): the path on disk of a link, for a request without a dataset', async test => {
	const serverconfig = await setup({
		hg38: {
			PPP: { dataDirs: [PPP, 'files/hg38/more'] },
			OOO: { dataDirs: ['files/hg38/ooo'] },
			Twice: [{ dataDirs: ['files/hg38/one'] }, { dataDirs: ['files/hg38/other'] }],
			ZZZ: { dataDirs: ['files/hg38/two'] },
			YYY: { dataDirs: ['files/hg38/two/in'] }
		},
		hg19: { PPP: { dataDirs: ['files/hg19/ppp'] } }
	})
	const of = (file: unknown, onDisk: unknown) => getLinkClaim(file, onDisk, serverconfig).onDisk
	const pub = 'files/hg38/pub/t.bw'
	test.equal(of(pub, 'files/hg38/pub/u.bw'), 'unclaimed', 'should say so for a path on disk in no folder of claims')
	test.equal(of(TRACK, pub), 'unclaimed', 'also from a path in a folder of claims')
	test.equal(of(TRACK, undefined), 'unclaimed', 'also for a value that is not a path')
	test.equal(of(TRACK, `${PPP}/u.bw`), 'same', 'should take a path on disk in the folder of the same dataset')
	test.equal(of(TRACK, 'files/hg38/more/u.bw'), 'same', 'also in another folder of that dataset')
	test.equal(of('files/hg38/one/t.bw', 'files/hg38/other/t.bw'), 'same', 'also of another entry with its name')
	test.equal(of(pub, TRACK), 'refused', 'should refuse one in a folder of claims, from a path in none')
	test.equal(of(undefined, TRACK), 'refused', 'also from a value that is not a path')
	test.equal(of('files/hg38/ooo/t.bw', TRACK), 'refused', 'should refuse one in the folder of another dataset')
	test.equal(of('files/hg19/ppp/t.bw', TRACK), 'refused', 'also of a dataset with that name of another genome')
	test.equal(of(TRACK, 'files/hg38/PPP/u.bw'), 'refused', 'should refuse one in a folder only in another spelling')
	test.equal(of(TRACK, 'files/hg38/two/in/t.bw'), 'refused', 'should refuse one in folders of two datasets')
	test.equal(of('files/hg38/two/in/t.bw', 'files/hg38/two/t.bw'), 'refused', 'also from a path in such folders')
	test.equal(of('files/hg38/PPP/t.bw', TRACK), 'refused', 'also from a path in the folder only in another spelling')
	clearDsClaims()
	test.equal(of(pub, TRACK), 'unclaimed', 'should say so after the claims are cleared')
	test.end()
})
