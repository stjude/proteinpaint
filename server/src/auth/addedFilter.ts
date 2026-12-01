// the tag of a filter that was added by authApi.mayAdjustFilter(). It labels the filter for the code that
// reads it, such as the client code that gets it as termdbConfig.authFilter
export const FILTER_TAG = 'termLevelAuthFilter'

// Removes the copies of an added filter from the filter of a request, before authApi.mayAdjustFilter() adds the
// filter that applies to the request. A client may send back a copy of termdbConfig.authFilter, such as in
// a plot-level filter, as the root filter or as an entry of the root filter.
// q: req.query, or an object with a filter of the same shape
export function removeAddedFilterCopies(q) {
	const filter = q?.filter
	if (!filter || typeof filter != 'object') return
	if (filter.tag === FILTER_TAG) {
		q.filter = { type: 'tvslst', join: '', lst: [] }
		return
	}
	// other filter data validation is done in authApi.mayAdjustFilter() and termdb.filter.js
	if (!Array.isArray(filter.lst)) return
	const lst = filter.lst.filter(f => f?.tag !== FILTER_TAG)
	if (lst.length == filter.lst.length) return
	filter.lst = lst
	if (lst.length < 2) filter.join = ''
}
