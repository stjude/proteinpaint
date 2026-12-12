/**
Unit test for 'python/src/brainImagingSlice.py', which reads the slices drawn by plotBrainImaging.py and
counts the left and right voxels of a tumor mask and makes its projections. Runs the self-check of
brainImagingLaterality.py ({"action":"selftest"}) through the same node->python bridge the server uses: it makes small NIfTI
volumes in a temp folder and checks the slices of each plane as they are and mirrored, the right side of
a slice, the projections as they are and mirrored, the edge labels, and the voxel counts, for both x axis
directions.

Run as follows (from 'proteinpaint/'):
    node python/test/brainImaging.unit.spec.ts
The default python3 must have the packages of python/requirements.txt (as in CI); locally, point at a
suitable interpreter with
    PP_PYTHON=/path/to/python node python/test/brainImaging.unit.spec.ts
*/

import tape from 'tape'
import { run_python, setPythonBinPath } from '@sjcrh/proteinpaint-python'

// local convenience: use the same interpreter the dev server is configured with
if (process.env.PP_PYTHON) setPythonBinPath(process.env.PP_PYTHON)

tape('selftest: slices, mirrored slices, projections, edge labels and voxel counts', async t => {
	const out = await run_python('brainImagingLaterality.py', JSON.stringify({ action: 'selftest' }))
	t.ok(String(out).includes('self-check OK'), 'self-check passes')
	t.end()
})

tape('a folder without masks is an error', async t => {
	try {
		await run_python('brainImagingLaterality.py', JSON.stringify({ samplesDir: import.meta.dirname }))
		t.fail('should reject')
	} catch (e) {
		t.ok(String(e).includes('no .nii file'), 'reports that the folder has no mask')
	}
	t.end()
})
