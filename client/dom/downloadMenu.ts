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
	await addPdfFont(doc)
	// the chart names and footnotes too
	doc.setFont(PDF_FONT, 'normal')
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
		splitStrokeFirstPaint(svg)
		preferPdfFont(svg)
		shiftedDigitsAsCharacters(svg)
		if (chartImage.table) appendChartTable(svg, chartImage.table)
		const svgWidth = svg.getAttribute('width')
		const svgHeight = svg.getAttribute('height')
		const footnoteHeight = chartImage.footnote ? 15 : 0
		// the name wrapped to the page, above the chart: the lines after the first push the chart down, so the chart
		// is scaled to the height they leave
		const nameLines: string[] = name.trim() ? doc.splitTextToSize(name, pageWidth - 2 * x - 10) : []
		const nameExtra = Math.max(0, nameLines.length - 1) * doc.getLineHeight()
		const reserved = top + nameExtra + footnoteHeight + bottomMargin
		const scale = getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight, reserved)
		const width = svgWidth * scale //convert to pt and fit to page size
		const height = svgHeight * scale //convert to pt and fit to page size

		if (y != top && y + nameExtra + height + footnoteHeight > pageHeight - bottomMargin) {
			doc.addPage()
			y = top
		}
		if (nameLines.length) {
			y += nameExtra
			doc.text(nameLines, x + 10, y - 20 - nameExtra)
		} else y -= 20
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

/* the family that addPdfFont() registers, under the jsPDF styles normal, bold and italic */
const PDF_FONT = 'DejaVuSans'

/* The fonts built into jsPDF draw Latin-1 only: Δ, β, ρ, −, ≤ and ≥ came out as other characters. So a font that has
them is registered with the document, from a module that is only loaded here. */
async function addPdfFont(doc: any) {
	const { DEJAVU_SANS } = await import('./pdfFont.dejavu.ts')
	for (const [style, base64] of Object.entries(DEJAVU_SANS)) {
		const file = `${PDF_FONT}-${style}.ttf`
		doc.addFileToVFS(file, base64)
		doc.addFont(file, PDF_FONT, style)
	}
	await loadPdfFontInPage(DEJAVU_SANS)
}

/* svg2pdf.js places a text by its width as the browser measures it, in the text's font-family. Without the font in the
page, the browser measured in a narrower fallback, so an end-anchored or centered text was drawn too far right, over
the dot beside a starburst count. So the same font is loaded as a web font, once a page. */
let pdfFontInPage: Promise<unknown> | undefined
function loadPdfFontInPage(fonts: Record<string, string>) {
	pdfFontInPage ||= Promise.all(
		Object.entries(fonts).map(async ([style, base64]) => {
			const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
			const face = new FontFace(PDF_FONT, data, {
				style: style == 'italic' ? 'italic' : 'normal',
				weight: style == 'bold' ? '700' : '400'
			})
			document.fonts.add(await face.load())
		})
	)
	return pdfFontInPage
}

/* svg2pdf.js ignores baseline-shift, so the subscript 2 of a "log2" label was drawn on the line, into the next
character. A shifted tspan of digits and signs is written with the Unicode sub- or superscript characters instead,
which the pdf font has. Anything else is left as it is. */
const SHIFTED = {
	sub: '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎',
	super: '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'
}
const SHIFTABLE = '0123456789+-=()'
export function shiftedDigitsAsCharacters(svg: SVGSVGElement) {
	for (const t of svg.querySelectorAll<SVGTSpanElement>('tspan')) {
		const shift = (t.getAttribute('baseline-shift') || t.style.baselineShift) as keyof typeof SHIFTED
		const text = t.textContent || ''
		if (!SHIFTED[shift] || !text || t.children.length || [...text].some(c => !SHIFTABLE.includes(c))) continue
		t.textContent = [...text].map(c => SHIFTED[shift][SHIFTABLE.indexOf(c)]).join('')
		t.removeAttribute('baseline-shift')
		t.removeAttribute('font-size')
		t.style.baselineShift = ''
		t.style.fontSize = ''
	}
}

/* svg2pdf.js takes the first family of a text's font-family that the document has, and maps the generic and common
ones (sans-serif, Arial) to a built-in font. So the registered font is put first: at the root, which every text
inherits from, and on each element that names its own family, except a monospaced one, which keeps its own. */
export function preferPdfFont(svg: SVGSVGElement) {
	for (const el of [svg, ...svg.querySelectorAll<SVGElement>('*')]) {
		const attr = el.getAttribute('font-family')
		if (attr && !/mono|courier/i.test(attr)) el.setAttribute('font-family', `${PDF_FONT}, ${attr}`)
		const style = el.style.fontFamily
		if (el == svg || (style && !/mono|courier/i.test(style)))
			el.style.fontFamily = style ? `${PDF_FONT}, ${style}` : PDF_FONT
	}
}

/*
svg2pdf.js ignores paint-order, so a label with a halo (a white stroke painted first, under the fill) comes out as
the stroke over the fill: white text that cannot be seen, such as the counts of a starburst. So each such element is
drawn as two, a copy with the stroke only behind it and the element itself with the fill only. The svg must be in the
document, for the computed style. Both the attribute and the inline style are set, since an inline style, as
d3's .style() writes, takes precedence over the attribute.
*/
export function splitStrokeFirstPaint(svg: SVGSVGElement) {
	for (const el of svg.querySelectorAll<SVGElement>('*')) {
		const style = window.getComputedStyle(el)
		if (!style.paintOrder?.startsWith('stroke') || !style.stroke || style.stroke == 'none') continue
		const halo = el.cloneNode(true) as SVGElement
		halo.setAttribute('fill', 'none')
		halo.style.fill = 'none'
		halo.removeAttribute('paint-order')
		halo.style.paintOrder = 'normal'
		el.parentNode!.insertBefore(halo, el)
		el.setAttribute('stroke', 'none')
		el.style.stroke = 'none'
		el.removeAttribute('paint-order')
		el.style.paintOrder = 'normal'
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
