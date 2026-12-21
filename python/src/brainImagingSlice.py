"""
Slices of NIfTI volumes for the brain imaging plot (plotBrainImaging.py), and the center of mass and
the projections of a tumor mask (brainImagingLaterality.py).

A volume is indexed [x, y, z]. Plane L (sagittal) is a slice at x, F (coronal) at y, T (axial) at z.
"""

import nibabel as nib
import numpy as np

PLANE_AXIS = {'L': 0, 'F': 1, 'T': 2}
OPPOSITE = {'R': 'L', 'L': 'R', 'A': 'P', 'P': 'A', 'S': 'I', 'I': 'S'}


def read_slice(file_path, plane, index, mirrored=False):
	"""One slice of a volume as float32, read without loading the rest of the volume.
	mirrored: the slice is taken from the volume reflected across the centre of its x axis.
	center_of_mass() verifies that this centre is the midline of the brain"""
	img = nib.load(file_path)
	if plane == 'L':
		if mirrored:
			index = img.shape[0] - 1 - index
		data = img.dataobj[index, :, :]
	elif plane == 'F':
		data = img.dataobj[:, index, :]
	else:
		data = img.dataobj[:, :, index]
	data = np.asarray(data, dtype=np.float32)
	if mirrored and plane != 'L':
		data = data[::-1, :]
	return data


def project_mask(file_path):
	"""The projection of a mask through all the slices of each plane, keyed by plane: a 2D boolean array
	laid out as a slice from read_slice(), True where the mask is non-zero in any slice of that plane"""
	mask = np.asanyarray(nib.load(file_path).dataobj) != 0
	return {plane: mask.any(axis=axis) for plane, axis in PLANE_AXIS.items()}


def read_projection(file_path, plane, mirrored=False):
	"""One projection from a .npz file of project_mask(), as float32: 1 where the mask has tumor in any
	slice of the plane, else 0.
	mirrored: the projection of the mask reflected across the centre of its x axis, as in read_slice().
	The sagittal projection is along x, so it is the same for the reflected mask"""
	with np.load(file_path) as projections:
		data = projections[plane].astype(np.float32)
	if mirrored and plane != 'L':
		data = data[::-1, :]
	return data


def orient_slice(data, plane):
	"""Turns a slice from read_slice() to how it is drawn: the second in-plane volume axis goes up.
	The first goes right in the sagittal plane, and left in the other two"""
	data = np.rot90(data)
	return data if plane == 'L' else np.flip(data, axis=1)


def edge_labels(file_path, plane):
	"""The anatomical direction (one of R L A P S I) at the left, right, top and bottom edge of a slice
	drawn by orient_slice(), from the orientation in the volume header"""
	codes = nib.aff2axcodes(nib.load(file_path).affine)
	horizontal, vertical = [axis for axis in (0, 1, 2) if axis != PLANE_AXIS[plane]]
	towards, away = codes[horizontal], OPPOSITE[codes[horizontal]]
	left, right = (away, towards) if plane == 'L' else (towards, away)
	return left, right, codes[vertical], OPPOSITE[codes[vertical]]


def center_of_mass(file_path):
	"""The distance of the center of mass of a mask from the midline, in voxels: above 0 on the right side,
	below 0 on the left side, and 0 for a mask without a voxel.
	Raises ValueError unless x is the left-right axis and its centre is the midline, which is what
	lets read_slice() mirror a mask by reflecting x"""
	img = nib.load(file_path)
	affine = img.affine
	codes = nib.aff2axcodes(affine)
	if codes[0] not in ('L', 'R'):
		raise ValueError(f'the first axis is not left-right (orientation {"".join(codes)}): {file_path}')
	if not np.allclose(affine[0, 1:3], 0):
		raise ValueError(f'the first axis is not aligned to left-right: {file_path}')
	centre = (img.shape[0] - 1) / 2
	midline = -affine[0, 3] / affine[0, 0]
	if not np.isclose(midline, centre, rtol=0, atol=1e-5):
		raise ValueError(f'the midline (x={midline:g}) is not the centre of the x axis (x={centre:g}): {file_path}')
	# voxels at each x, to get the center of mass along x
	per_x = np.count_nonzero(np.asanyarray(img.dataobj), axis=(1, 2))
	voxels = int(per_x.sum())
	offset = float(np.dot(per_x, np.arange(len(per_x))) / voxels - centre) if voxels else 0.0
	return offset if codes[0] == 'R' else -offset
