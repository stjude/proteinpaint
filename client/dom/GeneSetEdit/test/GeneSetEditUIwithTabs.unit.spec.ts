import { GeneSetEditUIwithTabs } from '../GeneSetEditUIwithTabs'
import tape from 'tape'
import { select } from 'd3-selection'
import { hg38 } from '../../../test/testdata/genomes'

/*************************
 reusable helper functions
**************************/
function getHolder() {
	return select('body').append('div').style('max-width', '800px').style('border', '1px solid #555')
}

// a vocab api that records the arguments of each request of the top genes
function getVocabApi(topMutatedGenes?: { arguments?: any[] }) {
	const requests: { mutated: any[]; expressed: any[] } = { mutated: [], expressed: [] }
	const vocabApi = {
		termdbConfig: { queries: topMutatedGenes ? { topMutatedGenes } : {} },
		getTopMutatedGenes: (arg: any) => {
			requests.mutated.push(arg)
			return { genes: [{ gene: 'aaa' }] }
		},
		getTopVariablyExpressedGenes: (arg: any) => {
			requests.expressed.push(arg)
			return { genes: ['xxx'] }
		}
	}
	return { vocabApi, requests }
}

function getUi(
	holder: any,
	vocabApi: any,
	mode: 'geneVariant' | 'geneExpression' = 'geneVariant',
	topMutatedGenesArgs?: { [id: string]: string | number }
) {
	return new GeneSetEditUIwithTabs({
		mode,
		holder,
		genome: hg38,
		maxNumGenes: 50,
		topMutatedGenesArgs,
		callback: () => {
			//comment so ts-linter doesn't complain
		},
		vocabApi,
		geneList: []
	})
}

// the input of the number of top genes, and the button that submits it
function getQuickMenu(holder: any) {
	return {
		input: holder.select('input[type="number"]').node() as HTMLInputElement,
		submit: holder
			.selectAll('button')
			.filter(function (this: any) {
				return this.innerHTML == 'Submit'
			})
			.node() as HTMLButtonElement
	}
}

// the checkbox of an argument of the top mutated genes, in the quick menu
function getArgCheckbox(holder: any, id: string) {
	return holder.select(`[data-testid="sjpp-geneset-quick-arg-${id}"]`).node() as HTMLInputElement | null
}

// resolves with the genes that the ui gives to its callback
function getNextCallback(ui: GeneSetEditUIwithTabs): Promise<any> {
	return new Promise(resolve => (ui.callback = resolve))
}

/**************
 test sections
***************/
tape('\n', function (test) {
	test.comment('-***- dom/GeneSetEdit/GeneSetEditUIwithTabs unit -***-')
	test.end()
})

tape('setTopGenes', async test => {
	test.timeoutAfter(100)
	const param = { id: 'param1', label: 'Param 1', type: 'number', value: 10 }
	const topMutatedGenes = JSON.stringify(['aaa', 'bbb', 'ccc'])
	const topVariablyExpressedGenes = JSON.stringify(['xxx', 'yyy', 'zzz'])
	const vocabApi = {
		getTopGenes: () => [],
		termdbConfig: {
			queries: { topMutatedGenes: { arguments: [param] } }
		},
		getTopMutatedGenes: () => ({ genes: JSON.parse(topMutatedGenes) }),
		getTopVariablyExpressedGenes: () => ({ genes: JSON.parse(topVariablyExpressedGenes) })
	} //Fake vocab api returning  some genes

	const holder: any = getHolder()
	const defaultMode = 'geneVariant'
	const ui = new GeneSetEditUIwithTabs({
		mode: defaultMode,
		holder,
		genome: hg38,
		callback: () => {
			//comment so ts-linter doesn't complain
		},
		vocabApi,
		geneList: []
	})
	test.equal(ui.mode, defaultMode, `should have the expected default mode='${defaultMode}'`)
	{
		const message = `should give the expected top mutated genes`
		ui.callback = (result: any) => {
			test.deepEqual(
				result,
				{
					geneList: JSON.parse(topMutatedGenes).map(gene => ({ gene })),
					topMutatedGenesArgs: { param1: 10, maxGenes: 10 }
				},
				message
			)
		}
		try {
			await ui.setTopGenes(10)
		} catch (e) {
			test.fail(message + ': ' + e)
		}
	}

	ui.mode = 'geneExpression'
	{
		const message = `should give the expected top mutated genes`
		ui.callback = (result: any) => {
			test.deepEqual(result, { geneList: JSON.parse(topVariablyExpressedGenes).map(gene => ({ gene })) }, message)
		}
		try {
			await ui.setTopGenes(10)
		} catch (e) {
			test.fail(message + ': ' + e)
		}
	}

	if (test['_ok']) {
		holder.remove()
		ui.api.destroy()
	}
	test.end()
})

tape('top mutated genes of the quick menu, with the arguments of the dataset', async test => {
	test.timeoutAfter(1000)
	const holder: any = getHolder()
	const { vocabApi, requests } = getVocabApi({
		arguments: [
			{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
			{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
		]
	})
	const ui = getUi(holder, vocabApi)
	const { input, submit } = getQuickMenu(holder)
	test.equal(input.value, '30', 'should offer the gene count of the dataset, instead of the maximum of a gene set')
	const geneFilter = getArgCheckbox(holder, 'geneFilter')
	test.equal(geneFilter?.checked, true, 'should show a string argument of the dataset as a checked checkbox')
	test.equal(
		geneFilter?.parentElement?.textContent,
		'Use only cancer census genes',
		'should label the checkbox with the label of the argument'
	)
	test.equal(getArgCheckbox(holder, 'maxGenes'), null, 'should not show a checkbox for the gene count')

	{
		const result = getNextCallback(ui)
		submit.click()
		test.deepEqual(
			await result,
			{ geneList: [{ gene: 'aaa' }], topMutatedGenesArgs: { geneFilter: 'CGC', maxGenes: 30 } },
			'should give the genes of the response, with the arguments of the request'
		)
		test.deepEqual(
			requests.mutated[0],
			{ geneFilter: 'CGC', maxGenes: 30 },
			'should request the gene count and the other arguments of the dataset'
		)
	}
	{
		// the button is enabled again after the callback of the first request returns
		await new Promise(resolve => setTimeout(resolve, 0))
		test.equal(submit.disabled, false, 'should enable the button again after a request')
		input.value = '12'
		const result = getNextCallback(ui)
		submit.click()
		await result
		test.deepEqual(
			requests.mutated[1],
			{ geneFilter: 'CGC', maxGenes: 12 },
			'should request the gene count that was entered, with the other arguments of the dataset'
		)
	}
	{
		await new Promise(resolve => setTimeout(resolve, 0))
		geneFilter!.checked = false
		const result = getNextCallback(ui)
		submit.click()
		await result
		test.deepEqual(requests.mutated[2], { maxGenes: 12 }, 'should not request an argument that is unchecked')
	}
	{
		// the checkboxes are shown only while the top genes are the selected option
		const radios = holder.selectAll('input[type="radio"]').nodes() as HTMLInputElement[]
		const argsDiv = geneFilter!.closest('div') as HTMLElement
		radios[2].click()
		test.equal(argsDiv.style.display, 'none', 'should hide the checkboxes when another option is selected')
		radios[0].click()
		test.equal(argsDiv.style.display, '', 'should show the checkboxes again when the top genes are selected')
	}

	if (test['_ok']) {
		holder.remove()
		ui.api.destroy()
	}
	test.end()
})

tape('top genes of the quick menu, without arguments of the dataset', async test => {
	test.timeoutAfter(1000)
	{
		const holder: any = getHolder()
		const { vocabApi, requests } = getVocabApi({})
		const ui = getUi(holder, vocabApi)
		const { input, submit } = getQuickMenu(holder)
		test.equal(input.value, '50', 'should offer the maximum of a gene set, for a dataset that declares no argument')
		const result = getNextCallback(ui)
		submit.click()
		await result
		test.deepEqual(requests.mutated[0], { maxGenes: 50 }, 'should request only that number of mutated genes')
		test.equal(holder.selectAll('input[type="checkbox"]').size(), 0, 'should show no checkbox')
		if (test['_ok']) {
			holder.remove()
			ui.api.destroy()
		}
	}
	{
		const holder: any = getHolder()
		const { vocabApi, requests } = getVocabApi({
			arguments: [
				{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
				{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
			]
		})
		const ui = getUi(holder, vocabApi, 'geneExpression')
		const { input, submit } = getQuickMenu(holder)
		test.equal(input.value, '50', 'should not offer the gene count of the mutated genes for the expressed genes')
		const result = getNextCallback(ui)
		submit.click()
		test.deepEqual(await result, { geneList: [{ gene: 'xxx' }] }, 'should give the expressed genes without arguments')
		test.deepEqual(
			requests.expressed[0],
			{ maxGenes: 50 },
			'should not send the arguments of the mutated genes in a request of the expressed genes'
		)
		test.equal(requests.mutated.length, 0, 'should not request the mutated genes')
		test.equal(getArgCheckbox(holder, 'geneFilter'), null, 'should not show a checkbox of the mutated genes')
		if (test['_ok']) {
			holder.remove()
			ui.api.destroy()
		}
	}
	test.end()
})

tape('checkboxes of the quick menu for boolean arguments', async test => {
	test.timeoutAfter(1000)
	const holder: any = getHolder()
	const { vocabApi, requests } = getVocabApi({
		arguments: [
			{ id: 'on', label: 'On', type: 'boolean', value: true },
			{ id: 'off', label: 'Off', type: 'boolean' },
			{ id: 'submenu', label: 'Submenu', type: 'boolean', options: [{ id: 'sub', label: 'x', type: 'boolean' }] }
		]
	})
	const ui = getUi(holder, vocabApi)
	const on = getArgCheckbox(holder, 'on')
	const off = getArgCheckbox(holder, 'off')
	test.equal(on?.checked, true, 'should check the checkbox of a boolean argument with a true value')
	test.equal(off?.checked, false, 'should not check the checkbox of a boolean argument without a value')
	test.equal(getArgCheckbox(holder, 'submenu'), null, 'should not show a checkbox for a submenu')

	on!.checked = false
	off!.checked = true
	const result = getNextCallback(ui)
	getQuickMenu(holder).submit.click()
	await result
	test.deepEqual(
		requests.mutated[0],
		{ on: 0, off: 1, maxGenes: 50 },
		'should request 1 for a checked and 0 for an unchecked boolean argument'
	)

	if (test['_ok']) {
		holder.remove()
		ui.api.destroy()
	}
	test.end()
})

tape('top mutated genes of the quick menu, with a request that was already made', async test => {
	test.timeoutAfter(1000)
	const dsArguments = [
		{ id: 'geneFilter', label: 'Use only cancer census genes', type: 'string', value: 'CGC' },
		{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }
	]
	{
		// such as a premade plot of the top 7 genes, without a gene filter
		const holder: any = getHolder()
		const { vocabApi, requests } = getVocabApi({ arguments: dsArguments })
		const ui = getUi(holder, vocabApi, 'geneVariant', { maxGenes: 7 })
		const { input, submit } = getQuickMenu(holder)
		test.equal(input.value, '7', 'should offer the gene count of the request, instead of that of the dataset')
		test.equal(
			getArgCheckbox(holder, 'geneFilter')?.checked,
			false,
			'should not check the checkbox of a filter that the request did not have'
		)
		const result = getNextCallback(ui)
		submit.click()
		test.deepEqual(
			await result,
			{ geneList: [{ gene: 'aaa' }], topMutatedGenesArgs: { maxGenes: 7 } },
			'should give the genes with the arguments of the new request'
		)
		test.deepEqual(requests.mutated[0], { maxGenes: 7 }, 'should request the genes as the request did')
		if (test['_ok']) {
			holder.remove()
			ui.api.destroy()
		}
	}
	{
		const holder: any = getHolder()
		const { vocabApi } = getVocabApi({ arguments: dsArguments })
		const ui = getUi(holder, vocabApi, 'geneVariant', { maxGenes: 7, geneFilter: 'CGC' })
		test.equal(getQuickMenu(holder).input.value, '7', 'should offer the gene count of a request with a filter')
		test.equal(
			getArgCheckbox(holder, 'geneFilter')?.checked,
			true,
			'should check the checkbox of a filter that the request had'
		)
		if (test['_ok']) {
			holder.remove()
			ui.api.destroy()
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
	'top mutated genes of the quick menu, with a request that has arguments that the dataset does not declare',
	async test => {
		test.timeoutAfter(1000)
		// such as a premade plot of the top 7 genes with a gene filter
		const request = { maxGenes: 7, geneFilter: 'CGC' }
		{
			// a dataset that declares no argument
			const holder: any = getHolder()
			const { vocabApi, requests } = getVocabApi({})
			const ui = getUi(holder, vocabApi, 'geneVariant', request)
			const { input, submit } = getQuickMenu(holder)
			test.equal(input.value, '7', 'should offer the gene count of the request, for a dataset without arguments')
			test.equal(getArgCheckbox(holder, 'geneFilter'), null, 'should show no checkbox for an undeclared filter')
			const result = getNextCallback(ui)
			submit.click()
			test.deepEqual(
				await result,
				{ geneList: [{ gene: 'aaa' }], topMutatedGenesArgs: request },
				'should give the genes with the arguments of the request'
			)
			test.deepEqual(requests.mutated[0], request, 'should request the genes with the gene count and the filter')

			await new Promise(resolve => setTimeout(resolve, 0))
			input.value = '9'
			const result2 = getNextCallback(ui)
			submit.click()
			await result2
			test.deepEqual(
				requests.mutated[1],
				{ maxGenes: 9, geneFilter: 'CGC' },
				'should keep the filter in a request of another gene count'
			)
			if (test['_ok']) {
				holder.remove()
				ui.api.destroy()
			}
		}
		{
			// a dataset that declares the gene count, and not the gene filter
			const holder: any = getHolder()
			const { vocabApi, requests } = getVocabApi({
				arguments: [{ id: 'maxGenes', label: 'Gene Count', type: 'number', value: 30 }]
			})
			const ui = getUi(holder, vocabApi, 'geneVariant', request)
			const { input, submit } = getQuickMenu(holder)
			test.equal(input.value, '7', 'should offer the gene count of the request, for a dataset that declares it')
			const result = getNextCallback(ui)
			submit.click()
			await result
			test.deepEqual(requests.mutated[0], request, 'should keep the filter that the dataset does not declare')
			if (test['_ok']) {
				holder.remove()
				ui.api.destroy()
			}
		}
		test.deepEqual(request, { maxGenes: 7, geneFilter: 'CGC' }, 'should not change the request')
		test.end()
	}
)
