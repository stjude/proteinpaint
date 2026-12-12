/** a mass app state that is kept as a JSON file under tpmasterdir, see server/src/routes/massSessionFile.ts */
export type MassSessionFileRequest = {
	/** path of the session file, relative to tpmasterdir */
	file: string
	/** the dataset of the session, as given by a response with requires login, so that the client adds its
	 * login for the dataset to the request. The dataset that is checked is the one of the session file */
	dslabel?: string
}

export type MassSessionFileResponse = {
	/** the mass app state in the file */
	state?: any
	error?: string
	/** the dataset to log in to, when the request is not logged in to the dataset of the session */
	dslabel?: string
	/** with dslabel, the embedder that the session was saved from, if any */
	embedder?: { origin: string; href: string }
}
