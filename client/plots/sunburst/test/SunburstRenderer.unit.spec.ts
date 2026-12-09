import tape from 'tape'
import { select } from 'd3-selection'
import { SunburstRenderer, type SunNode } from '../SunburstRenderer.ts'

/*
Tests:
	Fan out the wedges of the first tree, and draw a later tree in place
	Keep the fan-out for the first tree with wedges
	Draw the wedges in place when the chart is rebuilt during the fan-out
	Draw no divider on a wedge too thin for it
*/

/*************************
 reusable helper functions
**************************/

function getRenderer() {
	const holder = select('body').append('div')
	const renderer = new SunburstRenderer({
		holder,
		unit: { one: 'sample', many: 'samples' },
		rootName: 'All samples',
		hooks: { onClick: () => {}, isSelected: () => false, tooltip: () => {}, onFocus: () => {} }
	})
	return { holder, renderer }
}

const getTree = (): SunNode => ({
	name: 'root',
	children: [
		{
			name: 'A',
			level: 'Ring 1',
			children: [
				{ name: 'A1', level: 'Ring 2', value: 3 },
				{ name: 'A2', level: 'Ring 2', value: 1 }
			]
		},
		{ name: 'B', level: 'Ring 1', value: 4 }
	]
})

/** resolves with the first truthy value of `get()`, checked every 50ms; rejects after `maxTime` */
async function waitFor(get: () => any, maxTime = 5000) {
	const start = Date.now()
	for (;;) {
		const v = get()
		if (v) return v
		if (Date.now() - start > maxTime) throw `waitFor() timed out: ${get}`
		await new Promise(r => setTimeout(r, 50))
	}
}

/** the nodes of the wedges, ring by ring */
const wedges = (renderer: SunburstRenderer) =>
	renderer.root.descendants().slice(1) as { data: SunNode; current: any; target: any; x0: number; x1: number }[]
const closed = (renderer: SunburstRenderer) => wedges(renderer).every(d => d.current.x0 == 0 && d.current.x1 == 0)
/** whether every wedge is drawn at its own angles around the root */
const inPlace = (renderer: SunburstRenderer) =>
	wedges(renderer).every(d => d.current.x0 == d.x0 && d.current.x1 == d.x1) &&
	renderer.dom.paths.filter((d: any, i: number, els: any[]) => els[i].getAttribute('d') != renderer.arc(d)).empty()
const attrs = (renderer: SunburstRenderer, name: string) =>
	renderer.dom.paths.nodes().map((el: any) => el.getAttribute(name))

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- plots/sunburst/SunburstRenderer -***-')
	test.end()
})

tape('Fan out the wedges of the first tree, and draw a later tree in place', async test => {
	test.timeoutAfter(10000)
	const { holder, renderer } = getRenderer()
	renderer.setTree(getTree())
	test.equal(wedges(renderer).length, 4, 'Should draw a wedge per node')
	test.ok(closed(renderer), 'Should start every wedge closed at 12 o’clock')
	test.ok(
		renderer.dom.paths
			.filter((d: any, i: number, els: any[]) => els[i].getAttribute('d') != renderer.arc(d.current))
			.empty(),
		'Should draw the wedges closed before the first frame'
	)
	test.deepEqual(attrs(renderer, 'fill-opacity'), ['1', '1', '1', '1'], 'Should show the wedges from the start')
	test.deepEqual(
		attrs(renderer, 'pointer-events'),
		['none', 'none', 'none', 'none'],
		'Should not take pointer events on the moving wedges'
	)
	await waitFor(() => attrs(renderer, 'pointer-events').every(v => v == 'auto')).catch(() => undefined)
	// the wedges write their last frame a tick after the transition's end
	await waitFor(() => inPlace(renderer)).catch(() => undefined)
	test.ok(inPlace(renderer), 'Should fan the wedges out to their places')
	test.deepEqual(
		attrs(renderer, 'pointer-events'),
		['auto', 'auto', 'auto', 'auto'],
		'Should take pointer events on the wedges again'
	)
	test.equal(
		renderer.dom.labels.filter((d: any, i: number, els: any[]) => els[i].getAttribute('fill-opacity') != '1').size(),
		0,
		'Should fade in the labels'
	)

	renderer.setTree(getTree())
	test.ok(inPlace(renderer), 'Should draw a later tree in place')
	test.deepEqual(
		attrs(renderer, 'pointer-events'),
		['auto', 'auto', 'auto', 'auto'],
		'Should take pointer events on the wedges of a later tree at once'
	)
	renderer.destroy()
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Keep the fan-out for the first tree with wedges', test => {
	const { holder, renderer } = getRenderer()
	renderer.setTree({ name: 'root', children: [] })
	test.equal(renderer.fannedOut, false, 'Should not fan out a tree without wedges')
	renderer.setTree(getTree())
	test.ok(closed(renderer), 'Should fan out the first tree with wedges')
	renderer.destroy()
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Draw the wedges in place when the chart is rebuilt during the fan-out', async test => {
	test.timeoutAfter(5000)
	const { holder, renderer } = getRenderer()
	renderer.setTree(getTree())
	renderer.setRings(1)
	test.ok(inPlace(renderer), 'Should draw the wedges in place')
	// long enough for an interrupted fan-out, if it still ran, to move the wedges or end
	await new Promise(r => setTimeout(r, 1000))
	test.ok(inPlace(renderer), 'Should leave the wedges in place')
	test.deepEqual(
		attrs(renderer, 'pointer-events'),
		// the wedges are listed ring by ring
		['auto', 'auto', 'none', 'none'],
		'Should take pointer events on the wedges of the one shown ring'
	)
	renderer.destroy()
	if (test['_ok']) holder.remove()
	test.end()
})

tape('Draw no divider on a wedge too thin for it', test => {
	const { holder, renderer } = getRenderer()
	renderer.setRings(3)
	renderer.setTree(getTree())
	const wedge = renderer.root.children[0]
	// in the third ring of the chart
	test.equal(
		renderer.strokeWidth(wedge, { x0: 0, x1: 0.001, y0: 2, y1: 3 }),
		0,
		'Should draw no divider on a wedge too thin for it'
	)
	test.equal(
		renderer.strokeWidth(wedge, { x0: 0, x1: 0.5, y0: 2, y1: 3 }),
		1,
		'Should draw the divider on a wider wedge'
	)
	renderer.destroy()
	if (test['_ok']) holder.remove()
	test.end()
})
