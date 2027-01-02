import { Menu } from '#dom/menu'
import { pointer } from 'd3-selection'

/*
	Will create a multi-series tooltip that follows
 	the cursor with a moving vertical line
 	over a chart's plot area

	Arguments:
	line 	required, 
				a d3-wrapped svg.line element, to be used as the moving vertical line
				
				!!! NOTE: this line must be immediately under the rect element to avoid
				flickering and other undesired behavior !!!

				this line must already be styled with stroke, etc
				only the line's visibility and positions will be modified on mouseOver()
				the length will also be adjusted in the returned API's update() method
	
	rect 	required, 
				a d3-wrapped svg.rect element, which covers the plot area
	      in order to capture mouse events for this tooltip
	      !!! will be styled with fill: 'transparent' !!!

	_tip  optional,
				a client.Menu instance

	Returns
	an API object (see the specs at the end of this function)
*/
export function getSeriesTip(line, rect, _tip = null) {
	const tip = _tip || new Menu({ padding: '5px' })
	line.style('display', 'none')

	const rectNode = rect.style('fill', 'transparent').node()

	function mouseOver(event) {
		const m = pointer(event, rectNode)
		const mx = m[0]
		const xVal = +opts.xScale.invert(mx).toFixed(opts.decimals)
		const x = opts.xScale(xVal) /* + 0.5*/ // do not add a small float value here; otherwise, the line will not match up with the data

		line.style('display', '').attr('stroke', '#aaa').attr('stroke-dasharray', 4).attr('x1', x).attr('x2', x)

		const rows = []
		for (const series of opts.serieses) {
			const data = series.data
			const data_x = data.map(d => d.x)
			if (xVal >= Math.min(...data_x) && xVal <= Math.max(...data_x)) {
				// xVal is within range of the series
				// determine max timepoint that is less than or
				// equal to xVal
				const max = Math.max(...data_x.filter(x => x <= xVal))
				const timepoint = data.find(d => d.x == max)
				if (timepoint) rows.push({ label: series.label, color: series.color, values: timepoint.values })
			}
		}

		if (rows.length) {
			// render before show(), which positions the tooltip by its rendered size
			renderTipTable(tip.clear().d, `${opts.xTitleLabel}: ${xVal.toFixed(opts.decimals)}`, opts.columns, rows)
			tip.show(event.clientX, event.clientY)
		} else {
			tip.hide()
		}
	}

	rect
		.on('mouseover', mouseOver)
		.on('mousemove', mouseOver)
		.on('mouseout', () => {
			line.style('display', 'none')
			tip.hide()
		})

	const opts = {
		columns: [],
		decimals: 1
	}

	/*
		The API object for this tooltip is returned below
	*/
	return {
		/*
			Will update the length of the vertical line
			and reassign optional data values

			!!! MUST call api.update() before the expected mouseover event,
			so that the line will have the proper length and the mouse
			position could be computed with .xScale !!! 

			_opts{}
			.xScale					required
										the d3-scale object that was used for the rect dimensions
										
			.xTitleLabel			required
										title of x-axis
										will be used as label of x-value in tooltip

			.columns[]				required
										array of strings, the headers of the value columns in the tooltip

			.serieses[{data}] 		required
										array of series objects, assumed to be visibly rendered

				.label				optional, string
										the name of the series. The tooltip has no
										label column if none of the displayed series has a label

				.color				optional, string
										color of the swatch next to the label
							
				.data[{x, values}]	required
										array of data objects
										the series data that is currently rendered in the chart
					
					.x 				required, float
										the datapoint's actual, unscaled x value
					
					.values[]   	required
										array of formatted strings, one for each of .columns[], to display
										if this datapoint's x value matched the vertical line's position

			.decimals				optional, number
										number of decimal places of the datapoint's x-value
										will control the precision of the vertical line
		*/
		update(_opts = {}) {
			Object.assign(opts, _opts)
			const x = rect.attr('x')
			const y = rect.attr('y')
			line
				.attr('x1', x)
				.attr('x2', x)
				.attr('y1', y)
				.attr('y2', rect.attr('height') - y)
		},

		/*
			detroy to help minimize memory leaks
			from elements and event handlers not being garbage collected
			because of non-deactivated references
		*/
		destroy() {
			rect.on('mouseover', null).on('mousemove', null).on('mouseout', null)
		}
	}
}

/*
	holder		d3-wrapped div of the tooltip
	title		string, the x-value of the vertical line
	columns[]	headers of the value columns
	rows[{label, color, values[]}]	one for each series that has a value at the vertical line
*/
function renderTipTable(holder, title, columns, rows) {
	holder.append('div').style('padding', '2px 4px').text(title)

	const table = holder.append('table').attr('data-testid', 'sjpp-series-tip-table').style('border-collapse', 'collapse')
	const hasLabel = rows.some(row => row.label)

	const header = table.append('tr')
	if (hasLabel) header.append('td')
	for (const column of columns) addValueCell(header, column).style('color', '#555').style('font-size', '.9em')

	for (const row of rows) {
		const tr = table.append('tr')
		if (hasLabel) {
			const td = tr.append('td').style('padding', '2px 4px').style('max-width', '300px')
			td.append('span')
				.style('display', 'inline-block')
				.style('width', '10px')
				.style('height', '10px')
				.style('margin-right', '6px')
				.style('background-color', row.color || '#000')
			td.append('span').text(row.label || '')
		}
		for (const value of row.values) addValueCell(tr, value)
	}
}

function addValueCell(tr, text) {
	return tr
		.append('td')
		.style('padding', '2px 4px 2px 12px')
		.style('text-align', 'right')
		.style('white-space', 'nowrap')
		.style('font-variant-numeric', 'tabular-nums')
		.text(text)
}
