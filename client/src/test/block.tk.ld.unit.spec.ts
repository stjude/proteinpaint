import tape from 'tape'
import { select } from 'd3-selection'
import { loadTk } from '../block.tk.ld.js'
import { setAuth, setTokenByDsRoute } from '#common/dofetch'
import { recordRequests } from './trackRequests.helpers.ts'

/*
Tests:
	the request of an LD track
	an LD track shows the image of the response
*/

// the label of a dataset that only these tests use, so that its saved session is not one of another test
const dslabel = 'LdSpec'

const rglst = [{ chr: 'chr17', start: 100, stop: 900, width: 800 }]

// the image of a response: a 1x1 png
function getImageSrc() {
	const canvas = document.createElement('canvas')
	canvas.width = canvas.height = 1
	return canvas.toDataURL('image/png')
}

// Loads an LD track that was made before, and returns its requests, the error that the track shows, and its holder.
// Each load of these tests has its own track name: dofetch3() answers a request that it has sent before from its cache.
async function load(tk: any, respond: () => any) {
	const holder = select(document.body).append('div')
	let error: string | undefined
	// the parts of a block that the track uses to load
	const block = {
		genome: { name: 'hg38-test' },
		width: 800,
		tkarg_rglst: () => rglst,
		tkcloakon: () => {},
		tkcloakoff: (_tk, arg) => (error = arg?.error),
		block_setheight: () => {}
	}
	const track = { toppad: 5, bottompad: 5, rglstG: holder.append('svg').append('g'), ...tk }
	const requests = await recordRequests(respond, () => loadTk(track, block))
	return { request: requests[0], count: requests.length, error, holder, track }
}

tape('\n', test => {
	test.comment('-***- src/block.tk.ld -***-')
	test.end()
})

tape('the request of an LD track', async test => {
	// the values of a request are compared whole, and a request has no embedder when no dataset requires a login:
	// a spec that ran before in the same page may have left one that does
	setAuth({ dsAuth: [] })
	setTokenByDsRoute(dslabel, 'termdb', 'session-jwt')
	// the view of the block, which every request has
	const view = { rglst, width: 800, devicePixelRatio: window.devicePixelRatio > 1 ? window.devicePixelRatio : 1 }
	function respond() {
		return { error: 'cannot read' }
	}
	{
		const { request, count, error, holder } = await load({ type: 'ld', name: 'Custom', file: 'custom/ld.gz' }, respond)
		test.equal(count, 1, 'should send one request')
		test.equal(request.route, 'tkld', 'should send it to the route of the track')
		test.deepEqual(
			request.q,
			{ ...view, genome: 'hg38-test', file: 'custom/ld.gz' },
			'should send the file of a custom track, and no dataset or name'
		)
		test.notOk('authorization' in request.headers, 'should send no session for it')
		test.equal(error, 'cannot read', 'should show the error of the response in the track')
		if (test['_ok']) holder.remove()
	}
	{
		const { request, count, holder } = await load({ type: 'ld', name: 'European ancestry', dslabel }, respond)
		test.equal(count, 1, 'should send one request for a track of a dataset')
		test.deepEqual(
			request.q,
			{ ...view, genome: 'hg38-test', dslabel, name: 'European ancestry' },
			'should send the dataset and the name of a track of a dataset, and no file'
		)
		test.equal(request.headers.authorization, `Bearer ${btoa('session-jwt')}`, 'should send the session of the dataset')
		if (test['_ok']) holder.remove()
	}
	{
		// as a track that was made by an earlier version of the code, from a config with the file
		const tk = { type: 'ld', name: 'African ancestry', dslabel, file: 'ds/ld.gz' }
		const { request, holder } = await load(tk, respond)
		test.deepEqual(
			request.q,
			{ ...view, genome: 'hg38-test', dslabel, name: 'African ancestry' },
			'should not send a file for a track of a dataset that has one'
		)
		if (test['_ok']) holder.remove()
	}
	{
		const { error, holder } = await load({ type: 'ld', name: 'Login required', dslabel }, () => ({
			status: 401,
			kind: 'loginRequired',
			error: 'requires a login',
			dslabel
		}))
		test.equal(error, `dataset ${dslabel}: requires a login`, 'should show which dataset requires a login')
		if (test['_ok']) holder.remove()
	}
	setTokenByDsRoute(dslabel, 'termdb')
	test.end()
})

tape('an LD track shows the image of the response', async test => {
	const src = getImageSrc()
	const respond = () => ({ rglst: [{ ...rglst[0], img: { height: 60, src } }] })
	const { error, holder, track } = await load({ type: 'ld', name: 'With an image', dslabel }, respond)
	test.equal(error, undefined, 'should show no error')
	const image = holder.select('image')
	test.deepEqual(
		[image.attr('width'), image.attr('height'), image.attr('xlink:href')],
		['800', '60', src],
		'should show the image of the region, with its size'
	)
	test.equal(track.height_main, 70, 'should set the height of the track to that of the image and its padding')
	if (test['_ok']) holder.remove()
	test.end()
})
