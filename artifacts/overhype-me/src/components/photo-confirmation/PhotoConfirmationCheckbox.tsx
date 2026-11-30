/**
 * @purpose The tick-box every photo upload shows before anything is sent (launch Phase 14, increment 5): the server's own wording for a photo of the member or of someone else, and the version the upload then names. While the wording loads, or if it cannot, the box cannot be ticked, so no upload goes out without the text the member agreed to.
 * @subsystem accounts-auth
 */
import { usePhotoConfirmationWordings, type PhotoConfirmationKind } from "./photoConfirmationApi";

interface Props {
  kind: PhotoConfirmationKind;
  /** The version the member ticked, or null while unticked. */
  value: string | null;
  onChange: (version: string | null) => void;
  disabled?: boolean;
  testId?: string;
}

export function PhotoConfirmationCheckbox({ kind, value, onChange, disabled, testId = "photo-confirmation" }: Props) {
  const wordings = usePhotoConfirmationWordings();
  const wording = wordings.data?.[kind];
  if (wordings.isError) {
    return <p role="alert" className="text-sm text-destructive" data-testid={`${testId}-error`}>We couldn't load the photo confirmation. Reload to try again.</p>;
  }
  return (
    <label className="flex items-start gap-2 text-sm leading-snug" data-testid={testId}>
      <input
        type="checkbox"
        className="mt-1"
        checked={!!wording && value === wording.version}
        disabled={disabled || !wording}
        onChange={(e) => onChange(e.target.checked && wording ? wording.version : null)}
        data-testid={`${testId}-box`}
      />
      <span>{wording ? wording.text : "Loading…"}</span>
    </label>
  );
}
