import tape from 'tape'
import { bampileload } from '../block.tk.bampile.js'
import { setAuth, setTokenByDsRoute } from '#common/dofetch'
import { recordRequests } from './trackRequests.helpers.ts'

/*
Tests:
	the request of a bampile track
*/

const dslabel = 'BampileSpec'

// Loads a bampile track, and returns its request and the error that the track shows
async function load(tk: any) {
	let shown: (error?: string) => void
	const done = new Promise<string | undefined>(resolve => (shown = resolve))
	// the parts of a block that the track uses to load
	const block = {
		genome: { name: 'hg38-test' },
		regionspace: 10,
		width: 800,
		tkarg_rglst: () => [{ chr: 'chr17', start: 100, stop: 900, width: 800 }],
		tkcloakon: () => {},
		tkcloakoff: (_tk, arg) => shown(arg?.error),
		block_setheight: () => {}
	}
	let error: string | undefined
	const requests = await recordRequests(
		() => ({ error: 'cannot read' }),
		async () => {
			bampileload({ fineheight: 100, allheight: 50, midpad: 15, fineymax: 50, ...tk }, block)
			error = await done
		}
	)
	return { request: requests[0], count: requests.length, error }
}

tape('\n', test => {
	test.comment('-***- src/block.tk.bampile -***-')
	test.end()
})

tape('the request of a bampile track', async test => {
	// the values of a request are compared whole, and a request has no embedder when no dataset requires a login:
	// a spec that ran before in the same page may have left one that does
	setAuth({ dsAuth: [] })
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	// the values of the request as the server reads them from its URL
	const values = {
		genome: 'hg38-test',
		fineheight: '100',
		allheight: '50',
		midpad: '15',
		fineymax: '50',
		regionspace: '10',
		width: '800',
		rglst: '[{"chr":"chr17","start":100,"stop":900,"width":800}]'
	}
	{
		const { request, count, error } = await load({ file: 'custom/a&b.gz', usegrade: 'grade 1' })
		test.equal(count, 1, 'should send one request')
		test.equal(request.route, 'tkbampile', 'should send it to the route of the track')
		test.deepEqual(
			request.q,
			{ ...values, usegrade: 'grade 1', file: 'custom/a&b.gz' },
			'should send the values of a track without a dataset, and no dataset'
		)
		test.notOk('authorization' in request.headers, 'should send no session for it')
		test.equal(error, 'cannot read', 'should show the error of the response in the track')
	}
	{
		const { request } = await load({ url: 'https://host.example/a.gz' })
		test.deepEqual(request.q, { ...values, url: 'https://host.example/a.gz' }, 'should send the URL of a track')
	}
	{
		const { request } = await load({ file: 'ds/a.gz', fileDslabel: dslabel })
		test.deepEqual(
			request.q,
			{ ...values, file: 'ds/a.gz', dslabel },
			'should send the dataset of a track that is made from its files'
		)
		test.equal(request.headers.authorization, `Bearer ${btoa('session-jwt')}`, 'should send its session')
	}
	setTokenByDsRoute(dslabel, 'termdb')
	test.end()
})
