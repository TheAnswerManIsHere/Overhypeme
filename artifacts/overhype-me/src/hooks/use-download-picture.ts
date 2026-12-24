/**
 * @purpose Download for a picture, wherever it is offered: saves it, and says so when it could not be.
 * @subsystem public-site
 */
import { useToast } from "@/hooks/use-toast";
import { DOWNLOAD_FAILED, downloadPicture } from "@/lib/download";

/** `name` has no ending: what is served decides it. */
export function useDownloadPicture(): (url: string, name: string) => void {
  const { toast } = useToast();
  return (url, name) => {
    void downloadPicture(url, name).then((ok) => { if (!ok) toast({ title: DOWNLOAD_FAILED, variant: "destructive" }); });
  };
}
