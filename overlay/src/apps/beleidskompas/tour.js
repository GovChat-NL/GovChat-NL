// The tour ("rondleiding") of the page: it points at the parts of the
// workspace one by one and says what each is for. driver.js (vendor/driver)
// draws it; the steps are in tour.json, in the format driver.js reads.

import { driver } from "../../vendor/driver/driver.js";

const TOUR_URL = new URL("tour.json", import.meta.url);
// Per browser, like the manual's "Niet meer automatisch tonen".
const SEEN_KEY = "gc_bk_tour_seen";

export const tourSeen = () => localStorage.getItem(SEEN_KEY) === "1";

/** Runs the tour over the steps whose element is on the screen; a panel
 *  the user folded away is left out. */
export async function startTour() {
  const steps = await (await fetch(TOUR_URL, { cache: "no-store" })).json();
  localStorage.setItem(SEEN_KEY, "1");
  driver({
    steps: steps.filter((step) => document.querySelector(step.element)?.offsetParent),
    showProgress: true,
    progressText: "{{current}} van {{total}}",
    nextBtnText: "Volgende",
    prevBtnText: "Vorige",
    doneBtnText: "Klaar",
  }).drive();
}
