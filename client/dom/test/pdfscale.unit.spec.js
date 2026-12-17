import tape from 'tape'
import { getPdfScale, splitStrokeFirstPaint, preferPdfFont, shiftedDigitsAsCharacters } from '#dom'

/**
 * Tests
 * 		getPdfScale()
 * 		splitStrokeFirstPaint()
 * 		preferPdfFont()
 * 		shiftedDigitsAsCharacters()
 */

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- get pdf scale specs -***-')
	test.end()
})

tape('getPdfScale()', function (test) {
	const ratio = 72 / 96 //0.75 convert px to pt
	let svgWidth = 800 //px
	let svgHeight = 600 //px
	const pageWidth = 585.28 //A4 width in pt
	const pageHeight = 831.89 //A4 height in pt

	const scale = getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight)
	//svgWidth in pt 800 * 0.75 = 600, bigger than the page width, svgHeight in pt 600 * 0.75 = 450, smaller than the page height
	//It will scale to page width, will add some padding and will multiply by ratio to add the conversion to pt
	const expected = (pageWidth / (svgWidth * ratio)) * 0.9 * ratio
	test.equal(
		scale,
		expected,
		`Should return scale=${expected.toFixed(
			2
		)} for input svgWidth=${svgWidth}, svgHeight=${svgHeight}. The svg width is bigger than the page width. It will scale to page width, will add some padding and will multiply by ratio to add the conversion to pt`
	)

	svgWidth = 600
	svgHeight = 600
	const scale2 = getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight)
	//svgWidth in pt 600 * 0.75 = 450, smaller than the page width, svgHeight in pt 600 * 0.75 = 450, smaller than the page height
	//It does not need to scale to page width, will add some padding and will multiply by ratio to add the conversion to pt
	const expected2 = 0.9 * ratio
	test.equal(
		scale2,
		expected2,
		`Should return scale=${expected2.toFixed(
			2
		)} for input svgWidth=${svgWidth}, svgHeight=${svgHeight}. Svg width and height are smaller than the page width and height. It does not need to scale to page width, will add some padding and will multiply by ratio to add the conversion to pt`
	)

	svgWidth = 800
	svgHeight = 1200
	const scale3 = getPdfScale(pageWidth, pageHeight, svgWidth, svgHeight)
	//svgWidth in pt 800 * 0.75 = 600, bigger than the page width, svgHeight in pt 1200 * 0.75 = 900, bigger than the page height
	//It will take the min scale that is the height scale, will add some padding and will multiply by ratio to add the conversion to pt
	const minScale = Math.min(pageHeight / (svgHeight * ratio), pageWidth / (svgWidth * ratio))
	const expected3 = minScale * 0.9 * ratio
	test.equal(
		scale3,
		expected3,
		`Should return scale=${expected3.toFixed(
			2
		)} for input svgWidth=${svgWidth}, svgHeight=${svgHeight}. Svg width and height are bigger than the page width and height. It will take the min scale that is the height scale, will add some padding and will multiply by ratio to add the conversion to pt`
	)

	test.end()
})

tape('getPdfScale() with a reserved height', function (test) {
	// A4 landscape in pt
	const pageWidth = 841.89
	const pageHeight = 595.28
	const reservedHeight = 85 // 50 above the chart, 15 for a footnote, 20 below

	const svgHeight = 900
	const height = svgHeight * getPdfScale(pageWidth, pageHeight, 600, svgHeight, reservedHeight)
	test.ok(
		Math.abs(height - (pageHeight - reservedHeight)) < 0.01,
		'should fit a height-limited chart in the page height that is not reserved'
	)
	test.equal(
		getPdfScale(pageWidth, pageHeight, 600, 400, reservedHeight),
		getPdfScale(pageWidth, pageHeight, 600, 400),
		'should not change the scale of a chart that fits'
	)
	test.end()
})

tape('splitStrokeFirstPaint()', function (test) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.innerHTML =
		'<text stroke="white" stroke-width="3" paint-order="stroke" fill="black">halo</text>' +
		'<text stroke="white">plain</text>'
	document.body.appendChild(svg)
	splitStrokeFirstPaint(svg)
	const texts = [...svg.querySelectorAll('text')]
	test.deepEqual(
		texts.map(t => [t.textContent, t.getAttribute('fill'), t.getAttribute('stroke')]),
		[
			['halo', 'none', 'white'],
			['halo', 'black', 'none'],
			['plain', null, 'white']
		],
		'should draw a stroke-first label as a stroke-only copy behind a fill-only label, and leave others as they are'
	)
	test.ok(
		texts.every(t => getComputedStyle(t).paintOrder == 'normal'),
		'should leave no stroke-first paint order for svg2pdf to ignore'
	)
	svg.remove()
	test.end()
})

tape('splitStrokeFirstPaint() with paint set as inline styles', function (test) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	// as d3's .style() writes a label's halo, such as the geomap's country names
	svg.innerHTML = '<text style="fill: rgb(51, 51, 51); stroke: rgb(255, 255, 255); paint-order: stroke">halo</text>'
	document.body.appendChild(svg)
	splitStrokeFirstPaint(svg)
	const texts = [...svg.querySelectorAll('text')]
	test.deepEqual(
		texts.map(t => [getComputedStyle(t).fill, getComputedStyle(t).stroke]),
		[
			['none', 'rgb(255, 255, 255)'],
			['rgb(51, 51, 51)', 'none']
		],
		'should split the paint over an inline style, which takes precedence over the attributes'
	)
	svg.remove()
	test.end()
})

tape('preferPdfFont()', function (test) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.style.fontFamily = 'Arial, sans-serif'
	svg.innerHTML =
		'<text font-family="Helvetica">a</text><text font-family="Courier New">b</text><text style="font-family: monospace">c</text><text>d</text>'
	preferPdfFont(svg)
	const t = [...svg.querySelectorAll('text')]
	test.ok(
		svg.style.fontFamily.startsWith('DejaVuSans'),
		'should put the pdf font first at the root, which texts inherit'
	)
	test.equal(
		t[0].getAttribute('font-family'),
		'DejaVuSans, Helvetica',
		'should put it first where a text names a family'
	)
	test.equal(t[1].getAttribute('font-family'), 'Courier New', 'should leave a monospaced family as it is')
	test.equal(t[2].style.fontFamily, 'monospace', 'in a style too')
	test.equal(t[3].getAttribute('font-family'), null, 'should leave a text that inherits its family')
	test.end()
})

tape('shiftedDigitsAsCharacters()', function (test) {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
	svg.innerHTML =
		'<text><tspan>log</tspan><tspan baseline-shift="sub" font-size="0.7em">2</tspan><tspan>(fc)</tspan></text>' +
		'<text>10<tspan baseline-shift="super">-3</tspan></text>' +
		'<text>x<tspan baseline-shift="sub">i</tspan></text>'
	shiftedDigitsAsCharacters(svg)
	const texts = [...svg.querySelectorAll('text')].map(t => t.textContent)
	test.deepEqual(
		texts,
		['log₂(fc)', '10⁻³', 'xi'],
		'should write shifted digits and signs as sub- and superscript characters'
	)
	const sub = svg.querySelector('tspan:nth-child(2)')
	test.deepEqual(
		[sub.getAttribute('baseline-shift'), sub.getAttribute('font-size')],
		[null, null],
		'should drop the shift and the smaller size of a converted tspan'
	)
	test.equal(svg.querySelectorAll('[baseline-shift]').length, 1, 'should leave a shifted letter as it is')
	test.end()
})
