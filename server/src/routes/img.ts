import type { RoutePayload, imgResponse, RouteApi } from '#types'
import path from 'path'
import * as utils from '#src/utils.js'
import { imageSize } from '#src/utils/imageSize.ts'
import serverconfig from '#src/serverconfig.js'

const payload: RoutePayload = {
	// not set up when disabled by serverconfig.features.disableFeature_img
	get init() {
		return serverconfig.features.disableFeature_img ? null : init
	},
	request: { typeId: 'imgRequest' /*, checkers: TODO write validator */ },
	response: { typeId: 'imgResponse' }
}

export const api: RouteApi = {
	endpoint: 'img',
	methods: {
		get: payload,
		post: payload
	}
}

function init() {
	return async (req, res): Promise<void> => {
		try {
			sendImage(req, res)
		} catch (e: any) {
			res.send({ status: 'error', error: e.message || e })
		}
	}
}

async function sendImage(req, res) {
	try {
		const file = req.query.file
		let data: Buffer
		try {
			data = (await utils.readTpFile(file, { encoding: null, checkWhiteList: true, checkBlackList: false })) as Buffer
		} catch (e: any) {
			throw e == 'illegal file path' ? 'invalid image file' : e
		}
		const ext = path.extname(file).substring(1)
		const { width, height } = imageSize(data)
		const image: imgResponse = {
			src: `data:image/${ext};base64,${data.toString('base64')}`,
			size: `${width}x${height}`
		}
		res.send({ ...image })
	} catch (e: any) {
		res.send({ error: e.message || e })
	}
}
