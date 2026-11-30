import { Menu, to_textfile } from '#dom'
import { downloadSingleSVG, downloadAggregatedSVG, appendChartTable } from '../common/svg.download.js'

/* if a callback is provided for the 3rd argument, 
it displays "Text" option, call callback to generate text data and save to text file
as the svg/pdf download only relies on <svg> element and no way to access text data
 */
/*
each chartImages[] entry is { name, svg, parent?, footnote?, table? }:
	footnote   optional text, such as a copyright notice, drawn right-aligned below the chart
	table      optional { columns, rows, note? } data table drawn below the chart, see appendChartTable()
*/
export class DownloadMenu {
	menu: Menu
	chartImages: any[]
	holder: any
	multipleSVGs: boolean
	filename: string
	textCallback?: any

	constructor(chartImages, filename = 'charts', textCallback?: () => string) {
		this.menu = new Menu({ padding: '0px' })
		this.chartImages = chartImages
		this.multipleSVGs = chartImages.length > 1
		this.filename = filename.replace(/\s/g, '_')
		if (textCallback) {
			if (typeof textCallback != 'function') throw new Error('textCallback not function')
			this.textCallback = textCallback
		}
	}

	show(x, y, elem = null) {
		this.menu.clear()
		const menuDiv = this.menu.d.append('div')
		menuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('data-testid', 'sjpp-download-pdf-portrait')
			.attr('tabindex', 0)
			.text('PDF Portrait')
			.on('click', () => {
				downloadSVGsAsPdf(this.chartImages, this.filename, 'portrait')
				this.menu.hide()
			})
		menuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('data-testid', 'sjpp-download-pdf-landscape')
			.text('PDF Landscape')
			.on('click', () => {
				downloadSVGsAsPdf(this.chartImages, this.filename, 'landscape')
				this.menu.hide()
			})
		menuDiv
			.append('div')
			.attr('class', 'sja_menuoption sja_sharp_border')
			.attr('data-testid', 'sjpp-download-svg')
			.text('SVG')
			.on('click', () => {
				downloadAggregatedSVG(this.chartImages, this.filename)
				this.menu.hide()
			})

		if (this.multipleSVGs) {
			menuDiv
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.attr('data-testid', 'sjpp-download-multiple-svgs')
				.text('Multiple SVG')
				.on('click', () => {
					for (const chart of this.chartImages)
						downloadSingleSVG(
							chart.svg,
							chart.name.replace(/[^a-zA-Z0-9]/g, '_'),
							chart.svg.node(),
							chart.name,
							chart.footnote,
							chart.table
						)
					this.menu.hide()
				})
		}

		if (this.textCallback) {
			menuDiv
				.append('div')
				.attr('class', 'sja_menuoption sja_sharp_border')
				.attr('data-testid', 'sjpp-download-text')
				//Request from GDC to change the text label from 'Text' to 'TXT'
				.text('TXT')
				.on('click', () => {
					to_textfile(this.filename + '.txt', this.textCallback())
					this.menu.hide()
				})
		}
		this.menu.show(x - 20, y - 10, true, true, true, elem)
	}
}

export async function downloadSVGsAsPdf(chartImages, filename, orientation, filterImgs: any[] = []) {
	const JSPDF = await import('jspdf')
	const { jsPDF } = JSPDF
	/*
	When imported, the svg2pdf.js module modifies or extends the jsPDF library (which we already imported).
	The code inside svg2pdf.js adds a new method (.svg()) to the jsPDF object prototype, making that functionality available on all jsPDF instances.
	Therefore, a simple import 'svg2pdf.js' without curly braces is all that is needed to apply its functionality. 
	 */
	await import('svg2pdf.js') // This import extends jsPDF with SVG functionality
	const doc = new jsPDF(orientation, 'pt', 'a4') // p for portrait, l for landscape, points, A4 size
	doc.setFontSize(12)
	const pageWidth = doc.internal.pageSize.getWidth()
	const pageHeight = doc.internal.pageSize.getHeight()
	const top = 50 // y of the first chart on a page, below its name
	const bottomMargin = 20

	let y = top
	const x = 0.05 * pageWidth

	for (const filterImgUrl of filterImgs) {
		doc.addImage(filterImgUrl, 'PNG', x, y, 0, 30)
		y += 30
	}
	if (filterImgs.length > 0) y += 50

	for (const chartImage of chartImages) {
		const name = chartImage.name
		const svg = chartImage.svg.node().cloneNode(true) //clone to avoid modifying the original
		const parent = chartImage.parent || chartImage.svg.node()

		const svgStyles = window.getComputedStyle(parent)
		for (const [prop, value] of Object.entries(svgStyles)) {
			if (prop.startsWith('font')) svg.style[prop] = value
		}
		parent.appendChild(svg) //Added otherwise does not print, will remove later
		setRemFontSizesInPx(svg)
		if (chartImage.table) appendChartTable(svg, chartImage.table)
		const svgWidth = svg.getAttribute('width')
		const svgHeight = svg.getAttribute('height')
		const footnoteHeight = chartImage.footnote ? 15 : 0
		const scale = getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight, top + footnoteHeight + bottomMargin)
		const width = svgWidth * scale //convert to pt and fit to page size
		const height = svgHeight * scale //convert to pt and fit to page size

		if (y != top && y + height + footnoteHeight > pageHeight - bottomMargin) {
			doc.addPage()
			y = top
		}
		if (name.trim()) doc.text(name.length > 90 ? name.slice(0, 90) + '...' : name, x + 10, y - 20)
		else y -= 20
		svg.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`)

		await doc.svg(svg, { x, y, width, height })
		if (chartImage.footnote) {
			// optional text, such as a copyright notice, right-aligned below the chart
			doc.setFontSize(8)
			doc.text(chartImage.footnote, x + width, y + height + 12, { align: 'right' })
			doc.setFontSize(12)
		}
		y = y + height + 50

		parent.removeChild(svg)
	}
	doc.save(filename + '.pdf')
}

/*
svg2pdf.js does not resolve rem font sizes and leaves that text out of the pdf, such as chart
titles and axis labels, so rewrite them in px, from the page's root font size as on screen
*/
function setRemFontSizesInPx(svg: SVGSVGElement) {
	const rootPx = parseFloat(window.getComputedStyle(document.documentElement).fontSize)
	const toPx = (size: string | null) => (size?.trim().endsWith('rem') ? `${parseFloat(size) * rootPx}px` : null)
	for (const el of [svg, ...svg.querySelectorAll<SVGElement>('*')]) {
		const attr = toPx(el.getAttribute('font-size'))
		if (attr) el.setAttribute('font-size', attr)
		const style = toPx(el.style.fontSize)
		if (style) el.style.fontSize = style
	}
}

/* reservedHeight   page height in pt that the chart may not use, such as for margins and a footnote */
export function getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight, reservedHeight = 0) {
	const ratio = 72 / 96 //convert px to pt
	const width = svgWidth * ratio //convert to pt
	const height = svgHeight * ratio //convert to pt
	let scaleWidth = 1,
		scaleHeight = 1
	if (width > pageWidth) {
		scaleWidth = pageWidth / width
	}
	if (height > pageHeight) {
		scaleHeight = pageHeight / height
	}
	const scale = Math.min(scaleWidth, scaleHeight) * 0.9 //leave padding
	return Math.min(scale * ratio, (pageHeight - reservedHeight) / svgHeight)
}
