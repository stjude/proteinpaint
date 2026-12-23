/** true for a path that is the folder or is under it, on whole path segments */
export function isSameOrUnder(file: string, dir: string): boolean {
	return file == dir || file.startsWith(dir + '/')
}
