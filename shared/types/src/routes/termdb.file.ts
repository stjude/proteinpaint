/** What a file is. For a file of a dataset, as declared by the dataset key that holds its path, see
 * server/src/tpFiles/dsFileKeys.ts. For a file that is in no dataset, the kind is only how the file is sent, as the
 * request states it: 'json', 'image' or 'text'. */
export type TpFileKind = TpFileContent['kind']

/** A file that a dataset declares, requested by the name of its entry in the dataset */
export type TpFileByName = {
	by: 'name'
	genome: string
	dslabel: string
	kind: TpFileKind
	name: string
}

/** A file that a dataset declares, requested by its path relative to the data directory of the server.
 * The dataset must declare the path, or a folder above it, for this route. */
export type TpFileByDsPath = {
	by: 'dsPath'
	genome: string
	dslabel: string
	file: string
}

/** A file requested by its path alone, relative to the data directory of the server: either a file that no
 * dataset declares, in a folder that the server config lists; or a saved session in a session folder of the
 * dataset that the session names, such as from a link. */
export type TpFileByPath = {
	by: 'path'
	file: string
	/** how the file is sent, which the server does not find out from the file: 'image' for a file whose name
	 * has the extension of an image, and only for such a file; 'json' for a saved session */
	format: TpFileFormat
}

/** How a file that is requested by its path alone is sent */
export type TpFileFormat = Extract<TpFileKind, 'json' | 'text' | 'image'>

/** A request: by says which of these objects it is */
export type TpFileRequest = TpFileByName | TpFileByDsPath | TpFileByPath

/** A file whose content is JSON. For a file of a dataset, the kind says what the JSON is; 'json' is a file
 * that is in no dataset, or one that a dataset has as a json file without another kind. */
export type TpFileJson = {
	kind: 'matrixPlot' | 'numericDictTermClusterPlot' | 'massSession' | 'json'
	json: unknown
}

export type TpFileText = {
	kind: 'text'
	text: string
}

export type TpFileImage = {
	kind: 'image'
	/** a data URL */
	src: string
	width: number
	height: number
}

/** The content of the file: the kind says which of these objects it is */
export type TpFileContent = TpFileJson | TpFileText | TpFileImage

/** Sent with an HTTP error status */
export type TpFileError = {
	kind: 'error'
	error: string
}

/** Sent with status 401 */
export type TpFileLoginRequired = {
	kind: 'loginRequired'
	error: string
	/** the dataset to log in to */
	dslabel: string
}

/** A response: the kind says which of these objects it is */
export type TpFileResponse = TpFileContent | TpFileError | TpFileLoginRequired
