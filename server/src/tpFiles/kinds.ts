import type { TpFileKind, TpFileFormat } from '#types'

/** every kind of file, with how its file is read: as text, or as bytes with null */
export const encodings: { [kind in TpFileKind]: 'utf8' | null } = {
	matrixPlot: 'utf8',
	numericDictTermClusterPlot: 'utf8',
	massSession: 'utf8',
	image: null,
	json: 'utf8',
	text: 'utf8'
}

export function isTpFileKind(value: unknown): value is TpFileKind {
	return typeof value == 'string' && Object.hasOwn(encodings, value)
}

/** the format that a request by path alone states for a file of this kind */
export function formatOfKind(kind: TpFileKind): TpFileFormat {
	return kind == 'text' || kind == 'image' ? kind : 'json'
}
