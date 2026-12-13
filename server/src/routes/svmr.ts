import type { RouteApi, RoutePayload } from '#types'
import * as utils from '#src/utils.js'
import serverconfig from '#src/serverconfig.js'

/*
The route of the svmr file.
*/

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_svmr
	get init() {
		return serverconfig.features.disableFeature_svmr ? null : init
	},
	request: { typeId: 'any' },
	response: { typeId: 'any' }
}

export const api: RouteApi = {
	endpoint: 'svmr',
	methods: {
		post: payload
	}
}

function init() {
	return handle_svmr
}

async function handle_svmr(req, res) {
	if (!req.query.file) {
		res.send({ error: 'missing file' })
		return
	}
	let raw
	try {
		// only a file under tp is read
		raw = await utils.readTpFile(req.query.file, { checkWhiteList: true, checkBlackList: false })
	} catch (e: any) {
		res.send({ error: e == 'illegal file path' ? 'illegal file name' : typeof e == 'string' ? e : 'cannot read file' })
		return
	}
	res.send({ raw })
}
