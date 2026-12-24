import * as React from "react"
import { flushSync } from "react-dom"
import * as SliderPrimitive from "@radix-ui/react-slider"

import { cn } from "@/lib/utils"

/** How far a finger goes before it is a drag, not a tap. */
const DRAG_PX = 8

type Touch = { id: number; x: number; y: number; target: Element }

/**
 * A finger that lands on a slider may be on its way down the page: the library
 * moves the value the moment the track is touched, before anyone can tell. So
 * a touch is held back until it is a sideways drag or, lifted where it landed,
 * a tap; one that goes up or down is the browser's, which scrolls the page
 * (`touch-pan-y`) and cancels it here. A mouse or a pen is the library's as it
 * was. `aria-label` names the thumb, which is what a screen reader reaches.
 */
const Slider = React.forwardRef<
  React.ElementRef<typeof SliderPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>
>(({ className, "aria-label": label, ...props }, ref) => {
  const waiting = React.useRef<Touch | null>(null)
  // The library's own handlers run on what is sent on from here.
  const sendingOn = React.useRef(false)
  const sendOn = (type: "pointerdown" | "pointerup", t: Touch) => {
    sendingOn.current = true
    try {
      // Drawn at once: the library reads the value it was last drawn with when the touch ends.
      flushSync(() => { t.target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: t.id, pointerType: "touch", isPrimary: true, clientX: t.x, clientY: t.y, button: 0, buttons: type === "pointerdown" ? 1 : 0 })) })
    } finally {
      sendingOn.current = false
    }
  }
  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cn(
        "relative flex w-full touch-pan-y select-none items-center",
        className
      )}
      {...props}
      onPointerDown={(e) => {
        if (sendingOn.current || e.pointerType !== "touch") return
        e.preventDefault()
        waiting.current = { id: e.pointerId, x: e.clientX, y: e.clientY, target: e.target as Element }
      }}
      onPointerMove={(e) => {
        const t = waiting.current
        if (!t || t.id !== e.pointerId) return
        e.preventDefault()
        const [dx, dy] = [Math.abs(e.clientX - t.x), Math.abs(e.clientY - t.y)]
        if (dx < DRAG_PX || dx <= dy) return
        waiting.current = null
        sendOn("pointerdown", t)
      }}
      onPointerUp={(e) => {
        const t = waiting.current
        if (sendingOn.current || !t || t.id !== e.pointerId) return
        waiting.current = null
        e.preventDefault()
        if (Math.abs(e.clientX - t.x) > DRAG_PX || Math.abs(e.clientY - t.y) > DRAG_PX) return
        sendOn("pointerdown", t)
        sendOn("pointerup", t)
      }}
      onPointerCancel={() => { waiting.current = null }}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-primary/20">
        <SliderPrimitive.Range className="absolute h-full bg-primary" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb aria-label={label} className="block h-4 w-4 rounded-full border border-primary/50 bg-background shadow transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50" />
    </SliderPrimitive.Root>
  )
})
Slider.displayName = SliderPrimitive.Root.displayName

export { Slider }
