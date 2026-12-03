/** options for every jsonwebtoken.sign() call, including demo tokens */
export const jwtSignOpts = Object.freeze({ algorithm: 'HS512' as const })

/** options for every jsonwebtoken.verify() call: only HMAC with SHA-384 or SHA-512 is accepted,
 so a jwt signed with HS256 or any other algorithm is rejected */
export const jwtVerifyOpts = Object.freeze({ algorithms: Object.freeze(['HS384', 'HS512']) as any })
