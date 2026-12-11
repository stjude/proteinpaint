/*
	Request-based tests for the sample groups of the two-group analyses, on a dataset with a role-based
	sample filter.

	termdb/DE and termdb/diffMeth get the two groups as lists of sample ids, or as filters, and resolve
	them with the dataset's sample filter for the session (see buildGroupValues() and resolveGroups() in
	utils/sampleGroups.ts). The preAnalysis request returns the number of samples that each group
	resolves to.

	The server loads test/testdata/termdb.test.sampleFilter.ts, a TermdbTest whose getAdditionalFilter()
	gives the 'admin' role no filter and any other role the samples with an id up to 50. Group 1 has the
	ids up to 50 and group 2 the ids from 51, so that for a role with the filter, group 1 resolves as
	for the 'admin' role and group 2 has no samples.

	Run from the server dir:
	npm run test:request
*/

import tape from 'tape'
import jsonwebtoken from 'jsonwebtoken'
import { jwtSignOpts } from '../auth/auth.jwtOptions.ts'
import { startTestServer, type TestServer } from '../../test/testServer.ts'

const secret = 'request-test-secret' // pragma: allowlist secret
const headerKey = 'x-ds-access-token'
const genome = 'hg38-test'
const dslabel = 'TermdbTest'
const embedder = 'localhost'

const ids = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ sampleId: from + i }))
const samplelst = {
	groups: [
		{ name: 'group1', in: true, values: ids(1, 50) },
		{ name: 'group2', in: true, values: ids(51, 100) }
	]
}
const routes = [
	{ path: '/termdb/DE', body: { kind: 'DE', min_count: 10, min_total_count: 15, cpm_cutoff: 0 } },
	{ path: '/termdb/diffMeth', body: { kind: 'DM', element_type: 'promoter' } }
]

let server: TestServer

tape('\n', test => {
	test.comment('-***- sample groups with a role-based sample filter requests -***-')
	test.end()
})

tape('start server', async test => {
	test.timeoutAfter(90000)
	server = await startTestServer({
		genomes: [
			{
				name: genome,
				species: 'human',
				file: './genome/hg38.test.js',
				datasets: [{ name: dslabel, jsfile: 'test/testdata/termdb.test.sampleFilter.ts' }]
			}
		],
		dsCredentials: { [dslabel]: { termdb: { '*': { type: 'jwt', secret, headerKey } } } }
	})
	test.pass(`server is listening at ${server.url}`)
	test.end()
})

for (const route of routes) {
	tape(`${route.path} group sizes by role`, async test => {
		test.timeoutAfter(30000)
		// the role without a sample filter is the control, to prove that both groups have samples with data
		const admin = await getGroupSizes(test, route, 'admin')
		const user = await getGroupSizes(test, route, 'user')
		if (!admin || !user) return test.end()

		test.ok(admin.group1 > 0 && admin.group2 > 0, `should resolve samples in both groups for role='admin'`)
		test.equal(user.group1, admin.group1, `should resolve the same group 1 for role='user'`)
		test.equal(user.group2, 0, `should resolve no samples in group 2 for role='user'`)
		test.end()
	})
}

/* A group may be defined by a filter in place of a list, see resolveGroups() in utils/sampleGroups.ts.
The two forms of a group must resolve the same for a role: the list form is made here from what the
getsamplelist query returns for the filter to the role without a sample filter. */
const sexFilter = (key: string) => ({
	type: 'tvslst',
	in: true,
	join: '',
	lst: [{ type: 'tvs', tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key }] } }]
})
const filterGroups = [
	{ name: 'group1', in: true, filter: sexFilter('1') },
	{ name: 'group2', in: true, filter: sexFilter('2') }
]
let listGroups: { name: string; in: boolean; values: { sampleId: number }[] }[]

tape('list form of the filter groups', async test => {
	test.timeoutAfter(30000)
	const jwt = await getSessionJwt(test, 'admin')
	if (!jwt) return test.end()
	listGroups = []
	for (const g of filterGroups) {
		const res = await post('/termdb', { genome, dslabel, embedder, getsamplelist: 1, filter: g.filter }, bearer(jwt))
		if (!Array.isArray(res.body) || !res.body.length) {
			test.fail(`no sample list for the filter of ${g.name}: ${JSON.stringify(res.body).slice(0, 200)}`)
			return test.end()
		}
		listGroups.push({ name: g.name, in: true, values: res.body.map(s => ({ sampleId: s.id })) })
	}
	test.pass(`the filters select ${listGroups.map(g => g.values.length).join(' and ')} samples`)
	test.end()
})

for (const route of routes) {
	tape(`${route.path} sizes of groups given as filters, by role`, async test => {
		test.timeoutAfter(30000)
		if (!listGroups?.length) {
			test.fail('the list form of the groups is missing')
			return test.end()
		}
		const sizes: any = {}
		for (const role of ['admin', 'user']) {
			const asLists = await getGroupSizes(test, route, role, { groups: listGroups })
			const asFilters = await getGroupSizes(test, route, role, { groups: filterGroups })
			if (!asLists || !asFilters) return test.end()
			test.deepEqual(asFilters, asLists, `should resolve filters as it resolves their lists for role='${role}'`)
			sizes[role] = asFilters
		}
		test.ok(sizes.admin.group1 > 0 && sizes.admin.group2 > 0, `should resolve samples in both groups for role='admin'`)
		test.ok(
			sizes.user.group1 + sizes.user.group2 < sizes.admin.group1 + sizes.admin.group2,
			`should resolve fewer samples for role='user'`
		)
		test.end()
	})
}

// Skipping for now because some samples in TermdbTest map
// to multiple patients and some some these patients are members
// of different groups. Since this ambiguous mapping is a result
// of unique sample hierarchy in TermdbTest, will skip test for now
tape.skip('termdb/categories of a samplelst term with groups given as filters, by role', async test => {
	test.timeoutAfter(30000)
	if (!listGroups?.length) {
		test.fail('the list form of the groups is missing')
		return test.end()
	}
	const term = (withList: boolean) => ({
		name: 'groups',
		type: 'samplelst',
		values: Object.fromEntries(
			listGroups.map(g => [g.name, { key: g.name, label: g.name, ...(withList ? { list: g.values } : {}) }])
		)
	})
	const counts: any = {}
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		const get = async (tw: any) => {
			const res = await post('/termdb/categories', { genome, dslabel, embedder, tw }, bearer(jwt))
			if (!Array.isArray(res.body.lst))
				return test.fail(`no categories for role='${role}': ${JSON.stringify(res.body)}`)
			return Object.fromEntries(res.body.lst.map(c => [c.key, c.samplecount]))
		}
		const asLists = await get({ term: term(true), q: { groups: listGroups } })
		const asFilters = await get({ term: term(false), q: { groups: filterGroups } })
		if (!asLists || !asFilters) return test.end()
		test.deepEqual(asFilters, asLists, `should give the categories of the list form for role='${role}'`)
		counts[role] = asFilters
	}

	// a route may return the term wrappers of its request: the samples of a filter group are not in them
	const jwt = await getSessionJwt(test, 'admin')
	if (!jwt) return test.end()
	const tw2 = { $id: 'groups', term: term(false), q: { groups: filterGroups } }
	const tw1 = { $id: 'diaggrp', term: { id: 'diaggrp', type: 'categorical' }, q: {} }
	for (const [path, body] of [
		['/termdb/categories', { tw: tw2 }],
		['/termdb/barsql', { term1: tw1, term2: tw2, hiddenValues: { term1: [], term2: [] } }]
	] as const) {
		const res = await post(path, { genome, dslabel, embedder, ...body }, bearer(jwt))
		const text = JSON.stringify(res.body)
		test.ok(res.status == 200 && !res.body.error, `${path} should answer${res.body.error ? ': ' + res.body.error : ''}`)
		test.notOk(text.includes('"sampleId"'), `${path} should not list the samples of a group in its answer`)
	}
	test.ok(counts.admin.group1 > 0 && counts.admin.group2 > 0, `should have samples in both groups for role='admin'`)
	test.end()
})

/* A confounder is read with getData() for the request, see resolveDaContext() in utils/sampleGroups.ts,
which applies the dataset's sample filter for the session as for the groups. */
const sexTw = { $id: 'sex', term: { id: 'sex', type: 'categorical', name: 'Sex' }, q: { type: 'values' } }

for (const route of routes) {
	tape(`${route.path} group sizes with a confounder, by role`, async test => {
		test.timeoutAfter(30000)
		for (const role of ['admin', 'user']) {
			const sizes = await getGroupSizes(test, { ...route, body: { ...route.body, tw: sexTw } }, role)
			if (!sizes) return test.end()
			test.ok(sizes.group1 > 0, `should resolve samples in group 1 with a confounder for role='${role}'`)
		}
		test.end()
	})
}

for (const route of routes) {
	tape(`${route.path} group sizes with another term, by role`, async test => {
		test.timeoutAfter(30000)
		for (const role of ['admin', 'user']) {
			const sizes = await getGroupSizes(test, { ...route, body: { ...route.body, tw2: sexTw } }, role)
			if (!sizes) return test.end()
			test.ok(sizes.group1 > 0, `should resolve samples in group 1 for role='${role}'`)
		}
		test.end()
	})
}

/* termdb/dataAvailability counts the samples of each group that have each kind of data: they are the
sizes that the preAnalysis of the analysis of that data gives the groups. For methylation that holds where,
as here, the dataset withholds no sample from differential methylation. */
const dataTypeRoutes = { rnaseqGeneCount: routes[0], dnaMethylation: routes[1] }

tape('termdb/dataAvailability counts of groups, by role', async test => {
	test.timeoutAfter(30000)
	if (!listGroups?.length) {
		test.fail('the list form of the groups is missing')
		return test.end()
	}
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		const get = async (groups: any) => {
			const res = await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups }, bearer(jwt))
			if (!Array.isArray(res.body.groups)) return test.fail(`no counts for role='${role}': ${JSON.stringify(res.body)}`)
			test.notOk(JSON.stringify(res.body).includes('"sampleId"'), `should not list the samples of a group`)
			return res.body.groups
		}
		const asFilters = await get(filterGroups)
		const asLists = await get(listGroups)
		if (!asFilters || !asLists) return test.end()
		test.deepEqual(asFilters, asLists, `should count filters as it counts their lists for role='${role}'`)
		test.deepEqual(
			asFilters.map(g => g.name),
			filterGroups.map(g => g.name),
			'should answer for the groups in request order'
		)
		for (const [dataType, route] of Object.entries(dataTypeRoutes)) {
			const sizes = await getGroupSizes(test, route, role, { groups: filterGroups })
			if (!sizes) return test.end()
			test.deepEqual(
				Object.fromEntries(asFilters.map(g => [g.name, g.data[dataType]])),
				sizes,
				`should count ${dataType} samples as ${route.path} preAnalysis does for role='${role}'`
			)
		}
		test.ok(
			asFilters.every(g => g.data.geneExpression > 0),
			`should count the samples of expression plots for role='${role}'`
		)
	}
	test.end()
})

/* the samples of a group that were assayed for each kind of mutation data are those of ds.assayAvailability
whose assay term says so; a group of a patient-level filter has them as its child samples */
const assayTerms = [
	{ key: '1.germline', term: 'assayavailability_germline' },
	{ key: '1.somatic', term: 'wgs_curated' },
	{ key: '2', term: 'assayavailability_fusion' },
	{ key: '4', term: 'assayavailability_cnv' }
]

tape('termdb/dataAvailability assayed samples of groups, by role', async test => {
	test.timeoutAfter(30000)
	const counts: any = {}
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		const res = await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups: filterGroups }, bearer(jwt))
		if (!Array.isArray(res.body.groups)) {
			test.fail(`no counts for role='${role}': ${JSON.stringify(res.body)}`)
			return test.end()
		}
		const [group] = res.body.groups
		test.deepEqual(
			group.assays.map(a => a.key),
			assayTerms.map(a => a.key),
			`should list an assay per data type and origin for role='${role}'`
		)
		for (const { key, term } of assayTerms) {
			// the samples of the group whose assay term says assayed, as getsamplelist gives them
			const filter = {
				type: 'tvslst',
				in: true,
				join: 'and',
				lst: [
					...filterGroups[0].filter.lst,
					{ type: 'tvs', tvs: { term: { id: term, type: 'categorical' }, values: [{ key: '1' }] } }
				]
			}
			const list = await post(
				'/termdb',
				{ genome, dslabel, embedder, getsamplelist: 1, filter, sampleMapping: 'parentToChildren' },
				bearer(jwt)
			)
			test.equal(
				group.assays.find(a => a.key == key)?.count,
				Array.isArray(list.body) ? list.body.length : JSON.stringify(list.body),
				`should count the ${key} assayed samples of a patient-level group for role='${role}'`
			)
		}
		counts[role] = group.assays.reduce((n, a) => n + a.count, 0)
	}
	test.ok(counts.admin > 0 && counts.user < counts.admin, 'should count fewer assayed samples for role=user')
	test.end()
})

/* the samples of a group with a value for a survival term are those that the getsamplelist query gives for the
group's filter and a survival filter of the term, with any exit code; the survival route is not used, as it needs
R, which the request tests do not install. The survival terms are those of the active cohort, which TermdbTest
has: its survival terms are in the cohorts ABC, XYZ and ABC,XYZ */
tape('termdb/dataAvailability survival of groups, by role', async test => {
	test.timeoutAfter(30000)
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		const res = await post(
			'/termdb/dataAvailability',
			{ genome, dslabel, embedder, groups: filterGroups, cohort: 'ABC' },
			bearer(jwt)
		)
		const survival = res.body.groups?.[0]?.survival
		if (!Array.isArray(survival)) {
			test.fail(`no survival counts for role='${role}': ${JSON.stringify(res.body)}`)
			return test.end()
		}
		test.deepEqual(
			survival.map(t => t.termid).sort(),
			role == 'admin' ? ['efs', 'os'] : ['os'],
			`should list each survival term that role='${role}' may see`
		)
		for (const t of survival) {
			// the samples of the group with a value of the term, of any exit code (0 or 1 in TermdbTest)
			const filter = {
				type: 'tvslst',
				in: true,
				join: 'and',
				lst: [
					...filterGroups[0].filter.lst,
					{ type: 'tvs', tvs: { term: { id: t.termid, type: 'survival' }, values: [{ key: 0 }, { key: 1 }] } }
				]
			}
			const list = await post('/termdb', { genome, dslabel, embedder, getsamplelist: 1, filter }, bearer(jwt))
			if (!Array.isArray(list.body)) {
				test.fail(`no sample list of ${t.termid} for role='${role}': ${JSON.stringify(list.body)}`)
				continue
			}
			test.equal(
				t.count,
				list.body.length,
				`should count the samples of the group with a ${t.termid} value for role='${role}'`
			)
		}
	}
	test.end()
})

tape('termdb/dataAvailability survival terms of no cohort', async test => {
	test.timeoutAfter(30000)
	const jwt = await getSessionJwt(test, 'admin')
	if (!jwt) return test.end()
	const res = await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups: filterGroups }, bearer(jwt))
	test.notOk(
		res.body.groups?.[0]?.survival,
		'should list no survival term without the active cohort of a dataset with cohorts'
	)
	test.end()
})

/* a group with both a filter and a list of samples is resolved by its filter, with the dataset's sample filter
for the session, and not by the list */
tape('termdb/dataAvailability group with a filter and a list', async test => {
	test.timeoutAfter(30000)
	const jwt = await getSessionJwt(test, 'user')
	if (!jwt) return test.end()
	const get = async (groups: any) =>
		(await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups, cohort: 'ABC' }, bearer(jwt))).body
			.groups
	const byFilter = await get([filterGroups[1]])
	const both = await get([{ ...filterGroups[1], values: ids(1, 100) }])
	test.deepEqual(both, byFilter, 'should count the group of its filter, not of its list')
	test.end()
})

tape('termdb/dataAvailability kinds of data', async test => {
	test.timeoutAfter(30000)
	const jwt = await getSessionJwt(test, 'admin')
	if (!jwt) return test.end()
	const res = await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups: filterGroups }, bearer(jwt))
	const dataTypes = res.body.dataTypes
	test.ok(
		Array.isArray(dataTypes) && dataTypes.length && dataTypes.every(d => typeof d.label == 'string' && d.label),
		'should label each kind of data'
	)
	for (const g of res.body.groups || [])
		test.deepEqual(
			Object.keys(g.data).sort(),
			dataTypes.map(d => d.type).sort(),
			`should count ${g.name} for each listed kind of data`
		)
	test.end()
})

tape('termdb/dataAvailability invalid groups', async test => {
	test.timeoutAfter(30000)
	const jwt = await getSessionJwt(test, 'admin')
	if (!jwt) return test.end()
	for (const [groups, message] of [
		[undefined, 'groups[] must be a non-empty array'],
		[[{ name: 'g' }], 'group "g" has neither filter nor values[]']
	] as const) {
		const res = await post('/termdb/dataAvailability', { genome, dslabel, embedder, groups }, bearer(jwt))
		test.equal(res.body.error, message, `should reject groups=${JSON.stringify(groups)}`)
	}
	const res = await post(
		'/termdb/dataAvailability',
		{ genome, dslabel, embedder, groups: filterGroups, cohort: 'no such cohort' },
		bearer(jwt)
	)
	test.equal(res.body.error, 'invalid cohort', 'should reject a cohort that the dataset does not have')
	test.end()
})

/* The dataset's sample filter has a tag when it is added to the filter of a request. A filter with the
same tag in a request is not the added filter, whatever its place in the request filter: it selects
samples as the same filter without the tag. */
tape('getsamplelist of a request filter with a tagged filter, by role', async test => {
	test.timeoutAfter(30000)
	const tag = 'termLevelAuthFilter'
	const tagged = { type: 'tvslst', tag, in: true, join: '', lst: [] }
	const noSample = {
		type: 'tvs',
		tvs: { term: { id: 'sex', type: 'categorical' }, values: [{ key: 'no such value' }] }
	}
	const filters = {
		'an entry of a root filter with in=false': { type: 'tvslst', in: false, join: 'and', lst: [tagged, noSample] },
		"an entry of an 'or' root filter": { type: 'tvslst', in: true, join: 'or', lst: [tagged, sexFilter('1')] },
		'the root filter': { ...sexFilter('1'), tag },
		'a root filter with two entries': {
			type: 'tvslst',
			tag,
			in: true,
			join: 'and',
			lst: [
				sexFilter('1').lst[0],
				{ type: 'tvslst', tag, in: true, join: 'or', lst: [noSample, sexFilter('1').lst[0]] }
			]
		},
		'a nested entry': {
			type: 'tvslst',
			in: true,
			join: 'and',
			lst: [sexFilter('1').lst[0], { type: 'tvslst', in: false, join: 'and', lst: [tagged, noSample] }]
		}
	}
	// a copy of the filter without the tags
	const untag = (filter: any) =>
		JSON.parse(JSON.stringify(filter), (key, value) => (key == 'tag' && value == tag ? undefined : value))
	const getIds = async (jwt: string, filter?: any) => {
		const res = await post('/termdb', { genome, dslabel, embedder, getsamplelist: 1, filter }, bearer(jwt))
		if (Array.isArray(res.body)) return res.body.map(s => s.id).sort((a, b) => a - b)
		test.fail(`no sample list: ${JSON.stringify(res.body).slice(0, 200)}`)
	}
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		// the samples that the role lists without a request filter
		const all = await getIds(jwt)
		if (!all) return test.end()
		if (role == 'admin') test.ok(Math.max(...all) > 50, `should list samples with an id above 50 for role='admin'`)
		else test.ok(all.length && Math.max(...all) <= 50, `should list only samples with an id up to 50 for role='user'`)
		for (const [label, filter] of Object.entries(filters)) {
			const ids = await getIds(jwt, filter)
			if (!ids) return test.end()
			test.ok(ids.length, `should list samples for a tagged filter as ${label}, for role='${role}'`)
			test.deepEqual(
				ids,
				await getIds(jwt, untag(filter)),
				`should list the samples of the filter without the tag, for a tagged filter as ${label}, for role='${role}'`
			)
			test.deepEqual(
				ids.filter(id => !all.includes(id)),
				[],
				`should list no other samples than without a request filter, for a tagged filter as ${label}, for role='${role}'`
			)
		}
	}
	test.end()
})

/* The mutations of a sample (termdb/singleSampleMutation) are for a sample that the dataset's sample filter lists
for the role. TermdbTest has the mutations of the sample '3304', with the id 88, and none of the sample '1', with
the id 1: the role with the filter reads the samples with an id up to 50. */
tape('termdb/singleSampleMutation of a sample, by role', async test => {
	test.timeoutAfter(30000)
	const get = async (role: string, sample: string) => {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return
		const query = new URLSearchParams({ genome, dslabel, embedder, sample })
		const res = await fetch(`${server.url}/termdb/singleSampleMutation?${query}`, { headers: bearer(jwt) })
		return { status: res.status, body: await res.json() }
	}
	const admin = await get('admin', '3304')
	const user = await get('user', '3304')
	const userListed = await get('user', '1')
	const adminListed = await get('admin', '1')
	if (!admin || !user || !userListed || !adminListed) return test.end()

	test.ok(admin.body.mlst?.length, `should return the mutations of the sample for role='admin'`)
	test.equal(user.status, 401, `should respond with 401 for a sample that role='user' does not list`)
	test.equal(user.body.mlst, undefined, `should not return the mutations of a sample that role='user' does not list`)
	// the control: a sample that the role lists is not denied, and has no mutation data for either role
	test.deepEqual(
		[userListed.status, userListed.body.error],
		[200, 'no mutation data for this sample'],
		`should not deny a sample that role='user' lists`
	)
	test.deepEqual(adminListed.body, userListed.body, `should respond the same for that sample for role='admin'`)
	test.end()
})

/* The dictionary values of a sample (termdb/singleSampleData) are for a sample that the dataset's sample filter lists
for the role, as termdb/relatedSamples lists it. The samples with the ids 41, 60 and 88 are in the ABC subcohort,
which a request must select: the role with the filter reads the samples with an id up to 50. */
tape('termdb/singleSampleData of a sample, by role', async test => {
	test.timeoutAfter(30000)
	const filter = {
		type: 'tvslst',
		in: true,
		join: '',
		lst: [{ type: 'tvs', tvs: { term: { id: 'subcohort', type: 'multivalue' }, values: [{ key: 'ABC' }] } }]
	}
	const get = async (jwt: string, sampleId: number) => {
		const body = { genome, dslabel, embedder, sampleId, filter }
		const values = await post('/termdb/singleSampleData', { ...body, term_ids: ['diaggrp'] }, bearer(jwt))
		const related = await post('/termdb/relatedSamples', body, bearer(jwt))
		return { values, isRelated: !!related.body.samples?.length }
	}
	for (const role of ['admin', 'user']) {
		const jwt = await getSessionJwt(test, role)
		if (!jwt) return test.end()
		for (const sampleId of [41, 60, 88]) {
			const { values, isRelated } = await get(jwt, sampleId)
			const isListed = role == 'admin' || sampleId <= 50
			test.equal(isRelated, isListed, `should ${isListed ? '' : 'not '}list sample ${sampleId} for role='${role}'`)
			if (isListed) {
				test.deepEqual(
					Array.isArray(values.body) && values.body.map(r => r.term_id),
					['diaggrp'],
					`should return the values of sample ${sampleId} for role='${role}'`
				)
			} else {
				test.equal(values.status, 401, `should respond with 401 for sample ${sampleId} for role='${role}'`)
				test.notOk(Array.isArray(values.body), `should not return the values of sample ${sampleId} for role='${role}'`)
			}
		}
	}
	test.end()
})

tape('stop server', async test => {
	test.timeoutAfter(10000)
	await server?.stop()
	test.pass('server stopped')
	test.end()
})

/* logs in with the given role, then requests the group sizes of the route;
returns {group1, group2}, or undefined after a failed assertion */
async function getGroupSizes(test, route: { path: string; body: any }, role: string, groups: any = samplelst) {
	const jwt = await getSessionJwt(test, role)
	if (!jwt) return
	const body = { genome, dslabel, embedder, samplelst: groups, preAnalysis: true, ...route.body }
	const res = await post(route.path, body, bearer(jwt))
	if (res.status != 200 || !res.body.data) {
		test.fail(`${route.path} did not return group sizes for role='${role}': ${JSON.stringify(res.body)}`)
		return
	}
	return res.body.data as { group1: number; group2: number }
}

// logs in with the given role; returns the session jwt, or undefined after a failed assertion
async function getSessionJwt(test, role: string): Promise<string | undefined> {
	const login = await post('/jwt-status', { genome, dslabel, embedder }, loginHeaders(role))
	if (login.body.jwt) return login.body.jwt
	test.fail(`missing session jwt for role='${role}': ${JSON.stringify(login.body)}`)
}

function loginHeaders(role: string) {
	const iat = Math.floor(Date.now() / 1000)
	const payload = { iat, exp: iat + 3600, email: 'user@test.tld', ip: '127.0.0.1', clientAuthResult: { role } }
	return { [headerKey]: jsonwebtoken.sign(payload, secret, jwtSignOpts) }
}

function bearer(jwt: string) {
	return { authorization: `Bearer ${Buffer.from(jwt).toString('base64')}` }
}

async function post(path: string, body: any, headers = {}) {
	const res = await fetch(`${server.url}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: JSON.stringify(body)
	})
	const text = await res.text()
	try {
		return { status: res.status, body: JSON.parse(text) }
	} catch {
		return { status: res.status, body: { text } }
	}
}
