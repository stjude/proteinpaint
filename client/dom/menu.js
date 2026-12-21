import { select as d3select } from 'd3-selection'
import { get_base_zindex } from '#common/globals'
import { clickableSjClasses, renderWait } from '#src/app.observer'
import { sleep } from '#rx'

/*
arg{}
---All are optional---
	testid
		- overrides the default testid
	parent_menu
		- define if menu is launched within another menu
	padding: STR
		- css value for menu.d.style.padding
	border: STR
		- css value for menu.d.style.border
	offsetX: INT 
		- default = 20
		- offset for left position (x = x + offsetX)
	offsetY: INT
		- default = 20
		- offset for top position (y = y + offsetY)
	hideXmute, hideYmute: INT
		- default = 0
		- cancel tip hiding if the cursor's X,Y movement is less than the corresponding 
		hide*mute value. See notes in constructor
	clearSelector: STR
		-clear only specific elems within menu.d, not all of menu.d
	onHide()
		- override default hide() with callback
*/

export const focusableSelector =
	`a[href], button, input, textarea, select, details, [tabindex]:not([tabindex="-1"]), ` +
	clickableSjClasses.map(c => `.${c}`).join(',')

const showMenuTriggers = new Set([/*'mousemove',*/ 'mousedown', 'mouseup', 'click'])
const urlpath = window.location.pathname
const isTestPage = urlpath.includes('testrun.html') || urlpath.includes('puppet.html')

let stickyDiv

export class Menu {
	constructor(arg = {}) {
		this.typename = Math.random().toString()

		const body = d3select(document.body)
		this.d = body
			.append('div')
			.attr('class', 'sja_menu_div')
			.attr('data-testid', arg.testid || 'sjpp-menu-div')
			.style('display', 'none')
			.style('position', 'absolute')
			.style('background-color', 'white')
			.on('mousedown.menu' + this.typename, event => {
				/* 
					When clicking on non-interactive elements within a menu, 
					it should trigger other menus to be hidden. For example,
					clicking on an empty spot in a parent menu should close 
					any submenu that are open, which is done by allowing the 
					mousedown event to propagate to the body (default behavior).
				*/
				const t = d3select(event.target)
				if (
					/*** 
						NOTE on interactive menu elements: 
						Any menu element (input, button, etc) that has event listeners
					  is expected to handle that event, including possibly closing any
					  associated menus, and thus no need to propagate the mousedown event 
						to the document body
					***/
					t.on('mousedown') ||
					t.on('click') ||
					// also assume that the following elements have event listeners by default,
					// so same logic of not wanting to propagate the event to the body
					['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName.toUpperCase())
				) {
					event.stopPropagation()
				} /* else {
					 // allow the bubbling of the mouse event to the document body
				}*/
			})
			.on('keyup', event => {
				if (event.key == 'Escape') this.hide()
			})

		this.dnode = this.d.node()

		this.setRelatedMenus(arg)

		body.on('mousedown.menu' + this.typename, event => {
			// when pressing the mouse cursor on the menu itself or any of its submenu, it should stay open
			if (this.dnode.contains(event.target)) return
			// this assumes that the mousedown occured on the menu holder itself (not any of its child elements)
			if (event.target.parent_menu === this.dnode) return
			// detect if mousedown occurred on any descendent menu
			if (this.dnode.ancestor_menus?.includes(this.dnode)) return
			// detect in case the mousedown occurred on a menu's child element,
			// in which case the menu's parent should still be not hidden
			const menu = event.target.closest('.sja_menu_div')
			if (menu && (menu.parent_menu === this.dnode || menu.ancestor_menus?.includes(this.dnode))) return // the menu div that was clicked, does it have parent or ancestor menus, and is my DOM div one of them? if yes, I shouldn't hide myself
			// close a menu for all other mousedown events outside of its own div or submenu
			this.hide()
		})

		const base_zindex = get_base_zindex()
		if (base_zindex) {
			this.d.style('z-index', base_zindex + 1)
		}

		this.d.style('padding', 'padding' in arg ? arg.padding : '10px')
		if (arg.border) {
			this.d.style('border', arg.border)
		} else {
			this.d.style('box-shadow', '0px 2px 4px 1px #999')
		}
		this.offsetX = Number.isInteger(arg.offsetX) ? arg.offsetX : 20
		this.offsetY = Number.isInteger(arg.offsetY) ? arg.offsetY : 20
		// The hideXmute and hideYmute options would cancel tip hiding if the
		// cursor's X,Y movement is less than the corresponding hide*mute value.
		// This helps avoid flickering when the tooltip div blocks a stationary cursor,
		// which trigers an unwanted mouseout of the element that triggered a mouseover.
		// Also useful for decreasing the sensitivity of the mouseout behavior in general.
		this.hideXmute = Number.isInteger(arg.hideXmute) ? arg.hideXmute : 0
		this.hideYmute = Number.isInteger(arg.hideYmute) ? arg.hideYmute : 0
		this.prevX = -1
		this.prevY = -1
		// string selector option to limit clear()/removal of elements
		// so that other elements may persist within tip.d
		this.clearSelector = arg.clearSelector

		if (arg.onHide) this.onHide = arg.onHide
	}

	setRelatedMenus(arg) {
		// detect if this menu is launched from within another menu
		// (aka, the 'parent_menu'); this value may be empty (undefined, null)
		// check if this.d isn't empty before assigning parent_menu
		if (Object.values(this.d._groups[0]).length) this.dnode.parent_menu = arg.parent_menu //; console.log(74, this.dnode.parent_menu)

		// collect all ancestor menus so that they can be detected
		// in the mousedown.menu event listener
		this.dnode.ancestor_menus = arg.ancestor_menus || [] // attach property to DOM node, since other code does not know about any menu instance directly, but can detect properties of other menus by DOM node
		if (this.dnode.parent_menu && !this.dnode.ancestor_menus.includes(this.dnode.parent_menu)) {
			this.dnode.ancestor_menus.push(this.dnode.parent_menu)
		}
		const ancestor_menus = this.dnode.ancestor_menus.slice(0)
		while (ancestor_menus.length) {
			const m = ancestor_menus.pop()
			if (!m) continue // m may be a null element, needs to be skipped
			if (m.parent_menu && !this.dnode.ancestor_menus.includes(m.parent_menu)) {
				this.dnode.ancestor_menus.push(m.parent_menu)
			}
			if (m.ancestor_menus) {
				for (const mm of m.ancestor_menus) {
					if (!this.dnode.ancestor_menus.includes(mm)) this.dnode.ancestor_menus.push(mm)
				}
			}
		}
	}

	clear() {
		// always use d3-selection.remove() in case it handles cancelling event listeners or other
		// housekeeping tasks, but this does not remove html text that are not nested inside tags like <span>
		// TODO: research if d3-selection.remove() has no advantage over native replaceChildren()
		if (this.clearSelector) {
			const elem = this.d.select(this.clearSelector)
			elem.selectAll('*').remove()
			// this will remove all text that are not nested inside html tags
			elem.node().replaceChildren()
		} else {
			this.d.selectAll('*').remove()
			// this will remove all text that are not nested inside html tags
			this.dnode.replaceChildren()
		}
		return this
	}
	/*
	 To note: if shift and scroll are true, shift sets x & y.
	 Set shift to false to use scroll
   
   _elem: the element for which the menu was launched, optional
	*/
	show(_x, _y, shift = true, down = true, scroll = true, elem = null) {
		let x = _x
		let y = _y
		this.prevX = _x
		this.prevY = _y

		// show around a given point
		document.body.appendChild(this.dnode)
		this.d.style('display', 'block')
		if (scroll) {
			x = x + window.scrollX
			y = y + window.scrollY
		}
		if (shift) {
			x = x + this.offsetX
			y = y + this.offsetY
		}
		const width = window.innerWidth
		const height = window.innerHeight
		const middlex = width / 2
		const middley = height / 2
		const p = this.dnode.getBoundingClientRect()

		//does not fit to the left
		if (width - x < middlex && x + p.width > width) this.d.style('left', null).style('right', width - x + 'px')
		else this.d.style('left', x + 'px').style('right', null)

		// NOTE: always set the top position, not bottom which is not reliable when
		// the body {position: 'relative'}, in case PP is embedded in an external portal
		// with different css styles for <body> where sja_menu_divs are appended
		if (!down && height - y < middley && y - window.scrollY > p.height) {
			// does not fit to the bottom
			this.d.style('top', `${y - p.height}px`).style('bottom', null)
		} else this.d.style('top', y + 'px').style('bottom', null)
		this.d.transition().style('opacity', 1)

		if (elem) this.setTabNavigation(elem)
		// assume the global event.target corresponds to a clicked/"moused" element that launched the menu
		else if (showMenuTriggers.has(window.event?.type)) this.setTabNavigation(window.event.target)

		if (elem) this.stickyPosition(elem)
		return this
	}

	// simplified alternative to show(), with less arguments
	// _x, _y: desired position in the client window
	// opts{}:
	//   elem: the element for which the menu was launched, will get focus when tabbing back from the menu
	show2(_x, _y, opts = {}) {
		let x = _x
		let y = _y
		this.prevX = _x
		this.prevY = _y

		// show around a given point
		document.body.appendChild(this.dnode)
		this.d.style('display', 'block')

		// the event.clientX and event.clientY are already veiwport positions.
		// when position == absolute, (what we have now) the scroll position has to be considered.
		// when position == fixed, relative to the viewport, the scroll could be ignored, but the menu doesn't follow the scroll
		x = x + window.scrollX + this.offsetX // by adding the scroll, the postion of menu becomes relative to document.body
		y = y + window.scrollY + this.offsetY

		const width = window.innerWidth
		const height = window.innerHeight
		const middlex = width / 2
		const middley = height / 2
		const p = this.dnode.getBoundingClientRect()

		//does not fit to the right
		// "right" is relative to the right side of menu and window
		if (x + p.width > width) this.d.style('left', '').style('right', '5px')
		else this.d.style('left', x + 'px').style('right', '')

		// does not fit to the bottom: flip above the point. without this a menu opened near the
		// window bottom runs off-screen and cannot be scrolled to when the page itself does not
		// scroll (e.g. a hover tooltip over a tall plot).
		// The flipped menu ends at offsetY above the point, as it starts at offsetY below the point when
		// not flipped. So the menu is never over the point, also when it is moved left to fit in the
		// window: a hover tooltip that covers the cursor triggers a mouseout of the hovered element, and flickers.
		const roomAbove = _y - this.offsetY
		if (height - _y < middley && roomAbove > p.height) {
			this.d.style('top', `${roomAbove + window.scrollY - p.height}px`).style('bottom', '')
		} else this.d.style('top', y + 'px').style('bottom', '')
		this.d.transition().style('opacity', 1)

		if (opts.elem) this.setTabNavigation(opts.elem)
		return this
	}

	// opts{}: can supply offsetX and offsetY
	// necessary because .showunder() uses .show(shift=false), which
	// ignores offsetY in the constructor option
	showunder(elem, _opts = {}) {
		// route to .show()
		const opts = Object.assign({ offsetX: 0, offsetY: 0 }, _opts)
		const p = elem.getBoundingClientRect()
		const x = p.left + window.scrollX + opts.offsetX
		const y = p.top + p.height + window.scrollY + 5 + opts.offsetY

		return this.show(x, y, false, true, false, elem)

		/*
		this.d
			.style('display','block')
			.style('right',null)
			.style('bottom',null)
			.style('left', (p.left+window.scrollX)+'px')
			.style('top',  (p.top + p.height + window.scrollY + (yspace || 5) )+'px' )
			.transition().style('opacity',1)
		return this
		*/
	}

	async setTabNavigation(elem, numTries = 0) {
		// For Section 508 compliance: assume that the elem triggered showing the menu
		// and support back-navigation to it from the menu using shift-tab

		const clickableElems = [...this.d.node().querySelectorAll(focusableSelector)].filter(elem => elem.checkVisibility())
		if (!clickableElems.length) {
			// give time for menu focusable elements to be rendered, up to a number of a certain of tries
			if (numTries < 30) setTimeout(() => this.setTabNavigation(elem, numTries++), 100)
			return
		}
		const firstFocusableChildElem = d3select(clickableElems[0])

		for (const elem of clickableElems) {
			const s = d3select(elem)
			if (!elem.getAttribute('tabindex')) s.attr('tabindex', 0)
			if (!s.on('keyup'))
				setTimeout(() => {
					s.on('keyup.menu_tab_nav', event => {
						if (event.key == 'Enter') elem.click()
					})
				}, renderWait) // wait for rendered elements to include enforced tabindex, before any triggered click()
		}

		// only an actual shift-tab keydown should arm the blur handler below; a programmatic
		// focus shift while the menu content is still rendering must not hide the menu
		let lastTabbedTime = 0
		function setLastTabbedTime(event) {
			// navigating away from the first clickable element, if this triggers
			// the blur of the first element then the 'onblur' timing should be very quick
			if (event.key == 'Tab' && event.shiftKey) lastTabbedTime = Date.now()
		}
		function focusOnLauncherElem(tip, launcherElem) {
			// detect if the blur is caused by something other than a tabbed navigation away from the first element
			if (Date.now() - lastTabbedTime > tabWait) return
			// do not trigger focusing back to firstFocusableChildElem or closing the tooltip
			// if focus actually landed back inside the tooltip. Note: do NOT bail when
			// document.activeElement === document.body, since that is the expected transient
			// state during a shift-tab blur, before focus moves back to the launcher element
			if (
				tip.dnode.contains(document.activeElement) ||
				document.activeElement?.closest('.sja_menu_div')?.ancestor_menus?.includes(tip.dnode)
			)
				return
			tip.hide()
			launcherElem.focus() // switch focus back to the clicked elem that launched the menu, when shift-tabbing from the first focusable child element
		}

		const tabWait = 100
		firstFocusableChildElem
			.on('keydown.menu_tab_nav', setLastTabbedTime)
			.on('blur.menu_tab_nav', () => focusOnLauncherElem(this, elem))

		const searchElem = elem.type === 'search' ? elem : elem.querySelector(`input[type='search']`)
		if (!searchElem) {
			setTimeout(() => (clickableElems.find(priorityFocusElem) || clickableElems[0]).focus(), renderWait)
		} else if (searchElem) {
			// do not autofocus on menu, since the user may still be typing the text to search
			const search = d3select(searchElem)
			if (!search.on('keyup')) {
				search.on('keyup', event => {
					if (!event.key.startsWith('Arrow')) return
					const clickableElems = [...this.d.node().querySelectorAll(focusableSelector)].filter(elem =>
						elem.checkVisibility()
					)
					if (!clickableElems.length) return
					if (event.key == 'ArrowDown') {
						clickableElems[0].focus()
						d3select(clickableElems[0])
							.on('keydown.menu_tab_nav', setLastTabbedTime)
							.on('blur.menu_tab_nav', () => focusOnLauncherElem(this, searchElem))
					}
				})
			}
		}
	}

	showunderoffset(dom) {
		const p = dom.getBoundingClientRect()
		const y = p.top + p.height + window.scrollY + 5
		return this.show(p.left, y, true, true, false)

		/*
		this.d
			.style('display','block')
			.style('right',null)
			.style('bottom',null)
			.style('left', (p.left+window.scrollX)+'px')
			.style('top',  (p.top + p.height + window.scrollY + (yspace || 5) )+'px' )
			.transition().style('opacity',1)
		return this
		*/
	}

	// stickyPosition() prevents the menu from being scrolled away (above or below) the clicked element,
	// an issue seen when the clicked element is nested inside a sticky-positioned div such as
	// the MASS nav header, whereas the menu div that's attached to the body will scroll freely past the
	// 'stuck' clicked element
	stickyPosition(elem, _opts = {}) {
		// disconnect any observer from a prior show() call before deciding whether this one needs it
		this.stopObserver()

		// only setup an observer on click event, not other transient mouse events such as mousemove,
		// to limit the performance penalty to known static button/label interactions
		if (!window.event || window.event.type != 'click' || !elem.__data__?.stickyAncestor) return

		const top = this.d.style('top')
		if (!top.endsWith('px')) return
		const { height: elemHeight } = elem.getBoundingClientRect()
		const scrollStartY = window.scrollY
		const yPos = Number(top.replace('px', '')) // y-position before any relevant scrolling has occurred
		let startRatio

		// The IntersectionObserver approach below is much reliable than a previous fix
		// of moving the menu div from the body to be nested under the sticky ancestor.
		// That previous fix broke when there is an ancestor div with `overflow-y: clip`,
		// causing some of the menu inputs to be hidden and unusable (see https://gdc-ctds.atlassian.net/browse/SV-2716).
		// Previous fix at https://github.com/stjude/proteinpaint/blob/364183d8afb9d961cc948dec2496e48dc79f6dbe/client/dom/menu.js#L360)
		const observerOptions = {
			// Use a negative margin equal to the 'top' CSS value to trigger
			// the callback when the element reaches its sticky position.
			rootMargin: '-0.1px 0px 0px 0px', // Use a small negative value like -0.1px or -1px
			threshold: [/*0.7, 0.8,*/ 0.95, 1.0] // Triggers when the target is xx% visible, when it starts getting stuck or moving again
		}

		this.stickyObserver = new IntersectionObserver(([entry]) => {
			if (startRatio === undefined) startRatio = entry.intersectionRatio
			// entry.intersectionRatio < 1 means the element is not fully within
			// the calculated root bounds (i.e., it is pinned).
			if (entry.intersectionRatio >= 1) {
				const yAdjust = startRatio >= 1 ? 0 : window.scrollY - scrollStartY + entry.intersectionRect.y
				// observed element moves with scroll, before becoming sticky as there is space
				// between the bottom of the observed element and the viewport
				this.d.style('top', `${yPos + yAdjust}px`).style('position', 'absolute')
			} else if (entry.intersectionRatio < 0.95) {
				// do not adjust the position style if, before the menu was shown,
				// the window is already scrolled and the observed element is already unstuck moving again,
				// since the current absolute top position would already scroll with the window as intended
				if (startRatio < 0.95) return
				// observed element again moves with scroll, after becoming sticky and
				// as the bottom of the scrolled div reaches the bottom of the stuck observed element;
				// need to add back the skipped scroll pixels to the top position
				this.d
					.style('top', `${yPos + window.scrollY - scrollStartY - entry.intersectionRect.height}px`)
					.style('position', 'absolute')
			} else {
				// the observed element is currently sticky, the menu position should stay fixed near the clicked elem
				this.d.style('top', `${elem.getBoundingClientRect().y + elemHeight}px`).style('position', 'fixed')
			}
		}, observerOptions)

		this.stickyObserver.observe(elem.__data__.stickyAncestor)
	}

	// this hide() method may be overriden with a custom method by getCustomApi(overrides)
	hide(event) {
		if (event) {
			// event can be undefined
			// prevent flickering, decrease sensitivity of tooltip to movement on mouseout
			if (
				Math.abs(this.prevX - event.clientX) < this.hideXmute &&
				Math.abs(this.prevY - event.clientY) < this.hideYmute
			)
				return
		}
		if (!this.fadeTimeout) this.d.style('display', 'none').style('opacity', 0)
		if (this.onHide) this.onHide()

		this.stopObserver()
		return this
	}

	fadeout() {
		this.stopObserver()
		this.d
			.transition()
			.style('opacity', 0)
			.on('end', () => this.d.style('display', 'none'))
		return this
	}

	confirm({ html, timeout }) {
		this.d.selectAll('*').remove()
		this.d.append('div').style('padding', '5px').html(html)
		if (timeout)
			this.fadeTimeout = setTimeout(() => {
				this.fadeout()
				delete this.fadeTimeout
			}, 3000)
	}

	toggle() {
		if (!this.hidden) {
			this.hide()
			this.hidden = true
		} else {
			this.d.style('opacity', 1).style('display', 'block')
			this.hidden = false
		}
		return this
	}

	/*
		Create a custom instance API with method and/or property overrides;
		this will simplify sharing of the same tip instance among different
		components/code, such as a chart edit menu with an embedded termsetting
		edit menu, where the tip.hide() can be shared but tip.clear() will be
		applied only to a specific div in the overall menu div
		
		Example usage: 
		const tip = new Menu()
		const subsection = tip.d.append('div')
		const customTipApi = tip.getCustomApi({
			d: subsection, // expose only a subsection of the whole tip.d,
			show: () => {
				subsection.style('display', 'block')
			},
			hide: () => {
				subsection.style('display', 'none')
			},
			clear: () => {
				subsection.selectAll('*').remove() // clear only the subsection
				return customTipApi
			}
		})
	*/
	getCustomApi(overrides = {}) {
		// the current instance will be used as the api's prototype via Object.create(),
		// so that any property or method that is not overriden will
		// refer to this instance's original property or method
		const api = Object.create(this)
		Object.assign(api, overrides)
		return api
	}

	stopObserver() {
		if (!this.stickyObserver) return
		this.stickyObserver.disconnect()
		delete this.stickyObserver
	}

	destroy() {
		this.stopObserver()
		// the constructor registers a uniquely-namespaced mousedown listener on <body>; without
		// removing it here every discarded Menu leaks a listener that outlives its own div
		d3select(document.body).on('mousedown.menu' + this.typename, null)
		//For testing to remove completely from the document.body without using d3select()
		this.d.remove()
	}
}

// within the menu, the focus should go to what the user would likely use first,
// instead of going by the layout order
function priorityFocusElem(elem, i) {
	return elem.tagName == 'INPUT' && elem.type == 'search'
}

// find an element that has a matching computed CSS key-value
// elem: DOM element
// key: the style property to check
// values: a Set of desired CSS values
export function getAncestorWithComputedStyle(elem, key, values) {
	if (isTestPage || !elem || !values.size) return
	const style = window.getComputedStyle(elem)
	if (values.has(style[key])) return elem
	if (
		elem.tagName == 'BODY' ||
		elem.classList?.contains('sja_root_holder') ||
		(elem.classList?.contains('sja_menu_div') && elem.parentNode === document.body)
	)
		return
	return elem.parentNode ? getAncestorWithComputedStyle(elem.parentNode, key, values) : undefined
}
