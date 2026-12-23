/**
 * @purpose Asked when a member leaves for Pricing and this browser refuses to keep what they were doing: stay, or leave and lose it. Never lost without being asked (docs/plans/PLAN_UPGRADE_RETURN.md).
 * @subsystem membership
 */
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { onCantSave } from "@/lib/leavingWork";

export function CantSaveDialog() {
  const [leave, setLeave] = useState<(() => void) | null>(null);
  useEffect(() => onCantSave((go) => setLeave(() => go)), []);
  const stay = () => setLeave(null);
  return (
    <Dialog open={leave !== null} onOpenChange={(open) => { if (!open) stay(); }}>
      <DialogContent data-testid="cant-save">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl uppercase">Your browser won't let us save your work.</DialogTitle>
          <DialogDescription>If you leave now, you'll lose it.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 pt-2">
          <Button type="button" onClick={stay} data-testid="cant-save-stay">Stay here</Button>
          <Button type="button" variant="ghost" onClick={() => { const go = leave; stay(); go?.(); }} data-testid="cant-save-leave">Leave anyway</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
