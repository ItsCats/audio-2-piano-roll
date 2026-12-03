/**
 * Let the user save a Blob as a file (a tiny helper kept free of the export code's imports).
 *
 * iPhone / iPad: Safari's download of a file made by the page can hang at "885 KB of 885 KB" and
 * never finish, or lose its name ("unknown"). There the file goes to the Share sheet instead
 * ("Save to Files", AirDrop, Messages …), which saves it reliably. Safari only opens the Share sheet
 * right after a tap: when the file took longer to make (a WAV, a PDF), a toast offers a Save button.
 */
import { toast } from '../state/toastStore';

/** How long a download's link stays valid (Safari reads the file only after its "Download?" question). */
export const DOWNLOAD_URL_LIFETIME_MS = 10 * 60_000;

/** iPhone, iPod or iPad (an iPad's Safari says it is a Mac, but has a touch screen). */
export function isAppleTouch(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav) return false;
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1);
}

function linkDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

type ShareResult = 'shared' | 'cancelled' | 'needs-tap' | 'failed';

/** Opens the Share sheet (must start inside a tap: navigator.share runs before the first await). */
async function shareFile(file: File): Promise<ShareResult> {
  try {
    await navigator.share({ files: [file] });
    return 'shared';
  } catch (e) {
    const n = (e as Error)?.name;
    if (n === 'AbortError') return 'cancelled';
    if (n === 'NotAllowedError') return 'needs-tap';
    return 'failed';
  }
}

function canShareFile(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

export function saveBlobAs(blob: Blob, name: string): void {
  if (!isAppleTouch()) return linkDownload(blob, name);
  const file = blob instanceof File && blob.name === name ? blob : new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (!canShareFile(file)) return linkDownload(blob, name);
  const handle = (r: ShareResult) => {
    if (r === 'failed') linkDownload(blob, name);
    else if (r === 'needs-tap')
      toast.info('Your file is ready', `Tap Save, then “Save to Files”. ${name}`, {
        actions: [{ label: 'Save', variant: 'primary', onClick: () => void shareFile(file).then((x) => x === 'failed' && linkDownload(blob, name)) }],
      });
  };
  void shareFile(file).then(handle);
}
