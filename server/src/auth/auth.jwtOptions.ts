/** options for every jsonwebtoken.sign() call, including demo tokens */
export const jwtSignOpts = Object.freeze({ algorithm: 'HS512' as const })

/** options for every jsonwebtoken.verify() call: only HMAC with SHA-384 or SHA-512 is accepted,
 so a jwt signed with HS256 or any other algorithm is rejected, unless a dsCredentials jwt entry
 has its own jwtAlgorithms, see getCredJwtVerifyOpts() */
export const jwtVerifyOpts = Object.freeze({ algorithms: Object.freeze(['HS384', 'HS512']) as any })

/** the algorithms that a dsCredentials jwt entry may list in jwtAlgorithms[] */
const credJwtAlgorithms = new Set(['HS256', 'HS384', 'HS512'])

/**
	Returns the jsonwebtoken.verify() options for a dsCredentials jwt entry that lists jwtAlgorithms[],
	such as ['HS256', 'HS384', 'HS512'] to temporarily accept HS256 from one embedder portal.
	Called once per entry at server launch. Throws for an invalid jwtAlgorithms value.

	algorithms: the cred.jwtAlgorithms value
	keyPath: for messages, such as dsCredentials[dslabel][route][embedder]
*/
export function getCredJwtVerifyOpts(algorithms: unknown, keyPath: string) {
	if (!Array.isArray(algorithms) || !algorithms.length)
		throw `${keyPath}.jwtAlgorithms must be a non-empty array, such as ['HS256', 'HS384', 'HS512']`
	for (const alg of algorithms) {
		if (!credJwtAlgorithms.has(alg))
			throw `${keyPath}.jwtAlgorithms has an unsupported '${alg}', allowed: ${[...credJwtAlgorithms].join(', ')}`
	}
	// the server signs its own session and demo tokens with jwtSignOpts.algorithm, which must then be accepted
	if (!algorithms.includes(jwtSignOpts.algorithm))
		throw `${keyPath}.jwtAlgorithms must include '${jwtSignOpts.algorithm}', which the server signs its own tokens with`
	const unique = [...new Set(algorithms as string[])]
	if (unique.includes('HS256')) console.log(`!!! ${keyPath} accepts jwt signed with HS256 !!!`)
	return Object.freeze({ algorithms: Object.freeze(unique) as any })
}
