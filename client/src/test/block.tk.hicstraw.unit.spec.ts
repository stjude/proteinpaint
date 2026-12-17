import tape from 'tape'
import { select } from 'd3-selection'
import { loadTk } from '../block.tk.hicstraw.ts'
import { setTokenByDsRoute } from '#common/dofetch'
import { recordRequests, type RecordedRequest } from './trackRequests.helpers.ts'

/*
Tests:
	the files of a hic track of a dataset
	the files of a hic track without a dataset
*/

const dslabel = 'HicSpec'

/* Loads a hic track that is already initialized, in a view of 1000 bp, and returns its requests and the error
that the track shows. A track with a resolution of 1 bp is loaded at that resolution; one without is loaded by
enzyme fragment, with the fragment file of the genome. */
async function load(tk: any, respond: (req: RecordedRequest) => any) {
	const holder = select(document.body).append('div')
	tk.label_resolution = holder.append('div')
	let shown: (error?: string) => void
	const done = new Promise<string | undefined>(resolve => (shown = resolve))
	// the parts of a block that the track uses to load
	const block = {
		genome: { name: 'hg38-test' },
		rglst: [{ chr: 'chr1', start: 0, stop: 1000, width: 800 }],
		startidx: 0,
		stopidx: 0,
		subpanels: [],
		regionspace: 10,
		tkcloakon: () => {},
		tkcloakoff: (_tk, arg) => shown(arg?.error),
		block_setheight: () => {}
	}
	let error: string | undefined
	const requests = await recordRequests(respond, async () => {
		loadTk(tk, block)
		error = await done
	})
	return { requests, error, holder }
}

tape('\n', test => {
	test.comment('-***- src/block.tk.hicstraw -***-')
	test.end()
})

tape('the files of a hic track of a dataset', async test => {
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	const authorization = `Bearer ${btoa('session-jwt')}`
	{
		const tk = {
			name: 'hic by fragment',
			file: 'ds/a.hic',
			fileDslabel: dslabel,
			hic: { bpresolution: [1000000], fragresolution: [5], enzymefile: 'anno/enzyme.gz' }
		}
		const { requests, error, holder } = await load(tk, () => ({ error: 'no fragment' }))
		test.deepEqual(
			requests.map(r => [r.route, r.q.file, r.q.genome]),
			[['tkbedj', 'anno/enzyme.gz', 'hg38-test']],
			'should request the enzyme fragment file of the genome'
		)
		test.notOk('dslabel' in requests[0].q, 'should not name the dataset of the track in that request')
		test.notOk('authorization' in requests[0].headers, 'should not send the session of the dataset with it')
		test.equal(error, 'no fragment', 'should show the error of the response in the track')
		if (test['_ok']) holder.remove()
	}
	{
		const tk = {
			name: 'hic by bp',
			file: 'ds/b.hic',
			fileDslabel: dslabel,
			hic: { bpresolution: [1], fragresolution: [] },
			domainoverlay: { inuse: true, file: 'ds/domains.gz' }
		}
		const { requests, error, holder } = await load(tk, req =>
			req.route == 'hicdata' ? { status: 401, kind: 'loginRequired', error: 'expired session', dslabel } : { items: [] }
		)
		test.deepEqual(
			requests.map(r => [r.route, r.q.file, r.q.genome, r.q.dslabel, r.headers.authorization]),
			[
				['tkbedj', 'ds/domains.gz', 'hg38-test', dslabel, authorization],
				['hicdata', 'ds/b.hic', 'hg38-test', dslabel, authorization]
			],
			'should request the domains and the data of the track as files of the dataset, with its session'
		)
		test.equal(error, `dataset ${dslabel}: expired session`, 'should show which dataset requires a login')
		if (test['_ok']) holder.remove()
	}
	{
		const tk = { name: 'hic of a bed file', bedfile: 'ds/c.bed.gz', fileDslabel: dslabel, hic: {} }
		const { requests, holder } = await load(tk, () => ({ error: 'stop' }))
		test.deepEqual(
			requests.map(r => [r.route, r.q.file, r.q.dslabel, r.headers.authorization]),
			[['tkbedj', 'ds/c.bed.gz', dslabel, authorization]],
			'should request the bed file of the track as a file of the dataset'
		)
		if (test['_ok']) holder.remove()
	}
	setTokenByDsRoute(dslabel, 'termdb')
	test.end()
})

tape('the files of a hic track without a dataset', async test => {
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	const tk = {
		name: 'custom hic',
		file: 'custom/d.hic',
		hic: { bpresolution: [1], fragresolution: [] },
		domainoverlay: { inuse: true, file: 'custom/domains.gz' }
	}
	const { requests, error, holder } = await load(tk, req =>
		req.route == 'hicdata' ? { error: 'cannot read' } : { items: [] }
	)
	setTokenByDsRoute(dslabel, 'termdb')
	test.deepEqual(
		requests.map(r => [r.route, r.q.file]),
		[
			['tkbedj', 'custom/domains.gz'],
			['hicdata', 'custom/d.hic']
		],
		'should request the domains and the data of the track'
	)
	test.notOk(
		requests.some(r => 'dslabel' in r.q || 'authorization' in r.headers),
		'should name no dataset and send no session'
	)
	test.notOk('genome' in requests[1].q, 'should send the data request without a genome, as before')
	test.equal(error, 'cannot read', 'should show the error of the response in the track')
	if (test['_ok']) holder.remove()
	test.end()
})
