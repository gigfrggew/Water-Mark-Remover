/** Tells a video from a picture by its first bytes. Some phone photos use the same wrapper as MP4, so their names are left out. */
export function looksLikeVideo(bytes: Uint8Array): boolean {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return true; // WebM
  if (text(4, 8) === 'ftyp') return !/^(hei|hev|mif|msf|avi|avs|cr)/.test(text(8, 12));
  return ['moov', 'mdat', 'wide', 'free', 'skip'].includes(text(4, 8)); // Old MOV files
}

export const isVideo = async (file: Blob) => looksLikeVideo(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
