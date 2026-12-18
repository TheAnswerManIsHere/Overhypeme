import { signupHrefHere } from "@/lib/safe-return-to";

/**
 * Shown in the image step when the viewer is unregistered: their own photo is
 * the only source (stock photos went with Pexels, launch Phase 4, removal 6),
 * so the step invites them to sign in, or to sign up if they have no account
 * (Issue #880). The one button goes to `/signup`, which opens on Create
 * account with Sign in beside it (Issue #1541, Q7: 1), carrying `from` so
 * either path returns them to the builder. The Overhype page shows it too,
 * naming what is made there (`making="overhype"`).
 */
export function GuestPhotoSignupPanel({ making = "meme" }: { making?: "meme" | "overhype" }) {
  const goToSignUp = () => {
    window.location.href = signupHrefHere();
  };

  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-white/10 bg-white/5 px-6 py-8 text-center">
      <p className="text-base font-semibold text-white leading-snug">
        Sign up or sign in to make {making === "overhype" ? "an Overhype" : "a meme"} with your photo
      </p>
      <p className="text-sm text-white/70 leading-snug">
        Already have an account? Just sign in. New here? Sign up first.
      </p>
      <button
        type="button"
        onClick={goToSignUp}
        data-testid="guest-photo-signup"
        className="w-full rounded-full bg-[#ff6b35] px-6 py-3 text-sm font-bold uppercase tracking-widest text-white transition-opacity hover:opacity-90 active:opacity-80"
      >
        Sign up or sign in
      </button>
    </div>
  );
}
