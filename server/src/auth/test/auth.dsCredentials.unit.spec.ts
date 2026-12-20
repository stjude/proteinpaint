import tape from 'tape'
import {
	validateDsCredentials,
	getCorsCredEmbedders,
	getDslabelsWithUnreadableKey,
	getDslabelsWithoutEmbedder
} from '#src/auth/auth.dsCredentials.ts'
import { getMatchedEntry } from '#src/auth/Auth.ts'

/*************************
 reusable constants and helper functions
**************************/

const secret = 'test-dsCredentials-secret' // pragma: allowlist secret

/**************
 test sections
***************/

tape('\n', function (test) {
	test.comment('-***- src/auth/auth.dsCredentials -***-')
	test.end()
})

tape('validateDsCredentials: empty credentials returns empty credEmbedders', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds = {}
	const credEmbedders = await validateDsCredentials(creds)
	test.ok(credEmbedders instanceof Set, 'should return a Set')
	test.equal(credEmbedders.size, 0, 'should return an empty Set for empty credentials')
	test.end()
})

tape('validateDsCredentials: skips and removes comment keys starting with #', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds: any = {
		'#comment': { termdb: { '*': { type: 'basic', password: 'test' } } }, // pragma: allowlist secret
		realDs: { termdb: { '*': { type: 'basic', password: 'test' } } } // pragma: allowlist secret
	}
	await validateDsCredentials(creds, { hg38: { datasets: { realDs: {} } } })
	test.equal(creds['#comment'], undefined, 'should remove comment keys starting with #')
	test.ok(creds['realDs'], 'should keep non-comment keys')
	test.end()
})

tape('validateDsCredentials: removes entries for dslabel patterns that were not loaded', async function (test) {
	test.timeoutAfter(500)
	test.plan(6)

	{
		const creds: any = {
			someDs: { termdb: { '*': { type: 'basic', password: 'test' } } }, // pragma: allowlist secret
			realDs: { termdb: { '*': { type: 'basic', password: 'test' } } } // pragma: allowlist secret
		}
		await validateDsCredentials(creds, { hg38: { datasets: { realDs: {} } } })
		test.equal(creds['someDs'], undefined, 'should remove cred entries for dslabels that were not loaded')
		test.ok(creds['realDs'], 'should keep cred entries for dslabels that were loaded')
	}

	{
		const creds: any = {
			someDs: { termdb: { '*': { type: 'basic', password: 'test' } } }, // pragma: allowlist secret
			realDs: { termdb: { '*': { type: 'basic', password: 'test' } } } // pragma: allowlist secret
		}
		await validateDsCredentials(creds)
		test.ok(creds['someDs'], 'should keep cred entries if the 2nd argument is not supplied')
		test.ok(creds['realDs'], 'should keep cred entries for dslabels that were loaded')
	}

	{
		const creds: any = {
			someDs: { termdb: { '*': { type: 'basic', password: 'test' } } }, // pragma: allowlist secret
			'realD*': { termdb: { '*': { type: 'basic', password: 'test' } } } // pragma: allowlist secret
		}
		await validateDsCredentials(creds, { hg38: { datasets: { realDs: {}, someDs: {}, ds0: {} } } })
		test.ok(creds['someDs'], 'should keep cred entries for an exact dslabel match')
		test.ok(creds['realD*'], 'should keep cred entries for a dslabel pattern match')
	}

	test.end()
})

tape(
	'validateDsCredentials: keeps a dslabel key that matches a loaded dataset with a different case',
	async function (test) {
		test.timeoutAfter(500)

		for (const key of ['testds', 'TESTDS', 'test*']) {
			const creds: any = { [key]: { burden: { 'pp.example.org': { type: 'basic', secret } } } }
			await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
			test.ok(Object.hasOwn(creds, key), `should keep the '${key}' key for the loaded 'testDs' dataset`)
		}
		test.end()
	}
)

tape('validateDsCredentials: rejects a * dslabel entry without embedders', async function (test) {
	const genomes = { hg38: { datasets: { ds0: {} } } }
	for (const creds of [{ '*': {} }, { '*': { '*': {} } }, { '*': { '/**': {} } }]) {
		try {
			await validateDsCredentials(structuredClone(creds) as any, genomes)
			test.fail(`should throw for ${JSON.stringify(creds)}`)
		} catch (e: any) {
			test.match(String(e), /at least one embedder entry/, `should throw for ${JSON.stringify(creds)}`)
		}
	}
	// an empty entry of a dataset only means that the dataset has no credentials
	const credEmbedders = await validateDsCredentials({ ds0: { termdb: {} } } as any, genomes)
	test.equal(credEmbedders.size, 0, 'should not throw for an empty dataset entry')
	test.end()
})

tape('validateDsCredentials: basic type gets expected defaults', async function (test) {
	test.timeoutAfter(500)
	test.plan(6)

	const creds: any = {
		testDs: {
			termdb: {
				'test.example.com': {
					type: 'basic',
					password: 'mypassword' // pragma: allowlist secret
				}
			}
		}
	}
	const credEmbedders = await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	const cred = creds.testDs.termdb['test.example.com']
	test.equal(cred.secret, 'mypassword', 'should copy password to secret for basic type')
	test.equal(cred.authRoute, '/dslogin', 'should set authRoute to /dslogin for basic type')
	test.equal(cred.headerKey, 'x-ds-access-token', 'should set default headerKey for basic type')
	test.equal(cred.dslabel, 'testDs', 'should set dslabel on cred')
	test.equal(cred.route, 'termdb', 'should set route on cred')
	test.ok(credEmbedders.has('test.example.com'), 'should include the embedder host in credEmbedders')
	test.end()
})

tape('validateDsCredentials: jwt type gets expected defaults', async function (test) {
	test.timeoutAfter(500)
	test.plan(5)

	const creds: any = {
		jwtDs: {
			termdb: {
				'jwt.example.com': {
					type: 'jwt',
					secret
				}
			}
		}
	}
	const credEmbedders = await validateDsCredentials(creds, { hg38: { datasets: { jwtDs: {} } } })
	const cred = creds.jwtDs.termdb['jwt.example.com']
	test.equal(cred.authRoute, '/jwt-status', 'should set authRoute to /jwt-status for jwt type')
	test.equal(cred.headerKey, 'x-ds-access-token', 'should set default headerKey for jwt type')
	test.equal(cred.dslabel, 'jwtDs', 'should set dslabel on cred')
	test.equal(cred.route, 'termdb', 'should set route on cred')
	test.ok(credEmbedders.has('jwt.example.com'), 'should include the embedder host in credEmbedders')
	test.end()
})

tape('validateDsCredentials: a jwt entry with jwtAlgorithms gets its own verify options', async function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		jwtDs: {
			termdb: {
				'old.example.com': { type: 'jwt', secret, jwtAlgorithms: ['HS256', 'HS384', 'HS512', 'HS256'] },
				'new.example.com': { type: 'jwt', secret }
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { jwtDs: {} } } })
	const oldCred = creds.jwtDs.termdb['old.example.com']
	test.deepEqual(
		oldCred.jwtVerifyOpts,
		{ algorithms: ['HS256', 'HS384', 'HS512'] },
		'should set the unique jwtAlgorithms as verify options'
	)
	test.ok(Object.isFrozen(oldCred.jwtVerifyOpts), 'should freeze the verify options')
	test.equal(
		creds.jwtDs.termdb['new.example.com'].jwtVerifyOpts,
		undefined,
		'should not set verify options for an entry without jwtAlgorithms'
	)
	test.end()
})

tape('validateDsCredentials: rejects an invalid jwtAlgorithms or a jwtVerifyOpts', async function (test) {
	test.timeoutAfter(500)

	const cases: [string, any, RegExp][] = [
		['an empty array', { type: 'jwt', secret, jwtAlgorithms: [] }, /must be a non-empty array/],
		['a string', { type: 'jwt', secret, jwtAlgorithms: 'HS256' }, /must be a non-empty array/],
		['none', { type: 'jwt', secret, jwtAlgorithms: ['none'] }, /unsupported 'none'/],
		['RS256', { type: 'jwt', secret, jwtAlgorithms: ['RS256', 'HS512'] }, /unsupported 'RS256'/],
		['a list without HS512', { type: 'jwt', secret, jwtAlgorithms: ['HS256', 'HS384'] }, /must include 'HS512'/],
		['a basic entry', { type: 'basic', secret, jwtAlgorithms: ['HS256'] }, /only supported for type: 'jwt'/],
		['a jwtVerifyOpts', { type: 'jwt', secret, jwtVerifyOpts: { algorithms: ['none'] } }, /use jwtAlgorithms/]
	]
	for (const [label, cred, expected] of cases) {
		const creds: any = { jwtDs: { termdb: { 'jwt.example.com': cred } } }
		try {
			await validateDsCredentials(creds, { hg38: { datasets: { jwtDs: {} } } })
			test.fail(`should throw for ${label}`)
		} catch (e) {
			test.ok(expected.test(String(e)), `should throw for ${label}`)
		}
	}
	test.end()
})

tape('validateDsCredentials: unlisted embedders are forbidden by default', async function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		testDs: {
			termdb: { 'viz.example.org': { type: 'jwt', secret } },
			burden: { '*.pp.example.org': { type: 'basic', secret } },
			explicit: { 'pp.example.org': { type: 'basic', secret }, '*': { type: 'jwt', secret } },
			empty: {}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	const ds = creds.testDs
	test.equal(
		ds.termdb['*']?.type,
		'forbidden',
		`should add a forbidden '*' entry to a route with only an exact embedder key`
	)
	test.equal(ds.burden['*']?.type, 'forbidden', `should add a forbidden '*' entry to a route with a glob embedder key`)
	test.equal(ds.burden['*'].dslabel, 'testDs', `should set dslabel on the added '*' entry`)
	test.equal(ds.burden['*'].route, 'burden', `should set route on the added '*' entry`)
	test.equal(ds.explicit['*'].type, 'jwt', `should keep an explicit '*' entry`)
	test.deepEqual(ds.empty, {}, 'should not add an entry to a route without embedder keys')

	test.equal(getMatchedEntry(ds.termdb, 'viz.example.org')?.type, 'jwt', 'should match a listed exact embedder')
	test.equal(getMatchedEntry(ds.burden, 'sub.pp.example.org')?.type, 'basic', 'should match a listed glob embedder')
	for (const embedder of ['other.example.org', 'pp.example.org', '', undefined]) {
		test.equal(getMatchedEntry(ds.burden, embedder)?.type, 'forbidden', `should forbid embedder=${embedder}`)
	}
	test.equal(
		getMatchedEntry(ds.explicit, 'other.example.org')?.type,
		'jwt',
		`should match an unlisted embedder with an explicit '*' entry`
	)
	test.deepEqual(
		[...getCorsCredEmbedders(creds)].sort(),
		['*', 'pp.example.org', 'viz.example.org', '*.pp.example.org'].sort(),
		`should not add the forbidden '*' entries as credentialed CORS embedders`
	)
	test.end()
})

tape('validateDsCredentials: rejects a dataset that matches more than one dslabel key', async function (test) {
	test.timeoutAfter(500)

	const route = () => ({ termdb: { 'viz.example.org': { type: 'jwt', secret } } })
	const genomes = { hg38: { datasets: { realDs1: {}, otherDs: {} } } }
	for (const [label, keys] of [
		['an exact and a glob key', ['realDs1', 'realD*']],
		['two glob keys', ['real*', '*Ds1']],
		['exact keys that differ only by case', ['realDs1', 'REALDS1']]
	] as [string, string[]][]) {
		const creds: any = Object.fromEntries(keys.map(k => [k, route()]))
		try {
			await validateDsCredentials(creds, genomes)
			test.fail(`should throw for ${label}`)
		} catch (e) {
			test.ok(String(e).includes('matches more than one dsCredentials key'), `should throw for ${label}`)
		}
	}
	test.end()
})

tape('validateDsCredentials: allows dslabel keys that each match different datasets', async function (test) {
	test.timeoutAfter(500)

	const route = () => ({ termdb: { 'viz.example.org': { type: 'jwt', secret } } })
	const genomes = { hg38: { datasets: { realDs1: {}, otherDs: {} } } }
	for (const [label, keys, g] of [
		['an exact and a glob key', ['realDs1', 'other*'], genomes],
		[`only a '*' key`, ['*'], genomes],
		['a key that matches no loaded dataset', ['realDs1', 'realD*'], { hg38: { datasets: { otherDs: {} } } }],
		['a comment key', ['realDs1', '#realDs1'], genomes],
		['no genomes argument', ['realDs1', '*'], undefined]
	] as [string, string[], any][]) {
		const creds: any = Object.fromEntries(keys.map(k => [k, route()]))
		try {
			await validateDsCredentials(creds, g)
			test.pass(`should not throw for ${label}`)
		} catch (e) {
			test.fail(`should not throw for ${label}: ${e}`)
		}
	}
	test.end()
})

tape('getCorsCredEmbedders: excludes forbidden-only embedders', async function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		testDs: {
			termdb: {
				'viz.example.org': { type: 'jwt', secret },
				'*': { type: 'forbidden' }
			},
			burden: {
				'pp.example.org': { type: 'basic', secret },
				'*': { type: 'forbidden' }
			}
		}
	}
	const credEmbedders = await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	test.ok(credEmbedders.has('*'), `should still include a forbidden '*' embedder in the validateDsCredentials() result`)
	test.deepEqual(
		[...getCorsCredEmbedders(creds)].sort(),
		['pp.example.org', 'viz.example.org'],
		'should only include the embedders that are not forbidden'
	)
	test.end()
})

tape('getCorsCredEmbedders: keeps an embedder that is not forbidden for every route', async function (test) {
	test.timeoutAfter(500)

	const creds: any = {
		testDs: {
			termdb: { '*': { type: 'jwt', secret } },
			burden: { '*': { type: 'forbidden' } }
		},
		otherDs: {
			termdb: { 'viz.example.org': { type: 'forbidden' } }
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {}, otherDs: {} } } })
	test.deepEqual([...getCorsCredEmbedders(creds)], ['*'], `should keep '*' when one of its entries is not forbidden`)
	test.end()
})

tape('getCorsCredEmbedders: all forbidden', async function (test) {
	test.timeoutAfter(500)

	const creds: any = { testDs: { '*': { '*': { type: 'forbidden' } } } }
	const credEmbedders = await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	test.equal(credEmbedders.size, 1, 'should still count a forbidden-only config, so that auth checks are set up')
	test.equal(getCorsCredEmbedders(creds).size, 0, 'should not have credentialed CORS embedders')
	test.end()
})

tape('validateDsCredentials: wildcard route is renamed from * to /**', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds: any = {
		testDs: {
			'*': {
				'*': {
					type: 'basic',
					password: 'test' // pragma: allowlist secret
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	test.ok(creds.testDs['/**'], 'should rename * route to /**')
	test.equal(creds.testDs['*'], undefined, 'should remove the original * route key')
	test.end()
})

tape('validateDsCredentials: looseIpCheck is converted to ipCheck: loose', async function (test) {
	test.timeoutAfter(500)
	test.plan(2)

	const creds: any = {
		testDs: {
			termdb: {
				'*': {
					type: 'basic',
					password: 'test', // pragma: allowlist secret
					looseIpCheck: true
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	const cred = creds.testDs.termdb['*']
	test.equal(cred.ipCheck, 'loose', 'should convert looseIpCheck to ipCheck: loose')
	test.equal(cred.looseIpCheck, undefined, 'should remove looseIpCheck property')
	test.end()
})

tape('validateDsCredentials: forbidden type is accepted without error', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		testDs: {
			burden: {
				'*': {
					type: 'forbidden'
				}
			}
		}
	}
	try {
		await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
		test.pass('should not throw for forbidden type')
	} catch (e) {
		test.fail(`should not throw: ${e}`)
	}
	test.end()
})

tape('validateDsCredentials: an embedder key is read as a host', async function (test) {
	test.timeoutAfter(500)

	const genomes = { hg38: { datasets: { testDs: {} } } }
	const creds: any = {
		testDs: {
			termdb: {
				'Viz.Example.org:443': { type: 'jwt', secret },
				'*.pp.example.org.': { type: 'basic', secret },
				'[2001:db8::5]': { type: 'jwt', secret },
				'*': { type: 'forbidden' }
			}
		}
	}
	const credEmbedders = await validateDsCredentials(creds, genomes)
	test.deepEqual(
		Object.keys(creds.testDs.termdb),
		['Viz.Example.org:443', '*.pp.example.org.', '[2001:db8::5]', '*'],
		'should keep each key as it was entered'
	)
	test.equal(credEmbedders.size, 4, 'should return each key')
	test.equal(getMatchedEntry(creds.testDs.termdb, 'viz.example.org')?.type, 'jwt', 'should match a key with a port')
	test.equal(getMatchedEntry(creds.testDs.termdb, 'a.pp.example.org')?.type, 'basic', 'should match a pattern key')
	test.equal(getMatchedEntry(creds.testDs.termdb, '2001:db8::5')?.type, 'jwt', 'should match an address key')

	for (const key of ['{,sub.}pp.example.org', 'https://viz.example.org', 'viz.example.org/', 'viz example.org', '']) {
		const withKey = (): any => ({ testDs: { termdb: { [key]: { type: 'jwt', secret } } } })
		try {
			await validateDsCredentials(withKey(), genomes)
			test.fail(`should throw for the key '${key}'`)
		} catch (e) {
			test.match(String(e), /the embedder key must be '\*', a host or a pattern of hosts/, `should throw for '${key}'`)
		}
		try {
			await validateDsCredentials({ '*': { '*': { [key]: { type: 'jwt', secret } } } } as any, genomes)
			test.fail(`should throw for the key '${key}' of the '*' dslabel`)
		} catch (e) {
			test.match(String(e), /dsCredentials\[\*\]\[\/\*\*\]/, `should throw for '${key}' of the '*' dslabel`)
		}
		// the credentials of a dataset that is not loaded are removed, and not checked
		const unloaded: any = { otherDs: withKey().testDs }
		await validateDsCredentials(unloaded, genomes)
		test.deepEqual(unloaded, {}, `should not throw for '${key}' of a dataset that is not loaded`)
	}
	test.end()
})

tape('getDslabelsWithUnreadableKey()', function (test) {
	test.timeoutAfter(500)

	const ok = { type: 'jwt', secret }
	const creds: any = {
		readable: { termdb: { 'viz.example.org': ok, 'A.example.org:443': ok, '*.example.org': ok, '*': ok } },
		oneRoute: { termdb: { 'viz.example.org': ok }, burden: { 'viz.example.org/x': ok } },
		'glob*': { '*': { '{a,b}.example.org': ok } },
		legacyJwt: { type: 'jwt', headerKey: 'x', embedders: { 'viz example.org': { secret } } },
		legacyLogin: { type: 'login', password: secret },
		'#comment': { termdb: { 'a/b': ok } },
		'*': { '*': { 'a/b': ok } },
		notAnObject: 'x'
	}
	test.deepEqual(
		getDslabelsWithUnreadableKey(creds),
		['oneRoute', 'glob*', 'legacyJwt'],
		`should return the dslabel keys, as entered, that have a key that is not '*', a host or a pattern of hosts`
	)
	test.deepEqual(getDslabelsWithUnreadableKey({}), [], 'should return an empty list for no credentials')
	test.deepEqual(getDslabelsWithUnreadableKey(undefined), [], 'should return an empty list for undefined')
	test.end()
})

tape('getDslabelsWithoutEmbedder()', function (test) {
	test.timeoutAfter(500)

	const ok = { type: 'jwt', secret }
	const creds: any = {
		empty: {},
		emptyRoute: { burden: {} },
		emptyRoutes: { termdb: {}, burden: {}, headerKey: 'x' },
		headerKeyObject: { termdb: {}, headerKey: { x: 1 } },
		notRoutes: { termdb: [], burden: null },
		oneFilledRoute: { termdb: {}, burden: { 'viz.example.org': ok } },
		filled: { '*': { '*': ok } },
		onlyForbidden: { termdb: { '*': { type: 'forbidden' } } },
		legacyJwtRoute: { type: 'jwt', embedders: {}, termdb: { '*': ok } },
		'glob*': {},
		'filledGlob*': { termdb: { '*': ok } },
		legacyJwt: { type: 'jwt', headerKey: 'x', embedders: { 'viz.example.org': { secret } } },
		legacyJwtEmpty: { type: 'jwt', headerKey: 'x', embedders: {} },
		legacyNoRoute: { type: 'login', password: secret },
		'#comment': {},
		'*': {},
		notAnObject: 'x'
	}
	test.deepEqual(
		getDslabelsWithoutEmbedder(creds),
		['empty', 'emptyRoute', 'emptyRoutes', 'headerKeyObject', 'notRoutes', 'glob*', 'legacyJwtEmpty'],
		'should return the dslabel keys, as entered, that have no embedder entry under any route'
	)
	test.deepEqual(getDslabelsWithoutEmbedder({}), [], 'should return an empty list for no credentials')
	test.deepEqual(getDslabelsWithoutEmbedder(undefined), [], 'should return an empty list for undefined')
	test.end()
})

tape('validateDsCredentials: open type throws an error', async function (test) {
	test.timeoutAfter(500)

	const genomes = { hg38: { datasets: { testDs: {} } } }
	const cases: [string, any, RegExp][] = [
		[
			`a '*' entry`,
			{ testDs: { termdb: { '*': { type: 'open' } } } },
			/dsCredentials\[testDs\]\[termdb\]\[\*\]: the credential type 'open' is no longer supported/
		],
		[
			`a '*' entry next to a jwt entry`,
			{ testDs: { termdb: { 'viz.example.org': { type: 'jwt', secret }, '*': { type: 'open' } } } },
			/dsCredentials\[testDs\]\[termdb\]\[\*\]: the credential type 'open'/
		],
		[
			'an entry of one embedder',
			{ testDs: { burden: { 'viz.example.org': { type: 'open' } } } },
			/dsCredentials\[testDs\]\[burden\]\[viz\.example\.org\]: the credential type 'open'/
		],
		[
			'an entry of the all-routes key',
			{ testDs: { '*': { '*': { type: 'open' } } } },
			/dsCredentials\[testDs\]\[\*\]\[\*\]: the credential type 'open'/
		],
		[
			`an entry of the '/**' key next to a '*' key`,
			{ testDs: { '/**': { '*': { type: 'open' } }, '*': { '*': { type: 'jwt', secret } } } },
			/dsCredentials\[testDs\]\[\/\*\*\]\[\*\]: the credential type 'open'/
		],
		[
			'an entry of a dataset that is not loaded',
			{ otherDs: { termdb: { '*': { type: 'open' } } } },
			/dsCredentials\[otherDs\]\[termdb\]\[\*\]: the credential type 'open'/
		],
		[
			'an entry of the legacy embedders format',
			{ testDs: { type: 'jwt', embedders: { 'viz.example.org': { type: 'open' } } } },
			/dsCredentials\[testDs\]\[embedders\]\[viz\.example\.org\]: the credential type 'open'/
		],
		[
			'an entry of the legacy embedders format, before an entry of another embedder',
			{
				testDs: {
					type: 'jwt',
					embedders: { 'viz.example.org': { type: 'open' }, 'pp.example.org': { type: 'jwt', secret } }
				}
			},
			/dsCredentials\[testDs\]\[embedders\]\[viz\.example\.org\]: the credential type 'open'/
		],
		[
			'a termdb entry next to the legacy embedders format',
			{
				testDs: {
					type: 'jwt',
					termdb: { '*': { type: 'open' } },
					embedders: { 'pp.example.org': { type: 'jwt', secret } }
				}
			},
			/dsCredentials\[testDs\]\[termdb\]\[\*\]: the credential type 'open'/
		],
		[
			'an entry of a glob dslabel key',
			{ 'test*': { termdb: { '*': { type: 'open' } } } },
			/dsCredentials\[test\*\]\[termdb\]\[\*\]: the credential type 'open'/
		],
		[
			`an entry of the '*' dslabel key`,
			{ '*': { '*': { 'viz.example.org': { type: 'jwt', secret }, '*': { type: 'open' } } } },
			/dsCredentials\[\*\]\[\*\]\[\*\]: the credential type 'open'/
		]
	]
	for (const [label, creds, expected] of cases) {
		for (const args of [[structuredClone(creds), genomes], [structuredClone(creds)]] as [any, any?][]) {
			const withGenomes = args.length > 1 ? 'with' : 'without'
			try {
				await validateDsCredentials(...args)
				test.fail(`should throw for ${label}, ${withGenomes} the genomes argument`)
			} catch (e) {
				test.match(String(e), expected, `should throw for ${label}, ${withGenomes} the genomes argument`)
			}
		}
	}

	const commented: any = {
		'#testDs': { termdb: { '*': { type: 'open' } } },
		'#legacyDs': { type: 'jwt', embedders: { 'viz.example.org': { type: 'open' } } }
	}
	await validateDsCredentials(commented, genomes)
	test.deepEqual(commented, {}, `should not throw for an entry under a dslabel key that starts with '#'`)
	test.end()
})

tape('validateDsCredentials: unknown type throws an error', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		testDs: {
			termdb: {
				'*': {
					type: 'unknown-type'
				}
			}
		}
	}
	try {
		await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
		test.fail('should throw for unknown credential type')
	} catch (e) {
		test.ok(String(e).includes('unknown cred.type'), 'should throw an error mentioning unknown cred.type')
	}
	test.end()
})

tape('validateDsCredentials: cookieId is set from headerKey for termdb route', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		testDs: {
			termdb: {
				'*': {
					type: 'basic',
					password: 'test', // pragma: allowlist secret
					headerKey: 'custom-header-key'
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	const cred = creds.testDs.termdb['*']
	test.equal(cred.cookieId, 'custom-header-key', 'should use headerKey as cookieId for termdb route')
	test.end()
})

tape('validateDsCredentials: cookieId uses dslabel+route+embedder pattern for non-termdb route', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		myDs: {
			burden: {
				myEmbedder: {
					type: 'basic',
					password: 'test' // pragma: allowlist secret
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { myDs: {} } } })
	const cred = creds.myDs.burden['myEmbedder']
	test.equal(
		cred.cookieId,
		'myDs-burden-myEmbedder-Id',
		'should set cookieId from dslabel+route+embedder for non-termdb route'
	)
	test.end()
})

tape('validateDsCredentials: legacy type=login is reshaped correctly', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const creds: any = {
		legacyDs: {
			type: 'login',
			password: 'legacyPassword' // pragma: allowlist secret
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { legacyDs: {} } } })
	test.equal(creds.legacyDs.type, undefined, 'should remove legacy type field')
	test.ok(creds.legacyDs['/**'], 'should create /** route key from legacy login type')
	const cred = creds.legacyDs['/**']['*']
	test.equal(cred.type, 'basic', 'should convert legacy type:login to type:basic')
	test.end()
})

tape('validateDsCredentials: legacy type=jwt with embedders is reshaped correctly', async function (test) {
	test.timeoutAfter(500)
	test.plan(3)

	const creds: any = {
		legacyJwtDs: {
			type: 'jwt',
			headerKey: 'x-custom-token',
			embedders: {
				localhost: {
					secret,
					dsnames: [{ id: 'legacyJwtDs', label: 'Legacy JWT Dataset' }]
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { legacyJwtDs: {} } } })
	test.equal(creds.legacyJwtDs.type, undefined, 'should remove legacy type field')
	test.ok(creds.legacyJwtDs.termdb, 'should create termdb route key from legacy jwt type')
	const cred = creds.legacyJwtDs.termdb['localhost']
	test.equal(cred.type, 'jwt', 'should keep type:jwt after reshaping')
	test.end()
})

tape('validateDsCredentials: deprecated secrets key throws an error', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		secrets: 'deprecated-secrets-value' // pragma: allowlist secret
	}
	try {
		await validateDsCredentials(creds, { hg38: { datasets: { termdb: {} } } })
		test.fail('should throw for deprecated secrets key')
	} catch (e) {
		test.ok(String(e).includes('deprecated'), 'should throw an error mentioning deprecated')
	}
	test.end()
})

tape('validateDsCredentials: ds-level headerKey overrides default for all routes', async function (test) {
	test.timeoutAfter(500)
	test.plan(1)

	const creds: any = {
		testDs: {
			headerKey: 'custom-ds-header',
			termdb: {
				'*': {
					type: 'basic',
					password: 'test' // pragma: allowlist secret
				}
			}
		}
	}
	await validateDsCredentials(creds, { hg38: { datasets: { testDs: {} } } })
	const cred = creds.testDs.termdb['*']
	test.equal(
		cred.headerKey,
		'custom-ds-header',
		'should use ds-level headerKey for cred entries that do not specify their own'
	)
	test.end()
})
