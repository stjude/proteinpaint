import tape from 'tape'
import { getSeriesTip } from '../svgSeriesTips'
import { select } from 'd3-selection'
import { scaleLinear } from 'd3-scale'
import 'd3-transition' // adds selection.transition(), which Menu.show() calls
import { Menu } from '#dom/menu'
/*
 Tests: 
	default behavior
	table of labeled series
	series without a label
 */

tape('\n', test => {
	test.comment('-***- dom/svgSeriesTips.unit.spec -***-')
	test.end()
})

tape('default behavior', test => {
	const width = 400
	const height = 350
	const svg = select('body')
		.append('div')
		.style('position', 'fixed')
		.style('bottom', 50)
		.style('left', 50)
		.append('svg')
		.attr('width', width)
		.attr('height', height)
		.style('margin', '20px')
		.style('fill', 'transparent')
		.style('stroke', '#000')
	const line = svg.append('line').style('stroke', '#000').style('stroke-width', '1px')
	const rect = svg.append('rect').attr('x', 0).attr('y', 0).attr('width', width).attr('height', height)
	const tip = new Menu({ padding: '5px' })

	const seriesTip = getSeriesTip(line, rect, tip)
	test.equal(line.style('display'), 'none', 'should hide the vertical line initially')

	const domain = [0, 4]
	const xScale = scaleLinear().domain(domain).range([0, width])
	const serieses = [
		{
			data: [
				{ x: 1, values: ['a1'] },
				{ x: 2, values: ['a2'] },
				{ x: 3, values: ['a3'] },
				{ x: 4, values: ['a4'] }
			]
		},
		{
			data: [
				{ x: 2.5, values: ['z2.5'] },
				{ x: 3.5, values: ['z3.5'] },
				{ x: 4, values: ['z4'] }
			]
		}
	]
	seriesTip.update({ xScale, xTitleLabel: 'Time', columns: ['Value'], serieses })
	const rectNode = rect.node()
	const rectBox = rectNode.getBoundingClientRect()
	rectNode.dispatchEvent(
		new MouseEvent('mouseover', {
			view: window,
			bubbles: true,
			cancelable: true,
			clientX: rectBox.x + 120,
			clientY: rectBox.y + 120
		})
	)
	test.notEqual(line.style('display'), 'none', 'should display the vertical line on mouseover')
	const text1 = tip.d.text()
	test.ok(text1.includes('a1') && !text1.includes('z'), 'must only include a series info in the tip')

	rectNode.dispatchEvent(
		new MouseEvent('mousemove', {
			view: window,
			bubbles: true,
			cancelable: true,
			clientX: rectBox.x + 300,
			clientY: rectBox.y + 120
		})
	)
	const text2 = tip.d.text()
	test.ok(text2.includes('a3') && text2.includes('z2.5'), 'must only include both series a & z info in the tip')

	if (test._ok) {
		seriesTip.destroy()
		svg.remove()
		tip.hide()
		tip.d.remove()
	}
	test.end()
})

tape('table of labeled series', test => {
	const { holder, tip, seriesTip, hoverAt } = getHoverable()
	seriesTip.update({
		xTitleLabel: 'Time (years)',
		columns: ['Survival', '95% CI'],
		serieses: [
			{
				label: 'A < B',
				color: 'rgb(255, 0, 0)',
				data: [
					{ x: 0, values: ['63.2%', '55.1 – 72.5'] },
					{ x: 4, values: ['50.0%', '40.0 – 60.0'] }
				]
			},
			{
				label: 'C',
				color: 'rgb(0, 0, 255)',
				data: [
					{ x: 0, values: ['7.0%', 'N/A'] },
					{ x: 4, values: ['0.0%', 'N/A'] }
				]
			}
		]
	})
	hoverAt(200)

	test.ok(tip.d.text().startsWith('Time (years): 2.0'), 'should show the x value with a fixed number of decimals')
	test.deepEqual(
		getRows(tip),
		[
			['', 'Survival', '95% CI'],
			['A < B', '63.2%', '55.1 – 72.5'],
			['C', '7.0%', 'N/A']
		],
		'should show one row per series'
	)
	test.deepEqual(
		tip.d
			.selectAll('td span:first-child')
			.nodes()
			.map(n => n.style.backgroundColor),
		['rgb(255, 0, 0)', 'rgb(0, 0, 255)'],
		'should show the color of each series in its swatch'
	)

	hoverAt(210)
	test.equal(tip.d.selectAll('table').size(), 1, 'should replace the table when the cursor moves')

	if (test._ok) {
		seriesTip.destroy()
		holder.remove()
		tip.destroy()
	}
	test.end()
})

tape('series without a label', test => {
	const { holder, tip, seriesTip, hoverAt } = getHoverable()
	seriesTip.update({
		xTitleLabel: 'Time (years)',
		columns: ['Survival', '95% CI'],
		serieses: [
			{
				data: [
					{ x: 0, values: ['63.2%', '55.1 – 72.5'] },
					{ x: 4, values: ['50.0%', '40.0 – 60.0'] }
				]
			}
		]
	})
	hoverAt(200)
	test.deepEqual(
		getRows(tip),
		[
			['Survival', '95% CI'],
			['63.2%', '55.1 – 72.5']
		],
		'should not have a label column'
	)

	if (test._ok) {
		seriesTip.destroy()
		holder.remove()
		tip.destroy()
	}
	test.end()
})

// a 400px wide plot area for x values from 0 to 4
function getHoverable() {
	const holder = select('body').append('div')
	const svg = holder.append('svg').attr('width', 400).attr('height', 100)
	const line = svg.append('line')
	const rect = svg.append('rect').attr('x', 0).attr('y', 0).attr('width', 400).attr('height', 100)
	const tip = new Menu({ padding: '5px' })
	const seriesTip = getSeriesTip(line, rect, tip)
	seriesTip.update({ xScale: scaleLinear().domain([0, 4]).range([0, 400]) })
	const hoverAt = x => {
		const box = rect.node().getBoundingClientRect()
		rect.node().dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: box.x + x, clientY: box.y + 50 }))
	}
	return { holder, tip, seriesTip, hoverAt }
}

function getRows(tip) {
	return tip.d
		.selectAll('tr')
		.nodes()
		.map(tr => [...tr.cells].map(td => td.textContent))
}
