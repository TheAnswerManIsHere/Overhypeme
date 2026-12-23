/**
 * @purpose The purchase celebration lab page (prototype, #2186; plan docs/plans/PLAN_PURCHASE_CELEBRATION_LAB.md): picks a direction, a pretend purchase, a name and a device, waits as a payment does, then plays it over a page with half-written work on it. PROTOTYPE, served only by the dev server.
 * @subsystem membership
 */
import "@fontsource/oswald/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import { motionAccess, requestMotion } from "@/components/ai-picture/show/input";
import { celebrate, lettersReady } from "./celebration";
import { PURCHASES, type Device, type Direction, type PurchaseId } from "./purchase";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const chosen = { direction: "entrance" as Direction, purchase: "legendary" as PurchaseId, device: (matchMedia("(prefers-reduced-motion: reduce)").matches ? "reduced" : "full") as Device };
$("build").textContent = ((import.meta.env.VITE_SENTRY_RELEASE as string | undefined) ?? "dev").slice(0, 7);

for (const key of ["direction", "purchase", "device"] as const) {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>(`[data-${key}]`)];
  const show = () => { for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset[key] === chosen[key])); };
  for (const b of buttons) b.addEventListener("click", () => { Object.assign(chosen, { [key]: b.dataset[key] }); show(); });
  show();
}
const name = $<HTMLInputElement>("name");
$("long").addEventListener("click", () => { name.value = "Maximiliana Featherstonehaugh-Cholmondeley"; });
$("tilt").hidden = motionAccess() !== "ask";
$("tilt").addEventListener("click", () => { void requestMotion().then(() => { $("tilt").hidden = motionAccess() !== "ask"; }); });

const waiting = $("waiting"), play = $<HTMLButtonElement>("play");
void lettersReady();
play.addEventListener("click", () => {
  play.disabled = true; waiting.hidden = false; $("last").textContent = "";
  // The time a real payment takes to be confirmed, so the press above is not the tap that starts the sound.
  void Promise.all([lettersReady(), new Promise((r) => setTimeout(r, 1_300))]).then(() => {
    waiting.hidden = true; play.disabled = false;
    const began = performance.now();
    celebrate({
      direction: chosen.direction, purchase: PURCHASES[chosen.purchase], name: name.value.trim() || "Casey Morgan", device: chosen.device,
      onClosed: (how) => { $("last").textContent = `${how === "ended" ? "It ended by itself" : "You closed it"} after ${((performance.now() - began) / 1000).toFixed(1)} seconds.`; $("tilt").hidden = motionAccess() !== "ask"; },
    });
  });
});
