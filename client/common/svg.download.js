import { select } from 'd3-selection'
import { to_svg } from '../src/client'

/*
	footnote   optional text, such as a copyright notice, drawn right-aligned below the chart
	table      optional data table drawn below the chart, see appendChartTable()
*/
export function downloadSingleSVG(svg, filename, parent, name = '', footnote = '', table = null) {
	const svgParent = document.createElementNS('http://www.w3.org/2000/svg', 'svg')

	if (parent) {
		const svgStyles = window.getComputedStyle(parent)
		for (const [prop, value] of Object.entries(svgStyles)) {
			if (prop.startsWith('font')) svgParent.style[prop] = value
		}
	}
	const svgNode = svg.node().cloneNode(true)
	if (table) appendChartTable(svgNode, table)
	const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
	if (name) {
		g.setAttribute('transform', `translate(0, ${50})`)
		const title = document.createElementNS('http://www.w3.org/2000/svg', 'text')
		title.textContent = name
		g.appendChild(title)
		svgNode.setAttribute('transform', `translate(${0}, ${80})`)
	}
	g.appendChild(svgNode)
	const width = +svgNode.getAttribute('width')
	let bottom = (name ? 80 : 0) + +svgNode.getAttribute('height') // the chart's bottom, in g coordinates
	if (footnote) {
		appendFootnote(g, footnote, width, bottom + 15)
		bottom += 20
	}
	svgParent.appendChild(g)
	// without a size, renderers that do not size to content (e.g. rsvg, image editors) cut the chart off
	svgParent.setAttribute('width', `${width}`)
	svgParent.setAttribute('height', `${(name ? 50 : 0) + bottom + 10}`)

	const link = document.createElement('a')
	// If you don't know the name or want to use
	// the webserver default set name = ''
	link.setAttribute('download', filename)
	document.body.appendChild(link)
	link.click()
	link.remove()
	const serializer = new XMLSerializer()
	const svg_blob = new Blob([serializer.serializeToString(svgParent)], {
		type: 'image/svg+xml'
	})
	link.href = URL.createObjectURL(svg_blob)
	link.click()
	link.remove()
}

/*
	mainGsel      a d3 selection of root g element(s) of svg(s), expected to contain all
		            the rendered plot elements that can be copied into one svg
	
	svgName      the filename to use for the downloaded svg file

	styleParent   optional, the div or svg element to use for computing styles to apply to
	              the svg, so that the standlone image file would preseve the browser-displayed
	              svg look/appearance
*/
export function downloadChart(mainGsel, svgName, styleParent = null) {
	// has to be able to handle multichart view
	const mainGs = []
	const translate = { x: undefined, y: undefined }
	const titles = []
	let maxw = 0,
		maxh = 0,
		tboxh = 0
	let prevY = 0,
		numChartsPerRow = 0

	mainGsel.each(function () {
		mainGs.push(this)
		const bbox = this.getBBox()
		if (bbox.width > maxw) maxw = bbox.width
		if (bbox.height > maxh) maxh = bbox.height
		const divY = Math.round(this.parentNode.parentNode.getBoundingClientRect().y)
		if (!numChartsPerRow) {
			prevY = divY
			numChartsPerRow++
		} else if (Math.abs(divY - prevY) < 5) {
			numChartsPerRow++
		}
		const xy = select(this)
			.attr('transform')
			.split('translate(')[1]
			.split(')')[0]
			.split(',')
			.map(d => +d.trim())

		if (translate.x === undefined || xy[0] > translate.x) translate.x = +xy[0]
		if (translate.y === undefined || xy[1] > translate.y) translate.y = +xy[1]

		const title = this.parentNode.parentNode.firstChild
		const tbox = title.getBoundingClientRect()
		if (tbox.width > maxw) maxw = tbox.width
		if (tbox.height > tboxh) tboxh = tbox.height
		titles.push({ text: title.innerText, styles: window.getComputedStyle(title), tbox })
	})

	// add padding between charts
	maxw += 80
	maxh += 80

	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')

	const svgSel = select(svg)
		.style('display', 'block')
		.style('opacity', 1)
		.attr('width', numChartsPerRow * maxw)
		.attr('height', Math.floor(mainGs.length / numChartsPerRow) * maxh)

	if (styleParent) {
		const svgStyles = window.getComputedStyle(styleParent)
		for (const prop of svgStyles) {
			if (prop.startsWith('font')) svgSel.style(prop, svgStyles.getPropertyValue(prop))
		}
	}

	mainGs.forEach((g, i) => {
		const mainG = g.cloneNode(true)
		const colNum = i % numChartsPerRow
		const rowNum = Math.floor(i / numChartsPerRow)
		const corner = { x: colNum * maxw + translate.x + 80, y: rowNum * maxh + translate.y }
		const title = select(svg)
			.append('text')
			.attr('transform', 'translate(' + (corner.x + titles[i].tbox.width / 2 - 100) + ',' + corner.y + ')')
			.text(titles[i].text)
		for (const prop of titles[i].styles) {
			if (prop.startsWith('font')) title.style(prop, titles[i].styles.getPropertyValue(prop))
		}

		//select(mainG).attr('transform', 'translate(' + corner.x + ',' + (corner.y + tboxh) + ')')
		svg.appendChild(mainG)
	})

	to_svg(svg, svgName, { apply_dom_styles: true })
}

export function downloadAggregatedSVG(chartImages, svgName) {
	const x = 50
	const svgParent = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	const styles = []

	let y = 20,
		width = 0
	for (const chart of chartImages) {
		const parent = chart.parent || chart.svg.node()
		const svg = chart.svg.clone(true)
		const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
		g.setAttribute('transform', `translate(${x}, ${y})`)
		const svgStyles = window.getComputedStyle(parent)
		for (const [prop, value] of Object.entries(svgStyles)) {
			if (prop.startsWith('font')) g.style[prop] = value
		}
		const title = document.createElementNS('http://www.w3.org/2000/svg', 'text')
		title.textContent = chart.name
		g.appendChild(title)

		const svgNode = svg.node()
		if (chart.table) appendChartTable(svgNode, chart.table)
		const bbox = svgNode.getBoundingClientRect()
		svgNode.setAttribute('transform', `translate(${x}, ${50})`)

		g.appendChild(svgNode)
		if (chart.footnote) appendFootnote(g, chart.footnote, x + bbox.width, 50 + bbox.height + 15)
		svgParent.appendChild(g)
		y += bbox.height + 70 //30 from the shift for the label, 40 to add space for new plot
		if (chart.footnote) y += 15
		// g and svg are each shifted by x; a title wider than its chart, such as one naming two long groups, widens it too
		width = Math.max(width, 2 * x + bbox.width, x + textWidth(chart.name, svgStyles))
	}
	svgParent.setAttribute('height', `${y + 20}`)
	// without a width, renderers that do not size to content (e.g. rsvg, image editors) cut the charts off
	svgParent.setAttribute('width', `${width + 20}`)

	to_svg(svgParent, svgName, { apply_dom_styles: true })
}

/* the width in px of text in a font, the computed style of an element: measured with a canvas, since the svg being
assembled is not in the page */
function textWidth(text, style) {
	const ctx = document.createElement('canvas').getContext('2d')
	ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
	return ctx.measureText(text || '').width
}

/* draws text right-aligned at (x, y), so that its end sits at the chart's right edge */
function appendFootnote(g, text, x, y) {
	const footnote = document.createElementNS('http://www.w3.org/2000/svg', 'text')
	footnote.textContent = text
	footnote.setAttribute('x', `${x}`)
	footnote.setAttribute('y', `${y}`)
	footnote.setAttribute('text-anchor', 'end')
	footnote.setAttribute('font-size', '10')
	g.appendChild(footnote)
}

/*
Draws a chart's data table below the chart in an svg that is being downloaded, and grows the
svg's width and height to fit it. Call it on a clone, never on the displayed svg.

	svgNode   the cloned <svg>, with numeric width and height attributes
	table     { columns: [{ label }], rows: TableCell[][], note?: string }
		        a cell with a value is drawn as text, in cell.color if given;
		        a cell with only a color is drawn as a color swatch
*/
export function appendChartTable(svgNode, table) {
	const ns = 'http://www.w3.org/2000/svg'
	const fontSize = 12,
		rowHeight = 20,
		colGap = 16,
		swatchSize = 12,
		x0 = 20,
		top = 10
	const width = Number(svgNode.getAttribute('width'))
	const height = Number(svgNode.getAttribute('height'))
	const isSwatch = cell => (cell.value === undefined || cell.value === null) && cell.color
	const cellText = cell => (cell.value === undefined || cell.value === null ? '' : String(cell.value))

	const measure = getTextMeasurer(fontSize)
	const colWidths = table.columns.map((col, i) =>
		Math.max(
			measure(col.label || '', true),
			...table.rows.map(row => (isSwatch(row[i]) ? swatchSize : measure(cellText(row[i]))))
		)
	)
	const colX = []
	let x = 0
	for (const w of colWidths) {
		colX.push(x)
		x += w + colGap
	}
	const tableWidth = x - colGap

	const g = document.createElementNS(ns, 'g')
	g.setAttribute('transform', `translate(${x0}, ${height + top})`)
	g.setAttribute('font-size', `${fontSize}`)
	const addText = (text, x, y, attrs = {}) => {
		const t = document.createElementNS(ns, 'text')
		t.textContent = text
		t.setAttribute('x', `${x}`)
		t.setAttribute('y', `${y}`)
		for (const [k, v] of Object.entries(attrs)) t.setAttribute(k, v)
		g.appendChild(t)
	}

	let y = fontSize + 3 // text y is the baseline
	table.columns.forEach((col, i) => addText(col.label || '', colX[i], y, { 'font-weight': 'bold' }))
	const line = document.createElementNS(ns, 'line')
	line.setAttribute('x1', '0')
	line.setAttribute('x2', `${tableWidth}`)
	line.setAttribute('y1', `${y + 5}`)
	line.setAttribute('y2', `${y + 5}`)
	line.setAttribute('stroke', '#ccc')
	g.appendChild(line)

	for (const row of table.rows) {
		y += rowHeight
		row.forEach((cell, i) => {
			if (isSwatch(cell)) {
				const rect = document.createElementNS(ns, 'rect')
				rect.setAttribute('x', `${colX[i]}`)
				rect.setAttribute('y', `${y - swatchSize + 2}`)
				rect.setAttribute('width', `${swatchSize}`)
				rect.setAttribute('height', `${swatchSize}`)
				rect.setAttribute('fill', cell.color)
				g.appendChild(rect)
			} else addText(cellText(cell), colX[i], y, cell.color ? { fill: cell.color } : {})
		})
	}

	let noteWidth = 0
	if (table.note) {
		y += rowHeight
		addText(table.note, 0, y, { 'font-style': 'italic' })
		noteWidth = measure(table.note)
	}
	measure.done()

	svgNode.appendChild(g)
	svgNode.setAttribute('height', `${height + top + y + 10}`)
	svgNode.setAttribute('width', `${Math.max(width, x0 * 2 + Math.max(tableWidth, noteWidth))}`)
}

/* measures text widths in a hidden svg that is attached to the page; call done() to remove it */
function getTextMeasurer(fontSize) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.style.position = 'absolute'
	svg.style.visibility = 'hidden'
	document.body.appendChild(svg)
	const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
	text.setAttribute('font-size', `${fontSize}`)
	svg.appendChild(text)
	const measure = (str, bold = false) => {
		if (!str) return 0
		text.setAttribute('font-weight', bold ? 'bold' : 'normal')
		text.textContent = str
		return text.getComputedTextLength()
	}
	measure.done = () => svg.remove()
	return measure
}
