import tape from 'tape'
import svgLegend from '../svg.legend'
import { select } from 'd3-selection'
/**
 Tests: 
	default behavior
	color scale menus are removed when the legend is rendered again
 */
tape('default behavior', test => {
	test.timeoutAfter(100)
	test.plan(3)

	const width = 300
	const height = 300
	const svg = select('body').append('svg').attr('width', width).attr('height', height).attr('overflow', 'visible')
	const holder = svg.append('g').attr('transform', 'translate(100,0)')
	const legendRenderer = svgLegend({
		holder,
		rectFillFxn: d => d.color,
		iconStroke: '#aaa',
		handlers: {
			legend: {
				click: () => tape.pass('should trigger the legend click callback')
			}
		}
	})

	const legendData = [
		{
			name: 'Legend group 1',
			items: [
				{
					termid: 'mutation class',
					key: 'F',
					text: 'Frameshift',
					color: 'blue',
					order: 0,
					border: '1px solid #ccc'
				},
				{
					termid: 'mutation class',
					key: 'M',
					text: 'Missense',
					color: 'red',
					order: 1,
					border: '1px solid #ccc'
				}
			]
		}
	]

	legendRenderer(legendData)
	test.equal(holder.selectAll(':scope>g').size(), legendData.length, 'should have the expected number of legend groups')
	test.equal(
		holder
			.selectAll('text')
			.filter(t => t.color || t.key)
			.size(),
		legendData.reduce((sum, d) => sum + d.items.length, 0),
		'should have the expected number of legend items'
	)
	test.equal(
		holder
			.selectAll('rect')
			.filter(function (t) {
				return t.color === select(this).attr('fill')
			})
			.size(),
		legendData.reduce((sum, d) => sum + d.items.length, 0),
		'should have the expected color for each legend item'
	)
	if (test._ok) holder.remove()
	test.end()
})

tape('color scale menus are removed when the legend is rendered again', test => {
	test.timeoutAfter(1000)
	const svg = select('body').append('svg').attr('width', 400).attr('height', 100).attr('overflow', 'visible')
	const holder = svg.append('g')
	const legendRenderer = svgLegend({ holder })
	const getData = () => [
		{
			items: ['a', 'b'].map(key => ({
				key,
				text: key,
				width: 100,
				domain: [0, 10],
				colors: ['white', 'red'],
				numericInputs: { cutoffMode: 'auto', callback: () => {} }
			}))
		}
	]
	const overrides = { settings: { dimensions: { xOffset: 0 } } }
	const menuNum = () => document.querySelectorAll('.sja_menu_div').length
	const before = menuNum()
	legendRenderer(getData(), overrides)
	test.equal(menuNum(), before + 2, 'should have one menu per color scale')
	legendRenderer(getData(), overrides)
	legendRenderer(getData(), overrides)
	test.equal(menuNum(), before + 2, 'should still have one menu per color scale after rendering again')
	legendRenderer([], overrides)
	test.equal(menuNum(), before, 'should have no menu left when the legend has no item')

	if (test._ok) svg.remove()
	test.end()
})

/*
// position will be determined by holder.attr('transform'), so no need to test?
tape('vertical layout')
tape('legend group for symbol/icon shapes')
*/
