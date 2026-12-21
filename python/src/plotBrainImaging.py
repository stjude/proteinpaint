import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
import numpy as np
import sys
import io
import json
import os

from brainImagingSlice import read_slice, read_projection, orient_slice, edge_labels


# read input data from stdin
try:
	# Read raw input from stdin
	input_data = sys.stdin.read()

	# Check if input is empty
	if not input_data.strip():
		print("Error: No input provided", file=sys.stderr)
		sys.exit(1)
	# Parse the input as JSON
	parsed_data = json.loads(input_data)

	# Check if parsed_data is a dictionary
	if not isinstance(parsed_data,dict):
		print("Error: Input JSON must be an object (dictionary)", file=sys.stderr)
		sys.exit(1)

	# Assign variables
	try:
		templateFile = parsed_data["refFile"]
		plane = parsed_data["plane"]
		index = parsed_data["index"]
		sampleFiles = json.loads(parsed_data["filesByCat"])
		# opacity of a layer of a color-by category, at the bottom and at the top of its color scale
		layerOpacity = parsed_data["layerOpacity"]
		# optional: the folder of the projections of the sample masks. when given, a sample is drawn where it has
		# tumor in any slice of the plane, instead of in the slice at index, which is then only that of the template
		projectionsDir = parsed_data.get("projectionsDir")
	except KeyError as e:
		print(f"Error: Missing required key in JSON - {str(e)}", file=sys.stderr)
		sys.exit(1)
	# type checking or validation
	if not isinstance(index, int):
		print("Error: 'index' must be an integer", file=sys.stderr)
		sys.exit(1)
	if not isinstance(sampleFiles, dict):
		print("Error: 'filesByCat' must be an object (dictionary)", file=sys.stderr)
		sys.exit(1)
except json.JSONDecodeError as e:
	# Handle invalid JSON
	print(f"Error: Invalid JSON format - {str(e)}", file=sys.stderr)
	sys.exit(1)
except Exception as e:
	# Catch any other unexpected errors
	print(f"Error: An unexpected error occurred - {str(e)}", file=sys.stderr)
	sys.exit(1)

if(plane != 'L' and plane != 'F' and plane != 'T'):
	print('Invalid plane', file=sys.stderr)
	sys.exit(1)

# the slice of the template; only the requested slice of each file is read
fig, ax = plt.subplots(1, 1)
template = read_slice(templateFile, plane, index)
ax.imshow(orient_slice(template, plane), 'gray', filternorm=False, vmin=0, vmax=100)
ax.axis('off')

for key, value in sampleFiles.items():
	if(len(value["samples"]) == 0) :
		continue
	# the masks to draw mirrored across the midline
	mirrored = set(value.get("mirrored", []))
	# Sum the slice of the sample masks, one file at a time
	label = None
	for file_path in value["samples"]:
		if projectionsDir:
			name = os.path.basename(file_path)[: -len('.nii')] + '.npz'
			data = read_projection(os.path.join(projectionsDir, name), plane, file_path in mirrored)
		else:
			data = read_slice(file_path, plane, index, file_path in mirrored)
		label = data if label is None else label + data

	# the number of overlapping samples that gets the full color of this category, and the smallest number
	# that is drawn. they may be fractions, when they are a percent of the samples of the category
	scaleMax = value['scaleMax']
	scaleMin = value.get('scaleMin', 1)
	for name, number in (('scaleMax', scaleMax), ('scaleMin', scaleMin)):
		if isinstance(number, bool) or not isinstance(number, (int, float)) or number < 0 or (name == 'scaleMax' and number == 0):
			print(f"Error: '{name}' of a category must be a number, above 0 for scaleMax and from 0 for scaleMin", file=sys.stderr)
			sys.exit(1)
	# Mask where no sample has tumor, and where fewer samples than scaleMin have
	label = np.ma.masked_where((label == 0) | (label < scaleMin), label)
	label = orient_slice(label, plane)
	if key == 'default':
		# not colored by a term: one layer, in the evenly spaced colors of the heat scale. each color has its
		# opacity (#rrggbbaa)
		cmap = mcolors.LinearSegmentedColormap.from_list('my_cmap', value['colors'])
		ax.imshow(label, cmap, filternorm=False, vmin=0, vmax=scaleMax)
	else:
		# one layer per category of the color-by term: from a see-through to a solid layer of the color, so
		# that each layer keeps its hue and does not cover the layers under it with white
		rgb = mcolors.to_rgb(value['color'])
		cmap = mcolors.LinearSegmentedColormap.from_list('my_cmap', [(*rgb, layerOpacity[0]), (*rgb, layerOpacity[1])])
		ax.imshow(label, cmap, filternorm=False, vmin=0, vmax=scaleMax)

# the anatomical direction at the edges: both R (right) and L (left), which cannot be told from the image,
# and of the other two axes only A (anterior) and S (superior), since the opposite edge follows from them
edges = ((0.02, 0.5, 'left', 'center'), (0.98, 0.5, 'right', 'center'), (0.5, 0.98, 'center', 'top'), (0.5, 0.02, 'center', 'bottom'))
for (x, y, ha, va), text in zip(edges, edge_labels(templateFile, plane)):
	if text in ('R', 'L', 'A', 'S'):
		ax.text(x, y, text, transform=ax.transAxes, ha=ha, va=va, color='white', fontsize=16)

if projectionsDir:
	# in the top left corner, which is outside the head
	ax.text(0.02, 0.98, 'projection through\nall slices', transform=ax.transAxes, ha='left', va='top', color='white', fontsize=8)

# Output the image data to stdout
buf = io.BytesIO()
plt.savefig(buf, format='png', bbox_inches='tight', facecolor='k')
buf.seek(0)
sys.stdout.buffer.write(buf.getvalue())
plt.close()