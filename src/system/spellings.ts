import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Each way a path may be spelled: as given, and as the disk spells it, with a
 * link followed or, on Windows, a short name (`PROGRA~1`, as the temp folder is
 * often given) written in full, which only the native lookup does. An agent may
 * name a path by any of these, so a permission rule, or a check of whether a
 * path lies in a folder, takes each. A path that is not there has one spelling.
 */
export function pathSpellings(path: string): string[] {
    const given = resolve(path);
    const spellings = [given];
    for (const real of [realpathSync.native, realpathSync]) {
        try {
            spellings.push(real(given));
        } catch {
            // Not there.
        }
    }
    return [...new Set(spellings)];
}
