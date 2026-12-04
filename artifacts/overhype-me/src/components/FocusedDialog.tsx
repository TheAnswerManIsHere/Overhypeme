/**
 * @purpose The panel of one of the app's own modal windows (Issue #1596, launch accessibility pass): a div announced as a modal dialog that holds keyboard focus while it is open and gives it back when it closes (lib/dialogFocus.ts). Used where a window is built without the shared Radix dialog.
 * @subsystem frontend-shell
 */
import { forwardRef, useImperativeHandle, useRef, type HTMLAttributes } from "react";
import { useDialogFocus, type DialogFocusOptions } from "@/lib/dialogFocus";

export type FocusedDialogProps = HTMLAttributes<HTMLDivElement> & DialogFocusOptions;

export const FocusedDialog = forwardRef<HTMLDivElement, FocusedDialogProps>(function FocusedDialog({ onEscape, initialFocus, children, ...rest }, forwarded) {
  const ref = useRef<HTMLDivElement>(null);
  useImperativeHandle(forwarded, () => ref.current!, []);
  useDialogFocus(ref, { onEscape, initialFocus });
  return (
    <div ref={ref} role="dialog" aria-modal="true" {...rest}>
      {children}
    </div>
  );
});
