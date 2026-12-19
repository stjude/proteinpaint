import type { TutorialEntry } from '#types'
import { coxTour } from './cox.ts'
import { customVariableTour } from './customVariable.ts'
import { genomeBrowserTour } from './genomeBrowser.ts'
import { matrixTour } from './matrix.ts'
import { scatterTour } from './scatter.ts'
import { summaryTour } from './summary.ts'
import { survivalTour } from './survival.ts'

/** Every tour, by id. A dataset chooses from these in massNav.tabs.about.tutorials.tours. To add a tour, write it in
 * its own file of this dir, and list it here */
export const tours: { [id: string]: TutorialEntry } = {
	[summaryTour.id]: summaryTour,
	[matrixTour.id]: matrixTour,
	[survivalTour.id]: survivalTour,
	[coxTour.id]: coxTour,
	[customVariableTour.id]: customVariableTour,
	[scatterTour.id]: scatterTour,
	[genomeBrowserTour.id]: genomeBrowserTour
}
