"""
Builds the center of mass table of a folder of tumor masks (*.nii), which a dataset names at
queries.NIdata.references[].centerOfMass.file. Rebuild it when the masks change.

The table is tab-delimited with the header "sample center": the mask file name without .nii, then the
distance of the center of mass of the tumor from the midline, in voxels: above 0 on the right side, below 0
on the left.

With projectionsDir, also builds the projections folder, which a dataset names at
queries.NIdata.references[].projections: one <mask file name without .nii>.npz per mask, with the
projection of the mask through all the slices of each plane. The folder is made when missing.

Reads one JSON object from stdin and writes to stdout:
	{"samplesDir": "/abs/path/to/masks"}   the table
	{"samplesDir": "/abs/path/to/masks", "projectionsDir": "/abs/path/to/projections"}   the table, and writes the folder
	{"action": "selftest"}                 checks brainImagingSlice.py on small volumes made in a temp folder

	echo '{"samplesDir":"/abs/path/to/masks"}' | python3 brainImagingLaterality.py > centerOfMass.tsv
"""

import json
import os
import sys
import tempfile

import nibabel as nib
import numpy as np

from brainImagingSlice import center_of_mass, edge_labels, project_mask, read_projection, read_slice


def main():
	job = json.loads(sys.stdin.read())
	if job.get('action') == 'selftest':
		selftest()
		print('self-check OK')
		return
	if 'samplesDir' not in job:
		raise ValueError('samplesDir missing')
	write_table(job['samplesDir'], job.get('projectionsDir'))


def write_table(samples_dir, projections_dir=None):
	names = sorted(name for name in os.listdir(samples_dir) if name.endswith('.nii'))
	if not names:
		raise ValueError(f'no .nii file in {samples_dir}')
	if projections_dir:
		os.makedirs(projections_dir, exist_ok=True)
	print('sample\tcenter')
	for name in names:
		file_path = os.path.join(samples_dir, name)
		sample = name[: -len('.nii')]
		# + 0.0, so that a distance that rounds to zero is not written as -0.0000
		print(f'{sample}\t{round(center_of_mass(file_path), 4) + 0.0:.4f}')
		if projections_dir:
			np.savez_compressed(os.path.join(projections_dir, sample + '.npz'), **project_mask(file_path))


def selftest():
	# RAS volume of 5 x 4 x 3 voxels, with the midline at x=2
	affine = np.array([[1, 0, 0, -2], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=float)
	mask = np.zeros((5, 4, 3), dtype=np.uint8)
	mask[0, 0, 0] = mask[1, 1, 1] = mask[1, 2, 2] = 1  # left
	mask[2, 3, 0] = 1  # midline
	mask[4, 0, 2] = 1  # right
	with tempfile.TemporaryDirectory() as folder:
		file_path = os.path.join(folder, 'mask.nii')
		nib.save(nib.Nifti1Image(mask, affine), file_path)
		# the voxels are at x = 0, 1, 1, 2 and 4: their center of mass is x=1.6, which is 0.4 left of the midline
		assert abs(center_of_mass(file_path) + 0.4) < 1e-9, 'center of mass of an RAS mask, on the left side'
		for plane, axis in (('L', 0), ('F', 1), ('T', 2)):
			for index in range(mask.shape[axis]):
				assert np.array_equal(read_slice(file_path, plane, index), np.take(mask, index, axis)), 'slice as is'
				assert np.array_equal(
					read_slice(file_path, plane, index, True), np.take(mask[::-1], index, axis)
				), 'slice of the mirrored volume'
		# the projection of a plane has tumor where any slice of the plane has, also in slices that share no voxel
		projections_path = os.path.join(folder, 'mask.npz')
		np.savez_compressed(projections_path, **project_mask(file_path))
		for plane, axis in (('L', 0), ('F', 1), ('T', 2)):
			assert np.array_equal(read_projection(projections_path, plane), mask.max(axis)), 'projection as is'
			assert np.array_equal(
				read_projection(projections_path, plane, True), mask[::-1].max(axis)
			), 'projection of the mirrored volume'
		# x=1 has tumor at y=1 in slice z=1 and at y=2 in slice z=2: both are in the axial projection
		assert read_projection(projections_path, 'T')[1].tolist() == [0, 1, 1, 0], 'axial projection across slices'
		assert edge_labels(file_path, 'L') == ('P', 'A', 'S', 'I'), 'sagittal edges'
		assert edge_labels(file_path, 'F') == ('R', 'L', 'S', 'I'), 'coronal edges'
		assert edge_labels(file_path, 'T') == ('R', 'L', 'A', 'P'), 'axial edges'

		# LAS: x runs from right to left, so the low x half is the right side
		las_path = os.path.join(folder, 'las.nii')
		nib.save(nib.Nifti1Image(mask, np.diag([-1.0, 1, 1, 1]) @ affine), las_path)
		assert abs(center_of_mass(las_path) - 0.4) < 1e-9, 'center of mass of an LAS mask, on the right side'
		assert edge_labels(las_path, 'T') == ('L', 'R', 'A', 'P'), 'axial edges of an LAS volume'

		# a mask without a voxel has its center of mass on the midline
		empty_path = os.path.join(folder, 'empty.nii')
		nib.save(nib.Nifti1Image(np.zeros_like(mask), affine), empty_path)
		assert center_of_mass(empty_path) == 0.0, 'a mask without a voxel'

		# midline at x=0, away from the centre of the x axis
		off_path = os.path.join(folder, 'off.nii')
		nib.save(nib.Nifti1Image(mask, np.eye(4)), off_path)
		try:
			center_of_mass(off_path)
		except ValueError:
			pass
		else:
			raise AssertionError('a mask that is not centred on the midline must be rejected')


if __name__ == '__main__':
	try:
		main()
	except Exception as e:
		print(f'Error: {e}', file=sys.stderr)
		sys.exit(1)
