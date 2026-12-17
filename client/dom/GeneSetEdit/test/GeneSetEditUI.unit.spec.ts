import { GeneSetEditUI } from '../GeneSetEditUI'
import tape from 'tape'
import { select } from 'd3-selection'
import { hg38, hg19 } from '../../../test/testdata/genomes'

/*************************
 reusable helper functions
**************************/
function getHolder() {
	return select('body').append('div').style('max-width', '800px').style('border', '1px solid #555')
}

// opens the menu of the top mutated genes of a gene set edit ui: gives its inputs and its button
async function openTopMutatedGenesMenu(ui: GeneSetEditUI, holder: any) {
	const menu = ui.menuList.find(d => d.label == 'Top mutated genes')
	if (!menu) throw 'no menu of the top mutated genes'
	await menu.callback({ target: holder.node() })
	const tip = ui.tip2.d
	return {
		maxGenes: tip.select('#maxGenes').node() as HTMLInputElement,
		geneFilter: tip.select('#geneFilter').node() as HTMLInputElement,
		calculate: tip
			.selectAll('button')
			.filter(function (this: any) {
				return this.textContent == 'Calculate genes'
			})
			.node() as HTMLButtonElement
	}
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- dom/GeneSetEdit//GeneSetEditUI -***-')
	test.end()
})

tape('Empty opts.geneList', function (test) {
	test.timeoutAfter(100)
	const param = { label: 'Param 1', type: 'number', value: 10 }
	const vocabApi = {
		getTopGenes: () => [],
		termdbConfig: {
			queries: { topMutatedGenes: { arguments: [param] } }
		}
	} //Fake vocab api returning  some genes

	testHG38()
	testHG19()
	test.end()

	function testHG38() {
		const holder: any = getHolder()
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			callback: () => {
				//comment so ts-linter doesn't complain
			},
			vocabApi,
			geneList: []
		})
		test.true(
			ui.menuList.some(d => d.label.includes('MSigDB')),
			`Should show MSigDB button for the hg38 genome`
		)
		test.equal(ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(), 0, 'Should render 0 gene pills')
		test.equal(ui.api.dom.submitBtn.property('disabled'), true, `Should have a disabled submit button`)
		test.equal(ui.api.dom.clearBtn.property('disabled'), true, `Should have a disabled clear button`)
		test.false(
			ui.menuList.some(d => d.label.includes('mutated')),
			`should not show the load top genes button`
		)

		if (test['_ok']) ui.api.destroy()
	}

	function testHG19() {
		const holder: any = getHolder()
		const genome: any = hg19
		const ui = new GeneSetEditUI({
			holder,
			genome,
			callback: () => {
				//comment so ts-linter doesn't complain
			},
			vocabApi: {},
			geneList: []
		})
		test.false(
			ui.menuList.some(d => d.label.includes('MSigDB')),
			`Should not show MSigDB button for the hg19 genome`
		)
		test.equal(ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(), 0, 'Should render 0 gene pills')
		test.equal(ui.api.dom.submitBtn.property('disabled'), true, `Should have a disabled submit button`)
		test.equal(ui.api.dom.clearBtn.property('disabled'), true, `Should have a disabled clear button`)
		test.false(
			ui.menuList.some(d => d.label.includes('mutated')),
			`should show load top genes button`
		)

		if (test['_ok']) ui.api.destroy()
	}
})

tape('Non-empty opts.geneList', function (test) {
	test.timeoutAfter(100)
	const vocabApi = { getTopGenes: () => [] } //Fake vocab api returning  some genes

	testHG38()
	test.end()

	function testHG38() {
		const holder: any = getHolder()
		const geneList = [{ gene: 'TP53' }, { gene: 'KRAS' }]
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			geneList,
			callback: () => {
				//Comment so ts-linter doesn't complain
			},
			vocabApi
		})
		test.equal(
			ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(),
			geneList.length,
			'Should render two gene pills'
		)
		test.equal(ui.api.dom.submitBtn.property('disabled'), true, `Should have a disabled submit button`)
		test.equal(ui.api.dom.clearBtn.property('disabled'), false, `Should not have a disabled clear button`)

		if (test['_ok']) ui.api.destroy()
	}
})

tape('Gene deletion', function (test) {
	test.timeoutAfter(100)

	testHG38()
	test.end()

	function testHG38() {
		const holder: any = getHolder()
		const geneList = [{ gene: 'TP53' }, { gene: 'KRAS' }]
		const len = geneList.length
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			geneList,
			callback: () => {
				//Comment so ts-linter doesn't complain
			},
			vocabApi: {}
		})
		test.equal(ui.api.dom.submitBtn.property('disabled'), true, `should have a disabled submit button`)
		test.equal(ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(), len, `should render ${len} gene pills`)
		//Leave this line. Necessary for the .click() to work
		ui.api.dom.geneHoldingDiv.node() as HTMLElement
		;(ui.api.dom.geneHoldingDiv.node()!.querySelector(':scope>div') as HTMLElement).click()
		test.equal(ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(), len - 1, `should render ${len - 1} gene pill`)
		test.equal(ui.api.dom.submitBtn.property('disabled'), false, `should not have a disabled submit button`)

		if (test['_ok']) ui.api.destroy()
	}
})

tape('Submit button', function (test) {
	test.timeoutAfter(100)
	const holder: any = getHolder()
	const geneList: { gene: string }[] = [{ gene: 'KRAS' }, { gene: 'TP53' }]
	const geneLstCopy = structuredClone(geneList)
	const ui = new GeneSetEditUI({
		holder,
		genome: hg38,
		geneList,
		callback,
		vocabApi: {}
	})
	geneList.slice(-1)
	//Leave this line. Necessary for the .click() to work
	ui.api.dom.geneHoldingDiv.node() as HTMLElement
	;(ui.api.dom.geneHoldingDiv.node()!.querySelector(':scope>div') as HTMLElement).click()
	test.equal(ui.api.dom.submitBtn.property('disabled'), false, `should not have a disabled submit button`)
	ui.api.dom.submitBtn.node()!.click()

	function callback({ geneList }) {
		test.deepEqual(geneLstCopy.slice(-1), geneList, `should supply the expected geneList as a callback argument`)
		if (test['_ok']) ui.api.destroy()
		test.end()
	}
})

tape('Clear button', function (test) {
	test.timeoutAfter(100)
	const holder: any = getHolder()
	const geneList: { gene: string }[] = [{ gene: 'KRAS' }, { gene: 'TP53' }]
	const ui = new GeneSetEditUI({
		holder,
		genome: hg38,
		geneList,
		callback: () => {
			//Comment so ts-linter doesn't complain
		},
		vocabApi: {}
	})

	ui.api.dom.clearBtn.node()!.click()
	test.equal(ui.api.dom.geneHoldingDiv.selectAll(':scope>div').size(), 0, `Should remove all gene pills`)
	test.equal(ui.api.dom.submitBtn.property('disabled'), true, `Should disable submit button after clearing all genes`)

	if (test['_ok']) ui.api.destroy()
	test.end()
})

tape('Menu of the top mutated genes', async function (test) {
	test.timeoutAfter(1000)
	const requests: any[] = []
	const dsArguments = [
		{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
		{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
	]
	const vocabApi = {
		termdbConfig: { queries: { topMutatedGenes: { arguments: dsArguments } } },
		getTopMutatedGenes: (arg: any) => {
			requests.push({ ...arg })
			// as the vocab api adds to the argument
			arg.genome = 'hg38'
			return { genes: [{ gene: 'aaa' }] }
		}
	}
	{
		const holder: any = getHolder()
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			mode: 'geneVariant',
			callback: () => {
				//comment so ts-linter doesn't complain
			},
			vocabApi,
			geneList: []
		})
		const menu = await openTopMutatedGenesMenu(ui, holder)
		test.equal(menu.maxGenes.value, '30', 'should offer the gene count of the dataset')
		test.equal(menu.geneFilter.checked, true, 'should check the checkbox of the filter of the dataset')
		if (test['_ok']) {
			ui.api.destroy()
			holder.remove()
		}
	}
	{
		// such as a premade plot of the top 7 genes, without a gene filter
		const holder: any = getHolder()
		const results: any[] = []
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			mode: 'geneVariant',
			callback: result => results.push(result),
			vocabApi,
			geneList: [{ gene: 'KRAS' }],
			topMutatedGenesArgs: { maxGenes: 7 }
		})
		const menu = await openTopMutatedGenesMenu(ui, holder)
		test.equal(menu.maxGenes.value, '7', 'should offer the gene count of a request that was already made')
		test.equal(
			menu.geneFilter.checked,
			false,
			'should not check the checkbox of a filter that the request did not have'
		)

		menu.maxGenes.value = '9'
		menu.calculate.click()
		await new Promise(resolve => setTimeout(resolve, 0))
		test.deepEqual(requests, [{ geneFilter: '', maxGenes: 9 }], 'should request the genes with the values of the menu')
		ui.api.dom.submitBtn.node()!.click()
		test.deepEqual(
			results,
			[{ geneList: [{ gene: 'aaa' }], topMutatedGenesArgs: { geneFilter: '', maxGenes: 9 } }],
			'should give the genes with the arguments of the request that the menu made'
		)
		if (test['_ok']) {
			ui.api.destroy()
			holder.remove()
		}
	}
	{
		const holder: any = getHolder()
		const results: any[] = []
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			mode: 'geneVariant',
			callback: result => results.push(result),
			vocabApi,
			geneList: [{ gene: 'KRAS' }, { gene: 'TP53' }],
			topMutatedGenesArgs: { maxGenes: 7, geneFilter: 'CGC' }
		})
		const menu = await openTopMutatedGenesMenu(ui, holder)
		test.equal(menu.geneFilter.checked, true, 'should check the checkbox of a filter that the request had')
		// a gene set that is submitted without a request of the top mutated genes
		ui.geneList = [{ gene: 'KRAS' }]
		ui.renderGenes()
		ui.api.dom.submitBtn.node()!.click()
		test.deepEqual(
			results,
			[{ geneList: [{ gene: 'KRAS' }] }],
			'should give no arguments when the menu made no request of the top mutated genes'
		)
		if (test['_ok']) {
			ui.api.destroy()
			holder.remove()
		}
	}
	test.deepEqual(
		dsArguments,
		[
			{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
			{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
		],
		'should not change the arguments of the dataset'
	)
	test.end()
})

tape(
	'Menu of the top mutated genes, with a request that has an argument that the dataset does not declare',
	async function (test) {
		test.timeoutAfter(1000)
		const requests: any[] = []
		// the dataset declares the gene count, and not the gene filter of the request
		const vocabApi = {
			termdbConfig: {
				queries: {
					topMutatedGenes: { arguments: [{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }] }
				}
			},
			getTopMutatedGenes: (arg: any) => {
				requests.push({ ...arg })
				return { genes: [{ gene: 'aaa' }] }
			}
		}
		const holder: any = getHolder()
		const results: any[] = []
		const ui = new GeneSetEditUI({
			holder,
			genome: hg38,
			mode: 'geneVariant',
			callback: result => results.push(result),
			vocabApi,
			geneList: [{ gene: 'KRAS' }],
			topMutatedGenesArgs: { maxGenes: 7, geneFilter: 'CGC' }
		})
		const menu = await openTopMutatedGenesMenu(ui, holder)
		test.equal(menu.maxGenes.value, '7', 'should offer the gene count of the request')
		test.equal(menu.geneFilter, null, 'should show no checkbox for the filter that the dataset does not declare')
		menu.maxGenes.value = '9'
		menu.calculate.click()
		await new Promise(resolve => setTimeout(resolve, 0))
		test.deepEqual(requests, [{ geneFilter: 'CGC', maxGenes: 9 }], 'should keep the filter of the request')
		ui.api.dom.submitBtn.node()!.click()
		test.deepEqual(
			results,
			[{ geneList: [{ gene: 'aaa' }], topMutatedGenesArgs: { geneFilter: 'CGC', maxGenes: 9 } }],
			'should give the genes with the arguments of the request that the menu made'
		)
		if (test['_ok']) {
			ui.api.destroy()
			holder.remove()
		}
		test.end()
	}
)
