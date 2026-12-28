import { basename, dirname, extname, join } from 'path';

/**
 * Normalize a user-supplied export filename to end with `.txt`, replacing any
 * existing extension on the *final path component only*.
 *
 * Dots in parent directories are part of the directory name, not an extension:
 *   './session'            -> 'session.txt'
 *   './notes.v1/dialog'    -> 'notes.v1/dialog.txt'
 *   'notes.v1/dialog.md'   -> 'notes.v1/dialog.txt'
 *   '.session'             -> '.session.txt'
 *
 * Splitting on the last dot of the whole string (the previous implementation)
 * corrupted relative paths, silently writing to the wrong file/directory.
 */
export function normalizeExportFilename(filename: string): string {
  const trimmed = filename.trimEnd();
  if (!trimmed) return 'conversation.txt';
  if (trimmed.endsWith('.txt')) return trimmed;

  const dir = dirname(trimmed);
  const base = basename(trimmed);
  const ext = extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const finalBase = stem ? `${stem}.txt` : `${base}.txt`;

  return dir === '.' ? finalBase : join(dir, finalBase);
}
