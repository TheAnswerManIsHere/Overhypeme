import { MyImagePicker } from "../../parts/MyImagePicker";
import type { MyImageSource } from "../../types";
import { overhypePhotoFor } from "@/lib/uploadsUnderWay";

interface Props {
  factId: string;
  selected: MyImageSource | null;
  onSelect: (next: MyImageSource) => void;
  /** The picker's own default pick, as distinct from a tap; null when it must pick none. */
  onAutoSelect?: ((next: MyImageSource) => void) | null;
  /** The picker's own tab: where a brought-back Overhype had it, and each change. */
  initialTab?: "library" | "upload";
  onTabChange?: (tab: "library" | "upload") => void;
}

/**
 * Self-upload panel — the image step's only source. Hosts the existing
 * MyImagePicker (My photos / Upload new tabs). The user's profile photo is rendered as the first tile in "My photos"
 * with a PROFILE badge (task #507).
 */
export function SelfUploadSourcePanel({ factId, selected, onSelect, onAutoSelect, initialTab, onTabChange }: Props) {
  return <MyImagePicker photoFor={overhypePhotoFor(factId)} selected={selected} onSelect={onSelect} onAutoSelect={onAutoSelect} initialTab={initialTab} onTabChange={onTabChange} />;
}
