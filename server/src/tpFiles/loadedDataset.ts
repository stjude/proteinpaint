import serverconfig from '../serverconfig.js'
import type { TpFileDataset } from './registry.ts'
import type { TpFileLogin } from './fileRequest.ts'
import { claimsRequireCredential } from './claimedPath.ts'

/*
What the checks of a request ask of a dataset, see checkTpPath() in fileRequest.ts and unclaimedPath.ts:
whether it is the dataset that is loaded under its genome and name, and whether its files are sent without
a login.
*/

/** the loaded dataset of a genome, by the names of a request or of a session */
export function getLoadedDataset(genomes: any, genome: unknown, dslabel: unknown): TpFileDataset | undefined {
	if (typeof genome != 'string' || typeof dslabel != 'string') return
	if (!genomes || !Object.hasOwn(genomes, genome)) return
	const datasets = genomes[genome]?.datasets
	if (!datasets || !Object.hasOwn(datasets, dslabel)) return
	const ds = datasets[dslabel]
	if (!ds || typeof ds != 'object') return
	return { genome, dslabel, ds }
}

/** true for the dataset object that is loaded under its genome and label */
export function isLoadedDataset(genomes: any, dataset: TpFileDataset | undefined): boolean {
	const loaded = getLoadedDataset(genomes, dataset?.genome, dataset?.dslabel)
	return !!loaded && loaded.ds === dataset?.ds
}

/** true when a dataset has a credential, for any route or embedder, or one that applies to the request */
export function hasLogin(dataset: TpFileDataset, login: TpFileLogin): boolean {
	return login.has(dataset) || login.asks(dataset) || login.forbids(dataset)
}

/** True for a dataset that requires a credential, by its claims or by its dataset file, as when the server
 * starts, see getCredError() in initGenomesDs.js: such a dataset is not loaded without one */
export function requiresCredential(dataset: TpFileDataset): boolean {
	return !!(dataset.ds as any).requiresAuthCred || claimsRequireCredential(dataset, serverconfig)
}

/** True for a dataset whose files are sent without a login: it has no credential, also none when the server
 * started, see setHasCredentials(), and is not one that requires a credential. Whether it is loaded is not
 * asked here. */
export function isOpenDataset(dataset: TpFileDataset, login: TpFileLogin): boolean {
	return !hasLogin(dataset, login) && !requiresCredential(dataset) && !withCredentials.has(dataset.ds)
}

/**
 Keeps that a dataset has an entry in the credentials of the server, as read when the server starts and
 before the dataset is loaded, see initGenomesDs.js. The login of a request knows the credentials of the
 loaded datasets only: those of a dataset that is not loaded are not kept, see validateDsCredentials(), and
 such a dataset still declares its paths, see registry.ts.

 ds: the dataset object
*/
export function setHasCredentials(ds: object) {
	withCredentials.add(ds)
}

// the dataset objects of setHasCredentials()
const withCredentials = new WeakSet<object>()
