import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { shaOf, type sessionGit, type Versions } from './checkout';

const fileName = 'review.gpr';

/**
 * The Ada extension loads one project for the whole window, which would leave the other side without navigation. This
 * writes a project that joins the ones of both sides. Returns the setting that chooses it, when each side has a project
 * in its top folder and there is no doubt about which one.
 */
export async function joinAdaProjects(root: string, run: ReturnType<typeof sessionGit>, versions: Versions): Promise<Record<string, string>> {
  const paths = await Promise.all((['head', 'base'] as const).map(async (side) => {
    const names = (await run(['ls-tree', '-z', '--name-only', shaOf(versions, side)])).split('\0').filter((name) => name.endsWith('.gpr'));
    // Anything else in a name could end the text it is written into.
    return names.length === 1 && /^[\w.-]+$/.test(names[0]!) ? `"${side}/${names[0]!}"` : undefined;
  }));
  if (paths.includes(undefined)) return {};
  const file = join(root, fileName);
  await writeFile(file, `aggregate project Review is\n   for Project_Files use (${paths.join(', ')});\nend Review;\n`);
  return { 'ada.projectFile': file };
}
