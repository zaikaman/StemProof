import { driver, type DriveStep } from 'driver.js'
import 'driver.js/dist/driver.css'
import './tour.css'

type Task = { href: string; guide: { title: string; description: string } }

export function startTour(
  home: HTMLElement,
  tasks: Task[],
  dismiss: () => void,
  preview: (active: boolean) => void,
) {
  const steps = tasks.map<DriveStep>(({ href, guide }) => ({
    element: home.querySelector<HTMLAnchorElement>('.home-tasks a[href="' + href + '"]')!,
    popover: {
      ...guide,
      side: 'bottom',
      align: 'center',
      nextBtnText: 'Continue',
      onPrevClick: (_, __, { driver }) => driver.moveTo(0),
      onNextClick: () => {
        location.hash = href
      },
    },
  }))
  const welcome = home.querySelector<HTMLElement>('.welcome')!
  const tour = driver({
    steps: [
      {
        element: welcome,
        focus: 'none',
        popover: {
          popoverClass: 'welcome-step',
          onNextClick: (_, __, { driver }) => {
            const choices = Array.from(welcome.querySelectorAll('.intent-list button'))
            const choice = choices.indexOf(document.activeElement!)
            if (choice >= 0) driver.moveTo(choice + 1)
          },
        },
        onHighlighted: () => {
          welcome.querySelector('button')?.focus({ preventScroll: true })
        },
      },
      ...steps,
    ],
    animate:
      !document.documentElement.classList.contains('still') &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches,
    duration: 220,
    overlayColor: '#031817',
    overlayOpacity: 0.68,
    stagePadding: 0,
    scrollIntoView: false,
    stageRadius: 18,
    popoverOffset: 24,
    popoverClass: 'studio-tour',
    closeBtnLabel: 'Skip tour',
    nextBtnText: 'Next',
    prevBtnText: 'Back',
    doneBtnText: 'Continue',
    onPopoverRender({ closeButton }) {
      closeButton.textContent = 'Skip'
    },
    onHighlightStarted(element, _, { index }) {
      // Keep the highlighted row clear of the sticky header and leave space for instructions.
      // Driver measures and scrolls the target before React commits the new step.
      const directory = home.querySelector<HTMLElement>('.home-directory')
      if (directory) directory.hidden = index === 0
      preview(index === 0)
      if (element === welcome) {
        window.scrollTo(0, 0)
      } else if (element) {
        // A centered row leaves too little space on short landscape displays.
        const block = innerHeight < 710 ? 'start' : 'center'
        element.scrollIntoView({ block, behavior: 'instant' })
      }
    },
    onDestroyed(_, __, { reason }) {
      if (reason === 'api') return
      dismiss()
    },
  })
  tour.drive()
  return tour
}
