/**
 * @purpose The photo a form's upload was refused for the daily limit (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3): kept as soon as it is refused, brought back when the member returns, and gone once it uploads or another is chosen. Leaving for Pricing waits for it to be stored, and asks first if the device would not hold it.
 * @subsystem studio
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useWriter } from "@/hooks/use-writer";
import { readFailure } from "@/lib/failure-copy";
import { registerWork } from "@/lib/leavingWork";
import type { CropView } from "@/lib/photo-crop";
import { forgetRefusedPhoto, keepRefusedPhoto, readRefusedPhoto, type RefusedPhoto } from "@/lib/refusedPhotos";

export interface RefusedPhotoHold {
  /** The photo waiting to be tried again. */
  waiting: RefusedPhoto | null;
  /** The store has been read, so `waiting` is the answer. */
  known: boolean;
  /** An upload failed: keep its photo when it was today's limit that refused it. */
  refused: (failure: unknown, file: File, framing?: CropView | null) => void;
  /** It uploaded, or another was chosen. */
  forget: () => void;
}

export function useRefusedPhoto(form: string): RefusedPhotoHold {
  const { isLoading } = useAuth();
  const userId = useWriter();
  const [waiting, setWaiting] = useState<RefusedPhoto | null>(null);
  const [known, setKnown] = useState(false);
  const touched = useRef(false);
  const stored = useRef<Promise<boolean>>(Promise.resolve(true));
  useEffect(() => {
    if (isLoading) return;
    if (!userId) { setKnown(true); return; }
    let live = true;
    void readRefusedPhoto(userId, form).then((photo) => {
      if (!live) return;
      // One chosen here meanwhile is the newer.
      if (!touched.current) setWaiting(photo);
      setKnown(true);
    });
    return () => { live = false; };
  }, [isLoading, userId, form]);
  useEffect(() => registerWork(() => (touched.current ? stored.current : true)), []);

  const forget = useCallback(() => {
    touched.current = true;
    setWaiting(null);
    if (userId) stored.current = stored.current.then(() => forgetRefusedPhoto(userId, form)).then(() => true);
  }, [userId, form]);
  const refused = useCallback((failure: unknown, file: File, framing: CropView | null = null) => {
    if (!userId || readFailure(failure).code !== "upload_limit_reached") return;
    touched.current = true;
    const photo = { file, framing };
    setWaiting(photo);
    stored.current = stored.current.then(() => keepRefusedPhoto(userId, form, photo));
  }, [userId, form]);
  return { waiting, known, refused, forget };
}
