import tape from 'tape'
import * as helpers from '../../test/front.helpers.js'
// import { select, selectAll } from 'd3-selection'
import { /*detectOne,*/ detectGte } from '../../test/test.helpers.js'
import { getSavedToken, setTokenByDsRoute } from '#common/dofetch'

/* 
Tests:
    Data download with no selected terms
    Data download with terms selected
    Data download of a dataset whose session is given for a token of the embedder
*/

/*************************
 reusable helper functions
**************************/

const runpp = helpers.getRunPp('mass', {
	state: {
		nav: {
			header_mode: 'hide_search',
			activeTab: 1
		},
		vocab: {
			dslabel: 'TermdbTest',
			genome: 'hg38-test'
		}
	},
	debug: 1
})

/**************
 test sections
***************/

tape('\n', test => {
	test.comment('-***- plots/dataDownload -***-')
	test.end()
})

tape('Data download with no selected terms', test => {
	test.timeoutAfter(1000)

	runpp({
		state: {
			plots: [
				{
					chartType: 'dataDownload'
				}
			]
		},
		dataDownload: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	function runTests(dataDownload) {
		dataDownload.on('postRender.test', null)
		const ddDom = dataDownload.Inner.dom

		test.equal(ddDom.terms.node().querySelectorAll('.term_name_btn').length, 0, `Should render no term pills`)
		test.equal(
			ddDom.terms.node().querySelectorAll('.sja_filter_tag_btn.add_term_btn').length,
			1,
			`Should render 1 'Add variable' button`
		)
		test.equal(
			ddDom.submitNote.node().innerText,
			`no sample data`,
			`Should render "no sample data" next to Download button`
		)
		test.ok(ddDom.submitBtn.node().disabled, `Should show Download button as disabled`)

		if (test['_ok']) dataDownload.Inner.app.destroy()
		test.end()
	}
})

tape('Data download with terms selected', test => {
	test.timeoutAfter(2000)

	const terms = [
		{ $id: 0, id: 'sex' },
		{ $id: 1, id: 'agedx' },
		{ $id: 2, id: 'genetic_race' },
		{ $id: 3, id: 'aaclassic_5' },
		{ $id: 4, id: 'Arrhythmias' }
	]

	runpp({
		state: {
			plots: [
				{
					chartType: 'dataDownload',
					terms
				}
			]
		},
		dataDownload: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(dataDownload) {
		dataDownload.on('postRender.test', null)
		const ddDom = dataDownload.Inner.dom

		await detectGte({
			elem: ddDom.terms.node(),
			selector: '.term_name_btn',
			count: 5
		})

		test.equal(
			ddDom.terms.node().querySelectorAll('.term_name_btn').length,
			terms.length,
			`Should render ${terms.length} term pills`
		)
		test.equal(
			ddDom.submitNote.node().innerText,
			`${dataDownload.Inner.activeSamples.length} samples`,
			`Should render "${dataDownload.Inner.activeSamples.length} samples" next to Download button`
		)

		if (test['_ok']) dataDownload.Inner.app.destroy()
		test.end()
	}
})

tape('protected dataset', test => {
	test.timeoutAfter(3000)
	const runpp = helpers.getRunPp('mass', {
		state: {
			nav: {
				header_mode: 'hide_search',
				activeTab: 1
			},
			vocab: {
				dslabel: 'ProtectedTest',
				genome: 'hg38-test'
			}
		},
		debug: 1
	})

	runpp({
		state: {
			plots: [
				{
					chartType: 'dataDownload'
				}
			]
		},
		dataDownload: {
			callbacks: {
				'postRender.test': runTests
			}
		}
	})

	async function runTests(dataDownload) {
		dataDownload.on('postRender.test', null)
		test.true(
			dataDownload.Inner.dom.titleDiv.text().includes('Requires sign-in'),
			'should not open by default for protected dataset'
		)
		if (test['_ok']) dataDownload.Inner.app.destroy()
		test.end()
	}
})

tape('Data download of a dataset whose session is given for a token of the embedder', async test => {
	test.timeoutAfter(10000)
	const dslabel = 'ProtectedTest'
	const genome = 'hg38-test'
	const host = window['testHost'] || 'http://localhost:3000'
	setTokenByDsRoute(dslabel, 'termdb', null)

	// the token that an embedder would give, see /demoToken in the barchart integration spec
	const role = 'user'
	const res = await fetch(`${host}/demoToken`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ genome, dslabel, role })
	}).then(r => r.json())
	const jwt = res.fakeTokensByRole?.[role]
	test.ok(jwt, 'should get a demo token')

	const holders: HTMLElement[] = []
	const apps: any[] = []
	/*
		Launches the plot as a page of the embedder would, and returns its holder after it rendered. Each launch
		is as a load of the page: the saved session is kept between them.

		embedder: the argument of the embedder for its token, or none
	*/
	const launch = (embedder: { getDatasetAccessToken?: () => string | undefined }): Promise<HTMLElement> => {
		const holder = document.body.appendChild(document.createElement('div'))
		holders.push(holder)
		return new Promise((resolve, reject) => {
			const rendered = dataDownload => {
				dataDownload.on('postRender.test', null).on('error', null)
				apps.push(dataDownload)
				resolve(holder)
			}
			// not using helpers.getRunPp(), since it JSON-copies the argument which would drop the function
			helpers
				.runproteinpaint({
					host,
					holder,
					noheader: 1,
					nobox: true,
					norecover: true,
					debug: 1,
					...embedder,
					mass: {
						debounceInterval: 0,
						state: {
							vocab: { dslabel, genome },
							nav: { header_mode: 'hide_search', activeTab: 1 },
							plots: [{ chartType: 'dataDownload' }]
						},
						dataDownload: { callbacks: { 'postRender.test': rendered, error: rendered } },
						debug: 1
					}
				})
				.catch(reject)
		})
	}
	// true when the button to download is shown in the holder
	const hasDownload = (holder: HTMLElement) => {
		const btn = [...holder.querySelectorAll('button')].find(b => b.textContent == 'Download')
		return !!btn && getComputedStyle(btn.parentElement as HTMLElement).display != 'none'
	}

	const withToken = await launch({ getDatasetAccessToken: () => jwt })
	test.equal(hasDownload(withToken), true, 'should show the download with a token of the embedder')
	test.ok(getSavedToken(dslabel, 'termdb'), 'should save the session of the dataset')

	const withoutFunction = await launch({})
	test.equal(hasDownload(withoutFunction), false, 'should not show the download without a function of the embedder')
	test.equal(getSavedToken(dslabel, 'termdb'), undefined, 'should remove the saved session without the function')

	const again = await launch({ getDatasetAccessToken: () => jwt })
	test.equal(hasDownload(again), true, 'should show the download again with a token of the embedder')
	test.ok(getSavedToken(dslabel, 'termdb'), 'should save a session again')

	const withoutToken = await launch({ getDatasetAccessToken: () => undefined })
	test.equal(hasDownload(withoutToken), false, 'should not show the download when the embedder gives no token')
	test.equal(getSavedToken(dslabel, 'termdb'), undefined, 'should remove the saved session without a token')

	setTokenByDsRoute(dslabel, 'termdb', null)
	if (test['_ok']) {
		for (const holder of holders) holder.remove()
	}
	test.end()
})
